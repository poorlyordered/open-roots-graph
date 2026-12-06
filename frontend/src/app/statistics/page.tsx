"use client"

import Link from "next/link"
import { useMemo } from "react"
import { Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import {
  allEvents, birthFamily, birthYear, displayName, homePerson, issuesOf, parseDate, placeLevel, placeState,
  sourceKind, sourceUses, type Individual, type SourceKind,
} from "@/lib/tree"
import { useTree } from "@/lib/useTree"

const GEN = ["Parents", "Grandparents", "Great-grandparents", "2× great-grandparents", "3× great-grandparents"]

export default function StatisticsPage() {
  const { tree, error, reload } = useTree()
  const s = useMemo(() => {
    if (!tree) return null
    const events = allEvents(tree)
    const home = homePerson(tree)
    // ancestors per generation through birth parents
    const levels: (Individual | null)[][] = home ? [[home]] : []
    for (let g = 1; g <= 5 && levels.length; g++) {
      levels.push(levels[g - 1].flatMap((c) => { const f = c ? birthFamily(tree, c) : undefined; return [f?.father ?? null, f?.mother ?? null] }))
    }
    const prec = { full: 0, month: 0, year: 0, about: 0, range: 0, none: 0 }
    for (const e of events) prec[parseDate(e.fact.date).precision]++
    const place = { town: 0, county: 0, state: 0, none: 0 }
    for (const e of events) place[placeLevel(e.fact.place)]++
    const uses = [...sourceUses(tree).values()]
    const kinds = (["original", "derivative", "authored", "unknown"] as SourceKind[]).map((k) => {
      const list = uses.filter((u) => sourceKind(u.source.title) === k)
      return { k, sources: list.length, citations: list.reduce((n, u) => n + u.citations, 0) }
    }).filter((k) => k.sources)
    const births = [...tree.people.values()].map(birthYear).filter((y): y is number => y !== null)
    const d0 = Math.floor(Math.min(...births) / 10) * 10, d1 = Math.floor(Math.max(...births) / 10) * 10
    const decades: { d: number; n: number }[] = []
    for (let d = d0; d <= d1; d += 10) decades.push({ d, n: births.filter((y) => y >= d && y < d + 10).length })
    const states = new Map<string, number>()
    for (const e of events) if (e.fact.place) { const st = placeState(e.fact.place) || "Unknown"; states.set(st, (states.get(st) || 0) + 1) }
    const missing = [...tree.people.values()].flatMap((p) => issuesOf(tree, p).filter((i) => !i.soft).map((i) => ({ p, label: i.label })))
    const noYear = tree.people.size - births.length
    return { events, home, levels, prec, place, kinds, decades, states: [...states.entries()].sort((a, b) => b[1] - a[1]), missing, noYear, cited: events.filter((e) => e.fact.citations.length).length, citations: uses.reduce((n, u) => n + u.citations, 0) }
  }, [tree])

  if (!tree || !s) return <Page><PageHeader title="Statistics" /><TreeState error={error} reload={reload} /></Page>
  const maxDec = Math.max(...s.decades.map((d) => d.n), 1)
  const maxState = Math.max(...s.states.map((x) => x[1]), 1)
  const maxCite = Math.max(...s.kinds.map((k) => k.citations), 1)
  const tiles: [string, string, string, boolean][] = [
    ["People", String(tree.people.size), `${tree.families.size} families`, false],
    ["Events", String(s.events.length), "births, residences, marriages, deaths and more", false],
    ["Sources", String(tree.sources.size), `${s.citations} citations`, false],
    ["Events cited to a source", `${s.cited} of ${s.events.length}`, s.cited < s.events.length / 2 ? "most sources sit on people, not facts" : "", s.cited < s.events.length / 2],
    ["Open questions", String(s.missing.length), "see the list below", s.missing.length > 0],
  ]
  const KIND = { original: ["Original", "#0B4E4B", "#0E5F5C"], derivative: ["Derivative", "#24497A", "#4F79B0"], authored: ["Authored", "#7A4A0C", "#D08A2A"], unknown: ["Not sure", "#3A3D41", "#8A8D91"] }

  return (
    <Page>
      <PageHeader title="Statistics" intro="How complete and how well supported the tree is." />
      <div className="flex flex-wrap gap-3">
        {tiles.map(([label, value, sub, warn]) => (
          <div key={label} className={`flex-[1_1_160px] rounded-[10px] border px-4 py-3.5 ${warn ? "border-warn-line bg-warn-soft" : "border-line bg-panel"}`}>
            <div className={`text-xs ${warn ? "text-[#7A6A48]" : "text-muted"}`}>{label}</div>
            <div className={`mt-0.5 font-serif text-[30px] font-semibold ${warn ? "text-warn-ink" : ""}`}>{value}</div>
            <div className={`text-xs ${warn ? "text-[#7A6A48]" : "text-muted"}`}>{sub}</div>
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-stretch gap-4">
        <Panel className="flex-[1_1_360px] p-4">
          <SectionTitle>Ancestors found</SectionTitle>
          <p className="-mt-1 mb-3 text-xs text-muted">Direct ancestors of {s.home ? displayName(s.home) : "the home person"} through birth parents.</p>
          {s.levels.slice(1).map((level, i) => {
            const found = level.filter(Boolean).length
            return (
              <div key={i} className="flex items-center gap-2.5 py-1.5 text-[13px]">
                <span className="w-[150px] flex-shrink-0">{GEN[i]}</span>
                <div className="flex flex-1 gap-[3px]">{level.map((p, j) => <span key={j} title={p ? displayName(p) : "Not yet identified"} className={`h-[18px] flex-1 rounded-[3px] ${p ? "bg-accent" : "bg-plain-bg"}`} />)}</div>
                <span className="w-12 text-right font-mono text-xs">{found}/{level.length}</span>
              </div>
            )
          })}
        </Panel>
        <Panel className="flex-[1_1_360px] p-4">
          <SectionTitle>How exact are the facts?</SectionTitle>
          <Stack title="Dates" parts={[[s.prec.full, "Full date", "#0E5F5C"], [s.prec.month, "Month and year", "#4E8C88"], [s.prec.year, "Year only", "#9FC4C0"], [s.prec.about + s.prec.range, "About or range", "#E8C68E"], [s.prec.none, "No date", "#E7B0A0"]]} />
          <Stack title="Places" parts={[[s.place.town, "Town", "#0E5F5C"], [s.place.county, "County only", "#9FC4C0"], [s.place.state, "State or country only", "#E8C68E"], [s.place.none, "No place", "#E7B0A0"]]} />
          <p className="mb-0 mt-3 text-xs text-muted">Year-only dates are mostly census residences, which is expected.</p>
        </Panel>
      </div>
      <div className="flex flex-wrap items-stretch gap-4">
        <Panel className="flex-[1_1_300px] p-4">
          <SectionTitle>Sources by kind</SectionTitle>
          {s.kinds.map((k) => (
            <div key={k.k} className="py-1.5 text-[13px]">
              <div className="flex justify-between"><span className="font-semibold" style={{ color: KIND[k.k][1] }}>{KIND[k.k][0]}</span><span className="text-[#5A5E63]">{k.sources} sources · {k.citations} citations</span></div>
              <div className="mt-1 h-2 rounded bg-[#F1EFEA]"><div className="h-2 rounded" style={{ width: `${(k.citations / maxCite) * 100}%`, background: KIND[k.k][2] }} /></div>
            </div>
          ))}
          <p className="mb-0 mt-2 text-xs text-muted">Kinds are guessed from source titles. <Link href="/sources">See sources</Link></p>
        </Panel>
        <Panel className="flex-[1_1_300px] p-4">
          <SectionTitle>Births by decade</SectionTitle>
          <div className="flex h-[130px] items-end gap-1 border-b border-control">
            {s.decades.map((d) => (
              <div key={d.d} title={`${d.d}s: ${d.n}`} className="flex h-full flex-1 flex-col items-center justify-end">
                <span className="text-[11px] text-[#5A5E63]">{d.n || ""}</span>
                <div className="w-full rounded-t-sm bg-accent" style={{ height: `${(d.n / maxDec) * 100}%` }} />
              </div>
            ))}
          </div>
          <div className="mt-1 flex gap-1 font-mono text-[10px] text-muted">{s.decades.map((d, i) => <span key={d.d} className="flex-1 text-center">{i % 2 ? "" : `’${String(d.d).slice(2)}`}</span>)}</div>
          {s.noYear > 0 && <p className="mb-0 mt-2 text-xs text-muted">{s.noYear} {s.noYear === 1 ? "person has" : "people have"} no birth year and {s.noYear === 1 ? "is" : "are"} not counted.</p>}
        </Panel>
        <Panel className="flex-[1_1_300px] p-4">
          <SectionTitle>Events by state</SectionTitle>
          {s.states.map(([name, n]) => (
            <div key={name} className="flex items-center gap-2 py-0.5 text-[13px]">
              <span className="w-[90px] flex-shrink-0 truncate">{name}</span>
              <div className="h-2 flex-1 rounded bg-[#F1EFEA]"><div className="h-2 rounded bg-[#5A7A8C]" style={{ width: `${(n / maxState) * 100}%` }} /></div>
              <span className="w-6 text-right font-mono text-xs">{n}</span>
            </div>
          ))}
        </Panel>
      </div>
      <Panel className="overflow-hidden">
        <div className="flex items-baseline justify-between px-4 pb-1.5 pt-3.5"><SectionTitle>Missing or weak facts</SectionTitle><Link href="/queue" className="text-[13px]">Open the queue</Link></div>
        <table className="w-full border-collapse text-[13px]">
          <tbody>
            {s.missing.map((m, i) => <tr key={i} className="border-t border-line-soft"><td className="w-[260px] px-4 py-2 font-semibold"><Link href={`/people/${m.p.xref}`}>{displayName(m.p)}</Link></td><td className="px-2 py-2">{m.label}</td></tr>)}
            {!s.missing.length && <tr><td className="px-4 py-6 text-center text-muted">No open questions.</td></tr>}
          </tbody>
        </table>
      </Panel>
    </Page>
  )
}

function Stack({ title, parts }: { title: string; parts: [number, string, string][] }) {
  const shown = parts.filter(([n]) => n > 0)
  return (
    <div className="mt-2">
      <div className="mb-1.5 text-xs font-semibold text-ink-2">{title}</div>
      <div className="flex h-[22px] overflow-hidden rounded-[5px]">{shown.map(([n, t, c]) => <span key={t} title={`${t}: ${n}`} style={{ flex: `${n} 1 0`, background: c }} />)}</div>
      <div className="mt-1.5 flex flex-wrap gap-3 text-xs text-[#5A5E63]">{shown.map(([n, t, c]) => <span key={t}><span className="inline-block h-2 w-2 rounded-[2px]" style={{ background: c }} /> {t} {n}</span>)}</div>
    </div>
  )
}
