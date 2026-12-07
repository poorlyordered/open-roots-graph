import httpx
import pytest
from fastapi.testclient import TestClient

from app.routers import webtrees as router_module
from app.services.webtrees_client import WebtreesClient, WebtreesError

TOKEN = "t" * 64


def fake_webtrees(handler):
    seen = []

    def wrapped(request: httpx.Request):
        seen.append(request)
        return handler(request)

    return httpx.MockTransport(wrapped), seen


def test_client_sends_token_user_agent_and_route():
    transport, seen = fake_webtrees(lambda r: httpx.Response(200, json={"user": "admin"}))
    client = WebtreesClient("http://127.0.0.1:18084/", TOKEN, transport=transport)
    assert client.get("trees", "my tree", "search", q="Doe", limit=5) == {"user": "admin"}
    request = seen[0]
    assert request.url.path == "/index.php"
    assert request.url.params["route"] == "/api/openroots/v1/trees/my%20tree/search"
    assert request.url.params["q"] == "Doe" and request.url.params["limit"] == "5"
    assert request.headers["authorization"] == f"Bearer {TOKEN}"
    assert request.headers["user-agent"].startswith("OpenRootsGraph/")


def test_path_segments_cannot_escape_the_api_prefix():
    transport, seen = fake_webtrees(lambda r: httpx.Response(200, json={}))
    WebtreesClient("http://wt", TOKEN, transport=transport).get("trees", "../../admin", "individuals", "a/b")
    assert seen[0].url.params["route"] == "/api/openroots/v1/trees/..%2F..%2Fadmin/individuals/a%2Fb"


@pytest.mark.parametrize("status,expected", [(404, 404), (400, 400), (401, 502), (500, 502)])
def test_client_maps_webtrees_errors(status, expected):
    body = {"error": {"status": status, "message": "Nope."}}
    transport, _ = fake_webtrees(lambda r: httpx.Response(status, json=body))
    with pytest.raises(WebtreesError) as err:
        WebtreesClient("http://wt", TOKEN, transport=transport).get("status")
    assert err.value.status == expected and err.value.message == "Nope."


def test_client_rejects_html_and_unreachable_servers():
    transport, _ = fake_webtrees(lambda r: httpx.Response(302, text="<html>", headers={"location": "/login"}))
    with pytest.raises(WebtreesError) as err:
        WebtreesClient("http://wt", TOKEN, transport=transport).get("status")
    assert err.value.status == 502

    def down(request):
        raise httpx.ConnectError("refused", request=request)

    transport, _ = fake_webtrees(down)
    with pytest.raises(WebtreesError) as err:
        WebtreesClient("http://wt", TOKEN, transport=transport).get("status")
    assert err.value.status == 502 and TOKEN not in err.value.message


def test_unconfigured_client_refuses():
    client = WebtreesClient("", "")
    assert not client.configured
    with pytest.raises(WebtreesError) as err:
        client.get("status")
    assert err.value.status == 503


def api(monkeypatch, client):
    from app.main import app
    monkeypatch.setattr(router_module, "get_client", lambda: client)
    return TestClient(app)


def test_status_route_reports_configuration_and_reachability(monkeypatch):
    assert api(monkeypatch, WebtreesClient("", "")).get("/api/webtrees/status").json() == {
        "configured": False, "reachable": False}

    transport, _ = fake_webtrees(lambda r: httpx.Response(
        200, json={"api_version": "0.1.0", "webtrees_version": "2.3.0-dev", "user": "admin"}))
    body = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport)).get("/api/webtrees/status").json()
    assert body["reachable"] is True and body["api_version"] == "0.1.0"

    transport, _ = fake_webtrees(lambda r: httpx.Response(401, json={"error": {"message": "Missing or invalid API token."}}))
    body = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport)).get("/api/webtrees/status").json()
    assert body == {"configured": True, "reachable": False, "error": "Missing or invalid API token."}


def test_record_routes_pass_through_and_map_not_found(monkeypatch):
    def handler(request):
        if request.url.params["route"].endswith("/individuals/I1"):
            return httpx.Response(200, json={"xref": "I1"})
        return httpx.Response(404, json={"error": {"message": "Individual not found."}})

    transport, _ = fake_webtrees(handler)
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    assert c.get("/api/webtrees/trees/family/individuals/I1").json() == {"xref": "I1"}
    missing = c.get("/api/webtrees/trees/family/individuals/I2")
    assert missing.status_code == 404 and missing.json()["detail"] == "Individual not found."
    assert c.get("/api/webtrees/trees/family/search").status_code == 422


def snapshot_webtrees(hidden=()):
    """A fake module with two people, one family and one source, served one record a page."""
    records = {"INDI": ["I1", "I2"], "FAM": ["F1"], "SOUR": ["S1"]}
    bodies = {
        "individuals/I1": {"xref": "I1", "names": [{"display": "Ann Doe"}], "sex": "F", "facts": [],
                           "child_of": [], "spouse_in": ["F1"], "gedcom": "0 @I1@ INDI", "url": "http://wt/x"},
        "individuals/I2": {"xref": "I2", "names": [{"display": "Bob Doe"}], "sex": "M", "facts": [],
                           "child_of": [], "spouse_in": ["F1"]},
        "families/F1": {"xref": "F1", "husband": "I2", "wife": "I1", "children": [], "facts": []},
        "sources/S1": {"xref": "S1", "title": "1920 census", "repositories": []},
    }

    def handler(request):
        route = request.url.params["route"]
        if route.endswith("/trees/family"):
            return httpx.Response(200, json={"name": "family", "title": "Family", "counts": {"individuals": 2},
                                             "latest_change": 0})
        if route.endswith("/records"):
            kind = request.url.params["type"]
            after = request.url.params.get("after")
            items = records[kind]
            start = items.index(after) + 1 if after else 0
            page = items[start:start + 1]
            more = start + 1 < len(items)
            return httpx.Response(200, json={"type": kind, "records": [{"xref": x, "version": "v"} for x in page],
                                             "next_after": page[-1] if more else None})
        key = "/".join(route.split("/")[-2:])
        if key in hidden:
            return httpx.Response(404, json={"error": {"message": "Individual not found."}})
        return httpx.Response(200, json=bodies[key])

    return fake_webtrees(handler)


def test_snapshot_pages_through_records_and_drops_raw_fields(monkeypatch):
    from app.services.webtrees_snapshot import build_snapshot
    transport, seen = snapshot_webtrees()
    snap = build_snapshot(WebtreesClient("http://wt", TOKEN, transport=transport), "family")
    assert [i["xref"] for i in sorted(snap["individuals"], key=lambda i: i["xref"])] == ["I1", "I2"]
    assert snap["families"][0]["husband"] == "I2" and snap["sources"][0]["title"] == "1920 census"
    assert "gedcom" not in snap["individuals"][0] and "url" not in snap["individuals"][0]
    assert snap["counts"] == {"individuals": 2}
    assert sum(1 for r in seen if r.url.params["route"].endswith("/records")) == 4


def test_snapshot_skips_records_hidden_by_privacy():
    from app.services.webtrees_snapshot import build_snapshot
    transport, _ = snapshot_webtrees(hidden={"individuals/I2"})
    snap = build_snapshot(WebtreesClient("http://wt", TOKEN, transport=transport), "family")
    assert [i["xref"] for i in snap["individuals"]] == ["I1"]


def test_snapshot_route_caches_until_refresh(monkeypatch):
    from app.services.webtrees_snapshot import SnapshotCache
    monkeypatch.setattr(router_module, "snapshot_cache", SnapshotCache())
    transport, seen = snapshot_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    assert c.get("/api/webtrees/trees/family/snapshot").status_code == 200
    calls = len(seen)
    assert c.get("/api/webtrees/trees/family/snapshot").status_code == 200
    assert len(seen) == calls
    assert c.get("/api/webtrees/trees/family/snapshot?refresh=true").status_code == 200
    assert len(seen) == 2 * calls


def test_snapshot_cache_expires():
    from app.services.webtrees_snapshot import SnapshotCache
    now = [0.0]
    cache = SnapshotCache(seconds=10, clock=lambda: now[0])
    transport, seen = snapshot_webtrees()
    client = WebtreesClient("http://wt", TOKEN, transport=transport)
    cache.get(client, "family")
    calls = len(seen)
    now[0] = 5
    cache.get(client, "family")
    assert len(seen) == calls
    now[0] = 11
    cache.get(client, "family")
    assert len(seen) == 2 * calls


class FakeGeocoder:
    """Stands in for GeocodingService: no network, records lookups."""
    lookups: list[str] = []
    saved = 0

    def __init__(self, cache_path):
        self.cache = {"Known, Wisconsin, USA": [43.0, -89.0]}

    def geocode(self, place):
        FakeGeocoder.lookups.append(place)
        self.cache[place] = None if "Nowhere" in place else [40.0, -86.0]
        return self.cache[place]

    def save_cache(self):
        FakeGeocoder.saved += 1


def test_tree_places_collects_individual_and_family_places():
    from app.services.tree_places import tree_places
    snap = {"individuals": [{"facts": [{"place": "B, X, USA"}, {"place": None}]}],
            "families": [{"facts": [{"place": "A, X, USA"}, {"place": "B, X, USA"}]}]}
    assert tree_places(snap) == ["A, X, USA", "B, X, USA"]


def test_place_locator_reports_cache_and_looks_up_only_when_asked():
    from app.services.tree_places import PlaceLocator
    FakeGeocoder.lookups = []
    locator = PlaceLocator("unused", service_factory=FakeGeocoder)
    places = ["Known, Wisconsin, USA", "New, Indiana, USA", "Nowhere, Ohio, USA"]
    status = locator.status(places)
    assert status["places"] == {"Known, Wisconsin, USA": [43.0, -89.0]}
    assert status["unlocated"] == ["New, Indiana, USA", "Nowhere, Ohio, USA"]
    assert FakeGeocoder.lookups == []
    locator.locate(places)
    locator._thread.join(timeout=5)
    assert FakeGeocoder.lookups == ["New, Indiana, USA", "Nowhere, Ohio, USA"]
    done = locator.status(places)
    assert done["unlocated"] == [] and done["places"]["Nowhere, Ohio, USA"] is None
    assert done["places"]["New, Indiana, USA"] == [40.0, -86.0] and not done["locating"]


def test_locate_route_needs_the_workspace_header(monkeypatch):
    from app.services.tree_places import PlaceLocator
    from app.services.webtrees_snapshot import SnapshotCache
    monkeypatch.setattr(router_module, "snapshot_cache", SnapshotCache())
    monkeypatch.setattr(router_module, "place_locator", PlaceLocator("unused", service_factory=FakeGeocoder))
    transport, _ = snapshot_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    assert c.get("/api/webtrees/trees/family/geo").json()["unlocated"] == []
    assert c.post("/api/webtrees/trees/family/geo/locate").status_code == 403
    ok = c.post("/api/webtrees/trees/family/geo/locate", headers={"X-Research-Workspace": "research-v1"})
    assert ok.status_code == 200


# Name writes. The module turns each write into a webtrees pending change; these tests
# check what the backend sends it and how it guards the route. Invented names only.
HEADERS = {"X-Research-Workspace": "research-v1"}
VERSION = "a" * 40
NAME_BODY = {
    "expected_version": VERSION,
    "names": [{"given": "Mary", "surname": "Smith", "type": "birth", "nick": "Molly"},
              {"given": "Mary", "surname": "Jones", "type": "married"}],
    "original_text": "Mary (Molly) Jones Nee Smith",
}


def writing_webtrees(status=200, reply=None):
    import json

    def handler(request):
        body = json.loads(request.content) if request.content else None
        payload = reply if reply is not None else {"dry_run": (body or {}).get("dry_run", False), "status": "pending",
                                                   "change_id": 7}
        if status != 200:
            payload = {"error": {"status": status, "message": "Refused by the module."}}
        return httpx.Response(status, json=payload)

    return fake_webtrees(handler)


def test_client_sends_writes_with_a_json_body():
    import json
    transport, seen = writing_webtrees()
    client = WebtreesClient("http://wt", TOKEN, transport=transport)
    client.put("trees", "family", "individuals", "I1", "names", body={"dry_run": True})
    client.delete("trees", "family", "changes", "7")
    assert [r.method for r in seen] == ["PUT", "DELETE"]
    assert seen[0].url.params["route"] == "/api/openroots/v1/trees/family/individuals/I1/names"
    assert json.loads(seen[0].content) == {"dry_run": True}
    assert seen[0].headers["authorization"] == f"Bearer {TOKEN}"


@pytest.mark.parametrize("status,expected", [(409, 409), (422, 422), (403, 403), (401, 502), (500, 502)])
def test_write_errors_reach_the_caller(monkeypatch, status, expected):
    transport, _ = writing_webtrees(status=status)
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    r = c.post("/api/webtrees/trees/family/individuals/I1/names", json=NAME_BODY, headers=HEADERS)
    assert r.status_code == expected


def test_name_write_needs_the_workspace_header_and_a_local_origin(monkeypatch):
    transport, seen = writing_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    route = "/api/webtrees/trees/family/individuals/I1/names"
    assert c.post(route, json=NAME_BODY).status_code == 403
    assert c.post(route, json=NAME_BODY, headers={**HEADERS, "Origin": "https://elsewhere.example"}).status_code == 403
    assert seen == []


def test_name_write_is_a_dry_run_unless_asked(monkeypatch):
    import json
    transport, seen = writing_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    route = "/api/webtrees/trees/family/individuals/I1/names"
    assert c.post(route, json=NAME_BODY, headers=HEADERS).json()["dry_run"] is True
    applied = c.post(route, json={**NAME_BODY, "dry_run": False}, headers=HEADERS).json()
    assert applied["status"] == "pending" and applied["change_id"] == 7
    sent = json.loads(seen[1].content)
    assert seen[1].method == "PUT" and sent["dry_run"] is False
    assert sent["names"][0] == {"given": "Mary", "surname": "Smith", "type": "birth", "nick": "Molly"}
    assert sent["names"][1]["nick"] is None and sent["review_note"] == ""


@pytest.mark.parametrize("change", [
    {"expected_version": "not-a-version"},
    {"names": []},
    {"names": [{"given": "Mary", "surname": "Smith/Jones"}]},
    {"names": [{"given": "@I1@", "surname": "Smith"}]},
    {"names": [{"given": "Mary\n1 SEX M", "surname": "Smith"}]},
    {"names": [{"given": "Mary", "surname": "Smith", "type": "maiden"}]},
    {"names": [{"given": "Mary", "surname": "Smith", "nick": 'Mo"lly'}]},
    {"original_text": ""},
    {"original_text": "a\nb"},
])
def test_name_write_rejects_bad_input_before_calling_webtrees(monkeypatch, change):
    transport, seen = writing_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    r = c.post("/api/webtrees/trees/family/individuals/I1/names", json={**NAME_BODY, **change}, headers=HEADERS)
    assert r.status_code == 422 and seen == []


def test_name_write_rejects_a_bad_xref(monkeypatch):
    transport, seen = writing_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    r = c.post("/api/webtrees/trees/family/individuals/I%201/names", json=NAME_BODY, headers=HEADERS)
    assert r.status_code == 422 and seen == []


def test_withdraw_and_revert_routes(monkeypatch):
    import json
    transport, seen = writing_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    assert c.post("/api/webtrees/trees/family/changes/7/withdraw").status_code == 403
    assert c.post("/api/webtrees/trees/family/changes/7/withdraw", headers=HEADERS).status_code == 200
    assert c.post("/api/webtrees/trees/family/changes/7/revert", json={}, headers=HEADERS).status_code == 200
    assert c.post("/api/webtrees/trees/family/changes/0/withdraw", headers=HEADERS).status_code == 422
    assert c.get("/api/webtrees/trees/family/changes/7").status_code == 200
    assert [(r.method, r.url.params["route"].split("/v1")[1]) for r in seen] == [
        ("DELETE", "/trees/family/changes/7"),
        ("PUT", "/trees/family/changes/7/revert"),
        ("GET", "/trees/family/changes/7"),
    ]
    assert json.loads(seen[1].content) == {"dry_run": True}


def test_a_real_write_clears_the_cached_snapshot(monkeypatch):
    from app.services.webtrees_snapshot import SnapshotCache
    cache = SnapshotCache()
    cache._entries["family"] = (cache.clock(), {"cached": True})
    monkeypatch.setattr(router_module, "snapshot_cache", cache)
    transport, _ = writing_webtrees()
    c = api(monkeypatch, WebtreesClient("http://wt", TOKEN, transport=transport))
    c.post("/api/webtrees/trees/family/individuals/I1/names", json=NAME_BODY, headers=HEADERS)
    assert "family" in cache._entries
    c.post("/api/webtrees/trees/family/individuals/I1/names", json={**NAME_BODY, "dry_run": False}, headers=HEADERS)
    assert "family" not in cache._entries
