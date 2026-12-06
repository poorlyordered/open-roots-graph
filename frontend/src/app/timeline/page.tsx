"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { Eyebrow, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import {
  birthYear, displayName, firstFact, generations, homePerson, ownEvents, placeShort, recordGaps, yearSpan,
  type Individual, type LifeEvent,
} from "@/lib/tree"
import { useTree } from "@/lib/useTree"

const TYPES = {
  birth: { label: "Birth", tags: ["BIRT", "CHR", "BAPM"], color: "#0E5F5C", shape: "rounded-full" },
  residence: { label: "Residence", tags: ["RESI", "CENS"], color: "#5A7A8C", shape: "rounded-[2px]" },
  marriage: { label: "Marriage", tags: ["MARR", "DIV", "ENGA"], color: "#A0567A", shape: "rotate-45 rounded-[1px]" },
  death: { label: "Death", tags: ["DEAT"], color: "#1D1F22", shape: "rounded-full" },
  burial: { label: "Burial", tags: ["BURI", "CREM"], color: "#8A8D91", shape: "rounded-[2px]" },
  other: { label: "Other", tags: [] as string[], color: "#B08A3A", shape: "rounded-full" },
} as const
type TypeId = keyof typeof TYPES
const typeOf = (tag: string): TypeId => (Object.keys(TYPES) as TypeId[]).find((k) => (TYPES[k].tags as readonly string[]).includes(tag)) || "other"

const BANDS = [[1861, 1865, "Civil War"], [1917, 1918, "WWI"], [1929, 1939, "Depression"], [1941, 1945, "WWII"]] as const
const GEN_NAMES: Record<number, string> = { 0: "Home person’s generation", 1: "Parents’ generation", 2: "Grandparents’ generation", 3: "Great-grandparents’ generation", [-1]: "Children’s generation", [-2]: "Grandchildren’s generation" }
const genName = (g: number) => GEN_NAMES[g] || (g > 0 ? `${g - 2}× great-grandparents’ generation` : `${-g}th generation down`)

export default function TimelinePage() {
  const { tree, error, reload } = useTree()
  const [on, setOn] = useState<Record<TypeId, boolean>>({ birth: true, residence: true, marriage: true, death: true, burial: true, other: true })
  const [gaps, setGaps] = useState(true)
  const [history, setHistory] = useState(true)
  const [sel, setSel] = useState<string | null>(null)

  const data = useMemo(() => {
    if (!tree) return null
    const home = homePerson(tree)
    const gens = home ? generations(tree, home) : new Map<string, number>()
    const people = [...tree.people.values()].map((p) => ({ p, events: ownEvents(tree, p), gaps: recordGaps(tree, p) }))
    const years = people.flatMap((x) => x.events.map((e) => e.date.year)).filter((y): y is number => y !== null)
    const now = new Date().getFullYear()
    const y0 = Math.floor((Math.min(...years, now - 100) - 5) / 10) * 10
    const groups = new Map<string, typeof people>()
    for (const x of people) {
      const g = gens.get(x.p.xref)
      const key = g === undefined ? "Not connected to the home person" : genName(g)
      groups.set(key, [...(groups.get(key) || []), x])
    }
    const order = [...groups.entries()].sort((a, b) => {
      const ga = gens.get(a[1][0].p.xref) ?? -99, gb = gens.get(b[1][0].p.xref) ?? -99
      return gb - ga
    }).map(([label, rows]) => ({ label, rows: rows.sort((a, b) => (birthYear(a.p) ?? 9999) - (birthYear(b.p) ?? 9999)) }))
    return { groups: order, y0, y1: now, all: people }
  }, [tree])

  if (!tree || !data) return <Page><PageHeader title="Timeline" /><TreeState error={error} reload={reload} /></Page>

  const { y0, y1 } = data
  const X = (y: number) => `${((y - y0) / (y1 - y0)) * 100}%`
  const W = (a: number, b: number) => `${((b - a) / (y1 - y0)) * 100}%`
  const noTypes = !Object.values(on).some(Boolean)
  const ticks: number[] = []
  for (let y = Math.ceil(y0 / 20) * 20; y <= y1; y += 20) ticks.push(y)
  const selected = data.all.find((x) => x.p.xref === sel) || data.all.find((x) => x.p.xref === homePerson(tree)?.xref) || data.all[0]
  const topGaps = data.all.flatMap((x) => x.gaps.map((g) => ({ p: x.p, ...g }))).sort((a, b) => (b.to - b.from) - (a.to - a.from)).slice(0, 6)
  const counts = (k: TypeId) => data.all.reduce((n, x) => n + x.events.filter((e) => typeOf(e.tag) === k).length, 0)

  return (
    <Page>
      <PageHeader
        title="Timeline"
        intro={`Every dated event for ${tree.people.size} people, one row each. Amber stripes are 15 or more years with no record: that is where the research is.`}
        actions={
          <div className="flex gap-2 text-[13px]">
            <button type="button" aria-pressed={gaps} onClick={() => setGaps(!gaps)} className={`rounded-lg border border-control px-3 py-2 ${gaps ? "bg-open-bg" : "bg-panel"}`}>Record gaps</button>
            <button type="button" aria-pressed={history} onClick={() => setHistory(!history)} className={`rounded-lg border border-control px-3 py-2 ${history ? "bg-[#F1EEF6]" : "bg-panel"}`}>History bands</button>
          </div>
        }
      />
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <span className="text-muted">Show</span>
        {(Object.keys(TYPES) as TypeId[]).filter((k) => counts(k) > 0).map((k) => (
          <button key={k} type="button" aria-pressed={on[k]} onClick={() => setOn({ ...on, [k]: !on[k] })}
            className={`flex items-center gap-1.5 rounded-full border px-3 py-1 ${on[k] ? "border-[#9FB8B5] bg-panel" : "border-line bg-[#F1EFEA] text-muted"}`}>
            <span className={`inline-block h-2.5 w-2.5 ${TYPES[k].shape}`} style={{ background: TYPES[k].color }} />{TYPES[k].label} <span className="text-muted">{counts(k)}</span>
          </button>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <Panel className="min-w-0 flex-[999_1_640px] overflow-x-auto px-4 pb-4 pt-3">
          <div className="min-w-[680px]">
            <div className="flex"><div className="w-[160px] flex-shrink-0" />
              <div className="relative h-5 flex-1 font-mono text-[11px] text-muted">{ticks.map((y) => <span key={y} className="absolute -translate-x-1/2" style={{ left: X(y) }}>{y}</span>)}</div>
            </div>
            {noTypes ? (
              <div className="rounded-lg bg-warn-soft p-10 text-center text-warn-ink">No event types are selected, so nothing is shown. Pick at least one type above.</div>
            ) : data.groups.map((g) => (
              <div key={g.label}>
                <div className="border-b border-line-soft pb-1 pt-2.5 text-[11px] uppercase tracking-[.06em] text-muted">{g.label}</div>
                {g.rows.map(({ p, events, gaps: pg }) => (
                  <Row key={p.xref} p={p} events={events.filter((e) => on[typeOf(e.tag)])} gaps={gaps ? pg : []} X={X} W={W} y1={y1}
                    history={history} selected={selected?.p.xref === p.xref} pick={() => setSel(p.xref)} />
                ))}
              </div>
            ))}
            {history && !noTypes && (
              <div className="mt-2 flex"><div className="w-[160px] flex-shrink-0" />
                <div className="relative h-4 flex-1 text-[11px] text-[#6E5A8A]">{BANDS.filter(([a]) => a > y0).map(([a, , label]) => <span key={label} className="absolute whitespace-nowrap" style={{ left: X(a) }}>{label}</span>)}</div>
              </div>
            )}
          </div>
        </Panel>
        <aside className="flex flex-[1_1_280px] flex-col gap-3.5 lg:max-w-[340px]">
          {selected && <Selected p={selected.p} events={selected.events} gaps={selected.gaps} />}
          <Panel tone="warn" className="p-4">
            <SectionTitle>Longest gaps in the record</SectionTitle>
            <ul className="m-0 list-none p-0 text-[13px]">
              {topGaps.map((g) => (
                <li key={`${g.p.xref}-${g.from}`} className="border-t border-warn-line py-1.5 first:border-0">
                  <button type="button" onClick={() => setSel(g.p.xref)} className="font-semibold text-accent">{displayName(g.p)}</button> <span className="text-warn-ink">{g.to - g.from} years, {g.from}–{g.to}</span>
                </li>
              ))}
            </ul>
            <p className="mb-0 mt-2 text-xs text-[#7A6A48]">Each gap is also a task in the <Link href="/queue">Queue</Link>.</p>
          </Panel>
        </aside>
      </div>
    </Page>
  )
}

function Row({ p, events, gaps, X, W, y1, history, selected, pick }: {
  p: Individual; events: LifeEvent[]; gaps: { from: number; to: number }[]; X: (y: number) => string; W: (a: number, b: number) => string
  y1: number; history: boolean; selected: boolean; pick: () => void
}) {
  const dated = events.filter((e) => e.date.year !== null)
  const years = dated.map((e) => e.date.year!) 
  const b = birthYear(p) ?? (years.length ? Math.min(...years) : null)
  const deathFact = firstFact(p, "DEAT")
  const d = deathFact ? (dated.find((e) => e.tag === "DEAT")?.date.year ?? null) : null
  const end = d ?? (deathFact ? (years.length ? Math.max(...years) : null) : y1)
  const undated = events.length - dated.length
  return (
    <div className={`flex items-center ${selected ? "bg-accent-soft" : ""}`}>
      <button type="button" onClick={pick} className={`w-[160px] flex-shrink-0 truncate py-1.5 pr-2 text-left text-[13px] ${selected ? "font-bold" : "font-medium"}`}>{displayName(p)}</button>
      <div className="relative h-7 flex-1">
        {history && BANDS.map(([a, z, label]) => <div key={label} className="absolute bottom-0 top-0 bg-[#F1EEF6]" style={{ left: X(a), width: W(a, z + 1) }} />)}
        {gaps.map((g) => <div key={g.from} title={`${g.from}–${g.to}: no record`} className="absolute top-[9px] h-2.5 rounded-[3px]" style={{ left: X(g.from), width: W(g.from, g.to), background: "repeating-linear-gradient(45deg,#F6D9A8 0 4px,#FBEBD0 4px 8px)" }} />)}
        {b !== null && end !== null && <div className="absolute top-[13px] h-0.5" style={{ left: X(b), width: W(b, end), background: d !== null ? "#C9C4BA" : "repeating-linear-gradient(90deg,#C9C4BA 0 4px,transparent 4px 8px)" }} />}
        {dated.map((e) => {
          const t = TYPES[typeOf(e.tag)]
          return <span key={e.key} title={`${e.date.text} ${e.label}${e.place ? ` · ${placeShort(e.place)}` : ""}`} className={`absolute top-[9px] -ml-[5px] h-2.5 w-2.5 border border-white ${t.shape}`} style={{ left: X(e.date.year!), background: t.color }} />
        })}
        {undated > 0 && end !== null && <span className="absolute top-[6px] ml-2 whitespace-nowrap text-[11px] text-[#9A9DA1]" style={{ left: X(Math.min(end, y1 - 1)) }}>{undated} undated</span>}
      </div>
    </div>
  )
}

function Selected({ p, events, gaps }: { p: Individual; events: LifeEvent[]; gaps: { from: number; to: number }[] }) {
  const rows: { key: string; y: string; text: string; gap?: boolean }[] = events.slice().sort((a, b) => a.date.sort - b.date.sort)
    .map((e) => ({ key: e.key, y: e.date.year === null ? "—" : String(e.date.year), text: `${e.label}${e.place ? ` · ${placeShort(e.place)}` : ""}` }))
  for (const g of gaps) {
    const i = rows.findIndex((r) => r.y === String(g.to))
    rows.splice(i < 0 ? rows.length : i, 0, { key: `gap-${g.from}`, y: `${g.from}–${String(g.to).slice(2)}`, text: `${g.to - g.from} years with no record`, gap: true })
  }
  return (
    <Panel className="p-4">
      <Eyebrow>SELECTED</Eyebrow>
      <div className="mt-1 font-serif text-xl font-semibold">{displayName(p)}</div>
      <div className="text-[13px] text-[#5A5E63]">{yearSpan(p)}</div>
      <ul className="mb-0 mt-3 list-none p-0">
        {rows.map((r) => (
          <li key={r.key} className={`flex gap-2.5 border-t border-line-soft py-1.5 text-[13px] ${r.gap ? "bg-open-bg text-warn-ink" : ""}`}>
            <span className="w-16 flex-shrink-0 font-mono text-xs">{r.y}</span><span>{r.text}</span>
          </li>
        ))}
      </ul>
      <Link href={`/people/${p.xref}?tab=timeline`} className="mt-2.5 inline-block text-[13px] font-semibold">Open person</Link>
    </Panel>
  )
}
