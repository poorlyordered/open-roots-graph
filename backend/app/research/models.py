from typing import Literal
from urllib.parse import urlsplit
import ipaddress

from pydantic import BaseModel, ConfigDict, Field, field_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


class RunRequest(StrictModel):
    goal: Literal["resolve_birth", "research_plan", "find_sources"]
    web_search: bool = False
    model: str | None = Field(default=None, max_length=81)
    reasoning_effort: str | None = Field(default=None, max_length=12)


class SourceDraft(StrictModel):
    key: str = Field(min_length=1, max_length=80)
    title: str = Field(min_length=1, max_length=250)
    url: str = Field(max_length=2000)
    repository: str = Field(max_length=250)
    record_locator: str = Field(max_length=500)
    relevance: str = Field(min_length=1, max_length=1500)

    @field_validator("url")
    @classmethod
    def public_url(cls, value):
        if value == "synthetic://example/birth-ledger":
            return value
        url = urlsplit(value)
        host = url.hostname or ""
        if url.scheme != "https" or not host or url.username or url.password or url.port not in (None, 443):
            raise ValueError("Use a public HTTPS source URL")
        if host in {"localhost", "localhost.localdomain"} or "." not in host or host.endswith((".local", ".localhost", ".internal")):
            raise ValueError("Local addresses are not sources")
        try:
            address = ipaddress.ip_address(host)
        except ValueError:
            address = None
        if address is not None and not address.is_global:
            raise ValueError("Private addresses are not sources")
        if any(c.isspace() or ord(c) < 32 for c in value):
            raise ValueError("Invalid URL")
        return value


class FindingDraft(StrictModel):
    kind: Literal["observation", "hypothesis", "conflict", "next_step"]
    text: str = Field(min_length=1, max_length=3000)
    source_keys: list[str] = Field(max_length=10)


class ProposalDraft(StrictModel):
    field: Literal["birth_date", "birth_place", "death_date", "death_place"]
    value: str = Field(min_length=1, max_length=250)
    rationale: str = Field(min_length=1, max_length=2500)
    source_keys: list[str] = Field(min_length=1, max_length=10)
    confidence: Literal["low", "medium", "high"]


class ResearchResult(StrictModel):
    summary: str = Field(min_length=1, max_length=4000)
    sources: list[SourceDraft] = Field(max_length=15)
    findings: list[FindingDraft] = Field(min_length=1, max_length=20)
    proposals: list[ProposalDraft] = Field(max_length=8)


class ReviewRequest(StrictModel):
    expected_revision: int = Field(ge=0)
    confirmed: Literal[True]


class NoteRequest(StrictModel):
    text: str = Field(min_length=1, max_length=4000)


class SourceRequest(SourceDraft):
    pass


class RealRunRequest(StrictModel):
    goal: Literal["investigate", "research_plan", "find_sources"]
    web_search: bool = False
    model: str | None = Field(default=None, max_length=81)
    reasoning_effort: str | None = Field(default=None, max_length=12)
    confirmed_deceased: Literal[True]
    confirmed_sharing: Literal[True]
    expected_context_version: str = Field(min_length=64, max_length=64)
    expected_version: str = Field(min_length=64, max_length=64)


class RealReviewRequest(StrictModel):
    expected_version: str = Field(min_length=64, max_length=64)
    confirmed: Literal[True]


class SourceVerificationRequest(StrictModel):
    confirmed: Literal[True]
    record_locator: str = Field(min_length=1, max_length=500)
    note: str = Field(min_length=8, max_length=1500)


class ModelPreferenceRequest(StrictModel):
    model: str = Field(min_length=1, max_length=81)
    reasoning_effort: str = Field(min_length=1, max_length=12)
