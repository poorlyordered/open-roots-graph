"""Builds one JSON copy of a whole webtrees tree for the research pages.

The pages need every person, family and source at once (to draw trees, timelines and
statistics), and the module serves one record per request. This module pages through
the record lists, fetches each record, and keeps the result for a short time.
"""
from __future__ import annotations

import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from app.services.webtrees_client import WebtreesClient, WebtreesError

RECORD_TYPES = {"INDI": "individuals", "FAM": "families", "SOUR": "sources"}
PAGE_SIZE = 500
WORKERS = 8
CACHE_SECONDS = 120
MAX_RECORDS = 5000

_INDIVIDUAL_FIELDS = ("xref", "version", "names", "sex", "child_of", "spouse_in", "facts",
                      "citations", "notes", "restriction", "has_pending", "last_change")
_FAMILY_FIELDS = ("xref", "version", "husband", "wife", "children", "facts", "citations",
                  "notes", "has_pending", "last_change")
_SOURCE_FIELDS = ("xref", "version", "title", "author", "publication", "abbreviation", "has_pending")


class SnapshotTooLarge(Exception):
    pass


def _list_xrefs(client: WebtreesClient, tree: str, record_type: str) -> list[str]:
    xrefs: list[str] = []
    after = None
    while True:
        page = client.get("trees", tree, "records", type=record_type, after=after, limit=PAGE_SIZE)
        xrefs.extend(item["xref"] for item in page.get("records", []))
        if len(xrefs) > MAX_RECORDS:
            raise SnapshotTooLarge(f"The tree has more than {MAX_RECORDS} {record_type} records.")
        after = page.get("next_after")
        if not after:
            return xrefs


def _pick(record: dict, fields: tuple[str, ...]) -> dict:
    return {field: record.get(field) for field in fields}


def build_snapshot(client: WebtreesClient, tree: str) -> dict:
    info = client.get("trees", tree)
    lists = {t: _list_xrefs(client, tree, t) for t in RECORD_TYPES}

    def fetch(job: tuple[str, str]) -> tuple[str, dict | None]:
        record_type, xref = job
        try:
            return record_type, client.get("trees", tree, RECORD_TYPES[record_type], xref)
        except WebtreesError as exc:
            if exc.status == 404:  # hidden from the API user by webtrees privacy rules
                return record_type, None
            raise

    jobs = [(t, x) for t, xrefs in lists.items() for x in xrefs]
    with ThreadPoolExecutor(max_workers=WORKERS) as pool:
        results = list(pool.map(fetch, jobs))

    fields = {"INDI": _INDIVIDUAL_FIELDS, "FAM": _FAMILY_FIELDS, "SOUR": _SOURCE_FIELDS}
    grouped: dict[str, list[dict]] = {t: [] for t in RECORD_TYPES}
    for record_type, record in results:
        if record is None:
            continue
        grouped[record_type].append(_pick(record, fields[record_type]))

    return {
        "tree": info.get("name", tree),
        "title": info.get("title"),
        "counts": info.get("counts"),
        "latest_change": info.get("latest_change"),
        "generated_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "individuals": grouped["INDI"],
        "families": grouped["FAM"],
        "sources": grouped["SOUR"],
    }


class SnapshotCache:
    """Keeps each tree's snapshot for CACHE_SECONDS. One build runs at a time per tree."""

    def __init__(self, seconds: float = CACHE_SECONDS, clock=time.monotonic):
        self.seconds = seconds
        self.clock = clock
        self._entries: dict[str, tuple[float, dict]] = {}
        self._locks: dict[str, threading.Lock] = {}
        self._guard = threading.Lock()

    def forget(self, tree: str) -> None:
        with self._guard:
            self._entries.pop(tree, None)

    def get(self, client: WebtreesClient, tree: str, refresh: bool = False) -> dict:
        with self._guard:
            lock = self._locks.setdefault(tree, threading.Lock())
        with lock:
            entry = self._entries.get(tree)
            if entry and not refresh and self.clock() - entry[0] < self.seconds:
                return entry[1]
            snapshot = build_snapshot(client, tree)
            self._entries[tree] = (self.clock(), snapshot)
            return snapshot
