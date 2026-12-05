export type ResearchSource = {
  id: string; key: string; title: string; url: string; repository: string;
  record_locator: string; relevance: string; status: string; created_at: string; review_note?: string;
}
export type Proposal = {
  id: string; field: string; before: string; after: string; rationale: string;
  confidence: string; source_ids: string[]; status: string; base_revision: number; base_version?: string;
}
export type ResearchWorkspace = {
  mode: string;
  person: { id: string; name: string; birth_date: string; birth_place: string; death_date: string; death_place: string; revision: number; version?: string; recorded_death?: boolean };
  codex: { available: boolean; subscription_signed_in: boolean; isolation_available: boolean };
  runs: { id: string; goal: string; status: string; summary: string; error: string; created_at: string; web_search: boolean; model?: string; requested_model?: string; reasoning_effort?: string }[];
  sources: ResearchSource[];
  findings: { id: string; run_id: string; kind: string; text: string; source_ids: string[] }[];
  proposals: Proposal[];
  notes: { id: string; text: string; created_at: string }[];
  history: { id: string; field: string; before: string; after: string; status: string; applied_revision: number; created_at: string; after_version?: string }[];
}

export async function researchApi<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(`/api/research${path}`, body === undefined ? { cache: "no-store" } : {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Research-Workspace": "research-v1" },
    body: JSON.stringify(body),
  });
  if (!response.ok) {
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === "string" ? error.detail : `Research request failed (${response.status}).`);
  }
  return response.json();
}


export type ResearchModelCatalog = {
  models: { id: string; name: string; default_effort: string; efforts: { value: string; description: string }[] }[];
  catalog_cached_at: string | null;
  preferences: { model: string; reasoning_effort: string };
}
export type ResearchPersonChoice = { id: string; name: string; birth_year?: number; death_year?: number; recorded_death: boolean }

export type ResearchFamilyGroup = { id: string; label: string; member_count: number; child_count: number; surnames: string[] }
