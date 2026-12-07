// Research runs (Codex, following the GRA method) on one person, keyed by webtrees xref.
// Results stay in the app until reviewed. Approving a proposal sends a webtrees pending
// change cited to a Source; nothing reaches the tree until it is accepted in webtrees.

export const FIELD_LABELS: Record<string, string> = {
  birth_date: "Birth date", birth_place: "Birth place", death_date: "Death date", death_place: "Death place",
}
export const GOALS = [
  { id: "investigate", label: "Investigate birth and death", detail: "Looks for records that settle the dates and places. The only goal that can propose changes, and only with web search on." },
  { id: "research_plan", label: "Write a research plan", detail: "A prioritized plan: where to look first, at what cost, and the family and neighbours worth tracing." },
  { id: "find_sources", label: "Find sources", detail: "Record collections and original records worth checking." },
] as const
export type Goal = (typeof GOALS)[number]["id"]

export type ResearchSource = {
  id: string; key?: string; title: string; url: string; repository: string; record_locator: string; relevance: string
  status: "unverified_lead" | "verified_record" | "user_added_lead" | string; created_at: string; review_note?: string; run_id?: string
  source_type?: string; information_type?: string; informant?: string
}
export type Finding = {
  id: string; run_id: string; kind: string; text: string; source_ids: string[]
  evidence_type?: string; confidence?: string
}
export type ProposalStatus = "pending" | "rejected" | "sent" | "accepted" | "rejected_in_webtrees" | "withdrawn" | "reverting" | "reverted" | "applied" | string
export type Proposal = {
  id: string; person_id: string; xref?: string; name?: string; run_id: string; field: string; before: string; after: string
  rationale: string; confidence: string; source_ids: string[]; status: ProposalStatus; created_at: string
  in_webtrees?: boolean; change_id?: number; change_ids?: number[]; revert_change_id?: number; reject_reason?: string
  webtrees_source?: { xref: string | null; title?: string; new: boolean; change_id?: number } | null
}
export type PlanAction = { action: string; where: string; cost: string; channel: string; why: string }
export type Run = {
  id: string; goal: Goal; status: "queued" | "running" | "completed" | "failed"; summary: string; error: string
  created_at: string; completed_at?: string; web_search: boolean; model?: string; requested_model?: string; reasoning_effort?: string
  schema_version?: number; method_version?: string
  plan?: { objective: string; start_here: PlanAction[]; sources_to_search: string[]; fan_cluster: string[] } | null
  conflicts?: { question: string; status: "resolved" | "deferred"; resolution: string; evidence: { source_key: string; source_id: string | null; statement: string; assessment: string }[] }[]
  searches?: { what: string; where: string; outcome: "found" | "nothing_found" | "not_accessible"; note: string }[]
  dropped_proposals?: { field: string; value: string; reason: string }[]
}
export type ResearchPerson = {
  xref: string; person_id: string; name: string; in_webtrees: boolean; in_graph: boolean; webtrees_version: string | null
  has_pending: boolean; recorded_death: boolean; context_version: string
  birth_date: string; birth_place: string; death_date: string; death_place: string
}
export type MethodStatus = { available: boolean; version?: string; attribution: string; error?: string }
export type Workspace = {
  person: ResearchPerson
  codex: { available: boolean; subscription_signed_in: boolean; isolation_available: boolean }
  method: MethodStatus
  runs: Run[]; sources: ResearchSource[]; findings: Finding[]; proposals: Proposal[]; notes: { id: string; text: string; created_at: string }[]
}
export type Preview = { person: ResearchPerson; context: unknown; context_version: string }
export type ModelCatalog = {
  models: { id: string; name: string; default_effort: string; efforts: { value: string; description: string }[] }[]
  preferences: { model: string; reasoning_effort: string }
}
export type FactPreview = {
  dry_run: boolean; status: "preview" | "pending"; change_id?: number; change_ids?: number[]
  old_facts?: string[]; new_facts?: string[]; note?: string
  source?: { xref: string | null; title?: string; new: boolean; gedcom?: string; change_id?: number }
  also_withdrawn?: number[]; proposal: Proposal
}

export async function researchApi<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/research${path}`, body === undefined ? { cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Research-Workspace": "research-v1" },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = data.detail
    throw new Error(typeof detail === "string" ? detail : Array.isArray(detail) ? "The request was refused: check the values entered." : `Research request failed (${response.status}).`)
  }
  return data as T
}

const person = (xref: string) => `/people/${encodeURIComponent(xref)}`
export const loadWorkspace = (xref: string) => researchApi<Workspace>(`${person(xref)}/workspace`)
export const loadPreview = (xref: string) => researchApi<Preview>(`${person(xref)}/preview`)
export const loadModels = () => researchApi<ModelCatalog>("/settings")
export const loadMethod = () => researchApi<MethodStatus>("/method")
export const loadProposals = (status: "pending" | "all" = "pending") => researchApi<{ data: Proposal[] }>(`/proposals?status=${status}`)

export const startRun = (xref: string, body: { goal: Goal; web_search: boolean; model: string; reasoning_effort: string; expected_context_version: string }) =>
  researchApi<Run>(`${person(xref)}/runs`, { ...body, confirmed_deceased: true, confirmed_sharing: true })
export const verifySource = (xref: string, id: string, record_locator: string, note: string) =>
  researchApi<ResearchSource>(`${person(xref)}/sources/${id}/verify`, { confirmed: true, record_locator, note })
export const approveProposal = (xref: string, id: string, body: { source_id?: string; source_xref?: string; review_note?: string; dry_run: boolean }) =>
  researchApi<FactPreview>(`${person(xref)}/proposals/${id}/approve`, { confirmed: true, ...body })
export const rejectProposal = (xref: string, id: string, reason: string) => researchApi<Proposal>(`${person(xref)}/proposals/${id}/reject`, { reason })
export const withdrawProposal = (xref: string, id: string) => researchApi<FactPreview>(`${person(xref)}/proposals/${id}/withdraw`, {})
export const revertProposal = (xref: string, id: string, dry_run: boolean) => researchApi<FactPreview>(`${person(xref)}/proposals/${id}/revert`, { dry_run })
export const addNote = (xref: string, text: string) => researchApi(`${person(xref)}/notes`, { text })

export function proposalState(p: Proposal): { label: string; tone: "ok" | "open" | "plain" | "bad" | "info" } {
  switch (p.status) {
    case "pending": return { label: "Waiting for review", tone: "open" }
    case "sent": return { label: `Pending in webtrees · change ${p.change_id}`, tone: "info" }
    case "accepted": return { label: "Accepted in webtrees", tone: "ok" }
    case "rejected_in_webtrees": return { label: "Rejected in webtrees", tone: "bad" }
    case "withdrawn": return { label: "Withdrawn", tone: "plain" }
    case "reverting": return { label: `Revert pending in webtrees · change ${p.revert_change_id}`, tone: "info" }
    case "reverted": return { label: "Reverted in webtrees", tone: "plain" }
    case "rejected": return { label: "Rejected", tone: "plain" }
    case "applied": return { label: "Applied to the graph (older version)", tone: "plain" }
    default: return { label: p.status, tone: "plain" }
  }
}

export const CONFIDENCE_LABELS: Record<string, string> = {
  proved: "Proved", probable: "Probable", possible: "Possible", not_proved: "Not proved", disproved: "Disproved", not_applicable: "",
  high: "High", medium: "Medium", low: "Low",
}
