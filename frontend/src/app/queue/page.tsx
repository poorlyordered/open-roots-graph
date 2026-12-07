"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { Chip, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import { buildTasks, KIND_LABELS, saveSkipped, skippedTasks, type TaskKind } from "@/lib/queue"
import { displayName, homePerson, yearSpan } from "@/lib/tree"
import { useGraph, useTree } from "@/lib/useTree"

export default function QueuePage() {
  const { tree, error, reload } = useTree()
  const { graph, graphError } = useGraph()
  const [kind, setKind] = useState<TaskKind | "all">("all")
  const [directOnly, setDirectOnly] = useState(false)
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  useEffect(() => { setSkipped(skippedTasks()) }, [])

  const tasks = useMemo(() => (tree ? buildTasks(tree, graph) : []), [tree, graph])
  if (!tree) return <Page><PageHeader title="Queue" /><TreeState error={error} reload={reload} /></Page>

  const home = homePerson(tree)
  const active = tasks.filter((t) => !skipped.has(t.id))
  const shown = active.filter((t) => (kind === "all" || t.kind === kind) && (!directOnly || t.direct))
  const kinds = (Object.keys(KIND_LABELS) as TaskKind[]).filter((k) => active.some((t) => t.kind === k))
  const toggleSkip = (id: string) => {
    const next = new Set(skipped)
    if (next.has(id)) next.delete(id)
    else next.add(id)
    setSkipped(next)
    saveSkipped(next)
  }

  return (
    <Page>
      <PageHeader title="Queue" intro={<>What to research next, worked out from your tree. Direct ancestors of {home ? displayName(home) : "the home person"} come first. A task goes away when webtrees has the answer.</>} />
      <div className="flex flex-wrap items-center gap-2 text-[13px]">
        <FilterChip on={kind === "all"} onClick={() => setKind("all")} label="All" n={active.length} />
        {kinds.map((k) => <FilterChip key={k} on={kind === k} onClick={() => setKind(k)} label={KIND_LABELS[k]} n={active.filter((t) => t.kind === k).length} />)}
        <label className="ml-2 flex items-center gap-2"><input type="checkbox" checked={directOnly} onChange={(e) => setDirectOnly(e.target.checked)} /> Direct line only</label>
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <Panel className="min-w-0 flex-[999_1_600px] overflow-hidden">
          <ol className="m-0 list-none p-0">
            {shown.map((t, n) => (
              <li key={t.id} className="flex flex-wrap items-start gap-3 border-t border-line-soft px-4 py-3 first:border-0">
                <span className="w-6 pt-0.5 text-right font-mono text-xs text-muted">{n + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-2">
                    <Link href={`/people/${t.person.xref}`} className="font-semibold">{displayName(t.person)}</Link>
                    <span className="text-xs text-muted">{yearSpan(t.person)}</span>
                    {t.direct && <Chip tone="ok">Direct line</Chip>}
                  </div>
                  <div className="mt-1 font-medium">{t.title}</div>
                  <div className="mt-0.5 text-[13px] text-ink-2">{t.detail}</div>
                </div>
                <div className="flex flex-col items-end gap-1.5">
                  <Chip tone={t.kind === "adoption" || t.kind === "graph-parents" ? "open" : "plain"}>{KIND_LABELS[t.kind]}</Chip>
                  <div className="flex gap-3 text-[13px]">
                    <Link href={`/people/${t.person.xref}${t.tab === "facts" ? "" : `?tab=${t.tab}`}`}>Open</Link>
                    {t.kind === "vital" && <Link href={`/people/${t.person.xref}?tab=research`}>Research this</Link>}
                    <button type="button" onClick={() => toggleSkip(t.id)} className="text-muted underline-offset-2 hover:underline">Skip for now</button>
                  </div>
                </div>
              </li>
            ))}
            {!shown.length && <li className="px-4 py-8 text-center text-muted">Nothing in the queue for these filters.</li>}
          </ol>
        </Panel>
        <aside className="flex flex-[1_1_260px] flex-col gap-3.5">
          <Panel className="p-4 text-[13px] text-ink-2">
            <SectionTitle>How tasks are ranked</SectionTitle>
            <p className="mb-2 mt-0">Adoptions and parents waiting in the research graph come first, then missing dates and places, gaps of 15+ years, and missing sources.</p>
            <p className="m-0">Direct ancestors count double. People who are probably living count half.</p>
            {graphError && <p className="mb-0 mt-2 text-warn-ink">The research graph did not answer, so graph leads are not shown.</p>}
            {!graph && !graphError && <p className="mb-0 mt-2 text-muted">Checking the research graph for parents not yet in the tree…</p>}
          </Panel>
          {skipped.size > 0 && (
            <Panel className="p-4">
              <SectionTitle>Skipped ({tasks.filter((t) => skipped.has(t.id)).length})</SectionTitle>
              <ul className="m-0 list-none p-0 text-[13px]">
                {tasks.filter((t) => skipped.has(t.id)).map((t) => (
                  <li key={t.id} className="flex justify-between gap-2 border-t border-line-soft py-1.5 first:border-0">
                    <span>{displayName(t.person)}: {t.title}</span>
                    <button type="button" onClick={() => toggleSkip(t.id)} className="flex-shrink-0 text-accent">Restore</button>
                  </li>
                ))}
              </ul>
              <p className="mb-0 mt-2 text-xs text-muted">Skips are kept in this browser only.</p>
            </Panel>
          )}
        </aside>
      </div>
    </Page>
  )
}

function FilterChip({ on, onClick, label, n }: { on: boolean; onClick: () => void; label: string; n: number }) {
  return (
    <button type="button" aria-pressed={on} onClick={onClick} className={`rounded-full border px-3 py-1 ${on ? "border-accent bg-ok-bg text-ok-ink" : "border-control bg-panel"}`}>
      {label} <span className="text-muted">{n}</span>
    </button>
  )
}
