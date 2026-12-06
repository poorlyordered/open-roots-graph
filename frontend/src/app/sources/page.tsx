"use client"

import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import { Suspense, useMemo, useState } from "react"
import { Chip, Eyebrow, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import { displayName, sourceKind, sourceUses, yearSpan, type SourceKind } from "@/lib/tree"
import { useTree } from "@/lib/useTree"

const KIND = {
  original: { label: "Original", tone: "ok", text: "An image of a record made at the time, such as a census page or certificate." },
  derivative: { label: "Derivative", tone: "info", text: "An index or transcription. Good for finding the original; check the original before relying on it." },
  authored: { label: "Authored", tone: "open", text: "Someone else’s conclusions, such as member trees or memorial pages. Leads only." },
  unknown: { label: "Not sure", tone: "plain", text: "The title does not say what kind of source this is." },
} as const

export default function SourcesRoute() {
  return <Suspense fallback={<Page><p className="text-muted">Loading…</p></Page>}><SourcesPage /></Suspense>
}

function SourcesPage() {
  const { tree, error, reload } = useTree()
  const params = useSearchParams()
  const router = useRouter()
  const [kind, setKind] = useState<SourceKind | "all">("all")

  const rows = useMemo(() => {
    if (!tree) return []
    return [...sourceUses(tree).values()]
      .map((u) => ({ ...u, kind: sourceKind(u.source.title) }))
      .sort((a, b) => b.citations - a.citations || (a.source.title || "").localeCompare(b.source.title || ""))
  }, [tree])

  if (!tree) return <Page><PageHeader title="Sources" /><TreeState error={error} reload={reload} /></Page>

  const shown = rows.filter((r) => kind === "all" || r.kind === kind)
  const sel = rows.find((r) => r.source.xref === params.get("s"))
  const total = rows.reduce((n, r) => n + r.citations, 0)
  const onFacts = rows.reduce((n, r) => n + r.onFacts, 0)
  const weakest = [...tree.people.values()].filter((p) => {
    const ids = [...p.citations, ...p.facts.flatMap((f) => f.citations)].map((c) => c.source).filter(Boolean) as string[]
    return ids.length > 0 && ids.every((x) => sourceKind(tree.sources.get(x)?.title || null) === "authored")
  })
  const unsourced = [...tree.people.values()].filter((p) => !p.citations.length && !p.facts.some((f) => f.citations.length))

  return (
    <Page>
      <PageHeader title="Sources" intro={`${rows.length} sources with ${total} citations. ${onFacts} of them are on a specific fact; the rest are on a whole person or family.`} />
      <div className="flex flex-wrap gap-2 text-[13px]">
        {(["all", "original", "derivative", "authored", "unknown"] as const).map((k) => {
          const n = k === "all" ? rows.length : rows.filter((r) => r.kind === k).length
          if (k === "unknown" && !n) return null
          return (
            <button key={k} type="button" aria-pressed={kind === k} onClick={() => setKind(k)}
              className={`rounded-full border px-3 py-1 ${kind === k ? "border-accent bg-ok-bg text-ok-ink" : "border-control bg-panel"}`}>
              {k === "all" ? "All" : KIND[k].label} <span className="text-muted">{n}</span>
            </button>
          )
        })}
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <Panel className="min-w-0 flex-[999_1_600px] overflow-x-auto">
          <table className="w-full min-w-[620px] border-collapse text-[13px]">
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="px-3.5 py-3 font-semibold">Source</th>
                <th className="px-3.5 py-3 font-semibold" title="Guessed from the title">Kind</th>
                <th className="px-3.5 py-3 font-semibold">Citations</th>
                <th className="px-3.5 py-3 font-semibold">People</th>
                <th className="px-3.5 py-3 font-semibold">On facts</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((r) => (
                <tr key={r.source.xref} className={`border-t border-line-soft align-top ${sel?.source.xref === r.source.xref ? "bg-accent-soft" : ""}`}>
                  <td className="px-3.5 py-3">
                    <button type="button" onClick={() => router.replace(`/sources?s=${r.source.xref}`, { scroll: false })} className="text-left font-semibold text-accent">{r.source.title || r.source.xref}</button>
                    {r.source.author && <div className="text-xs text-muted">{r.source.author}</div>}
                  </td>
                  <td className="px-3.5 py-3"><Chip tone={KIND[r.kind].tone}>{KIND[r.kind].label}</Chip></td>
                  <td className="px-3.5 py-3">{r.citations}</td>
                  <td className="px-3.5 py-3">{r.people.size}</td>
                  <td className="px-3.5 py-3">{r.onFacts ? r.onFacts : <span className="text-warn-ink">0</span>}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Panel>
        <aside className="flex flex-[1_1_280px] flex-col gap-3.5">
          {sel ? (
            <Panel className="p-4">
              <Eyebrow>SELECTED SOURCE</Eyebrow>
              <div className="mt-1 font-serif text-lg font-semibold leading-snug">{sel.source.title || sel.source.xref}</div>
              <div className="mt-2"><Chip tone={KIND[sel.kind].tone}>{KIND[sel.kind].label}</Chip></div>
              <p className="mb-2 mt-2 text-[13px] text-ink-2">{KIND[sel.kind].text}</p>
              {sel.source.publication && <p className="m-0 text-xs text-muted">{sel.source.publication}</p>}
              <h3 className="mb-1 mt-3 text-[13px] font-semibold">Cited for</h3>
              <ul className="m-0 list-none p-0 text-[13px]">
                {[...sel.people].map((x) => tree.people.get(x)).filter(Boolean).map((p) => (
                  <li key={p!.xref} className="border-t border-line-soft py-1"><Link href={`/people/${p!.xref}?tab=evidence`}>{displayName(p!)}</Link> <span className="text-xs text-muted">{yearSpan(p!)}</span></li>
                ))}
                {sel.families.size > 0 && <li className="border-t border-line-soft py-1 text-muted">and {sel.families.size} {sel.families.size === 1 ? "family" : "families"}</li>}
              </ul>
            </Panel>
          ) : (
            <Panel className="p-4 text-[13px] leading-relaxed text-ink-2">
              <SectionTitle>Kinds of source</SectionTitle>
              {(["original", "derivative", "authored"] as const).map((k) => <p key={k} className="mb-2 mt-0"><strong className="font-semibold">{KIND[k].label}:</strong> {KIND[k].text}</p>)}
              <p className="m-0 text-xs text-muted">The kind is a first guess from each title.</p>
            </Panel>
          )}
          <Panel tone="warn" className="p-4">
            <SectionTitle>Weakest support</SectionTitle>
            <p className="mb-2 mt-0 text-[13px] text-ink-2">People whose only sources are authored, and people with no source at all.</p>
            <ul className="m-0 list-none p-0 text-[13px]">
              {weakest.map((p) => <li key={p.xref} className="py-0.5"><Link href={`/people/${p.xref}?tab=evidence`}>{displayName(p)}</Link> <span className="text-xs text-warn-ink">authored only</span></li>)}
              {unsourced.map((p) => <li key={p.xref} className="py-0.5"><Link href={`/people/${p.xref}?tab=evidence`}>{displayName(p)}</Link> <span className="text-xs text-warn-ink">no sources</span></li>)}
              {!weakest.length && !unsourced.length && <li className="text-muted">Everyone has at least one original or derivative source.</li>}
            </ul>
          </Panel>
        </aside>
      </div>
    </Page>
  )
}
