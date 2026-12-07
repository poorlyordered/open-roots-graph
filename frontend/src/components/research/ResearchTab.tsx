"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Button, Chip, Panel, SectionTitle } from "@/components/ui"
import { Leads } from "./Leads"
import { ProposalActions } from "./ProposalActions"
import {
  addNote, CONFIDENCE_LABELS, FIELD_LABELS, GOALS, loadModels, loadPreview, loadWorkspace, proposalState, startRun, verifySource,
  type Goal, type ModelCatalog, type Preview, type Proposal, type ResearchSource, type Run, type Workspace,
} from "@/lib/research"

const input = "rounded-md border border-control bg-panel px-2 py-1.5 text-[13px]"
const SOURCE_TYPE: Record<string, string> = { original: "Original", derivative: "Derivative", authored: "Authored", "[cannot fill]": "Type unclear" }
const INFO_TYPE: Record<string, string> = { primary: "Primary info", secondary: "Secondary info", indeterminate: "Info indeterminate", "[cannot fill]": "Info unclear" }
const EVIDENCE: Record<string, string> = { direct: "Direct", indirect: "Indirect", negative: "Negative", not_applicable: "", "[cannot fill]": "Unclear" }
const KIND: Record<string, string> = { observation: "Observation", hypothesis: "Hypothesis", conflict: "Conflict", next_step: "Next step" }
const OUTCOME: Record<string, { label: string; tone: "ok" | "plain" | "open" }> = {
  found: { label: "Found", tone: "ok" }, nothing_found: { label: "Nothing found", tone: "plain" }, not_accessible: { label: "Not accessible", tone: "open" },
}
const RUN_STATE: Record<string, "ok" | "open" | "bad" | "info"> = { completed: "ok", running: "info", queued: "info", failed: "bad" }

export function ResearchTab({ xref, onChanged }: { xref: string; onChanged: () => void }) {
  const [ws, setWs] = useState<Workspace | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)

  const refresh = useCallback(() => loadWorkspace(xref).then((w) => { setWs(w); setError(null) }).catch((e: Error) => setError(e.message)), [xref])
  useEffect(() => { void refresh() }, [refresh])
  const running = ws?.runs.some((r) => r.status === "queued" || r.status === "running") ?? false
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => { void refresh() }, 3000)
    return () => clearInterval(timer)
  }, [running, refresh])

  if (error && !ws) return <Panel tone="warn" className="p-4 text-[13px]"><strong className="text-warn-ink">Research could not be loaded.</strong> {error}</Panel>
  if (!ws) return <p className="text-muted" role="status">Loading research…</p>

  const run = ws.runs.find((r) => r.id === selected) ?? ws.runs[0]
  const changed = () => { void refresh(); onChanged() }
  return (
    <>
      {message && <p role="status" className="m-0 rounded-md bg-info-bg px-3 py-2 text-[13px] text-info-ink">{message}</p>}
      <Proposals ws={ws} xref={xref} onChange={changed} onMessage={setMessage} />
      <Leads ws={ws} xref={xref} onChange={() => void refresh()} />
      <StartRun ws={ws} xref={xref} running={running} onStarted={(r) => { setSelected(r.id); void refresh() }} />
      {ws.runs.length > 0 && run && (
        <>
          <RunPicker runs={ws.runs} current={run.id} onPick={setSelected} />
          <RunView run={run} ws={ws} />
        </>
      )}
      <SourceRegister ws={ws} xref={xref} onChange={() => void refresh()} />
      <Notebook ws={ws} xref={xref} onChange={() => void refresh()} />
      <p className="m-0 text-xs text-muted">{ws.method.attribution} AI can be wrong: check every record before relying on it.</p>
    </>
  )
}

function Proposals({ ws, xref, onChange, onMessage }: { ws: Workspace; xref: string; onChange: () => void; onMessage: (m: string) => void }) {
  if (!ws.proposals.length) return null
  const sourceTitle = (id: string) => ws.sources.find((s) => s.id === id)
  return (
    <Panel className="p-4">
      <SectionTitle>Proposed changes</SectionTitle>
      <p className="mb-2 mt-0 text-xs text-muted">Check each cited record in the source register below before sending. Sent changes wait in webtrees until you accept them there.</p>
      <ul className="m-0 list-none p-0">
        {ws.proposals.map((p) => {
          const state = proposalState(p)
          return (
            <li key={p.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-line-soft py-3 first:border-0">
              <div className="min-w-0 flex-[1_1_380px] text-[13px]">
                <div className="flex flex-wrap items-baseline gap-2">
                  <ProposalValue p={p} />
                  {CONFIDENCE_LABELS[p.confidence] && <Chip tone={p.confidence === "proved" ? "ok" : "info"}>{CONFIDENCE_LABELS[p.confidence]}</Chip>}
                  <Chip tone={state.tone}>{state.label}</Chip>
                </div>
                <div className="mt-1 text-ink-2">{p.rationale}</div>
                <div className="mt-1 text-xs text-muted">Cites: {p.source_ids.map((id) => {
                  const s = sourceTitle(id)
                  return <a key={id} href={`#source-${id}`} className="mr-2">{s?.title ?? "a source"}{s?.status === "verified_record" ? " ✓" : " (not checked)"}</a>
                })}</div>
                {p.reject_reason && <div className="mt-1 text-xs text-muted">Rejected because: {p.reject_reason}</div>}
              </div>
              <ProposalActions xref={xref} name={ws.person.name} proposal={p} sources={ws.sources} hasPending={ws.person.has_pending} onChange={onChange} onMessage={onMessage} />
            </li>
          )
        })}
      </ul>
    </Panel>
  )
}

/** A change shows old → new; a citation shows the value it supports. */
export function ProposalValue({ p }: { p: Proposal }) {
  const label = FIELD_LABELS[p.field] ?? p.field
  if (p.action === "cite") return <><span className="font-semibold">Add citation · {label}</span><span className="font-mono font-semibold">{p.after}</span></>
  return <><span className="font-semibold">{label}</span><span className="font-mono text-xs text-muted line-through">{p.before || "(empty)"}</span><span>→</span><span className="font-mono font-semibold">{p.after}</span></>
}

function StartRun({ ws, xref, running, onStarted }: { ws: Workspace; xref: string; running: boolean; onStarted: (r: Run) => void }) {
  const [open, setOpen] = useState(ws.runs.length === 0)
  const [goal, setGoal] = useState<Goal>("investigate")
  const [web, setWeb] = useState(true)
  const [catalog, setCatalog] = useState<ModelCatalog | null>(null)
  const [model, setModel] = useState("")
  const [effort, setEffort] = useState("")
  const [preview, setPreview] = useState<Preview | null>(null)
  const [deceased, setDeceased] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    loadModels().then((c) => { setCatalog(c); setModel(c.preferences.model); setEffort(c.preferences.reasoning_effort) }).catch((e: Error) => setError(e.message))
  }, [open])
  // The context changes when, say, a found record is saved: preview it again, and ask
  // again before sending it.
  const contextVersion = ws.person.context_version
  useEffect(() => {
    if (!open) return
    setSharing(false)
    loadPreview(xref).then(setPreview).catch((e: Error) => setError(e.message))
  }, [open, xref, contextVersion])
  const efforts = catalog?.models.find((m) => m.id === model)?.efforts ?? []
  const found = ws.sources.some((s) => s.origin === "lead_result")
  const limits = catalog?.limits
  const blocked = !ws.method.available ? ws.method.error : !ws.codex.available ? "Codex is not signed in with ChatGPT on the API host, or its isolation tool is missing." : running ? "A research run is already going. Wait for it to finish." : null

  const start = async () => {
    if (!preview) return
    setBusy(true); setError(null)
    try {
      const run = await startRun(xref, { goal, web_search: web, model, reasoning_effort: effort, expected_context_version: preview.context_version })
      setDeceased(false); setSharing(false); setOpen(false)
      onStarted(run)
    } catch (e) {
      setError((e as Error).message)
      loadPreview(xref).then(setPreview).catch(() => undefined)
    } finally { setBusy(false) }
  }

  if (!open) return <div><Button onClick={() => setOpen(true)} disabled={running}>{running ? "Research running…" : "Start new research"}</Button></div>
  return (
    <Panel className="p-4 text-[13px]">
      <SectionTitle>Start research</SectionTitle>
      {blocked && <p role="alert" className="mb-3 mt-0 rounded-md bg-open-bg px-3 py-2 text-[#5C3A0A]">{blocked}</p>}
      <fieldset className="m-0 grid gap-1.5 border-0 p-0">
        <legend className="mb-1 text-xs font-semibold text-muted">Goal</legend>
        {GOALS.map((g) => (
          <label key={g.id} className={`flex items-start gap-2 ${g.id === "evaluate" && !found ? "opacity-50" : ""}`}>
            <input type="radio" name="goal" checked={goal === g.id} disabled={g.id === "evaluate" && !found} onChange={() => setGoal(g.id)} className="mt-0.5" />
            <span><span className="font-semibold">{g.label}</span> <span className="text-muted">{g.detail}{g.id === "evaluate" && !found && " Needs a record found from a lead first."}</span></span></label>
        ))}
      </fieldset>
      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="flex items-center gap-2"><input type="checkbox" checked={web} onChange={(e) => setWeb(e.target.checked)} /> Search the web</label>
        <label className="grid gap-1"><span className="text-xs text-muted">Model</span>
          <select value={model} onChange={(e) => { setModel(e.target.value); setEffort(catalog?.models.find((m) => m.id === e.target.value)?.default_effort ?? "") }} className={input}>
            {catalog?.models.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select></label>
        <label className="grid gap-1"><span className="text-xs text-muted">Reasoning effort</span>
          <select value={effort} onChange={(e) => setEffort(e.target.value)} className={input}>
            {efforts.map((e) => <option key={e.value} value={e.value}>{e.value}</option>)}
          </select></label>
      </div>
      <p className="mb-0 mt-2 text-xs text-muted">
        {limits && efforts.some((e) => e.value === effort) ? `At ${effort} effort a run may take up to ${limits.minutes[effort]} minutes and ${limits.searches[effort]} web searches; it is stopped a few searches past that. ${limits.runs_per_day} runs a day. ` : ""}
        High effort also sends GRA’s full reference.</p>
      <details className="mt-3">
        <summary className="cursor-pointer font-semibold">What will be sent to Codex</summary>
        <p className="my-1 text-xs text-muted">The research method, then this person’s webtrees record as the API user sees it (no notes or media), deceased parents, siblings and spouses (anyone without a recorded death is left out), the records you found from leads, and the research-graph claims. It goes to OpenAI; web searches go to search providers.</p>
        <pre className="m-0 max-h-64 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-plain-bg p-2 font-mono text-xs">{preview ? JSON.stringify(preview.context, null, 2) : "Loading…"}</pre>
      </details>
      <div className="mt-3 grid gap-1.5">
        <label className="flex items-start gap-2"><input type="checkbox" checked={deceased} onChange={(e) => setDeceased(e.target.checked)} className="mt-0.5" />
          <span>I confirm {ws.person.name} has died.{!ws.person.recorded_death && <span className="text-warn-ink"> webtrees has no death recorded for them.</span>} <span className="text-muted">(Recorded on the run.)</span></span></label>
        <label className="flex items-start gap-2"><input type="checkbox" checked={sharing} onChange={(e) => setSharing(e.target.checked)} className="mt-0.5" />
          <span>The context above may be sent to Codex for this run.</span></label>
      </div>
      {error && <p role="alert" className="mb-0 mt-3 rounded-md bg-bad-bg px-3 py-2 text-bad-ink">{error}</p>}
      <div className="mt-3 flex gap-2">
        <Button primary disabled={busy || !!blocked || !preview || !deceased || !sharing || !model} onClick={start}>{busy ? "Starting…" : "Start research"}</Button>
        {ws.runs.length > 0 && <Button onClick={() => setOpen(false)}>Cancel</Button>}
      </div>
    </Panel>
  )
}

function RunPicker({ runs, current, onPick }: { runs: Run[]; current: string; onPick: (id: string) => void }) {
  if (runs.length < 2) return null
  return (
    <label className="flex items-center gap-2 text-[13px]"><span className="text-muted">Run</span>
      <select value={current} onChange={(e) => onPick(e.target.value)} className={input}>
        {runs.map((r) => <option key={r.id} value={r.id}>{new Date(r.created_at).toLocaleString()} · {GOALS.find((g) => g.id === r.goal)?.label ?? r.goal} · {r.status}</option>)}
      </select>
    </label>
  )
}

function RunView({ run, ws }: { run: Run; ws: Workspace }) {
  // Stored newest first: show them in the order the run gave them.
  const findings = useMemo(() => ws.findings.filter((f) => f.run_id === run.id).reverse(), [ws.findings, run.id])
  const source = (id: string | null) => ws.sources.find((s) => s.id === id)
  const legacy = (run.schema_version ?? 1) < 2
  return (
    <Panel className="p-4 text-[13px]">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <SectionTitle>{GOALS.find((g) => g.id === run.goal)?.label ?? run.goal}</SectionTitle>
        <div className="flex flex-wrap gap-2 text-xs text-muted">
          <Chip tone={RUN_STATE[run.status] ?? "plain"}>{run.status === "running" || run.status === "queued" ? "Researching…" : run.status}</Chip>
          <span>{new Date(run.created_at).toLocaleString()}</span>
          {run.model && <span>{run.model} · {run.reasoning_effort}</span>}
          {run.method_version ? <span>GRA {run.method_version}</span> : legacy && <span>Older run, before GRA</span>}
          {run.web_search && <span>web search</span>}
          {run.usage && <span>{Math.round(run.usage.duration_seconds / 60 * 10) / 10} min · {run.usage.web_searches} of {run.usage.search_budget} searches</span>}
          {!!run.leads_added && <span>{run.leads_added} new lead{run.leads_added === 1 ? "" : "s"}</span>}
        </div>
      </div>
      {run.error && <p role="alert" className="m-0 rounded-md bg-bad-bg px-3 py-2 text-bad-ink">{run.error}</p>}
      {run.summary && <p className="mb-3 mt-0 whitespace-pre-line leading-relaxed">{run.summary}</p>}

      {run.plan && (
        <div className="mb-3">
          <h3 className="m-0 mb-1 text-[13px] font-semibold">Start here</h3>
          <p className="mb-1.5 mt-0 text-ink-2">{run.plan.objective}</p>
          <ol className="m-0 grid gap-1.5 pl-5">
            {run.plan.start_here.map((a, n) => (
              <li key={n}><span className="font-semibold">{a.action}</span> <span className="text-muted">· {a.where}</span>{" "}
                <Chip tone={a.cost === "free" ? "ok" : "plain"}>{a.cost}</Chip> <Chip tone="plain">{a.channel.replace("_", " ")}</Chip>
                <div className="text-xs text-ink-2">{a.why}</div></li>
            ))}
          </ol>
          {(run.plan.sources_to_search.length > 0 || run.plan.fan_cluster.length > 0) && (
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              {run.plan.sources_to_search.length > 0 && <div><div className="text-xs font-semibold text-muted">Sources to search</div><ul className="m-0 pl-4">{run.plan.sources_to_search.map((s, n) => <li key={n}>{s}</li>)}</ul></div>}
              {run.plan.fan_cluster.length > 0 && <div><div className="text-xs font-semibold text-muted">Family, associates and neighbours</div><ul className="m-0 pl-4">{run.plan.fan_cluster.map((s, n) => <li key={n}>{s}</li>)}</ul></div>}
            </div>
          )}
        </div>
      )}

      {findings.length > 0 && (
        <div className="mb-3 overflow-x-auto">
          <h3 className="m-0 mb-1 text-[13px] font-semibold">Evidence</h3>
          <table className="w-full min-w-[640px] border-collapse">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1.5 pr-3 font-semibold">Kind</th><th className="py-1.5 pr-3 font-semibold">Finding</th><th className="py-1.5 pr-3 font-semibold">Evidence</th><th className="py-1.5 font-semibold">Proof</th></tr></thead>
            <tbody>
              {findings.map((f) => (
                <tr key={f.id} className="border-t border-line-soft align-top">
                  <td className="py-2 pr-3 text-xs">{KIND[f.kind] ?? f.kind}</td>
                  <td className="py-2 pr-3">{f.text}{f.source_ids.length > 0 && <div className="mt-0.5 text-xs">{f.source_ids.map((id) => <a key={id} href={`#source-${id}`} className="mr-2">{source(id)?.title ?? "source"}</a>)}</div>}</td>
                  <td className="py-2 pr-3 text-xs">{f.evidence_type ? EVIDENCE[f.evidence_type] ?? f.evidence_type : ""}</td>
                  <td className="py-2 text-xs">{f.confidence ? CONFIDENCE_LABELS[f.confidence] ?? f.confidence : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {!!run.conflicts?.length && (
        <div className="mb-3">
          <h3 className="m-0 mb-1 text-[13px] font-semibold">Conflicts</h3>
          {run.conflicts.map((c, n) => (
            <div key={n} className="mb-2 rounded-md border border-line p-2.5">
              <div className="flex flex-wrap items-baseline gap-2"><span className="font-semibold">{c.question}</span><Chip tone={c.status === "resolved" ? "ok" : "open"}>{c.status}</Chip></div>
              <ul className="my-1 pl-4">{c.evidence.map((e, m) => <li key={m}>{e.statement} <span className="text-xs text-muted">— {source(e.source_id)?.title ?? "no source"}; {e.assessment}</span></li>)}</ul>
              <div className="text-ink-2">{c.resolution}</div>
            </div>
          ))}
        </div>
      )}

      {!!run.searches?.length && (
        <details className="mb-1">
          <summary className="cursor-pointer font-semibold">Searches made ({run.searches.length})</summary>
          <ul className="m-0 mt-1 list-none p-0">
            {run.searches.map((s, n) => (
              <li key={n} className="flex flex-wrap items-baseline gap-2 border-t border-line-soft py-1.5 first:border-0">
                <Chip tone={OUTCOME[s.outcome]?.tone ?? "plain"}>{OUTCOME[s.outcome]?.label ?? s.outcome}</Chip><span>{s.what}</span><span className="text-xs text-muted">{s.where}{s.note && ` · ${s.note}`}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {!!run.dropped_proposals?.length && <p className="mb-0 mt-2 text-xs text-muted">Left out {run.dropped_proposals.length} proposed value(s) webtrees could not store: {run.dropped_proposals.map((d) => `${FIELD_LABELS[d.field] ?? d.field} “${d.value}” (${d.reason})`).join("; ")}</p>}
    </Panel>
  )
}

function SourceRegister({ ws, xref, onChange }: { ws: Workspace; xref: string; onChange: () => void }) {
  const [checking, setChecking] = useState<string | null>(null)
  if (!ws.sources.length) return null
  return (
    <Panel className="p-4 text-[13px]">
      <SectionTitle>Source register</SectionTitle>
      <p className="mb-2 mt-0 text-xs text-muted">Every source starts as an unchecked lead. Open the record, confirm it is about {ws.person.name}, and give its exact place in the record. A search hit or a matching name is not proof.</p>
      <ul className="m-0 list-none p-0">
        {ws.sources.map((s) => (
          <li key={s.id} id={`source-${s.id}`} className="border-t border-line-soft py-2.5 first:border-0">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              {s.url ? <a href={s.url} target="_blank" rel="noopener noreferrer nofollow" className="font-semibold">{s.title}</a> : <span className="font-semibold">{s.title}</span>}
              <span className="flex flex-wrap gap-1.5">
                {s.origin === "lead_result" && <Chip tone="info">You found</Chip>}
                {s.source_type && <Chip tone="plain">{SOURCE_TYPE[s.source_type] ?? s.source_type}</Chip>}
                {s.information_type && <Chip tone="plain">{INFO_TYPE[s.information_type] ?? s.information_type}</Chip>}
                <Chip tone={s.status === "verified_record" ? "ok" : "open"}>{s.status === "verified_record" ? "Checked" : "Not checked"}</Chip>
              </span>
            </div>
            <div className="mt-0.5 text-xs text-muted">{[s.repository, s.record_locator, s.informant && `informant: ${s.informant}`].filter(Boolean).join(" · ")}</div>
            <div className="mt-0.5 text-ink-2">{s.relevance}</div>
            {s.transcription && <details className="mt-0.5"><summary className="cursor-pointer text-xs">Transcription</summary><div className="whitespace-pre-wrap font-mono text-xs">{s.transcription}</div></details>}
            {s.review_note && <div className="mt-0.5 text-xs text-ok-ink">Checked: {s.review_note}</div>}
            {s.status !== "verified_record" && s.status !== "user_added_lead" && (checking === s.id
              ? <VerifyForm source={s} xref={xref} onDone={() => { setChecking(null); onChange() }} onCancel={() => setChecking(null)} />
              : <button type="button" onClick={() => setChecking(s.id)} className="mt-1.5 rounded-md border border-control bg-panel px-2.5 py-1 text-xs">I checked the original record</button>)}
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function VerifyForm({ source, xref, onDone, onCancel }: { source: ResearchSource; xref: string; onDone: () => void; onCancel: () => void }) {
  const [locator, setLocator] = useState(source.record_locator.slice(0, 248))
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const save = async () => {
    setBusy(true); setError(null)
    try { await verifySource(xref, source.id, locator.trim(), note.trim()); onDone() } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }
  return (
    <div className="mt-2 grid gap-2 rounded-md border border-line p-3">
      <label className="grid gap-1"><span className="text-xs font-semibold text-muted">Exact place in the record (becomes the webtrees citation’s page)</span>
        <input value={locator} maxLength={248} onChange={(e) => setLocator(e.target.value)} className={input} placeholder="Image 14, line 30" /></label>
      <label className="grid gap-1"><span className="text-xs font-semibold text-muted">Why this is the same person</span>
        <textarea value={note} maxLength={1500} onChange={(e) => setNote(e.target.value)} rows={2} className={input} placeholder="Same parents and household as the 1860 census…" /></label>
      {error && <p role="alert" className="m-0 rounded-md bg-bad-bg px-3 py-2 text-bad-ink">{error}</p>}
      <div className="flex gap-2">
        <button type="button" disabled={busy || !locator.trim() || note.trim().length < 8} onClick={save} className="rounded-md border border-accent bg-accent px-2.5 py-1 text-xs text-white disabled:opacity-50">Mark checked</button>
        <button type="button" onClick={onCancel} className="rounded-md border border-control bg-panel px-2.5 py-1 text-xs">Cancel</button>
      </div>
    </div>
  )
}

function Notebook({ ws, xref, onChange }: { ws: Workspace; xref: string; onChange: () => void }) {
  const [text, setText] = useState("")
  const [busy, setBusy] = useState(false)
  const save = async () => {
    setBusy(true)
    try { await addNote(xref, text.trim()); setText(""); onChange() } finally { setBusy(false) }
  }
  return (
    <Panel className="p-4 text-[13px]">
      <SectionTitle>Research notebook</SectionTitle>
      <p className="mb-2 mt-0 text-xs text-muted">Your own notes. They stay in the app and are never sent to Codex. Notes in webtrees are on the <Link href={`/people/${xref}?tab=notes`}>Notes and record</Link> tab.</p>
      {ws.notes.map((n) => <p key={n.id} className="mb-2 mt-0 whitespace-pre-line border-t border-line-soft pt-2 first-of-type:border-0 first-of-type:pt-0">{n.text} <span className="text-xs text-muted">{new Date(n.created_at).toLocaleDateString()}</span></p>)}
      <div className="flex gap-2">
        <textarea value={text} maxLength={4000} onChange={(e) => setText(e.target.value)} rows={2} className={`${input} flex-1`} placeholder="Add a note" />
        <Button disabled={busy || !text.trim()} onClick={save}>Add</Button>
      </div>
    </Panel>
  )
}
