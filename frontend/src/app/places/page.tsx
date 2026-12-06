"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useMemo, useState } from "react"
import { Chip, Eyebrow, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import { displayName, factLabel, parseDate, placeLevel, placeParts, placeProblems, placeState, type Fact, type Individual } from "@/lib/tree"
import { useTree } from "@/lib/useTree"

type Use = { fact: Fact; who: Individual[]; year: number | null; sort: number }
type PlaceRow = { name: string; state: string; uses: Use[]; problems: string[]; level: string }

export default function PlacesRoute() {
  return <Suspense fallback={<Page><p className="text-muted">Loading…</p></Page>}><PlacesPage /></Suspense>
}

function PlacesPage() {
  const { tree, error, reload } = useTree()
  const params = useSearchParams()
  const router = useRouter()
  const [q, setQ] = useState("")
  const [state, setState] = useState("")

  const places = useMemo(() => {
    if (!tree) return []
    const map = new Map<string, Use[]>()
    const add = (fact: Fact, who: Individual[]) => {
      if (!fact.place) return
      const d = parseDate(fact.date)
      map.set(fact.place, [...(map.get(fact.place) || []), { fact, who, year: d.year, sort: d.sort }])
    }
    for (const p of tree.people.values()) for (const f of p.facts) add(f, [p])
    for (const fam of tree.families.values()) {
      const who = [fam.husband, fam.wife].map((x) => (x ? tree.people.get(x) : undefined)).filter(Boolean) as Individual[]
      for (const f of fam.facts) add(f, who)
    }
    return [...map.entries()].map(([name, uses]): PlaceRow => {
      const level = placeLevel(name)
      const problems = placeProblems(name)
      if (level === "county") problems.push("County only, no town")
      if (level === "state") problems.push("State only, no town")
      return { name, state: placeState(name) || "No state", uses: uses.sort((a, b) => a.sort - b.sort), problems, level }
    }).sort((a, b) => a.state.localeCompare(b.state) || a.name.localeCompare(b.name))
  }, [tree])

  if (!tree) return <Page><PageHeader title="Places" /><TreeState error={error} reload={reload} /></Page>

  const states = [...new Set(places.map((p) => p.state))].map((s) => ({ s, n: places.filter((p) => p.state === s).reduce((n, p) => n + p.uses.length, 0) })).sort((a, b) => b.n - a.n)
  const shown = places.filter((p) => (!state || p.state === state) && (!q.trim() || p.name.toLowerCase().includes(q.trim().toLowerCase())))
  const sel = places.find((p) => p.name === params.get("p"))
  const toCheck = places.filter((p) => p.problems.length)
  const events = places.reduce((n, p) => n + p.uses.length, 0)

  return (
    <Page>
      <PageHeader title="Places" intro={`${places.length} places used by ${events} events. Places follow the house style: town, county, state, country.`} />
      <div className="flex flex-wrap items-start gap-4">
        <Panel className="flex-[1_1_200px] p-3.5 lg:max-w-[240px]">
          <SectionTitle>By state</SectionTitle>
          <ul className="m-0 list-none p-0">
            <li><button type="button" onClick={() => setState("")} className={`flex w-full justify-between rounded-md px-2 py-1.5 text-[13px] ${!state ? "bg-ok-bg font-semibold text-ok-ink" : ""}`}><span>All states</span><span className="font-mono text-muted">{events}</span></button></li>
            {states.map(({ s, n }) => (
              <li key={s}><button type="button" onClick={() => setState(s)} className={`flex w-full justify-between rounded-md px-2 py-1.5 text-[13px] ${state === s ? "bg-ok-bg font-semibold text-ok-ink" : ""}`}><span>{s}</span><span className="font-mono text-muted">{n}</span></button></li>
            ))}
          </ul>
          <p className="mb-0 mt-2 text-xs text-muted">Numbers are events: births, residences, marriages, deaths and burials.</p>
        </Panel>

        <div className="flex min-w-0 flex-[999_1_480px] flex-col gap-4">
          <label className="flex items-center rounded-lg border border-control bg-panel px-3 py-2">
            <span className="sr-only">Filter places</span>
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter places" className="flex-1 border-0 bg-transparent outline-none" />
          </label>
          <Panel className="overflow-hidden">
            <ul className="m-0 max-h-[560px] list-none overflow-y-auto p-0">
              {shown.map((p) => (
                <li key={p.name} className={`flex items-center justify-between gap-3 border-t border-line-soft px-4 py-2.5 first:border-0 ${sel?.name === p.name ? "bg-accent-soft" : ""}`}>
                  <button type="button" onClick={() => router.replace(`/places?p=${encodeURIComponent(p.name)}`, { scroll: false })} className="text-left">
                    <span className="font-semibold text-accent">{placeParts(p.name)[0]}</span>
                    <span className="text-muted">{placeParts(p.name).length > 1 ? `, ${placeParts(p.name).slice(1).join(", ")}` : ""}</span>
                  </button>
                  <span className="flex flex-shrink-0 items-center gap-2">
                    {p.problems.length > 0 && <Chip tone="open">{p.problems[0]}</Chip>}
                    <span className="font-mono text-xs text-muted">{p.uses.length}</span>
                  </span>
                </li>
              ))}
              {!shown.length && <li className="px-4 py-6 text-center text-muted">No places match.</li>}
            </ul>
          </Panel>
        </div>

        <aside className="flex flex-[1_1_300px] flex-col gap-3.5">
          {sel && (
            <Panel className="p-4" >
              <Eyebrow>SELECTED PLACE</Eyebrow>
              <div className="mt-1 font-serif text-lg font-semibold leading-snug">{sel.name}</div>
              <div className="mt-1 flex flex-wrap gap-1.5">{sel.problems.map((x) => <Chip key={x} tone="open">{x}</Chip>)}</div>
              <h3 className="mb-1 mt-3 text-[13px] font-semibold">Events here</h3>
              <ul className="m-0 list-none p-0">
                {sel.uses.map((u, n) => (
                  <li key={n} className="flex gap-2.5 border-t border-line-soft py-1.5 text-[13px]">
                    <span className="flex-[0_0_52px] font-mono text-xs text-muted">{u.year ?? "—"}</span>
                    <span>{u.who.map((w, i) => <span key={w.xref}>{i > 0 && " and "}<Link href={`/people/${w.xref}`}>{displayName(w)}</Link></span>)} · {factLabel(u.fact).toLowerCase()}</span>
                  </li>
                ))}
              </ul>
            </Panel>
          )}
          <Panel tone="warn" className="p-4">
            <SectionTitle>Places to check</SectionTitle>
            {toCheck.length ? (
              <ul className="m-0 list-none p-0 text-[13px]">
                {toCheck.map((p) => (
                  <li key={p.name} className="border-t border-warn-line py-1.5 first:border-0">
                    <button type="button" onClick={() => router.replace(`/places?p=${encodeURIComponent(p.name)}`, { scroll: false })} className="text-left font-semibold text-accent">{p.name}</button>
                    <div className="text-xs text-warn-ink">{p.problems.join(" · ")}</div>
                  </li>
                ))}
              </ul>
            ) : <p className="m-0 text-[13px] text-ink-2">Every place follows the house style.</p>}
            <p className="mb-0 mt-2 text-xs text-[#7A6A48]">County-only and state-only places are fine when the records say no more. A map comes with the Migration map page.</p>
          </Panel>
        </aside>
      </div>
    </Page>
  )
}
