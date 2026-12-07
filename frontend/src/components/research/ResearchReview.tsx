"use client"

import Link from "next/link"
import { useCallback, useEffect, useState } from "react"
import { Chip, Panel } from "@/components/ui"
import { ProposalActions } from "./ProposalActions"
import { CONFIDENCE_LABELS, FIELD_LABELS, loadProposals, loadWorkspace, proposalState, type Proposal, type Workspace } from "@/lib/research"

const OPEN = new Set(["pending", "sent", "reverting"])

/** Research proposals across people: waiting for review, or sent (or a revert sent) and waiting in webtrees. */
export function ResearchReview({ onCount }: { onCount: (n: number) => void }) {
  const [rows, setRows] = useState<Proposal[] | null>(null)
  const [spaces, setSpaces] = useState<Record<string, Workspace>>({})
  const [error, setError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)

  const refresh = useCallback(async () => {
    try {
      const listed = (await loadProposals("all")).data.filter((p) => OPEN.has(p.status) && p.xref)
      const people = [...new Set(listed.map((p) => p.xref!))]
      // Reading a person's workspace brings its proposals up to date with webtrees,
      // so the rows come from there; the list only says whose to read.
      const loaded = await Promise.all(people.map((x) => loadWorkspace(x).then((w) => [x, w] as const).catch(() => null)))
      const spaces = Object.fromEntries(loaded.filter((x): x is readonly [string, Workspace] => !!x))
      const current = listed.map((p) => spaces[p.xref!]?.proposals.find((q) => q.id === p.id) ?? p).filter((p) => OPEN.has(p.status))
      setSpaces(spaces); setRows(current); onCount(current.filter((p) => p.status === "pending").length)
      setError(null)
    } catch (e) { setError((e as Error).message) }
  }, [onCount])
  useEffect(() => { void refresh() }, [refresh])

  if (error) return <Panel tone="warn" className="p-4 text-[13px]"><strong className="text-warn-ink">Research proposals could not be loaded.</strong> {error}</Panel>
  if (!rows) return <p className="text-muted" role="status">Reading research proposals…</p>
  const attribution = Object.values(spaces)[0]?.method.attribution
  return (
    <>
      {message && <p role="status" className="m-0 rounded-md bg-info-bg px-3 py-2 text-[13px] text-info-ink">{message}</p>}
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[760px] border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-3.5 py-3 font-semibold">Person</th>
              <th className="px-3.5 py-3 font-semibold">Change</th>
              <th className="px-3.5 py-3 font-semibold">Why</th>
              <th className="px-3.5 py-3 font-semibold">Sources</th>
              <th className="px-3.5 py-3 font-semibold"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => {
              const ws = spaces[p.xref!]
              const cited = p.source_ids.map((id) => ws?.sources.find((s) => s.id === id))
              const checked = cited.filter((s) => s?.status === "verified_record").length
              const state = proposalState(p)
              return (
                <tr key={p.id} className="border-t border-line-soft align-top">
                  <td className="px-3.5 py-3"><Link href={`/people/${p.xref}?tab=research`} className="font-semibold">{p.name ?? p.xref}</Link>
                    <div className="mt-1"><Chip tone={state.tone}>{state.label}</Chip></div></td>
                  <td className="px-3.5 py-3"><div className="font-semibold">{p.action === "cite" ? "Add citation · " : ""}{FIELD_LABELS[p.field] ?? p.field}</div>
                    <div className="font-mono text-xs">{p.action === "cite" ? <strong>{p.after}</strong> : <><span className="text-muted line-through">{p.before || "(empty)"}</span> → <strong>{p.after}</strong></>}</div>
                    {CONFIDENCE_LABELS[p.confidence] && <div className="mt-1"><Chip tone={p.confidence === "proved" ? "ok" : "info"}>{CONFIDENCE_LABELS[p.confidence]}</Chip></div>}</td>
                  <td className="max-w-[280px] px-3.5 py-3 leading-snug text-ink-2">{p.rationale}</td>
                  <td className="px-3.5 py-3 text-xs">{ws ? <>{cited.map((s, n) => <div key={n}>{s?.title ?? "Missing source"}</div>)}
                    <div className="mt-1"><Chip tone={checked === cited.length ? "ok" : "open"}>{checked} of {cited.length} checked</Chip></div></> : "…"}</td>
                  <td className="px-3.5 py-3">
                    {ws && <ProposalActions xref={p.xref!} name={p.name ?? p.xref!} proposal={p} sources={ws.sources} hasPending={ws.person.has_pending}
                      onChange={() => void refresh()} onMessage={setMessage} />}
                    {ws && checked < cited.length && p.status === "pending" && <div className="mt-1 text-right text-xs"><Link href={`/people/${p.xref}?tab=research`}>Check the sources</Link></div>}
                  </td>
                </tr>
              )
            })}
            {!rows.length && <tr><td colSpan={5} className="px-3.5 py-6 text-center text-muted">No research proposals waiting. Start research from a person’s Research tab.</td></tr>}
          </tbody>
        </table>
      </Panel>
      <p className="m-0 text-xs text-muted">Each change is cited to a webtrees Source: an existing one you pick, or a new one sent as its own pending change. {attribution}</p>
    </>
  )
}
