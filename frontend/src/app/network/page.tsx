"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { Eyebrow, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import {
  birthYear, displayName, generations, homePerson, issuesOf, parentsOf, placeShort, sharedResidences, spousesOf, yearSpan,
  type Individual, type TreeIndex,
} from "@/lib/tree"
import { useTree } from "@/lib/useTree"

const COL = 118, ROW = 120, PAD = 70

type Layout = { pos: Map<string, { x: number; y: number }>; fams: Map<string, { x: number; y: number }>; width: number; height: number }

/** Rows by generation (oldest on top); order within a row by repeated averaging of relatives' positions. */
function layout(t: TreeIndex, home: Individual): Layout {
  const gens = generations(t, home)
  const people = [...t.people.values()]
  const unconnected = Math.min(...[...gens.values()], 0) - 1
  const genOf = (p: Individual) => gens.get(p.xref) ?? unconnected
  const levels = [...new Set(people.map(genOf))].sort((a, b) => b - a)
  const rows = levels.map((g) => people.filter((p) => genOf(p) === g).sort((a, b) => (birthYear(a) ?? 9999) - (birthYear(b) ?? 9999)))
  const index = new Map<string, number>()
  const reindex = () => rows.forEach((r) => r.forEach((p, i) => index.set(p.xref, i / Math.max(r.length - 1, 1))))
  const neighbours = (p: Individual) => [
    ...parentsOf(t, p).flatMap((f) => [f.father, f.mother]),
    ...spousesOf(t, p).flatMap((s) => [s.spouse, ...s.children]),
  ].filter(Boolean) as Individual[]
  reindex()
  for (let pass = 0; pass < 8; pass++) {
    for (const r of pass % 2 ? [...rows].reverse() : rows) {
      const score = new Map(r.map((p) => {
        const n = neighbours(p).map((q) => index.get(q.xref)).filter((v): v is number => v !== undefined)
        return [p.xref, n.length ? n.reduce((a, b) => a + b, 0) / n.length : index.get(p.xref)!]
      }))
      r.sort((a, b) => score.get(a.xref)! - score.get(b.xref)!)
      // keep spouses side by side
      for (let i = 0; i < r.length; i++) for (const s of spousesOf(t, r[i])) {
        const j = s.spouse ? r.indexOf(s.spouse) : -1
        if (j > i + 1) r.splice(i + 1, 0, ...r.splice(j, 1))
      }
      reindex()
    }
  }
  const widest = Math.max(...rows.map((r) => r.length))
  const width = Math.max(widest * COL + 2 * PAD, 700)
  const pos = new Map<string, { x: number; y: number }>()
  rows.forEach((r, ri) => r.forEach((p, i) => pos.set(p.xref, { x: PAD + ((i + 0.5) / r.length) * (width - 2 * PAD), y: PAD + ri * ROW })))
  const fams = new Map<string, { x: number; y: number }>()
  for (const f of t.families.values()) {
    const ps = [f.husband, f.wife].map((x) => (x ? pos.get(x) : undefined)).filter(Boolean) as { x: number; y: number }[]
    const kids = f.children.map((c) => pos.get(c)).filter(Boolean) as { x: number; y: number }[]
    if (ps.length) fams.set(f.xref, { x: ps.reduce((a, b) => a + b.x, 0) / ps.length, y: Math.max(...ps.map((p) => p.y)) + ROW * 0.42 })
    else if (kids.length) fams.set(f.xref, { x: kids.reduce((a, b) => a + b.x, 0) / kids.length, y: Math.min(...kids.map((k) => k.y)) - ROW * 0.58 })
  }
  return { pos, fams, width, height: PAD * 2 + (rows.length - 1) * ROW + 20 }
}

export default function NetworkPage() {
  const { tree, error, reload } = useTree()
  const [mode, setMode] = useState<"family" | "shared">("family")
  const [sel, setSel] = useState<string | null>(null)

  const data = useMemo(() => {
    if (!tree) return null
    const home = homePerson(tree)
    if (!home) return null
    return { home, lay: layout(tree, home), shared: sharedResidences(tree) }
  }, [tree])

  if (!tree || !data) return <Page><PageHeader title="Network" /><TreeState error={error} reload={reload} /></Page>
  const { lay, shared } = data
  const P = (x: string) => lay.pos.get(x)!
  const inShared = new Set(shared.flatMap((h) => h.people.map((p) => p.xref)))
  const open = (p: Individual) => issuesOf(tree, p).filter((i) => !i.soft)
  const leads = [...tree.people.values()].filter((p) => issuesOf(tree, p).some((i) => i.key === "adoption"))
  const selected = tree.people.get(sel || "") || data.home

  return (
    <Page>
      <PageHeader
        title="Network"
        intro={`How the ${tree.people.size} people connect. Switch to shared records to see who was at the same place in the same year, which often points to one household.`}
        actions={
          <div role="tablist" aria-label="Connections" className="flex rounded-lg bg-plain-bg p-[3px]">
            {([["family", "Family links"], ["shared", "Shared records"]] as const).map(([id, label]) => (
              <button key={id} type="button" role="tab" aria-selected={mode === id} onClick={() => setMode(id)} className={`rounded-md px-3 py-1.5 text-[13px] font-semibold ${mode === id ? "bg-panel text-ok-ink" : "text-[#5A5E63]"}`}>{label}</button>
            ))}
          </div>
        }
      />
      <div className="flex flex-wrap items-start gap-4">
        <Panel className="min-w-0 flex-[999_1_640px] overflow-auto p-3.5">
          <svg viewBox={`0 0 ${lay.width} ${lay.height}`} width={lay.width} className="block max-w-none" role="img" aria-label="Family network">
            {mode === "family" && [...tree.families.values()].map((f) => {
              const fp = lay.fams.get(f.xref)
              if (!fp) return null
              return (
                <g key={f.xref}>
                  {[f.husband, f.wife].filter((x): x is string => !!x && lay.pos.has(x)).map((x) => <line key={x} x1={P(x).x} y1={P(x).y} x2={fp.x} y2={fp.y} stroke="#B5B0A5" strokeWidth={1.5} />)}
                  {f.children.filter((c) => lay.pos.has(c)).map((c) => <line key={c} x1={fp.x} y1={fp.y} x2={P(c).x} y2={P(c).y} stroke="#0E5F5C" strokeWidth={1.5} />)}
                  <rect x={fp.x - 4} y={fp.y - 4} width={8} height={8} fill="#B5B0A5" />
                </g>
              )
            })}
            {mode === "family" && leads.map((p) => (
              <g key={`lead-${p.xref}`}>
                <line x1={P(p.xref).x} y1={P(p.xref).y} x2={P(p.xref).x + 34} y2={P(p.xref).y - ROW * 0.5} stroke="#D08A2A" strokeWidth={1.5} strokeDasharray="5 4" />
                <rect x={P(p.xref).x + 2} y={P(p.xref).y - ROW * 0.5 - 12} width={92} height={22} rx={5} fill="#FFFBF3" stroke="#D08A2A" strokeDasharray="4 3" />
                <text x={P(p.xref).x + 48} y={P(p.xref).y - ROW * 0.5 + 3} fontSize={11} fontWeight={600} fill="#7A4A0C" textAnchor="middle">Adoptive family?</text>
              </g>
            ))}
            {mode === "shared" && shared.flatMap((h) => h.people.flatMap((a, i) => h.people.slice(i + 1).map((b) => (
              <line key={`${h.place}${h.year}${a.xref}${b.xref}`} x1={P(a.xref).x} y1={P(a.xref).y} x2={P(b.xref).x} y2={P(b.xref).y} stroke="#A0567A" strokeWidth={2.5} strokeOpacity={0.7}><title>{`${placeShort(h.place)}, ${h.year}`}</title></line>
            ))))}
            {[...tree.people.values()].map((p) => {
              const { x, y } = P(p.xref)
              const on = selected.xref === p.xref
              const dim = mode === "shared" && !inShared.has(p.xref)
              return (
                <g key={p.xref} onClick={() => setSel(p.xref)} className="cursor-pointer" opacity={dim ? 0.35 : 1} role="button" aria-label={displayName(p)}>
                  {on && <circle cx={x} cy={y} r={13} fill="none" stroke="#1D1F22" strokeWidth={2} />}
                  <circle cx={x} cy={y} r={8} fill={open(p).length ? "#D08A2A" : "#0E5F5C"} stroke="#fff" strokeWidth={2} />
                  <text x={x} y={y + 24} fontSize={12} fontWeight={on ? 700 : 500} textAnchor="middle" fill="#1D1F22" paintOrder="stroke" stroke="#fff" strokeWidth={3}>{p.names[0]?.given?.split(" ")[0] || displayName(p)}</text>
                </g>
              )
            })}
          </svg>
          <div className="mt-2 flex flex-wrap gap-4 text-xs text-muted">
            <span><span className="inline-block h-2.5 w-2.5 rounded-full bg-accent" /> Decided</span>
            <span><span className="inline-block h-2.5 w-2.5 rounded-full bg-warn" /> Open question</span>
            <span><span className="inline-block h-2 w-2 bg-[#B5B0A5]" /> Family</span>
            <span>Oldest generation at the top; the bottom row is people not connected to the home person.</span>
          </div>
        </Panel>
        <aside className="flex flex-[1_1_280px] flex-col gap-3.5 lg:max-w-[340px]">
          <Panel className="p-4">
            <Eyebrow>SELECTED</Eyebrow>
            <div className="mt-1 font-serif text-xl font-semibold">{displayName(selected)}</div>
            <div className="text-[13px] text-[#5A5E63]">{yearSpan(selected)}</div>
            <dl className="mb-0 mt-3 grid grid-cols-[110px_1fr] gap-y-1.5 text-[13px]">
              <dt className="text-muted">Status</dt><dd className="m-0">{open(selected).map((i) => i.label).join(", ") || "Decided"}</dd>
              {parentsOf(tree, selected).map((f) => <Pair key={f.family.xref} k={f.pedigree === "adopted" ? "Adoptive parents" : "Parents"} v={[f.father, f.mother].filter(Boolean).map((p) => displayName(p!)).join(" and ")} />)}
              {spousesOf(tree, selected).map((s) => <Pair key={s.family.xref} k="Spouse" v={s.spouse ? displayName(s.spouse) : "Unknown"} />)}
              {shared.filter((h) => h.people.includes(selected)).map((h) => <Pair key={h.place + h.year} k={`With, ${h.year}`} v={`${h.people.filter((p) => p !== selected).map((p) => displayName(p)).join(", ")} (${placeShort(h.place)})`} />)}
            </dl>
            <Link href={`/people/${selected.xref}`} className="mt-3 inline-block text-[13px] font-semibold">Open person</Link>
          </Panel>
          {mode === "family" ? (
            <Panel tone="warn" className="p-4">
              <SectionTitle>Leads out of the tree</SectionTitle>
              {leads.length ? <>
                <p className="mb-2 mt-0 text-[13px] text-ink-2">Adopted people whose adoptive family is not in the tree yet.</p>
                <ul className="m-0 list-none p-0 text-[13px]">{leads.map((p) => <li key={p.xref} className="border-t border-warn-line py-1.5 first:border-0"><Link href={`/people/${p.xref}?tab=family`}>{displayName(p)}</Link></li>)}</ul>
              </> : <p className="m-0 text-[13px] text-ink-2">No open adoptions.</p>}
            </Panel>
          ) : (
            <Panel className="p-4">
              <SectionTitle>Same place, same year</SectionTitle>
              <p className="mb-2 mt-0 text-xs text-muted">In a township this is often one census household: check the page and cite it once for everyone. In a city it may only mean the same town.</p>
              <ul className="m-0 list-none p-0 text-[13px]">
                {shared.map((h) => <li key={h.place + h.year} className="border-t border-line-soft py-1.5"><div className="font-semibold">{placeShort(h.place)}, {h.year}</div><div className="text-ink-2">{h.people.map((p) => displayName(p)).join(", ")}</div></li>)}
                {!shared.length && <li className="text-muted">No shared residence records.</li>}
              </ul>
            </Panel>
          )}
        </aside>
      </div>
    </Page>
  )
}

function Pair({ k, v }: { k: string; v: string }) {
  return <><dt className="text-muted">{k}</dt><dd className="m-0">{v}</dd></>
}
