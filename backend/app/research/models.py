import ipaddress
from typing import Literal
from urllib.parse import urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator


class StrictModel(BaseModel):
    model_config = ConfigDict(extra="forbid")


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


# Schema version 2 follows GRA's three layers: a source is original, derivative or
# authored; its information is primary, secondary or indeterminate; evidence is
# direct, indirect or negative. Conclusions use the GPS proof levels. Every field is
# required (Codex output schemas are strict); "[cannot fill]" is GRA's visible
# placeholder for a classification the evidence cannot support.
# Version 3 adds leads (records for the user to follow up) and cite proposals.
SCHEMA_VERSION = 3
CANNOT_FILL = "[cannot fill]"


class EvidenceSource(SourceDraft):
    source_type: Literal["original", "derivative", "authored", "[cannot fill]"]
    information_type: Literal["primary", "secondary", "indeterminate", "[cannot fill]"]
    informant: str = Field(max_length=300)


class FindingDraft(StrictModel):
    kind: Literal["observation", "hypothesis", "conflict", "next_step"]
    text: str = Field(min_length=1, max_length=3000)
    source_keys: list[str] = Field(max_length=10)
    evidence_type: Literal["direct", "indirect", "negative", "not_applicable", "[cannot fill]"]
    confidence: Literal["proved", "probable", "possible", "not_proved", "disproved", "not_applicable"]


class ProposalDraft(StrictModel):
    # change: a new value. cite: the value webtrees already holds, now with a source.
    action: Literal["change", "cite"]
    field: Literal["birth_date", "birth_place", "death_date", "death_place"]
    value: str = Field(min_length=1, max_length=250)
    rationale: str = Field(min_length=1, max_length=2500)
    source_keys: list[str] = Field(min_length=1, max_length=10)
    # Only a proved or probable conclusion may become a decided fact.
    confidence: Literal["proved", "probable"]


class PlanAction(StrictModel):
    action: str = Field(min_length=1, max_length=500)
    where: str = Field(min_length=1, max_length=300)
    cost: Literal["free", "fee", "unknown"]
    channel: Literal["online", "in_person", "written_request"]
    why: str = Field(min_length=1, max_length=800)


class ResearchPlan(StrictModel):
    objective: str = Field(min_length=1, max_length=800)
    start_here: list[PlanAction] = Field(max_length=5)
    sources_to_search: list[str] = Field(max_length=15)
    fan_cluster: list[str] = Field(max_length=15)


class ConflictEvidence(StrictModel):
    source_key: str = Field(max_length=80)
    statement: str = Field(min_length=1, max_length=800)
    assessment: str = Field(min_length=1, max_length=800)


class ConflictDraft(StrictModel):
    question: str = Field(min_length=1, max_length=500)
    evidence: list[ConflictEvidence] = Field(min_length=1, max_length=8)
    status: Literal["resolved", "deferred"]
    resolution: str = Field(min_length=1, max_length=1500)


class SearchDraft(StrictModel):
    what: str = Field(min_length=1, max_length=500)
    where: str = Field(min_length=1, max_length=300)
    outcome: Literal["found", "nothing_found", "not_accessible"]
    note: str = Field(max_length=800)


ACCESS = Literal["free", "sign_in", "paywall", "written_request", "in_person"]


class LeadDraft(StrictModel):
    """A record the run located but could not open or read: work for the user."""
    subject: str = Field(min_length=1, max_length=200)
    record_type: str = Field(min_length=1, max_length=120)
    title: str = Field(min_length=1, max_length=250)
    where: str = Field(min_length=1, max_length=300)
    url: str = Field(max_length=2000)
    search_terms: str = Field(max_length=500)
    locator_hint: str = Field(max_length=300)
    proves: str = Field(min_length=1, max_length=800)
    access: ACCESS
    priority: Literal["high", "medium", "low"]

    @field_validator("url")
    @classmethod
    def optional_public_url(cls, value):
        return SourceDraft.public_url(value) if value else value


class ResearchResult(StrictModel):
    summary: str = Field(min_length=1, max_length=4000)
    sources: list[EvidenceSource] = Field(max_length=15)
    findings: list[FindingDraft] = Field(min_length=1, max_length=20)
    proposals: list[ProposalDraft] = Field(max_length=8)
    plan: ResearchPlan | None
    conflicts: list[ConflictDraft] = Field(max_length=6)
    searches: list[SearchDraft] = Field(max_length=30)
    leads: list[LeadDraft] = Field(max_length=8)


class NoteRequest(StrictModel):
    text: str = Field(min_length=1, max_length=4000)


class SourceRequest(SourceDraft):
    pass


class RunRequest(StrictModel):
    goal: Literal["investigate", "research_plan", "find_sources", "evaluate"]
    web_search: bool = False
    model: str | None = Field(default=None, max_length=81)
    reasoning_effort: str | None = Field(default=None, max_length=12)
    confirmed_deceased: Literal[True]
    confirmed_sharing: Literal[True]
    expected_context_version: str = Field(min_length=64, max_length=64)


_XREF = r"^[A-Za-z0-9:_.-]{1,20}$"
_TEXT = r"^[^@\x00-\x1f\x7f]*$"


class ApproveRequest(StrictModel):
    """Send a proposal to webtrees. dry_run (the default) only previews the change."""
    confirmed: Literal[True]
    # The checked source to cite (one of the proposal's); the first when left out.
    source_id: str | None = Field(default=None, max_length=80)
    # An existing webtrees Source to cite. Left out, webtrees gets a new pending Source.
    source_xref: str | None = Field(default=None, pattern=_XREF)
    review_note: str = Field(default="", max_length=500, pattern=_TEXT)
    dry_run: bool = True


class RejectRequest(StrictModel):
    reason: str = Field(default="", max_length=1000)


class RevertRequest(StrictModel):
    dry_run: bool = True


class SourceVerificationRequest(StrictModel):
    confirmed: Literal[True]
    # It becomes the webtrees citation's PAGE, which holds 248 characters.
    record_locator: str = Field(min_length=1, max_length=248)
    note: str = Field(min_length=8, max_length=1500)


class ModelPreferenceRequest(StrictModel):
    model: str = Field(min_length=1, max_length=81)
    reasoning_effort: str = Field(min_length=1, max_length=12)


class LimitsRequest(StrictModel):
    limits: dict


class LeadStatusRequest(StrictModel):
    status: Literal["open", "in_progress", "dismissed"]


class LeadSearch(StrictModel):
    what: str = Field(min_length=1, max_length=500)
    where: str = Field(min_length=1, max_length=300)
    outcome: Literal["found", "nothing_found", "not_accessible"]


class LeadRecord(StrictModel):
    title: str = Field(min_length=1, max_length=250)
    url: str = Field(max_length=2000)
    repository: str = Field(max_length=250)
    record_locator: str = Field(min_length=1, max_length=248)
    transcription: str = Field(min_length=1, max_length=4000)
    source_type: Literal["original", "derivative", "authored", "[cannot fill]"]
    information_type: Literal["primary", "secondary", "indeterminate", "[cannot fill]"]
    informant: str = Field(max_length=300)
    identity_match: str = Field(min_length=1, max_length=1500)

    @field_validator("url")
    @classmethod
    def optional_public_url(cls, value):
        return SourceDraft.public_url(value) if value else value


class LeadResult(StrictModel):
    """What the user, or the agent they handed the brief to, found. Pasted into the app."""
    outcome: Literal["found", "nothing_found", "not_accessible"]
    record: LeadRecord | None = None
    searches: list[LeadSearch] = Field(default_factory=list, max_length=20)
    notes: str = Field(default="", max_length=2000)

    @model_validator(mode="after")
    def record_when_found(self):
        if self.outcome == "found" and self.record is None:
            raise ValueError("A found result needs the record")
        return self
