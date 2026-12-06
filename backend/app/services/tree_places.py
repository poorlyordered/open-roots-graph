"""Map coordinates for the places in the webtrees tree.

Coordinates come from the geocoding cache. Places not in the cache are looked up
only when the user asks (POST .../geo/locate), one at a time in a background
thread, because each lookup calls OpenStreetMap Nominatim (1 request a second).
"""
from __future__ import annotations

import threading

from app.services.geocoding import GeocodingService


def tree_places(snapshot: dict) -> list[str]:
    places: set[str] = set()
    for record in [*snapshot.get("individuals", []), *snapshot.get("families", [])]:
        for fact in record.get("facts") or []:
            if fact.get("place"):
                places.add(fact["place"])
    return sorted(places)


class PlaceLocator:
    def __init__(self, cache_path: str, service_factory=GeocodingService):
        self.cache_path = cache_path
        self.service_factory = service_factory
        self._service: GeocodingService | None = None
        self._lock = threading.Lock()
        self._thread: threading.Thread | None = None

    @property
    def service(self) -> GeocodingService:
        if self._service is None:
            self._service = self.service_factory(self.cache_path)
        return self._service

    @property
    def locating(self) -> bool:
        return self._thread is not None and self._thread.is_alive()

    def status(self, places: list[str]) -> dict:
        with self._lock:
            cache = dict(self.service.cache)
        found = {p: cache[p] for p in places if p in cache}
        return {
            "places": found,
            "unlocated": [p for p in places if p not in cache],
            "locating": self.locating,
        }

    def locate(self, places: list[str]) -> dict:
        with self._lock:
            missing = [p for p in places if p not in self.service.cache]
            if missing and not self.locating:
                self._thread = threading.Thread(target=self._run, args=(missing,), daemon=True)
                self._thread.start()
        return self.status(places)

    def _run(self, missing: list[str]) -> None:
        # The worker has its own service, so status() never reads a dict that geocode() is changing.
        worker = self.service_factory(self.cache_path)
        for place in missing:
            worker.geocode(place)  # waits for Nominatim's rate limit
            with self._lock:
                self.service.cache[place] = worker.cache.get(place)
                self.service.save_cache()
