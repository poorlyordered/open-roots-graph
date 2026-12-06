"""Read-only access to the decided family tree held in webtrees."""
from functools import lru_cache

from fastapi import APIRouter, Depends, HTTPException, Query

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


@router.get("/trees/{tree}/sources/{xref}")
def get_source(tree: str, xref: str):
    return _call("trees", tree, "sources", xref)
