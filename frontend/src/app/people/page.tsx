"use client"

import Link from "next/link"
import { useMemo, useState } from "react"
import { Chip, Page, PageHeader, Panel, TreeState } from "@/components/ui"
import { birthOf, birthYear, dateText, deathOf, displayName, factCitationCount, issuesOf, likelyLiving, placeShort, surnameOf } from "@/lib/tree"
import { useTree } from "@/lib/useTree"

export default function PeoplePage() {
  const { tree, error, reload } = useTree()
  const [q, setQ] = useState("")
  const [surname, setSurname] = useState("")
  const [onlyOpen, setOnlyOpen] = useState(false)

  const rows = useMemo(() => {
    if (!tree) return []
    return [...tree.people.values()]
      .map((p) => ({ p, issues: issuesOf(tree, p) }))
      .sort((a, b) => surnameOf(a.p).localeCompare(surnameOf(b.p)) || (birthYear(a.p) ?? 9999) - (birthYear(b.p) ?? 9999))
  }, [tree])

  const surnames = useMemo(() => [...new Set(rows.map((r) => surnameOf(r.p)).filter(Boolean))].sort(), [rows])

  const shown = rows.filter(({ p, issues }) => {
    const text = q.trim().toLowerCase()
    if (text && !p.names.some((n) => n.display.toLowerCase().includes(text))) return false
    if (surname && !p.names.some((n) => n.surname === surname)) return false
    if (onlyOpen && !issues.some((i) => !i.soft)) return false
    return true
  })

  if (!tree) return <Page><PageHeader title="People" /><TreeState error={error} reload={reload} /></Page>

  const openCount = rows.filter((r) => r.issues.some((i) => !i.soft)).length
  return (
    <Page>
      <PageHeader title="People" intro={`${rows.length} people in your webtrees tree. ${openCount} have an open question.`} />
      <div className="flex flex-wrap items-center gap-3">
        <label className="flex flex-1 basis-64 items-center rounded-lg border border-control bg-panel px-3 py-2">
          <span className="sr-only">Filter by name</span>
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Filter by any name, including birth and married names" className="flex-1 border-0 bg-transparent outline-none" />
        </label>
        <label className="flex items-center gap-2 text-[13px]">Surname
          <select value={surname} onChange={(e) => setSurname(e.target.value)} className="rounded-md border border-control bg-panel px-2 py-1.5">
            <option value="">All</option>
            {surnames.map((s) => <option key={s}>{s}</option>)}
          </select>
        </label>
        <label className="flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={onlyOpen} onChange={(e) => setOnlyOpen(e.target.checked)} /> Only open questions
        </label>
      </div>
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[820px] border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-3.5 py-3 font-semibold">Name</th>
              <th className="px-3.5 py-3 font-semibold">Born</th>
              <th className="px-3.5 py-3 font-semibold">Died</th>
              <th className="px-3.5 py-3 font-semibold">Birthplace</th>
              <th className="px-3.5 py-3 font-semibold">Sources</th>
              <th className="px-3.5 py-3 font-semibold">Open questions</th>
            </tr>
          </thead>
          <tbody>
            {shown.map(({ p, issues }) => {
              const b = birthOf(p), d = deathOf(p)
              const others = p.names.slice(1).map((n) => n.display).filter((n) => n !== displayName(p))
              const facts = factCitationCount(p)
              return (
                <tr key={p.xref} className="border-t border-line-soft align-top hover:bg-accent-soft">
                  <td className="px-3.5 py-3">
                    <Link href={`/people/${p.xref}`} className="font-semibold">{displayName(p)}</Link>
                    {others.length > 0 && <div className="mt-0.5 text-xs text-muted">also {others.join(" · ")}</div>}
                  </td>
                  <td className="px-3.5 py-3">{b?.date ? dateText(b.date) : "—"}</td>
                  <td className="px-3.5 py-3">{d?.date ? dateText(d.date) : likelyLiving(p) ? <span className="text-muted">likely living</span> : d ? "date unknown" : "—"}</td>
                  <td className="px-3.5 py-3">{placeShort(b?.place) || "—"}</td>
                  <td className="px-3.5 py-3">
                    {p.citations.length + facts}
                    {p.citations.length > 0 && facts === 0 && <div className="text-xs text-warn-ink">none on facts</div>}
                  </td>
                  <td className="px-3.5 py-3"><div className="flex flex-wrap gap-1.5">{issues.length ? issues.map((i) => <Chip key={i.key} tone={i.soft ? "plain" : "open"}>{i.label}</Chip>) : <Chip tone="ok">None</Chip>}</div></td>
                </tr>
              )
            })}
            {!shown.length && <tr><td colSpan={6} className="px-3.5 py-6 text-center text-muted">No one matches these filters.</td></tr>}
          </tbody>
        </table>
      </Panel>
    </Page>
  )
}
