"use client"

import Link from "next/link"
import { useParams, useRouter, useSearchParams } from "next/navigation"
import { Suspense, useEffect, useState } from "react"
import { Button, Chip, Eyebrow, Page, PageHeader, Panel, SectionTitle, TreeState } from "@/components/ui"
import {
  birthFamily, dateText, displayName, factCitationCount, factDetails, factLabel, homePerson, issuesOf, lifeSpan,
  lifeTimeline, parentsOf, placeShort, recordGaps, setHomePerson, siblingsOf, sourceKind, spousesOf, suggestFacts,
  parseDate, rememberPerson, surnameOf, yearSpan, type Fact, type Individual, type TreeIndex,
} from "@/lib/tree"
import { useTree } from "@/lib/useTree"
import { loadGraphPerson } from "@/lib/graph"
import type { IndividualDetail } from "@/lib/types"
import { ResearchTab } from "@/components/research/ResearchTab"

const TABS = [
  { id: "facts", label: "Facts" },
  { id: "evidence", label: "Evidence" },
  { id: "timeline", label: "Timeline" },
  { id: "family", label: "Family" },
  { id: "notes", label: "Notes and record" },
  { id: "research", label: "Research" },
] as const
type TabId = (typeof TABS)[number]["id"]

const KIND_TONE = { original: "ok", derivative: "info", authored: "open", unknown: "plain" } as const
const KIND_LABEL = { original: "Original", derivative: "Derivative", authored: "Authored", unknown: "Not sure" }

export default function PersonRoute() {
  return <Suspense fallback={<Page><p className="text-muted">Loading…</p></Page>}><PersonPage /></Suspense>
}

function PersonPage() {
  const { xref } = useParams<{ xref: string }>()
  const params = useSearchParams()
  const router = useRouter()
  const { tree, error, reload } = useTree()
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id || "facts") as TabId
  const known = !!tree?.people.has(xref)
  useEffect(() => { if (known) rememberPerson(xref) }, [known, xref])

  if (!tree) return <Page><PageHeader title="Person" crumbs={[{ href: "/people", label: "People" }]} /><TreeState error={error} reload={reload} /></Page>
  const person = tree.people.get(xref)
  if (!person) {
    return (
      <Page>
        <PageHeader title="Person not found" crumbs={[{ href: "/people", label: "People" }]} />
        <p>No one with the ID {xref} is in the webtrees tree. They may have been merged, removed, or hidden by privacy rules.</p>
      </Page>
    )
  }

  const issues = issuesOf(tree, person)
  const birthName = person.names.find((n) => n.type === "birth" && n.display !== displayName(person))
  const counts: Record<TabId, string> = {
    facts: String(person.facts.length),
    evidence: String(evidenceCount(tree, person)),
    timeline: "", family: "", notes: String(person.notes.length), research: "",
  }
  const pick = (id: TabId) => router.replace(`/people/${xref}${id === "facts" ? "" : `?tab=${id}`}`, { scroll: false })

  return (
    <Page>
      <PageHeader
        crumbs={[{ href: "/people", label: "People" }, { label: surnameOf(person) || "No surname" }, { label: displayName(person) }]}
        title={displayName(person)}
        intro={
          <div>
            <div className="text-ink-2">
              {[lifeSpan(person), birthName && <>Born <strong className="font-semibold">{birthName.display}</strong></>, person.sex === "M" ? "Male" : person.sex === "F" ? "Female" : null]
                .filter(Boolean).map((part, n) => <span key={n}>{n > 0 && " · "}{part}</span>)}
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              <Chip tone="ok">In webtrees · {person.xref}</Chip>
              {person.has_pending && <Chip tone="info">Pending edit in webtrees</Chip>}
              {issues.map((i) => <Chip key={i.key} tone={i.soft ? "plain" : "open"}>{i.label}</Chip>)}
            </div>
          </div>
        }
        actions={<HomeButton tree={tree} person={person} />}
      />

      <div role="tablist" aria-label="Person sections" className="flex flex-wrap gap-1 border-b border-line">
        {TABS.map((t) => (
          <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} onClick={() => pick(t.id)}
            className={`border-b-2 px-3.5 py-2.5 font-semibold ${tab === t.id ? "border-accent text-accent" : "border-transparent text-ink-2"}`}>
            {t.label} {counts[t.id] && <span className="font-normal text-muted">{counts[t.id]}</span>}
          </button>
        ))}
      </div>

      <div className="flex flex-wrap items-start gap-[18px]">
        <div className="flex min-w-0 flex-[999_1_560px] flex-col gap-3.5" role="tabpanel">
          {tab === "facts" && <FactsTab tree={tree} person={person} />}
          {tab === "evidence" && <EvidenceTab tree={tree} person={person} />}
          {tab === "timeline" && <TimelineTab tree={tree} person={person} />}
          {tab === "family" && <FamilyTab tree={tree} person={person} />}
          {tab === "notes" && <NotesTab person={person} />}
          {tab === "research" && <ResearchTab xref={person.xref} onChanged={reload} />}
        </div>
        <aside className="flex flex-[1_1_300px] flex-col gap-3.5">
          <FamilyCard tree={tree} person={person} />
        </aside>
      </div>
    </Page>
  )
}

function evidenceCount(tree: TreeIndex, person: Individual): number {
  const families = spousesOf(tree, person).map((s) => s.family)
  return person.citations.length + factCitationCount(person) +
    families.reduce((n, f) => n + f.citations.length + f.facts.reduce((m, x) => m + x.citations.length, 0), 0)
}

function HomeButton({ tree, person }: { tree: TreeIndex; person: Individual }) {
  const [home, setHome] = useState(() => homePerson(tree)?.xref)
  if (home === person.xref) return <Chip tone="plain">Home person</Chip>
  return <Button onClick={() => { setHomePerson(person.xref); setHome(person.xref) }}>Make home person</Button>
}

function factStatus(tree: TreeIndex, person: Individual, f: Fact): { label: string; tone: "ok" | "open" } {
  const issues = issuesOf(tree, person).map((i) => i.key)
  if (f.tag === "ADOP" && issues.includes("adoption")) return { label: "Open question", tone: "open" }
  if ((f.tag === "BIRT" || f.tag === "DEAT") && !f.date) return { label: "No date", tone: "open" }
  return { label: "Decided", tone: "ok" }
}

function graphValue(g: IndividualDetail | null | undefined, f: Fact): string | null {
  if (!g) return null
  const join = (...parts: (string | null | undefined)[]) => parts.filter(Boolean).join(" · ") || null
  if (f.tag === "BIRT") return join(g.birth_date_raw, g.birth_place)
  if (f.tag === "DEAT") return join(g.death_date_raw, g.death_place)
  if (f.tag === "BURI") return join(g.burial_place)
  if (f.tag === "RESI") {
    const year = parseDate(f.date).year
    const r = g.residences.find((x) => x.year === year)
    return r ? join(r.date_raw || (r.year ? String(r.year) : null), r.place) : null
  }
  return null
}

function useGraphPerson(xref: string): IndividualDetail | null | undefined {
  // undefined while loading, null when the graph has no such person or did not answer
  const [g, setG] = useState<IndividualDetail | null | undefined>(undefined)
  useEffect(() => {
    let live = true
    loadGraphPerson(xref).then((r) => { if (live) setG(r.data ?? null) }).catch(() => { if (live) setG(null) })
    return () => { live = false }
  }, [xref])
  return g
}

function FactsTab({ tree, person }: { tree: TreeIndex; person: Individual }) {
  const graph = useGraphPerson(person.xref)
  const marriages = spousesOf(tree, person).flatMap((s) => s.family.facts.map((f) => ({ f, spouse: s.spouse })))
  const rows = [...person.facts.map((f) => ({ f, spouse: undefined as Individual | undefined })), ...marriages]
  return (
    <>
      {(person.names.length > 1 || (graph && graph.name !== displayName(person))) && (
        <Panel className="p-4">
          <SectionTitle>Names</SectionTitle>
          <ul className="m-0 list-none p-0">
            {person.names.map((n, i) => (
              <li key={i} className="flex flex-wrap items-baseline gap-3 border-t border-line-soft py-2 first:border-0">
                <span className="font-semibold">{n.display}</span>
                <span className="text-xs text-muted">{i === 0 ? "shown name" : ""}{n.type ? `${i === 0 ? " · " : ""}${n.type}` : ""}</span>
              </li>
            ))}
          </ul>
          {graph && <div className="mt-1 border-t border-line-soft pt-2 text-xs text-muted">Research graph: <span className="font-mono">{graph.name}</span></div>}
        </Panel>
      )}
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-3.5 py-3 font-semibold">Fact</th>
              <th className="px-3.5 py-3 font-semibold">Date</th>
              <th className="px-3.5 py-3 font-semibold">Place and details</th>
              <th className="px-3.5 py-3 font-semibold">Research graph</th>
              <th className="px-3.5 py-3 font-semibold">Sources</th>
              <th className="px-3.5 py-3 font-semibold">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ f, spouse }, n) => {
              const st = factStatus(tree, person, f)
              return (
                <tr key={n} className="border-t border-line-soft align-top">
                  <td className="px-3.5 py-3 font-semibold">{factLabel(f)}{spouse && <div className="font-normal">to <Link href={`/people/${spouse.xref}`}>{displayName(spouse)}</Link></div>}</td>
                  <td className="px-3.5 py-3">{f.date ? dateText(f.date) : <span className="text-muted">—</span>}</td>
                  <td className="px-3.5 py-3 leading-snug">
                    {f.value && f.value !== "Y" && <div className="font-medium">{f.value}</div>}
                    {f.place && <Link href={`/places?p=${encodeURIComponent(f.place)}`} className="text-ink">{f.place}</Link>}
                    {!f.place && !(f.value && f.value !== "Y") && <span className="text-muted">—</span>}
                    {factDetails(f).map((d, i) => <div key={i} className="mt-1 whitespace-pre-line text-xs text-muted">{d.label}: {d.text}</div>)}
                  </td>
                  <td className="px-3.5 py-3 font-mono text-xs leading-snug text-[#5A5E63]">{graph === undefined ? "…" : graphValue(graph, f) ?? <span className="font-sans text-muted">—</span>}</td>
                  <td className="px-3.5 py-3">{f.citations.length || <span className="text-muted">0</span>}</td>
                  <td className="px-3.5 py-3"><Chip tone={st.tone}>{st.label}</Chip></td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </Panel>
      <p className="m-0 text-xs text-muted">The date, place and details are as decided in webtrees. Monospace text is the original value kept in the research graph{graph === null ? ", which did not answer or has no record of this person" : ""}.</p>
    </>
  )
}

function EvidenceTab({ tree, person }: { tree: TreeIndex; person: Individual }) {
  const onFacts = factCitationCount(person)
  const families = spousesOf(tree, person).map((s) => s.family)
  const rows = [
    ...person.citations.map((c) => ({ c, where: null as Fact | null, family: false })),
    ...person.facts.flatMap((f) => f.citations.map((c) => ({ c, where: f as Fact | null, family: false }))),
    ...families.flatMap((fam) => fam.citations.map((c) => ({ c, where: null as Fact | null, family: true }))),
    ...families.flatMap((fam) => fam.facts.flatMap((f) => f.citations.map((c) => ({ c, where: f as Fact | null, family: true })))),
  ]
  const unsupported = person.facts.filter((f) => !f.citations.length)
  return (
    <>
      {person.citations.length > 0 && onFacts === 0 && (
        <div className="rounded-[10px] border border-[#EBD3A8] bg-open-bg px-4 py-3 text-[13px] leading-normal text-[#5C3A0A]">
          These {person.citations.length} sources are attached to {displayName(person)} as a whole, not to single facts. Each row suggests the facts it probably supports. Linking them in webtrees needs the write path, which is planned.
        </div>
      )}
      <Panel className="overflow-x-auto">
        <table className="w-full min-w-[720px] border-collapse text-[13px]">
          <thead>
            <tr className="text-left text-xs text-muted">
              <th className="px-3.5 py-3 font-semibold">Source</th>
              <th className="px-3.5 py-3 font-semibold">Kind</th>
              <th className="px-3.5 py-3 font-semibold">Cited on</th>
              <th className="px-3.5 py-3 font-semibold">Probably supports</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ c, where, family }, n) => {
              const s = c.source ? tree.sources.get(c.source) : undefined
              const kind = sourceKind(s?.title || null)
              const suggestions = where || family ? [] : suggestFacts(tree, person, s)
              return (
                <tr key={n} className="border-t border-line-soft align-top">
                  <td className="px-3.5 py-3">
                    {c.source ? <Link href={`/sources?s=${c.source}`} className="font-semibold">{s?.title || c.source}</Link> : <span className="text-muted">Citation without a source</span>}
                    {c.page && <div className="mt-0.5 text-xs text-muted">{c.page}</div>}
                  </td>
                  <td className="px-3.5 py-3"><Chip tone={KIND_TONE[kind]}>{KIND_LABEL[kind]}</Chip></td>
                  <td className="px-3.5 py-3">{where ? `${factLabel(where)}${where.date ? `, ${dateText(where.date)}` : ""}` : family ? "The couple’s family record" : "The whole person"}</td>
                  <td className="px-3.5 py-3 leading-snug">{where ? <span className="text-muted">Already on the fact</span> : family ? <span className="text-muted">The marriage and family</span> : suggestions.length ? suggestions.map((e) => <div key={e.key}>{e.label}{e.date.text && ` · ${e.date.text}`}</div>) : <span className="text-muted">No guess from the title</span>}</td>
                </tr>
              )
            })}
            {!rows.length && <tr><td colSpan={4} className="px-3.5 py-6 text-center text-muted">No sources cited for this person yet.</td></tr>}
          </tbody>
        </table>
      </Panel>
      <div className="flex flex-wrap gap-3.5">
        <Panel className="flex-[1_1_260px] p-4">
          <SectionTitle>Facts with no source</SectionTitle>
          {unsupported.length ? (
            <ul className="m-0 list-none p-0 text-[13px]">{unsupported.map((f, n) => <li key={n} className="py-0.5">{factLabel(f)}{f.date && `, ${dateText(f.date)}`}</li>)}</ul>
          ) : <p className="m-0 text-[13px] text-ink-2">Every fact cites a source.</p>}
        </Panel>
        <Panel className="flex-[1_1_260px] p-4">
          <SectionTitle>Conflicts</SectionTitle>
          <p className="m-0 text-[13px] text-ink-2">Conflicts come from the research graph and will show here once it is linked to webtrees records.</p>
        </Panel>
      </div>
    </>
  )
}

function TimelineTab({ tree, person }: { tree: TreeIndex; person: Individual }) {
  const events = lifeTimeline(tree, person)
  const gaps = recordGaps(tree, person)
  type Row = { key: string; date: string; title: string; place: string; kind: "self" | "family" | "gap" | "undated" }
  const rows: Row[] = []
  for (const e of events) {
    const gap = gaps.find((g) => e.who === "self" && e.date.year === g.to && !rows.some((r) => r.key === `gap-${g.from}`))
    if (gap) rows.push({ key: `gap-${gap.from}`, date: `${gap.from}–${gap.to}`, title: `${gap.to - gap.from} years with no record`, place: "A research target: census, directories, church and court records", kind: "gap" })
    rows.push({ key: e.key, date: e.date.text || "—", title: e.who === "self" ? e.label : e.label, place: e.place ? placeShort(e.place) : "", kind: e.date.year === null ? "undated" : e.who })
  }
  const dot = { self: "bg-accent", family: "bg-[#B5B0A5]", gap: "bg-warn rounded-[2px]", undated: "bg-control" }
  return (
    <Panel className="px-5 py-4">
      <div className="mb-2.5 flex flex-wrap gap-4 text-xs text-muted">
        <span><span className="inline-block h-2.5 w-2.5 rounded-full bg-accent" /> {displayName(person)}</span>
        <span><span className="inline-block h-2.5 w-2.5 rounded-full bg-[#B5B0A5]" /> Family</span>
        <span><span className="inline-block h-2.5 w-2.5 rounded-[2px] bg-warn" /> {`${15}+ years with no record`}</span>
      </div>
      <ol className="m-0 list-none p-0">
        {rows.map((r) => (
          <li key={r.key} className="flex items-stretch gap-3.5">
            <div className={`flex-[0_0_96px] py-2 text-right text-[13px] font-semibold ${r.kind === "family" || r.kind === "undated" ? "text-[#9A9DA1]" : r.kind === "gap" ? "text-warn-ink" : ""}`}>{r.date}</div>
            <div className="flex flex-[0_0_14px] flex-col items-center">
              <div className="w-0.5 flex-[0_0_12px] bg-line" />
              <div className={`h-[11px] w-[11px] rounded-full ${dot[r.kind]}`} />
              <div className="w-0.5 flex-1 bg-line" />
            </div>
            <div className={`my-0.5 flex-1 rounded-lg px-2.5 py-1.5 ${r.kind === "gap" ? "bg-open-bg" : ""}`}>
              <div className={r.kind === "family" || r.kind === "undated" ? "text-muted" : r.kind === "gap" ? "font-semibold text-warn-ink" : "font-semibold"}>{r.title}</div>
              {r.place && <div className="mt-0.5 text-xs text-muted">{r.place}</div>}
            </div>
          </li>
        ))}
      </ol>
    </Panel>
  )
}

function PersonLink({ p, note }: { p?: Individual; note?: string }) {
  if (!p) return <span className="text-muted">Not in tree</span>
  return <><Link href={`/people/${p.xref}`} className="font-medium">{displayName(p)}</Link> <span className="text-xs text-muted">{yearSpan(p)}{note ? ` · ${note}` : ""}</span></>
}

function FamilyTab({ tree, person }: { tree: TreeIndex; person: Individual }) {
  const parents = parentsOf(tree, person)
  const adoptionOpen = issuesOf(tree, person).some((i) => i.key === "adoption")
  return (
    <div className="flex flex-col gap-3.5">
      {parents.map((p) => (
        <Panel key={p.family.xref} className="p-4">
          <SectionTitle>{p.pedigree === "adopted" ? "Adoptive parents" : p.pedigree === "foster" ? "Foster parents" : "Birth parents"}</SectionTitle>
          <div className="flex flex-col gap-1.5">
            <div><PersonLink p={p.father} /></div>
            <div><PersonLink p={p.mother} /></div>
          </div>
          {p.family.facts.map((f, n) => <div key={n} className="mt-2 text-xs text-muted">{factLabel(f)} {dateText(f.date)} {f.place && `· ${placeShort(f.place)}`}</div>)}
        </Panel>
      ))}
      {adoptionOpen && (
        <div className="rounded-[10px] border-2 border-dashed border-warn bg-warn-soft p-4 text-warn-ink">
          <div className="font-semibold">Adoptive parents not identified</div>
          <div className="mt-1 text-[13px]">The adoption is recorded, but the family that adopted {displayName(person)} is not in the tree.</div>
        </div>
      )}
      {spousesOf(tree, person).map((s) => (
        <Panel key={s.family.xref} className="p-4">
          <SectionTitle>Spouse and children</SectionTitle>
          <div><PersonLink p={s.spouse} /></div>
          {s.family.facts.map((f, n) => <div key={n} className="mt-1 text-xs text-muted">{factLabel(f)} {dateText(f.date)} {f.place && `· ${placeShort(f.place)}`}</div>)}
          {s.children.length > 0 && <ul className="mb-0 mt-2.5 list-none border-t border-line-soft p-0 pt-2">{s.children.map((c) => <li key={c.xref} className="py-0.5"><PersonLink p={c} /></li>)}</ul>}
        </Panel>
      ))}
      <div className="text-[13px]"><Link href={`/tree?root=${person.xref}`}>Open in the tree view</Link></div>
    </div>
  )
}

function NotesTab({ person }: { person: Individual }) {
  return (
    <>
      <Panel className="p-4">
        <SectionTitle>Notes</SectionTitle>
        {person.notes.length ? person.notes.map((n, i) => (
          <p key={i} className="mb-2 mt-0 whitespace-pre-line border-t border-line-soft pt-2 text-[13px] leading-relaxed text-ink-2 first-of-type:border-0 first-of-type:pt-0">
            {n.text ?? `Shared note ${n.note} (its text is not loaded yet).`}
          </p>
        )) : <p className="m-0 text-[13px] text-muted">No notes.</p>}
      </Panel>
      <Panel className="p-4">
        <SectionTitle>Record</SectionTitle>
        <dl className="m-0 grid grid-cols-[160px_1fr] gap-y-1.5 text-[13px]">
          <dt className="text-muted">webtrees ID</dt><dd className="m-0 font-mono text-xs">{person.xref}</dd>
          <dt className="text-muted">Version</dt><dd className="m-0 font-mono text-xs">{person.version.slice(0, 12)}</dd>
          <dt className="text-muted">Pending edits</dt><dd className="m-0">{person.has_pending ? "Yes, waiting in webtrees" : "None"}</dd>
          {person.restriction && <><dt className="text-muted">Restriction</dt><dd className="m-0">{person.restriction}</dd></>}
        </dl>
        <p className="mb-0 mt-3 text-xs text-muted">A change history with undo comes with the write path. Changes made by importing a GEDCOM file are not recorded by webtrees.</p>
      </Panel>
    </>
  )
}

function FamilyCard({ tree, person }: { tree: TreeIndex; person: Individual }) {
  const groups: { label: string; people: (Individual | undefined)[]; empty?: string }[] = []
  for (const p of parentsOf(tree, person)) groups.push({ label: p.pedigree === "adopted" ? "ADOPTIVE PARENTS" : "BIRTH PARENTS", people: [p.father, p.mother] })
  if (!birthFamily(tree, person)) groups.unshift({ label: "PARENTS", people: [], empty: "Not in tree" })
  if (issuesOf(tree, person).some((i) => i.key === "adoption")) groups.push({ label: "ADOPTIVE PARENTS", people: [], empty: "Not yet identified" })
  const spouses = spousesOf(tree, person)
  if (spouses.length) groups.push({ label: spouses.length > 1 ? "SPOUSES" : "SPOUSE", people: spouses.map((s) => s.spouse) })
  const kids = spouses.flatMap((s) => s.children)
  if (kids.length) groups.push({ label: "CHILDREN", people: kids })
  const sibs = siblingsOf(tree, person)
  if (sibs.length) groups.push({ label: "SIBLINGS", people: sibs })
  return (
    <Panel className="p-4">
      <SectionTitle>Family</SectionTitle>
      {groups.map((g, n) => (
        <div key={n} className="border-t border-line-soft py-2">
          <Eyebrow>{g.label}</Eyebrow>
          {g.people.filter(Boolean).map((p) => <div key={p!.xref} className="mt-0.5"><PersonLink p={p} /></div>)}
          {g.empty && <div className="mt-0.5 text-warn-ink">{g.empty}</div>}
        </div>
      ))}
    </Panel>
  )
}
