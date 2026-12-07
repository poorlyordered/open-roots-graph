"""Access to the decided family tree held in webtrees.

Reads return accepted data. The write routes send reviewed names to webtrees as
pending changes: nothing reaches the tree until a moderator accepts it there.
Research sends reviewed birth and death facts the same way, through
app.routers.research.
"""
from functools import lru_cache
from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Path, Query
from pydantic import BaseModel, Field

from app.config import settings
from app.services.webtrees_client import WebtreesClient, WebtreesError
from app.services.tree_places import PlaceLocator, tree_places
from app.services.webtrees_snapshot import SnapshotCache, SnapshotTooLarge
from app.routers.research import mutation_header

router = APIRouter(prefix="/api/webtrees", tags=["webtrees"])
snapshot_cache = SnapshotCache()
place_locator = PlaceLocator(settings.geocode_cache_path)


@lru_cache
def get_client() -> WebtreesClient:
    return WebtreesClient(settings.webtrees_url, settings.webtrees_api_token)


def _call(*segments: str, **params) -> dict:
    try:
        return get_client().get(*segments, **params)
    except WebtreesError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc


def _write(tree: str, method: str, *segments: str, body: dict | None = None) -> dict:
    try:
        result = get_client().request(method, "trees", tree, *segments, body=body)
    except WebtreesError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc
    if not result.get("dry_run"):
        # has_pending changed, so the next snapshot read should see it.
        snapshot_cache.forget(tree)
    return result


# Name parts may not hold GEDCOM syntax: "/" marks a surname, "@" a pointer.
_PART = r"^[^/@\x00-\x1f\x7f]*$"
_TEXT = r"^[^@\x00-\x1f\x7f]*$"
_XREF = r"^[A-Za-z0-9:_.-]{1,20}$"


class ProposedName(BaseModel):
    given: str = Field("", max_length=120, pattern=_PART)
    surname: str = Field("", max_length=120, pattern=_PART)
    type: Literal["birth", "adopted", "married", "aka"] | None = None
    nick: str | None = Field(None, max_length=120, pattern=r"^[^/@\"\x00-\x1f\x7f]*$")


class NameWriteRequest(BaseModel):
    expected_version: str = Field(pattern=r"^[0-9a-f]{40}$")
    names: list[ProposedName] = Field(min_length=1, max_length=10)
    original_text: str = Field(min_length=1, max_length=500, pattern=_TEXT)
    review_note: str = Field("", max_length=500, pattern=_TEXT)
    dry_run: bool = True


class RevertRequest(BaseModel):
    dry_run: bool = True


@router.get("/status")
def webtrees_status():
    client = get_client()
    if not client.configured:
        return {"configured": False, "reachable": False}
    try:
        status = client.get("status")
    except WebtreesError as exc:
        return {"configured": True, "reachable": False, "error": exc.message}
    return {"configured": True, "reachable": True, **status}


@router.get("/trees")
def list_trees():
    return _call("trees")


@router.get("/trees/{tree}")
def get_tree(tree: str):
    return _call("trees", tree)


@router.get("/trees/{tree}/snapshot")
def get_snapshot(tree: str, refresh: bool = False):
    """Every person, family and source in the tree, for the research pages."""
    try:
        return snapshot_cache.get(get_client(), tree, refresh=refresh)
    except WebtreesError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc
    except SnapshotTooLarge as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc


def _snapshot(tree: str) -> dict:
    try:
        return snapshot_cache.get(get_client(), tree)
    except WebtreesError as exc:
        raise HTTPException(status_code=exc.status, detail=exc.message) from exc
    except SnapshotTooLarge as exc:
        raise HTTPException(status_code=413, detail=str(exc)) from exc


@router.get("/trees/{tree}/geo")
def get_geo(tree: str):
    """Cached map coordinates for the tree's places. Never calls an outside service."""
    return place_locator.status(tree_places(_snapshot(tree)))


@router.post("/trees/{tree}/geo/locate", dependencies=[Depends(mutation_header)])
def locate_places(tree: str):
    """Start looking up the places that have no coordinates yet (OpenStreetMap, 1 a second)."""
    return place_locator.locate(tree_places(_snapshot(tree)))


@router.get("/trees/{tree}/search")
def search(tree: str, q: str = Query(min_length=1, max_length=100), limit: int = Query(20, ge=1, le=100)):
    return _call("trees", tree, "search", q=q, limit=limit)


@router.get("/trees/{tree}/individuals/{xref}")
def get_individual(tree: str, xref: str):
    return _call("trees", tree, "individuals", xref)


@router.get("/trees/{tree}/families/{xref}")
def get_family(tree: str, xref: str):
    return _call("trees", tree, "families", xref)


@router.get("/trees/{tree}/sources")
def search_sources(tree: str, q: str = Query(min_length=2, max_length=100)):
    """Sources whose title matches q, to cite an existing Source instead of a new one."""
    return _call("trees", tree, "sources", q=q)


@router.get("/trees/{tree}/sources/{xref}")
def get_source(tree: str, xref: str):
    return _call("trees", tree, "sources", xref)


@router.post("/trees/{tree}/individuals/{xref}/names", dependencies=[Depends(mutation_header)])
def write_names(body: NameWriteRequest, tree: str, xref: str = Path(pattern=_XREF)):
    """Replace a person's names with reviewed ones, as a webtrees pending change.

    dry_run (the default) returns the old and new NAME lines without writing.
    """
    return _write(tree, "PUT", "individuals", xref, "names", body=body.model_dump())


@router.get("/trees/{tree}/changes/{change_id}")
def get_change(tree: str, change_id: int = Path(ge=1)):
    return _call("trees", tree, "changes", str(change_id))


@router.post("/trees/{tree}/changes/{change_id}/withdraw", dependencies=[Depends(mutation_header)])
def withdraw_change(tree: str, change_id: int = Path(ge=1)):
    """Reject a pending change that Open Roots made, before anyone accepts it."""
    return _write(tree, "DELETE", "changes", str(change_id))


@router.post("/trees/{tree}/changes/{change_id}/revert", dependencies=[Depends(mutation_header)])
def revert_change(body: RevertRequest, tree: str, change_id: int = Path(ge=1)):
    """Undo an accepted Open Roots name change, as a new pending change."""
    return _write(tree, "PUT", "changes", str(change_id), "revert", body=body.model_dump())
