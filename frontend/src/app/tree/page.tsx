"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useState } from "react"
import { Chip, Eyebrow, Page, PageHeader, Panel, TreeState } from "@/components/ui"
import { birthFamily, displayName, homePerson, issuesOf, lifeSpan, placeShort, birthOf, surnameOf, yearSpan, type Individual, type TreeIndex } from "@/lib/tree"
import { useTree } from "@/lib/useTree"

const GEN_LABELS = ["", "Parents", "Grandparents", "Great-grandparents", "2× great-grandparents", "3× great-grandparents"]

export default function TreeRoute() {
  return <Suspense fallback={<Page><p className="text-muted">Loading…</p></Page>}><TreePage /></Suspense>
}

/** Slots of a pedigree: generation g has 2^g places; a missing ancestor stays an empty slot. */
function pedigree(tree: TreeIndex, root: Individual, generations: number): (Individual | null)[][] {
  const cols: (Individual | null)[][] = [[root]]
  for (let g = 1; g < generations; g++) {
    cols.push(cols[g - 1].flatMap((child) => {
      const f = child ? birthFamily(tree, child) : undefined
      return [f?.father ?? null, f?.mother ?? null]
    }))
  }
  return cols
}

function TreePage() {
  const { tree, error, reload } = useTree()
  const params = useSearchParams()
  const router = useRouter()
  const [gens, setGens] = useState(4)
  const [selected, setSelected] = useState<string | null>(null)

  if (!tree) return <Page><PageHeader title="Tree" /><TreeState error={error} reload={reload} /></Page>
  const root = tree.people.get(params.get("root") || "") || homePerson(tree)
  if (!root) return <Page><PageHeader title="Tree" intro="The tree has no people yet." /></Page>

  const cols = pedigree(tree, root, gens)
  const sel = tree.people.get(selected || "") || root
  const everyone = [...tree.people.values()].sort((a, b) => displayName(a).localeCompare(displayName(b)))
  const found = cols.slice(1).map((c) => c.filter(Boolean).length)

  return (
    <Page>
      <PageHeader
        title="Tree"
        intro={<>Ancestors of {displayName(root)} through their birth parents. Amber cards have an open question; dashed cards are ancestors not yet in the tree.</>}
        actions={
          <div className="flex flex-wrap items-center gap-3 text-[13px]">
            <label className="flex items-center gap-2">Start from
              <select value={root.xref} onChange={(e) => { setSelected(null); router.replace(`/tree?root=${e.target.value}`) }} className="max-w-[240px] rounded-md border border-control bg-panel px-2 py-1.5">
                {everyone.map((p) => <option key={p.xref} value={p.xref}>{displayName(p)} {yearSpan(p) && `(${yearSpan(p)})`}</option>)}
              </select>
            </label>
            <label className="flex items-center gap-2">Generations
              <select value={gens} onChange={(e) => setGens(Number(e.target.value))} className="rounded-md border border-control bg-panel px-2 py-1.5">
                {[3, 4, 5, 6].map((n) => <option key={n}>{n}</option>)}
              </select>
            </label>
          </div>
        }
      />
      <div className="flex flex-wrap items-start gap-4">
        <Panel className="min-w-0 flex-[999_1_640px] overflow-x-auto p-4">
          <div className="flex gap-3" style={{ minWidth: gens * 190 }}>
            {cols.map((col, g) => (
              <div key={g} className="flex min-w-[170px] flex-1 flex-col">
                <div className="mb-2 text-[11px] tracking-[.06em] text-muted">
                  {g === 0 ? "START" : `${GEN_LABELS[g]?.toUpperCase() || `GENERATION ${g}`} · ${found[g - 1]}/${col.length}`}
                </div>
                <div className="flex flex-1 flex-col" style={{ minHeight: Math.max(...cols.map((c) => c.length)) * 58 }}>
                  {col.map((p, n) => (
                    <div key={n} className="flex flex-1 items-center py-1">
                      {p ? <Card tree={tree} p={p} on={sel.xref === p.xref} pick={() => setSelected(p.xref)} /> : <Empty />}
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </Panel>
        <aside className="flex flex-[1_1_260px] flex-col gap-3.5">
          <Panel className="p-4" >
            <Eyebrow>SELECTED</Eyebrow>
            <div className="mt-1 font-serif text-xl font-semibold">{displayName(sel)}</div>
            <div className="mt-0.5 text-[13px] text-[#5A5E63]">{lifeSpan(sel)}</div>
            {placeShort(birthOf(sel)?.place) && <div className="text-[13px] text-[#5A5E63]">Born in {placeShort(birthOf(sel)?.place)}</div>}
            <div className="mt-2.5 flex flex-wrap gap-1.5">
              {issuesOf(tree, sel).map((i) => <Chip key={i.key} tone={i.soft ? "plain" : "open"}>{i.label}</Chip>)}
            </div>
            <div className="mt-3 flex flex-wrap gap-3 text-[13px]">
              <Link href={`/people/${sel.xref}`} className="font-semibold">Open person</Link>
              {sel.xref !== root.xref && <Link href={`/tree?root=${sel.xref}`}>Start the tree here</Link>}
            </div>
          </Panel>
          <Panel className="p-4">
            <h2 className="m-0 mb-2 text-[15px] font-semibold">Ancestors found</h2>
            {found.map((n, i) => (
              <div key={i} className="flex justify-between border-t border-line-soft py-1.5 text-[13px] first-of-type:border-0">
                <span>{GEN_LABELS[i + 1] || `Generation ${i + 1}`}</span>
                <span className="font-mono text-xs">{n} of {2 ** (i + 1)}</span>
              </div>
            ))}
            <p className="mb-0 mt-2 text-xs text-muted">Counted through birth parents. Surname line: {surnameOf(root) || "none"}.</p>
          </Panel>
        </aside>
      </div>
    </Page>
  )
}

function Card({ tree, p, on, pick }: { tree: TreeIndex; p: Individual; on: boolean; pick: () => void }) {
  const issues = issuesOf(tree, p).filter((i) => !i.soft)
  return (
    <button type="button" onClick={pick} aria-pressed={on}
      className={`w-full rounded-lg border-2 bg-panel px-2.5 py-1.5 text-left ${issues.length ? "border-warn" : "border-accent"} ${on ? "ring-2 ring-ink ring-offset-1" : ""}`}>
      <div className="truncate text-[13px] font-semibold">{displayName(p)}</div>
      <div className="truncate text-xs text-muted">{yearSpan(p) || "dates unknown"}{issues[0] ? ` · ${issues[0].label.toLowerCase()}` : ""}</div>
    </button>
  )
}

function Empty() {
  return <div className="w-full rounded-lg border-2 border-dashed border-control px-2.5 py-1.5 text-xs text-muted">Not in tree</div>
}
