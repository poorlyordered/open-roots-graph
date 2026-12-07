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
  { id: "evaluate", label: "Evaluate found records", detail: "Judges the records you found from leads, and can propose a change or a citation they support." },
] as const
export type Goal = (typeof GOALS)[number]["id"]

export type ResearchSource = {
  id: string; key?: string; title: string; url: string; repository: string; record_locator: string; relevance: string
  status: "unverified_lead" | "verified_record" | "user_added_lead" | string; created_at: string; review_note?: string; run_id?: string
  source_type?: string; information_type?: string; informant?: string
  origin?: "lead_result"; transcription?: string; identity_match?: string; lead_id?: string
}
export type Finding = {
  id: string; run_id: string; kind: string; text: string; source_ids: string[]
  evidence_type?: string; confidence?: string
}
export type ProposalStatus = "pending" | "rejected" | "sent" | "accepted" | "rejected_in_webtrees" | "withdrawn" | "reverting" | "reverted" | "applied" | string
export type Proposal = {
  id: string; person_id: string; xref?: string; name?: string; run_id: string; action?: "change" | "cite"; field: string; before: string; after: string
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
  leads_added?: number; usage?: RunUsage; limits?: { seconds: number; budget: number; hard_stop: number }
}
export type RunUsage = {
  duration_seconds: number; web_searches: number; searches: number; page_opens: number; search_budget: number
  tokens: Record<string, number> | null
}
export type LeadAccess = "free" | "sign_in" | "paywall" | "written_request" | "in_person"
export type LeadStatus = "open" | "in_progress" | "found" | "nothing_found" | "not_accessible" | "dismissed"
export type Lead = {
  id: string; person_id: string; xref: string; name: string; run_id: string; status: LeadStatus; created_at: string
  subject: string; record_type: string; title: string; where: string; url: string; search_terms: string; locator_hint: string
  proves: string; access: LeadAccess; priority: "high" | "medium" | "low"
  result?: { searches: { what: string; where: string; outcome: string }[]; notes: string; source_id: string | null }
}
export type LeadRecord = {
  title: string; url: string; repository: string; record_locator: string; transcription: string
  source_type: string; information_type: string; informant: string; identity_match: string
}
export type LeadResult = {
  outcome: "found" | "nothing_found" | "not_accessible"; record: LeadRecord | null
  searches: { what: string; where: string; outcome: string }[]; notes: string
}
export type Limits = { minutes: Record<string, number>; searches: Record<string, number>; runs_per_day: number }
export type Usage = { day: string; runs: number; web_searches: number; seconds: number; limits: Limits }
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
  leads?: Lead[]
}
export type Preview = { person: ResearchPerson; context: unknown; context_version: string }
export type ModelCatalog = {
  models: { id: string; name: string; default_effort: string; efforts: { value: string; description: string }[] }[]
  preferences: { model: string; reasoning_effort: string }
  limits?: Limits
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
export const loadLeads = (status: "active" | "all" = "active") => researchApi<{ data: Lead[] }>(`/leads?status=${status}`)
export const loadUsage = () => researchApi<Usage>("/usage")
export const loadBrief = (xref: string, id: string) => researchApi<{ lead: Lead; brief: string }>(`${person(xref)}/leads/${id}/brief`)
export const setLeadStatus = (xref: string, id: string, status: "open" | "in_progress" | "dismissed") =>
  researchApi<Lead>(`${person(xref)}/leads/${id}/status`, { status })
export const saveLeadResult = (xref: string, id: string, result: LeadResult) =>
  researchApi<{ lead: Lead; source: ResearchSource | null }>(`${person(xref)}/leads/${id}/result`, result)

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

export const ACCESS_LABELS: Record<LeadAccess, string> = {
  free: "Free online", sign_in: "Needs a sign-in", paywall: "Subscription site", written_request: "Written request", in_person: "In person",
}
export const LEAD_STATUS: Record<LeadStatus, { label: string; tone: "ok" | "open" | "plain" | "bad" | "info" }> = {
  open: { label: "Open", tone: "open" }, in_progress: { label: "In progress", tone: "info" }, found: { label: "Found", tone: "ok" },
  nothing_found: { label: "Nothing found", tone: "plain" }, not_accessible: { label: "Not accessible", tone: "plain" },
  dismissed: { label: "Dismissed", tone: "plain" },
}

const OUTCOMES = new Set(["found", "nothing_found", "not_accessible"])
const RECORD_FIELDS = ["title", "url", "repository", "record_locator", "transcription", "source_type", "information_type", "informant", "identity_match"] as const

/** The JSON block an agent ended its answer with: the last fenced json block, or the whole text. */
export function parseLeadResult(text: string): LeadResult {
  const blocks = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1])
  const raw = blocks.length ? blocks[blocks.length - 1] : text
  let data: unknown
  try { data = JSON.parse(raw.trim()) } catch { throw new Error("No JSON block found. Paste the agent’s whole answer, or the JSON block at its end.") }
  if (!data || typeof data !== "object") throw new Error("The JSON block is not an object.")
  const d = data as Record<string, unknown>
  if (typeof d.outcome !== "string" || !OUTCOMES.has(d.outcome)) throw new Error("The outcome must be found, nothing_found or not_accessible.")
  let record: LeadRecord | null = null
  if (d.record && typeof d.record === "object") {
    const r = d.record as Record<string, unknown>
    record = Object.fromEntries(RECORD_FIELDS.map((k) => [k, typeof r[k] === "string" ? (r[k] as string).trim() : ""])) as LeadRecord
    record.source_type = record.source_type.toLowerCase(); record.information_type = record.information_type.toLowerCase()
  }
  if (d.outcome === "found" && !record) throw new Error("A found result needs its record.")
  const searches = Array.isArray(d.searches) ? d.searches.filter((x): x is Record<string, string> => !!x && typeof x === "object")
    .map((x) => ({ what: String(x.what ?? ""), where: String(x.where ?? ""), outcome: OUTCOMES.has(String(x.outcome)) ? String(x.outcome) : "nothing_found" }))
    .filter((x) => x.what && x.where).slice(0, 20) : []
  return { outcome: d.outcome as LeadResult["outcome"], record: d.outcome === "found" ? record : null, searches, notes: typeof d.notes === "string" ? d.notes.slice(0, 2000) : "" }
}
