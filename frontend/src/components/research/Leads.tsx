"use client"

import { useState } from "react"
import { Button, Chip, Panel, SectionTitle } from "@/components/ui"
import {
  ACCESS_LABELS, LEAD_STATUS, loadBrief, parseLeadResult, saveLeadResult, setLeadStatus,
  type Lead, type LeadRecord, type LeadResult, type Workspace,
} from "@/lib/research"

const input = "rounded-md border border-control bg-panel px-2 py-1.5 text-[13px]"
const ACTIVE = new Set(["open", "in_progress"])

/** A person's leads: records a run located but could not read, for you to follow up. */
export function Leads({ ws, xref, onChange }: { ws: Workspace; xref: string; onChange: () => void }) {
  const [showClosed, setShowClosed] = useState(false)
  const rank = { high: 0, medium: 1, low: 2 }
  const leads = [...(ws.leads ?? [])].sort((a, b) => rank[a.priority] - rank[b.priority] || a.created_at.localeCompare(b.created_at))
  if (!leads.length) return null
  const active = leads.filter((l) => ACTIVE.has(l.status))
  const closed = leads.filter((l) => !ACTIVE.has(l.status))
  return (
    <Panel className="p-4 text-[13px]">
      <SectionTitle>Leads to follow up</SectionTitle>
      <p className="mb-2 mt-0 text-xs text-muted">Records research located but could not read. Look one up yourself, or copy its brief into a new Codex task (desktop or CLI), where your record-site sign-ins work, and paste the answer back here.</p>
      {active.length ? <ul className="m-0 list-none p-0">{active.map((l) => <LeadItem key={l.id} lead={l} xref={xref} onChange={onChange} />)}</ul>
        : <p className="m-0 text-muted">No open leads.</p>}
      {closed.length > 0 && (
        <div className="mt-2">
          <button type="button" onClick={() => setShowClosed(!showClosed)} className="text-xs text-accent">{showClosed ? "Hide" : "Show"} {closed.length} closed</button>
          {showClosed && <ul className="m-0 mt-1 list-none p-0">{closed.map((l) => <LeadItem key={l.id} lead={l} xref={xref} onChange={onChange} />)}</ul>}
        </div>
      )}
    </Panel>
  )
}

export function LeadSummary({ lead }: { lead: Lead }) {
  const state = LEAD_STATUS[lead.status] ?? { label: lead.status, tone: "plain" as const }
  return (
    <>
      <div className="flex flex-wrap items-baseline gap-2">
        <span className="font-semibold">{lead.title}</span>
        <Chip tone={lead.priority === "high" ? "open" : "plain"}>{lead.priority} priority</Chip>
        <Chip tone={lead.access === "free" ? "ok" : "plain"}>{ACCESS_LABELS[lead.access] ?? lead.access}</Chip>
        <Chip tone={state.tone}>{state.label}</Chip>
      </div>
      <div className="mt-0.5 text-xs text-muted">{[lead.subject, lead.record_type, lead.where, lead.locator_hint].filter(Boolean).join(" · ")}</div>
      <div className="mt-0.5 text-ink-2">{lead.proves}</div>
      {lead.url && <a href={lead.url} target="_blank" rel="noopener noreferrer nofollow" className="mt-0.5 inline-block break-all text-xs">{lead.url}</a>}
      {lead.search_terms && <div className="mt-0.5 text-xs text-muted">Search for: {lead.search_terms}</div>}
    </>
  )
}

function LeadItem({ lead, xref, onChange }: { lead: Lead; xref: string; onChange: () => void }) {
  const [mode, setMode] = useState<"" | "brief" | "paste" | "manual">("")
  const [brief, setBrief] = useState("")
  const [copied, setCopied] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const active = ACTIVE.has(lead.status)

  const act = async (work: () => Promise<unknown>) => {
    setBusy(true); setError(null)
    try { await work(); onChange() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const copyBrief = async () => {
    setBusy(true); setError(null); setCopied(false)
    try {
      const text = (await loadBrief(xref, lead.id)).brief
      setBrief(text); setMode("brief")
      try { await navigator.clipboard.writeText(text); setCopied(true) } catch { /* Shown below to copy by hand. */ }
      if (lead.status === "open") { await setLeadStatus(xref, lead.id, "in_progress"); onChange() }
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  const save = (result: LeadResult) => act(async () => { await saveLeadResult(xref, lead.id, result); setMode("") })

  return (
    <li className="border-t border-line-soft py-2.5 first:border-0">
      <LeadSummary lead={lead} />
      {lead.result?.notes && <div className="mt-0.5 text-xs text-muted">Notes: {lead.result.notes}</div>}
      {lead.status === "found" && lead.result?.source_id && <a href={`#source-${lead.result.source_id}`} className="mt-0.5 inline-block text-xs">The record, in the source register</a>}
      {error && <p role="alert" className="mb-0 mt-2 rounded-md bg-bad-bg px-3 py-2 text-bad-ink">{error}</p>}
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {active && <>
          <SmallButton disabled={busy} onClick={copyBrief}>Copy brief for Codex</SmallButton>
          <SmallButton disabled={busy} onClick={() => setMode(mode === "paste" ? "" : "paste")}>Paste result</SmallButton>
          <SmallButton disabled={busy} onClick={() => setMode(mode === "manual" ? "" : "manual")}>Enter by hand</SmallButton>
          <SmallButton disabled={busy} onClick={() => save({ outcome: "nothing_found", record: null, searches: [], notes: "" })}>Nothing found</SmallButton>
          <SmallButton disabled={busy} onClick={() => act(() => setLeadStatus(xref, lead.id, "dismissed"))}>Dismiss</SmallButton>
        </>}
        {lead.status === "dismissed" && <SmallButton disabled={busy} onClick={() => act(() => setLeadStatus(xref, lead.id, "open"))}>Reopen</SmallButton>}
      </div>
      {mode === "brief" && (
        <div className="mt-2 grid gap-1.5">
          <p className="m-0 text-xs text-ok-ink">{copied ? "Copied. Start a new Codex task, desktop or CLI, and paste it in. When it answers, use Paste result." : "Copy this into a new Codex task, desktop or CLI. When it answers, use Paste result."}</p>
          <textarea readOnly value={brief} rows={8} className={`${input} font-mono text-xs`} onFocus={(e) => e.target.select()} />
        </div>
      )}
      {mode === "paste" && <PasteResult busy={busy} onSave={save} onCancel={() => setMode("")} />}
      {mode === "manual" && <ManualResult lead={lead} busy={busy} onSave={save} onCancel={() => setMode("")} />}
    </li>
  )
}

function SmallButton({ children, ...props }: React.ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type="button" {...props} className="rounded-md border border-control bg-panel px-2.5 py-1 text-xs disabled:opacity-50">{children}</button>
}

function PasteResult({ busy, onSave, onCancel }: { busy: boolean; onSave: (r: LeadResult) => void; onCancel: () => void }) {
  const [text, setText] = useState("")
  let parsed: LeadResult | null = null
  let problem: string | null = null
  if (text.trim()) {
    try { parsed = parseLeadResult(text) } catch (e) { problem = (e as Error).message }
  }
  return (
    <div className="mt-2 grid gap-2 rounded-md border border-line p-3">
      <label className="grid gap-1"><span className="text-xs font-semibold text-muted">The agent’s answer, or the JSON block at its end</span>
        <textarea value={text} onChange={(e) => setText(e.target.value)} rows={6} className={`${input} font-mono text-xs`} /></label>
      {problem && <p role="alert" className="m-0 text-xs text-bad-ink">{problem}</p>}
      {parsed && <ResultPreview result={parsed} />}
      <div className="flex gap-2">
        <Button primary disabled={busy || !parsed} onClick={() => parsed && onSave(parsed)}>Save result</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

function ResultPreview({ result }: { result: LeadResult }) {
  const r = result.record
  return (
    <div className="rounded-md bg-plain-bg p-2 text-xs">
      <div><strong>{LEAD_STATUS[result.outcome].label}</strong>{result.searches.length > 0 && ` · ${result.searches.length} search(es) recorded`}</div>
      {r && <>
        <div className="mt-1 font-semibold">{r.title}</div>
        <div className="text-muted">{[r.repository, r.record_locator, r.source_type, r.information_type, r.informant && `informant: ${r.informant}`].filter(Boolean).join(" · ")}</div>
        <div className="mt-1 whitespace-pre-wrap font-mono">{r.transcription}</div>
        <div className="mt-1 text-ink-2">Match: {r.identity_match}</div>
      </>}
      {result.notes && <div className="mt-1 text-muted">Notes: {result.notes}</div>}
    </div>
  )
}

const BLANK: LeadRecord = { title: "", url: "", repository: "", record_locator: "", transcription: "", source_type: "original",
  information_type: "indeterminate", informant: "unknown", identity_match: "" }

function ManualResult({ lead, busy, onSave, onCancel }: { lead: Lead; busy: boolean; onSave: (r: LeadResult) => void; onCancel: () => void }) {
  const [record, setRecord] = useState<LeadRecord>({ ...BLANK, title: lead.title, url: lead.url, repository: lead.where.slice(0, 250), record_locator: lead.locator_hint })
  const set = (key: keyof LeadRecord) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => setRecord({ ...record, [key]: e.target.value })
  const ready = record.title.trim() && record.record_locator.trim() && record.transcription.trim() && record.identity_match.trim()
  return (
    <div className="mt-2 grid gap-2 rounded-md border border-line p-3">
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="What the record is"><input value={record.title} maxLength={250} onChange={set("title")} className={input} /></Field>
        <Field label="Link (https://, or leave empty)"><input value={record.url} maxLength={2000} onChange={set("url")} className={input} /></Field>
        <Field label="Repository or publisher"><input value={record.repository} maxLength={250} onChange={set("repository")} className={input} /></Field>
        <Field label="Exact place in the record"><input value={record.record_locator} maxLength={248} onChange={set("record_locator")} className={input} placeholder="ED 12, sheet 3B, line 7" /></Field>
        <Field label="Source type"><select value={record.source_type} onChange={set("source_type")} className={input}>
          <option value="original">Original</option><option value="derivative">Derivative (copy, index, abstract)</option><option value="authored">Authored (compiled work)</option></select></Field>
        <Field label="Information"><select value={record.information_type} onChange={set("information_type")} className={input}>
          <option value="primary">Primary (a witness)</option><option value="secondary">Secondary</option><option value="indeterminate">Can’t tell</option></select></Field>
        <Field label="Informant"><input value={record.informant} maxLength={300} onChange={set("informant")} className={input} /></Field>
      </div>
      <Field label="Transcription, word for word"><textarea value={record.transcription} maxLength={4000} onChange={set("transcription")} rows={4} className={`${input} font-mono text-xs`} /></Field>
      <Field label="Why it is (or may be) this person"><textarea value={record.identity_match} maxLength={1500} onChange={set("identity_match")} rows={2} className={input} /></Field>
      <div className="flex gap-2">
        <Button primary disabled={busy || !ready} onClick={() => onSave({ outcome: "found", record: { ...record, url: record.url.trim() }, searches: [], notes: "" })}>Save record</Button>
        <Button onClick={onCancel}>Cancel</Button>
      </div>
    </div>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="grid gap-1"><span className="text-xs font-semibold text-muted">{label}</span>{children}</label>
}
