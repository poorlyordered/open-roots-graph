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
