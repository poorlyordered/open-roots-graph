"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useMemo, useState } from "react"
import { Chip, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import { getConflicts, getPlaces, patchConflict } from "@/lib/api"
import { loadGraphPeople, xrefOf } from "@/lib/graph"
import { gedcomLines, nameText, reviewName, type NameReview } from "@/lib/names"
import { displayName, placeLevel, placeProblems } from "@/lib/tree"
import type { Conflict, Individual as GraphIndividual, Place } from "@/lib/types"
import { useTree } from "@/lib/useTree"

const KINDS = [
  { id: "names", label: "Names" },
  { id: "places", label: "Places" },
  { id: "conflicts", label: "Conflicts" },
] as const
type Kind = (typeof KINDS)[number]["id"]

const DONE_KEY = "openroots.reviewedNames"

export default function ReviewRoute() {
  return <Suspense fallback={<Page><p className="text-muted">Loading…</p></Page>}><ReviewPage /></Suspense>
}

function ReviewPage() {
  const params = useSearchParams()
  const router = useRouter()
  const kind = (KINDS.find((k) => k.id === params.get("kind"))?.id || "names") as Kind
  const [people, setPeople] = useState<GraphIndividual[] | null>(null)
  const [places, setPlaces] = useState<Place[] | null>(null)
  const [conflicts, setConflicts] = useState<Conflict[] | null>(null)
  const [failed, setFailed] = useState<string | null>(null)

  useEffect(() => {
    loadGraphPeople().then(setPeople).catch((e: Error) => setFailed(e.message))
    getPlaces().then((r) => setPlaces(r.data)).catch(() => setPlaces([]))
    getConflicts({ status: "open", limit: 200 }).then((r) => setConflicts(r.data)).catch(() => setConflicts([]))
  }, [])

  const names = useMemo(() => (people || []).map((p) => ({ p, r: reviewName(p.name) })).filter((x): x is { p: GraphIndividual; r: NameReview } => !!x.r), [people])
  const placeRows = useMemo(() => (places || []).map((p) => {
    const problems = placeProblems(p.normalized)
    const level = placeLevel(p.normalized)
    if (level === "state") problems.push("Only a state or country")
    return { p, problems }
  }).filter((x) => x.problems.length), [places])

  const counts: Record<Kind, number | null> = { names: people ? names.length : null, places: places ? placeRows.length : null, conflicts: conflicts ? conflicts.length : null }

  return (
    <Page>
      <PageHeader title="Review" intro="Things in the research graph that need a decision before they go into webtrees. Nothing here changes webtrees until the write path exists." />
      <div role="tablist" aria-label="What to review" className="flex flex-wrap gap-1 border-b border-line">
        {KINDS.map((k) => (
          <button key={k.id} type="button" role="tab" aria-selected={kind === k.id} onClick={() => router.replace(k.id === "names" ? "/review" : `/review?kind=${k.id}`, { scroll: false })}
            className={`border-b-2 px-3.5 py-2.5 font-semibold ${kind === k.id ? "border-accent text-accent" : "border-transparent text-ink-2"}`}>
            {k.label} <span className="font-normal text-muted">{counts[k.id] ?? "…"}</span>
          </button>
        ))}
      </div>
      {failed && kind === "names" && <TreeState error={`The research graph did not answer: ${failed}`} reload={() => location.reload()} />}
      {kind === "names" && people && <NamesReview rows={names} />}
      {kind === "places" && places && <PlacesReview rows={placeRows} total={places.length} />}
      {kind === "conflicts" && conflicts && <ConflictsReview rows={conflicts} onChange={setConflicts} />}
      {((kind === "names" && !people && !failed) || (kind === "places" && !places) || (kind === "conflicts" && !conflicts)) && <p className="text-muted" role="status">Reading the research graph…</p>}
    </Page>
  )
}

function NamesReview({ rows }: { rows: { p: GraphIndividual; r: NameReview }[] }) {
  const { tree } = useTree()
  const [filter, setFilter] = useState<"decided" | "ask" | "all">("decided")
  const [done, setDone] = useState<Set<string>>(new Set())
  const [copied, setCopied] = useState<string | null>(null)
  useEffect(() => { try { setDone(new Set(JSON.parse(localStorage.getItem(DONE_KEY) || "[]"))) } catch { /* ignore */ } }, [])
  const mark = (id: string) => {
    const next = new Set(done)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setDone(next)
    localStorage.setItem(DONE_KEY, JSON.stringify([...next]))
  }
  const state = (id: string, r: NameReview) => {
    const w = tree?.people.get(xrefOf(id))
    if (!w) return { label: "Research only", tone: "plain" as const }
    if (matchesProposal(w.names, r)) return { label: "Split in webtrees", tone: "ok" as const }
    if (w.names.length > 1) return { label: "Several names in webtrees, check them", tone: "open" as const }
    return { label: "In webtrees, not split", tone: "open" as const }
  }
  const open = rows.filter((x) => !done.has(x.p.id) && state(x.p.id, x.r).tone !== "ok")
  const shown = open.filter((x) => filter === "all" || (filter === "decided" ? x.r.decided : !x.r.decided))
  const copy = async (id: string, text: string) => { await navigator.clipboard.writeText(text); setCopied(id); setTimeout(() => setCopied(null), 1500) }

  return (
    <>
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        {([["decided", "Follows a decided rule"], ["ask", "Needs your decision"], ["all", "All"]] as const).map(([id, label]) => (
          <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)} className={`rounded-full border px-3 py-1 ${filter === id ? "border-accent bg-ok-bg text-ok-ink" : "border-control bg-panel"}`}>
            {label} <span className="text-muted">{open.filter((x) => id === "all" || (id === "decided" ? x.r.decided : !x.r.decided)).length}</span>
          </button>
        ))}
        <span className="ml-auto text-xs text-muted">{rows.length - open.length} split as proposed or marked reviewed</span>
      </div>
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[860px] border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-3.5 py-3 font-semibold">Name in the research graph</th>
              <th className="px-3.5 py-3 font-semibold">Pattern</th>
              <th className="px-3.5 py-3 font-semibold">Proposed names</th>
              <th className="px-3.5 py-3 font-semibold">In webtrees</th>
              <th className="px-3.5 py-3 font-semibold"><span className="sr-only">Actions</span></th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ p, r }) => {
              const st = state(p.id, r)
              const w = tree?.people.get(xrefOf(p.id))
              return (
                <tr key={p.id} className="border-t border-line-soft align-top">
                  <td className="px-3.5 py-3 font-mono text-xs leading-snug">{p.name}<div className="mt-0.5 font-sans text-muted">{p.birth_year ?? "?"}–{p.death_year ?? ""}</div></td>
                  <td className="px-3.5 py-3"><Chip tone={r.decided ? "ok" : "open"}>{r.pattern}</Chip>{r.note && <div className="mt-1 max-w-[240px] text-xs text-muted">{r.note}</div>}</td>
                  <td className="px-3.5 py-3 leading-snug">{r.proposal.length ? r.proposal.map((n, i) => <div key={i}>{nameText(n)} <span className="text-xs text-muted">{n.type ?? (i === 0 ? "shown name" : "")}</span></div>) : <span className="text-muted">Decide by hand</span>}</td>
                  <td className="px-3.5 py-3">{w ? <Link href={`/people/${w.xref}`}>{displayName(w)}</Link> : null} <div className="mt-1"><Chip tone={st.tone}>{st.label}</Chip></div></td>
                  <td className="whitespace-nowrap px-3.5 py-3 text-right">
                    {r.proposal.length > 0 && <button type="button" onClick={() => copy(p.id, gedcomLines(r.proposal))} className="mr-2 rounded-md border border-control bg-panel px-2.5 py-1 text-xs">{copied === p.id ? "Copied" : "Copy GEDCOM"}</button>}
                    <button type="button" onClick={() => mark(p.id)} className="rounded-md border border-control bg-panel px-2.5 py-1 text-xs">Mark reviewed</button>
                  </td>
                </tr>
              )
            })}
            {!shown.length && <tr><td colSpan={5} className="px-3.5 py-6 text-center text-muted">Nothing to review here.</td></tr>}
          </tbody>
        </table>
      </Panel>
      <p className="m-0 text-xs text-muted">Patterns and rules come from docs/name-rules.md. Copy GEDCOM gives the NAME lines to paste in webtrees’ raw edit. Reviewed marks are kept in this browser only.</p>
    </>
  )
}

function PlacesReview({ rows, total }: { rows: { p: Place; problems: string[] }[]; total: number }) {
  const groups = [...new Set(rows.flatMap((r) => r.problems))]
  return (
    <div className="flex flex-wrap items-start gap-4">
      <Panel className="min-w-0 flex-[999_1_560px] overflow-hidden">
        <ul className="m-0 max-h-[620px] list-none overflow-y-auto p-0">
          {rows.map(({ p, problems }) => (
            <li key={p.normalized} className="flex flex-wrap items-center justify-between gap-2 border-t border-line-soft px-4 py-2.5 first:border-0">
              <span className="font-mono text-xs">{p.normalized}</span>
              <span className="flex flex-wrap gap-1.5">{problems.map((x) => <Chip key={x} tone="open">{x}</Chip>)}</span>
            </li>
          ))}
          {!rows.length && <li className="px-4 py-6 text-center text-muted">Every graph place follows the house style.</li>}
        </ul>
      </Panel>
      <Panel className="flex-[1_1_260px] p-4 text-[13px] text-ink-2">
        <SectionTitle>Places in the research graph</SectionTitle>
        <p className="mb-2 mt-0">{rows.length} of {total} graph places differ from the house style: town, county (written out), state, country.</p>
        <ul className="m-0 list-none p-0">{groups.map((g) => <li key={g} className="flex justify-between py-0.5"><span>{g}</span><span className="font-mono text-xs">{rows.filter((r) => r.problems.includes(g)).length}</span></li>)}</ul>
        <p className="mb-0 mt-2 text-xs text-muted">Places are fixed as people are copied into webtrees. See the Places page for the tree itself.</p>
      </Panel>
    </div>
  )
}

function ConflictsReview({ rows, onChange }: { rows: Conflict[]; onChange: (c: Conflict[]) => void }) {
  const [busy, setBusy] = useState<string | null>(null)
  const [err, setErr] = useState<string | null>(null)
  const act = async (c: Conflict, status: string) => {
    setBusy(c.id); setErr(null)
    try { await patchConflict(c.id, { status }); onChange(rows.filter((x) => x.id !== c.id)) } catch (e) { setErr((e as Error).message) } finally { setBusy(null) }
  }
  if (!rows.length) return <Panel className="p-6 text-center text-muted">No open conflicts. Conflicts appear when two records in the research graph disagree about a fact.</Panel>
  return (
    <Panel className="overflow-hidden">
      {err && <p className="m-0 bg-bad-bg px-4 py-2 text-[13px] text-bad-ink">{err}</p>}
      <ul className="m-0 list-none p-0">
        {rows.map((c) => (
          <li key={c.id} className="flex flex-wrap items-start justify-between gap-3 border-t border-line-soft px-4 py-3 first:border-0">
            <div>
              <div className="font-semibold">{c.description}</div>
              <div className="mt-0.5 text-[13px] text-muted">{c.field} · {c.individuals.map((i) => i.name).join(", ")}</div>
            </div>
            <div className="flex items-center gap-2">
              <Chip tone={c.severity === "high" ? "bad" : "open"}>{c.severity}</Chip>
              <button type="button" disabled={busy === c.id} onClick={() => act(c, "resolved")} className="rounded-md border border-accent bg-accent px-2.5 py-1 text-xs text-white">Resolved</button>
              <button type="button" disabled={busy === c.id} onClick={() => act(c, "deferred")} className="rounded-md border border-control bg-panel px-2.5 py-1 text-xs">Defer</button>
            </div>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

const norm = (s: string | null | undefined) => (s || "").replace(/[".,]/g, "").replace(/\s+/g, " ").trim().toLowerCase()

/** True only when every proposed name is already in webtrees with the same given name and surname. */
function matchesProposal(names: { given: string | null; surname: string | null }[], r: NameReview): boolean {
  if (!r.proposal.length) return false
  return r.proposal.every((p) => names.some((n) => norm(n.given) === norm(p.given) && norm(n.surname) === norm(p.surname)))
}
