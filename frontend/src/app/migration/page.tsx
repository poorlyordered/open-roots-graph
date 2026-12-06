"use client"

import Link from "next/link"
import { useCallback, useEffect, useMemo, useState } from "react"
import { Button, Chip, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import { birthYear, displayName, ownEvents, placeParts, surnameOf, TREE, type Individual, type LifeEvent, type TreeIndex } from "@/lib/tree"
import { useTree } from "@/lib/useTree"

type Geo = { places: Record<string, [number, number] | null>; unlocated: string[]; locating: boolean }
type Stop = { e: LifeEvent; year: number; place: string; at: [number, number] }

const MOVE_TAGS = new Set(["BIRT", "CHR", "BAPM", "RESI", "CENS", "DEAT", "IMMI", "EMIG", "NATU", "OCCU", "EDUC"])
const short = (p: string) => placeParts(p)[0]

function stopsOf(t: TreeIndex, p: Individual, geo: Geo): Stop[] {
  return ownEvents(t, p)
    .filter((e) => MOVE_TAGS.has(e.tag) && e.date.year !== null && e.place && geo.places[e.place])
    .sort((a, b) => a.date.sort - b.date.sort)
    .map((e) => ({ e, year: e.date.year!, place: e.place!, at: geo.places[e.place!]! }))
}

export default function MigrationPage() {
  const { tree, error, reload } = useTree()
  const [geo, setGeo] = useState<Geo | null>(null)
  const [geoError, setGeoError] = useState<string | null>(null)
  const [sel, setSel] = useState("all")

  const loadGeo = useCallback(() => {
    fetch(`/api/webtrees/trees/${encodeURIComponent(TREE)}/geo`, { cache: "no-store" })
      .then(async (r) => { if (!r.ok) throw new Error(`HTTP ${r.status}`); setGeo(await r.json()) })
      .catch((e: Error) => setGeoError(e.message))
  }, [])
  useEffect(() => { loadGeo() }, [loadGeo])
  useEffect(() => {
    if (!geo?.locating) return
    const id = setTimeout(loadGeo, 5000)
    return () => clearTimeout(id)
  }, [geo, loadGeo])

  const locate = async () => {
    const r = await fetch(`/api/webtrees/trees/${encodeURIComponent(TREE)}/geo/locate`, { method: "POST", headers: { "X-Research-Workspace": "research-v1" } })
    if (r.ok) setGeo(await r.json())
    else setGeoError(`Could not start locating places (HTTP ${r.status}).`)
  }

  const groups = useMemo(() => {
    if (!tree) return []
    const bySurname = new Map<string, string[]>()
    for (const p of tree.people.values()) {
      const s = surnameOf(p) || "No surname"
      bySurname.set(s, [...(bySurname.get(s) || []), p.xref])
    }
    return [["all", "Everyone", [...tree.people.keys()]] as const, ...[...bySurname.entries()].sort((a, b) => b[1].length - a[1].length).map(([s, ids]) => [`s:${s}`, `${s} surname`, ids] as const)]
  }, [tree])

  if (!tree) return <Page><PageHeader title="Migration map" /><TreeState error={error} reload={reload} /></Page>

  const group = groups.find((g) => g[0] === sel)
  const ids = sel.startsWith("p:") ? [sel.slice(2)] : group ? [...group[2]] : []
  const people = [...tree.people.values()].sort((a, b) => (birthYear(a) ?? 9999) - (birthYear(b) ?? 9999))
  const chosen = people.filter((p) => ids.includes(p.xref))
  const others = people.filter((p) => !ids.includes(p.xref))

  return (
    <Page>
      <PageHeader title="Migration map" intro="Where each person was, in date order. A move is drawn between two records and happened in the years between them. Marriage and burial places are not counted as moves." />
      {geoError && <Panel tone="warn" className="p-4 text-[13px] text-warn-ink">Place coordinates could not be read: {geoError}</Panel>}
      {geo && geo.unlocated.length > 0 && (
        <Panel tone="warn" className="flex flex-wrap items-center justify-between gap-3 p-4 text-[13px]">
          <span className="text-ink-2">
            {geo.locating ? `Locating places… ${geo.unlocated.length} left. This takes about a second each.` : `${geo.unlocated.length} of ${geo.unlocated.length + Object.keys(geo.places).length} places have no map position yet.`}
            {" "}Locating sends each place name (not people) to OpenStreetMap Nominatim; results are kept on the server.
          </span>
          {!geo.locating && <Button primary onClick={locate}>Locate {geo.unlocated.length} places</Button>}
        </Panel>
      )}
      <div className="flex flex-wrap items-start gap-4">
        <Panel className="flex-[1_1_200px] p-3 lg:max-w-[230px]">
          <SectionTitle>Show</SectionTitle>
          {groups.map(([id, label, list]) => (
            <button key={id} type="button" aria-pressed={sel === id} onClick={() => setSel(id)} className={`flex w-full justify-between rounded-md px-2 py-1.5 text-left text-[13px] font-semibold ${sel === id ? "bg-ok-bg text-ok-ink" : ""}`}>
              {label} <span className="font-normal text-muted">{list.length}</span>
            </button>
          ))}
          <div className="px-2 pb-1 pt-2.5 text-[11px] tracking-[.06em] text-muted">ONE PERSON</div>
          <div className="max-h-[360px] overflow-y-auto">
            {people.map((p) => (
              <button key={p.xref} type="button" aria-pressed={sel === `p:${p.xref}`} onClick={() => setSel(`p:${p.xref}`)} className={`block w-full truncate rounded-md px-2 py-1 text-left text-[13px] ${sel === `p:${p.xref}` ? "bg-ok-bg text-ok-ink" : "text-ink-2"}`}>{displayName(p)}</button>
            ))}
          </div>
        </Panel>
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
          {geo ? <MapView tree={tree} geo={geo} chosen={chosen} others={others} single={sel.startsWith("p:")} /> : <Panel className="p-6 text-muted">Reading place positions…</Panel>}
          {geo && <Moves tree={tree} geo={geo} chosen={chosen} />}
        </div>
      </div>
    </Page>
  )
}

function MapView({ tree, geo, chosen, others, single }: { tree: TreeIndex; geo: Geo; chosen: Individual[]; others: Individual[]; single: boolean }) {
  const routes = chosen.map((p) => stopsOf(tree, p, geo))
  const dim = others.map((p) => stopsOf(tree, p, geo))
  const pts = routes.flat().map((s) => s.at)
  const all = pts.length ? pts : dim.flat().map((s) => s.at)
  if (!all.length) return <Panel className="p-6 text-center text-muted">No located places for this selection yet.</Panel>

  const W = 1000, H = 600, PAD = 60
  const lats = all.map((a) => a[0]), lngs = all.map((a) => a[1])
  const midLat = (Math.min(...lats) + Math.max(...lats)) / 2
  const k = Math.cos((midLat * Math.PI) / 180)
  const minX = Math.min(...lngs) * k, maxX = Math.max(...lngs) * k, minY = -Math.max(...lats), maxY = -Math.min(...lats)
  const scale = Math.min((W - 2 * PAD) / Math.max(maxX - minX, 0.5), (H - 2 * PAD) / Math.max(maxY - minY, 0.5))
  const ox = (W - (maxX - minX) * scale) / 2, oy = (H - (maxY - minY) * scale) / 2
  const xy = (a: [number, number]) => [ox + (a[1] * k - minX) * scale, oy + (-a[0] - minY) * scale] as const
  const path = (s: Stop[]) => s.length > 1 ? "M" + s.map((x) => xy(x.at).map((v) => v.toFixed(1)).join(" ")).join(" L") : ""
  const used = new Map<string, number>()
  routes.flat().forEach((s) => used.set(s.place, (used.get(s.place) || 0) + 1))
  const labels = single ? routes[0].filter((s, i, a) => i === 0 || a[i - 1].place !== s.place) : []

  return (
    <Panel className="p-3.5">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full rounded-lg bg-[#EEF1EE]" role="img" aria-label="Map of moves">
        {dim.map((s, i) => <path key={`d${i}`} d={path(s)} fill="none" stroke="#9FB8B5" strokeWidth={1.5} />)}
        {routes.map((s, i) => <path key={`r${i}`} d={path(s)} fill="none" stroke="#D08A2A" strokeWidth={3} strokeLinecap="round" strokeLinejoin="round" />)}
        {[...used.entries()].map(([place, n]) => {
          const [x, y] = xy(geo.places[place]!)
          return <g key={place}><title>{place}</title><circle cx={x} cy={y} r={5 + Math.sqrt(n) * 2.5} fill="#D08A2A" stroke="#fff" strokeWidth={2} />
            {!single && used.size <= 30 && <text x={x + 9} y={y + 4} fontSize={12} fill="#3A3D41">{short(place)}</text>}</g>
        })}
        {labels.map((s, i) => {
          const [x, y] = xy(s.at)
          return <text key={i} x={x + 10} y={y - 6 + (i % 2) * 16} fontSize={13} fontWeight={600} fill="#5C3A0A">{i + 1} · {s.year} {short(s.place)}</text>
        })}
      </svg>
      <p className="mb-0 mt-2 text-xs text-muted">Amber: the selection’s routes. Pale lines: everyone else. A place with only a county or state is drawn at its centre. Map tiles are not loaded; the view fits the places shown.</p>
    </Panel>
  )
}

function Moves({ tree, geo, chosen }: { tree: TreeIndex; geo: Geo; chosen: Individual[] }) {
  const moves = chosen.flatMap((p) => {
    const s = ownEvents(tree, p).filter((e) => MOVE_TAGS.has(e.tag) && e.date.year !== null && e.place).sort((a, b) => a.date.sort - b.date.sort)
    const out: { p: Individual; a: LifeEvent; b: LifeEvent }[] = []
    for (let i = 1; i < s.length; i++) if (s[i].place !== s[i - 1].place) out.push({ p, a: s[i - 1], b: s[i] })
    return out
  }).sort((x, y) => x.a.date.sort - y.a.date.sort)
  const missing = new Set(chosen.flatMap((p) => ownEvents(tree, p).filter((e) => e.place && !geo.places[e.place]).map((e) => e.place!)))
  return (
    <Panel className="overflow-hidden">
      <div className="flex items-baseline justify-between px-4 pb-1.5 pt-3.5"><SectionTitle>Moves</SectionTitle><span className="text-xs text-muted">{moves.length} {moves.length === 1 ? "move" : "moves"}{missing.size ? ` · ${missing.size} places not on the map` : ""}</span></div>
      <div className="max-h-[340px] overflow-y-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead><tr className="text-left text-xs text-muted"><th className="px-4 py-2 font-semibold">Person</th><th className="px-2 py-2 font-semibold">From</th><th className="px-2 py-2 font-semibold">To</th><th className="px-2 py-2 font-semibold">Moved between</th><th className="px-4 py-2" /></tr></thead>
          <tbody>
            {moves.map(({ p, a, b }, i) => {
              const span = b.date.year! - a.date.year!
              return (
                <tr key={i} className="border-t border-line-soft">
                  <td className="px-4 py-2 font-semibold">{displayName(p)}</td>
                  <td className="px-2 py-2">{short(a.place!)}</td>
                  <td className="px-2 py-2">{short(b.place!)}</td>
                  <td className={`px-2 py-2 font-mono text-xs ${span >= 10 ? "text-warn-ink" : ""}`}>{a.date.year}–{b.date.year}{span ? ` (${span} yrs)` : ""}</td>
                  <td className="px-4 py-2 text-right">{span >= 10 && <Link href={`/people/${p.xref}?tab=timeline`}><Chip tone="open">Narrow it down</Chip></Link>}</td>
                </tr>
              )
            })}
            {!moves.length && <tr><td colSpan={5} className="px-4 py-6 text-center text-muted">No moves recorded for this selection.</td></tr>}
          </tbody>
        </table>
      </div>
    </Panel>
  )
}
