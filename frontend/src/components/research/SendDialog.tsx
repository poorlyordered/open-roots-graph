"use client"

// Sends a research proposal to webtrees: pick the record to cite and the webtrees Source
// (an existing one, or a new pending one), preview the change, then send it.

import { useEffect, useRef, useState } from "react"
import { approveProposal, FIELD_LABELS, revertProposal, type FactPreview, type Proposal, type ResearchSource } from "@/lib/research"
import { TREE } from "@/lib/tree"

type Mode = "send" | "revert"
type Found = { xref: string; title: string }

export function SendDialog({ xref, name, proposal, sources, mode, onDone, onClose }: {
  xref: string; name: string; proposal: Proposal; sources: ResearchSource[]; mode: Mode
  onDone: (message: string) => void; onClose: () => void
}) {
  const cited = proposal.source_ids.map((id) => sources.find((s) => s.id === id)).filter((s): s is ResearchSource => !!s)
  const [sourceId, setSourceId] = useState(cited[0]?.id ?? "")
  const [existing, setExisting] = useState<Found | null>(null)
  const [query, setQuery] = useState("")
  const [found, setFound] = useState<Found[] | null>(null)
  const [searchError, setSearchError] = useState<string | null>(null)
  const [note, setNote] = useState("")
  const [preview, setPreview] = useState<FactPreview | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const unchecked = cited.filter((s) => s.status !== "verified_record")

  useEffect(() => {
    const key = (e: KeyboardEvent) => { if (e.key === "Escape" && !busy) onClose() }
    window.addEventListener("keydown", key)
    return () => window.removeEventListener("keydown", key)
  }, [busy, onClose])

  // Any change to the choices makes the preview stale.
  useEffect(() => { setPreview(null) }, [sourceId, existing, note])

  useEffect(() => {
    if (mode !== "revert") return
    setBusy(true)
    revertProposal(xref, proposal.id, true).then(setPreview).catch((e: Error) => setError(e.message)).finally(() => setBusy(false))
  }, [mode, xref, proposal.id])

  useEffect(() => {
    if (query.trim().length < 2) { setFound(null); setSearchError(null); return }
    let live = true
    const timer = setTimeout(() => {
      fetch(`/api/webtrees/trees/${encodeURIComponent(TREE)}/sources?q=${encodeURIComponent(query.trim())}`, { cache: "no-store" })
        .then((r) => r.ok ? r.json() : Promise.reject(new Error(`Search failed (${r.status}).`)))
        .then((d: { results: Found[] }) => { if (live) { setFound(d.results); setSearchError(null) } })
        .catch((e: Error) => { if (live) { setFound(null); setSearchError(`The Source search did not work: ${e.message}`) } })
    }, 250)
    return () => { live = false; clearTimeout(timer) }
  }, [query])

  const body = (dry_run: boolean) => ({ source_id: sourceId || undefined, source_xref: existing?.xref, review_note: note.trim(), dry_run })
  // The choices a preview was made for. A preview answering older choices is dropped,
  // so Send always sends what the preview shows.
  const choices = JSON.stringify(body(true))
  const latest = useRef(choices)
  useEffect(() => { latest.current = choices }, [choices])
  const run = async (dry_run: boolean) => {
    setBusy(true); setError(null)
    try {
      if (mode === "revert") {
        const done = await revertProposal(xref, proposal.id, false)
        onDone(`Sent the revert to webtrees as pending change ${done.change_id}. Accept it in webtrees under Pending changes; until then the fact stays as it is.`)
        return
      }
      const asked = choices
      const result = await approveProposal(xref, proposal.id, body(dry_run))
      if (dry_run) { if (latest.current === asked) setPreview(result) }
      else onDone(`Sent to webtrees as pending change ${result.change_id}${result.source?.new ? `, with new Source ${result.source.xref} as change ${result.source.change_id}` : ""}. Accept ${result.source?.new ? "both" : "it"} in webtrees under Pending changes.`)
    } catch (e) { setError((e as Error).message) } finally { setBusy(false) }
  }

  const block = (lines: string[] | undefined) => <pre className="m-0 max-h-48 overflow-auto whitespace-pre-wrap rounded-md border border-line bg-plain-bg p-2 font-mono text-xs">{lines?.join("\n") || "(none)"}</pre>
  const label = FIELD_LABELS[proposal.field] ?? proposal.field
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={() => !busy && onClose()}>
      <div role="dialog" aria-modal="true" aria-labelledby="send-title" onClick={(e) => e.stopPropagation()} className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-lg border border-line bg-panel p-5 text-[13px] shadow-lg">
        <h2 id="send-title" className="m-0 text-base font-semibold">{mode === "send" ? `Send to webtrees: ${label}` : `Revert: ${label}`} · {name}</h2>
        <p className="mb-3 mt-1 text-muted">
          {mode === "send" ? (proposal.action === "cite" ? <>Keeps <span className="font-mono font-semibold text-ink">{proposal.after}</span> and adds the citation. </> : <><span className="font-mono">{proposal.before || "(empty)"}</span> becomes <span className="font-mono font-semibold text-ink">{proposal.after}</span>. </>) : "Puts back the fact as it was before this change and removes its note. "}
          This becomes a pending change. Nothing changes in the tree until you accept it in webtrees.
        </p>

        {mode === "send" && (
          <div className="grid gap-3">
            {unchecked.length > 0 && <p role="alert" className="m-0 rounded-md bg-open-bg px-3 py-2 text-[#5C3A0A]">Check {unchecked.length === 1 ? "this source" : "these sources"} first, in the source register: {unchecked.map((s) => s.title).join("; ")}.</p>}
            {cited.length > 1 && (
              <label className="grid gap-1"><span className="text-xs font-semibold text-muted">Record to cite</span>
                <select value={sourceId} disabled={busy} onChange={(e) => setSourceId(e.target.value)} className="rounded-md border border-control bg-panel px-2 py-1.5">
                  {cited.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
                </select>
              </label>
            )}
            <fieldset className="m-0 grid gap-2 rounded-md border border-line p-3">
              <legend className="px-1 text-xs font-semibold text-muted">webtrees Source</legend>
              <label className="flex items-start gap-2"><input type="radio" checked={!existing} disabled={busy} onChange={() => setExisting(null)} className="mt-0.5" />
                <span>Create a new Source from this record <span className="text-muted">(sent as its own pending change)</span></span></label>
              {existing && <div className="flex items-center gap-2"><input type="radio" checked readOnly className="mt-0.5" /><span>Cite <strong>{existing.title}</strong> <span className="font-mono text-xs text-muted">{existing.xref}</span></span></div>}
              <label className="grid gap-1"><span className="text-xs text-muted">Or find an existing Source in webtrees</span>
                <input value={query} disabled={busy} onChange={(e) => setQuery(e.target.value)} placeholder="Search Source titles" className="rounded-md border border-control bg-panel px-2 py-1.5" /></label>
              {searchError && <p role="alert" className="m-0 text-bad-ink">{searchError}</p>}
              {found && (
                <ul className="m-0 max-h-40 list-none overflow-y-auto p-0">
                  {found.map((s) => <li key={s.xref}><button type="button" disabled={busy} onClick={() => { setExisting(s); setQuery("") }} className="w-full rounded px-2 py-1 text-left hover:bg-plain-bg">{s.title} <span className="font-mono text-xs text-muted">{s.xref}</span></button></li>)}
                  {!found.length && <li className="px-2 py-1 text-muted">No Source matches.</li>}
                </ul>
              )}
            </fieldset>
            <label className="grid gap-1"><span className="text-xs font-semibold text-muted">Review note (optional, kept in the person’s note)</span>
              <input value={note} maxLength={500} disabled={busy} onChange={(e) => setNote(e.target.value.replace(/@/g, ""))} className="rounded-md border border-control bg-panel px-2 py-1.5" /></label>
          </div>
        )}

        {busy && !preview && <p role="status" className="text-muted">Asking webtrees…</p>}
        {preview && (
          <div className="mt-3 grid gap-3">
            <div><div className="mb-1 text-xs font-semibold text-muted">In webtrees now</div>{block(preview.old_facts)}</div>
            <div><div className="mb-1 text-xs font-semibold text-muted">After the change</div>{block(preview.new_facts)}</div>
            {preview.note && <div><div className="mb-1 text-xs font-semibold text-muted">Note added to the person</div>{block([preview.note])}</div>}
            {preview.source?.new && preview.source.gedcom && <div><div className="mb-1 text-xs font-semibold text-muted">New Source record</div>{block([preview.source.gedcom])}</div>}
          </div>
        )}
        {error && <p role="alert" className="mb-0 mt-3 rounded-md bg-bad-bg px-3 py-2 text-bad-ink">{error}</p>}
        <div className="mt-4 flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={onClose} className="rounded-md border border-control bg-panel px-3 py-1.5 text-xs">Cancel</button>
          {mode === "send" && <button type="button" disabled={busy || unchecked.length > 0} onClick={() => run(true)} className="rounded-md border border-control bg-panel px-3 py-1.5 text-xs disabled:opacity-50">Preview</button>}
          <button type="button" disabled={busy || !preview} onClick={() => run(false)} className="rounded-md border border-accent bg-accent px-3 py-1.5 text-xs text-white disabled:opacity-50">{busy && preview ? "Sending…" : "Send as pending change"}</button>
        </div>
      </div>
    </div>
  )
}
