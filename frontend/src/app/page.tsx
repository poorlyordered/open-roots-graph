"use client"

import Link from "next/link"
import { useEffect, useMemo, useState } from "react"
import { Chip, Eyebrow, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import { loadGraphPeople } from "@/lib/graph"
import { reviewName } from "@/lib/names"
import { buildTasks, KIND_LABELS, skippedTasks } from "@/lib/queue"
import { ACCESS_LABELS, loadLeads, loadUsage, type Lead, type Usage } from "@/lib/research"
import { allEvents, displayName, homePerson, issuesOf, lifeSpan, recentPeople, sourceUses, type Individual } from "@/lib/tree"
import { useGraph, useTree } from "@/lib/useTree"

export default function ResearchDesk() {
  const { tree, error, reload } = useTree()
  const { graph } = useGraph()
  const [recent, setRecent] = useState<string[]>([])
  const [toReview, setToReview] = useState<number | null>(null)
  const [skipped, setSkipped] = useState<Set<string>>(new Set())
  const [leads, setLeads] = useState<Lead[] | null>(null)
  const [usage, setUsage] = useState<Usage | null>(null)

  useEffect(() => { setRecent(recentPeople()); setSkipped(skippedTasks()) }, [])
  useEffect(() => {
    loadLeads().then((r) => setLeads(r.data)).catch(() => setLeads(null))
    loadUsage().then(setUsage).catch(() => setUsage(null))
  }, [])
  useEffect(() => {
    loadGraphPeople().then((people) => setToReview(people.filter((p) => reviewName(p.name)).length)).catch(() => setToReview(null))
  }, [])

  const tasks = useMemo(() => (tree ? buildTasks(tree, graph).filter((t) => !skipped.has(t.id)) : []), [tree, graph, skipped])
  if (!tree) return <Page><PageHeader title="Research desk" /><TreeState error={error} reload={reload} /></Page>

  const recentPeopleList = recent.map((x) => tree.people.get(x)).filter(Boolean) as Individual[]
  const focus = recentPeopleList[0] || homePerson(tree)
  const events = allEvents(tree)
  const cited = events.filter((e) => e.fact.citations.length).length
  const open = [...tree.people.values()].filter((p) => issuesOf(tree, p).some((i) => !i.soft)).length
  const citations = [...sourceUses(tree).values()].reduce((n, u) => n + u.citations, 0)

  const tiles: [string, string, string, string?][] = [
    ["People", String(tree.people.size), `${tree.families.size} families`, "/people"],
    ["Events", String(events.length), `${cited} cited to a source`, "/statistics"],
    ["Sources", String(tree.sources.size), `${citations} citations`, "/sources"],
    ["Open questions", String(open), "people with one or more", "/queue"],
    ["Waiting for review", toReview === null ? "…" : String(toReview), "names in the research graph", "/review"],
  ]

  return (
    <Page>
      <PageHeader title="Research desk" intro={`${tree.snap.title || "Your tree"} in webtrees, read at ${new Date(tree.snap.generated_at).toLocaleTimeString()}.`} />
      <div className="flex flex-wrap gap-3">
        {tiles.map(([label, value, sub, href]) => (
          <Link key={label} href={href || "#"} className="flex-[1_1_160px] rounded-[10px] border border-line bg-panel px-4 py-3.5 text-ink no-underline hover:border-accent">
            <div className="text-xs text-muted">{label}</div>
            <div className="mt-0.5 font-serif text-[30px] font-semibold">{value}</div>
            <div className="text-xs text-muted">{sub}</div>
          </Link>
        ))}
      </div>
      <div className="flex flex-wrap items-start gap-4">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-4">
          {focus && (
            <Panel className="p-5">
              <Eyebrow>{recentPeopleList[0] ? "CONTINUE WHERE YOU LEFT OFF" : "START WITH YOUR HOME PERSON"}</Eyebrow>
              <div className="mt-1 font-serif text-[24px] font-semibold">{displayName(focus)}</div>
              <div className="text-[13px] text-ink-2">{lifeSpan(focus)}</div>
              <div className="mt-2.5 flex flex-wrap gap-1.5">{issuesOf(tree, focus).map((i) => <Chip key={i.key} tone={i.soft ? "plain" : "open"}>{i.label}</Chip>)}</div>
              <div className="mt-3.5 flex flex-wrap gap-4 text-[13px] font-semibold">
                <Link href={`/people/${focus.xref}`}>Open person</Link>
                <Link href={`/people/${focus.xref}?tab=timeline`}>Timeline</Link>
                <Link href={`/people/${focus.xref}?tab=evidence`}>Evidence</Link>
              </div>
            </Panel>
          )}
          {leads && leads.length > 0 && (
            <Panel className="overflow-hidden">
              <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 pb-1 pt-3.5"><SectionTitle>Follow-ups</SectionTitle>
                <span className="text-xs text-muted">{leads.length} open lead{leads.length === 1 ? "" : "s"} from research</span></div>
              <ol className="m-0 list-none p-0">
                {leads.slice(0, 6).map((l) => (
                  <li key={l.id} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line-soft px-4 py-2.5 text-[13px]">
                    <span><Link href={`/people/${l.xref}?tab=research`} className="font-semibold">{l.name}</Link> · {l.title}
                      <span className="block text-xs text-muted">{l.subject} · {l.where}</span></span>
                    <span className="flex gap-1.5">
                      {l.status === "in_progress" && <Chip tone="info">In progress</Chip>}
                      <Chip tone={l.priority === "high" ? "open" : "plain"}>{l.priority}</Chip>
                      <Chip tone={l.access === "free" ? "ok" : "plain"}>{ACCESS_LABELS[l.access] ?? l.access}</Chip>
                    </span>
                  </li>
                ))}
              </ol>
            </Panel>
          )}
          <Panel className="overflow-hidden">
            <div className="flex items-baseline justify-between px-4 pb-1 pt-3.5"><SectionTitle>Next in the queue</SectionTitle><Link href="/queue" className="text-[13px]">All {tasks.length} tasks</Link></div>
            <ol className="m-0 list-none p-0">
              {tasks.slice(0, 6).map((t) => (
                <li key={t.id} className="flex flex-wrap items-baseline justify-between gap-2 border-t border-line-soft px-4 py-2.5">
                  <span><Link href={`/people/${t.person.xref}${t.tab === "facts" ? "" : `?tab=${t.tab}`}`} className="font-semibold">{displayName(t.person)}</Link> · {t.title}</span>
                  <Chip tone={t.kind === "adoption" || t.kind === "graph-parents" ? "open" : "plain"}>{KIND_LABELS[t.kind]}</Chip>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
        <aside className="flex flex-[1_1_280px] flex-col gap-4">
          <Panel className="p-4">
            <SectionTitle>Recently opened</SectionTitle>
            {recentPeopleList.length ? (
              <ul className="m-0 list-none p-0 text-[13px]">{recentPeopleList.map((p) => <li key={p.xref} className="py-1"><Link href={`/people/${p.xref}`}>{displayName(p)}</Link></li>)}</ul>
            ) : <p className="m-0 text-[13px] text-muted">People you open will be listed here.</p>}
          </Panel>
          {usage && (
            <Panel className="p-4 text-[13px]">
              <SectionTitle>Research today</SectionTitle>
              <p className="m-0 text-ink-2">{usage.runs} of {usage.limits.runs_per_day} runs · {usage.web_searches} web searches · {Math.round(usage.seconds / 60)} min</p>
            </Panel>
          )}
          <Panel tone="warn" className="p-4 text-[13px] text-ink-2">
            <SectionTitle>Quality at a glance</SectionTitle>
            <p className="m-0">{cited} of {events.length} events cite a source directly. Most sources are attached to whole people; linking them to facts is the biggest quality win.</p>
            <Link href="/statistics" className="mt-2 inline-block font-semibold">See statistics</Link>
          </Panel>
        </aside>
      </div>
    </Page>
  )
}
