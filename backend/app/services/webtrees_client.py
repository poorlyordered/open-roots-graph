"""Client for the Open Roots API module running inside webtrees.

Reads return accepted data. The writes are reviewed names and researched birth and
death facts (with their Sources), which the module stores as webtrees pending
changes for a moderator to accept.
"""
from urllib.parse import quote

import httpx

API_PREFIX = "/api/openroots/v1"
USER_AGENT = "OpenRootsGraph/0.1"
# Module errors that describe the caller's request (or a stale record), not our set-up.
PASSED_ON = {400, 403, 404, 409, 413, 422}


class WebtreesError(Exception):
    """webtrees could not answer. status is the HTTP status to report to our caller."""

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = status
        self.message = message


class WebtreesClient:
    """Calls the module with index.php?route=..., which works with or without pretty URLs."""

    def __init__(self, base_url: str, token: str, transport: httpx.BaseTransport | None = None,
                 timeout: float = 15.0):
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.transport = transport
        self.timeout = timeout

    @property
    def configured(self) -> bool:
        return bool(self.base_url and self.token)

    def get(self, *segments: str, **params) -> dict:
        return self.request("GET", *segments, **params)

    def put(self, *segments: str, body: dict) -> dict:
        return self.request("PUT", *segments, body=body)

    def delete(self, *segments: str) -> dict:
        return self.request("DELETE", *segments)

    def request(self, method: str, *segments: str, body: dict | None = None, **params) -> dict:
        if not self.configured:
            raise WebtreesError(503, "webtrees is not configured.")
        route = API_PREFIX + "".join("/" + quote(s, safe="") for s in segments)
        query = {"route": route, **{k: v for k, v in params.items() if v is not None}}
        headers = {
            "Authorization": f"Bearer {self.token}",
            "User-Agent": USER_AGENT,
            "Accept": "application/json",
        }
        try:
            with httpx.Client(transport=self.transport, timeout=self.timeout,
                              follow_redirects=False) as http:
                response = http.request(method, f"{self.base_url}/index.php", params=query, headers=headers,
                                        json=body)
        except httpx.HTTPError as exc:
            raise WebtreesError(502, f"webtrees is unreachable ({type(exc).__name__}).") from exc
        try:
            body = response.json()
        except ValueError:
            body = None
        if not isinstance(body, dict):
            raise WebtreesError(502, f"webtrees returned an unexpected response (HTTP {response.status_code}).")
        if response.status_code != 200:
            message = (body.get("error") or {}).get("message") or "webtrees request failed."
            # Our token being refused is our configuration problem, not the caller's.
            status = response.status_code if response.status_code in PASSED_ON else 502
            raise WebtreesError(status, message)
        return body
