// Sends reviewed names to webtrees. Every write becomes a webtrees pending change, so
// nothing reaches the tree until a moderator accepts it in webtrees' Pending changes page.

import type { ProposedName } from "./names"
import { TREE } from "./tree"

export type NameWriteResult = {
  dry_run: boolean
  status: "preview" | "pending"
  change_id?: number
  xref: string
  old_names: string[]
  new_names: string[]
  carried?: string[]
  dropped?: string[]
  note?: string
}
export type ChangeState = { change_id: number; xref: string; status: "pending" | "accepted" | "rejected"; by_api: boolean }

const base = `/api/webtrees/trees/${encodeURIComponent(TREE)}`

async function call<T>(path: string, body?: unknown): Promise<T> {
  const response = await fetch(base + path, body === undefined
    ? { cache: "no-store" }
    : { method: "POST", headers: { "Content-Type": "application/json", "X-Research-Workspace": "research-v1" }, body: JSON.stringify(body) })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    const detail = data.detail ?? data.error
    throw new Error(typeof detail === "string" ? detail : Array.isArray(detail) ? "webtrees refused a name part (no \"/\", \"@\" or line breaks)." : `webtrees request failed (${response.status}).`)
  }
  return data as T
}

export function writeNames(xref: string, body: { expected_version: string; names: ProposedName[]; original_text: string; review_note?: string; dry_run: boolean }) {
  const names = body.names.map((n) => ({ given: n.given, surname: n.surname, type: n.type, nick: n.nick ?? null }))
  return call<NameWriteResult>(`/individuals/${encodeURIComponent(xref)}/names`, { ...body, names, review_note: body.review_note ?? "" })
}

export const changeState = (id: number) => call<ChangeState>(`/changes/${id}`)
export const withdrawChange = (id: number) => call<ChangeState>(`/changes/${id}/withdraw`, {})
export const revertChange = (id: number, dry_run: boolean) => call<NameWriteResult>(`/changes/${id}/revert`, { dry_run })

// Changes sent from this browser, so the Review page can offer Undo after a reload.
const KEY = "openroots.nameWrites"
export type SentChange = { change_id: number; xref: string; kind: "names" | "revert" }

export function loadSent(): Record<string, SentChange> {
  try { return JSON.parse(localStorage.getItem(KEY) || "{}") } catch { return {} }
}
export function saveSent(sent: Record<string, SentChange>) {
  try { localStorage.setItem(KEY, JSON.stringify(sent)) } catch { /* private window: Undo lasts this visit only */ }
}
