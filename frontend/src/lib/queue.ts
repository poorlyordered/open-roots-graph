// Research tasks computed from the decided tree (and, when it answers, the research graph).
// Tasks disappear on their own once the gap is filled in webtrees.

import type { GraphData } from "./types"
import { graphId, graphParents, xrefOf } from "./graph"
import {
  ancestorsOf, displayName, factCitationCount, generations, homePerson, issuesOf, likelyLiving, recordGaps,
  type Individual, type TreeIndex,
} from "./tree"

export type TaskKind = "adoption" | "graph-parents" | "vital" | "gap" | "no-sources" | "unlinked" | "no-parents"
export type Task = {
  id: string; kind: TaskKind; person: Individual; title: string; detail: string
  tab: string; score: number; direct: boolean; generation: number | null
}

export const KIND_LABELS: Record<TaskKind, string> = {
  adoption: "Adoption",
  "graph-parents": "Parents in the graph",
  vital: "Missing date or place",
  gap: "Gap in the record",
  "no-sources": "No sources",
  unlinked: "Sources not on facts",
  "no-parents": "Parents unknown",
}

const BASE: Record<TaskKind, number> = { adoption: 100, "graph-parents": 85, vital: 60, gap: 40, "no-sources": 30, unlinked: 20, "no-parents": 25 }

export function buildTasks(t: TreeIndex, graph: GraphData | null): Task[] {
  const home = homePerson(t)
  const direct = home ? new Set([home.xref, ...ancestorsOf(t, home)]) : new Set<string>()
  const gens = home ? generations(t, home) : new Map<string, number>()
  const graphNames = new Map(graph?.nodes.filter((n) => n.type === "individual").map((n) => [n.id, n.name || n.id]) || [])
  const tasks: Task[] = []

  for (const p of t.people.values()) {
    const isDirect = direct.has(p.xref)
    const gen = gens.get(p.xref) ?? null
    const add = (kind: TaskKind, key: string, title: string, detail: string, tab: string, extra = 0) => {
      const living = likelyLiving(p) ? 0.5 : 1
      tasks.push({ id: `${p.xref}:${key}`, kind, person: p, title, detail, tab, direct: isDirect, generation: gen, score: (BASE[kind] + extra) * (isDirect ? 2 : 1) * living })
    }
    for (const issue of issuesOf(t, p)) {
      if (issue.key === "adoption") add("adoption", issue.key, "Find the adoptive parents", "The adoption is recorded but the adoptive family is not in the tree. Look for court and adoption records, and later censuses under the adopted name.", "family")
      else if (issue.key === "no-parents") {
        const inGraph = graph ? graphParents(graph, graphId(p.xref)).filter((id) => !t.people.has(xrefOf(id))) : []
        if (inGraph.length) add("graph-parents", "graph-parents", "Review parents found in the research graph", `The graph has ${inGraph.map((id) => graphNames.get(id) || id).join(" and ")}. Check the evidence and copy them into webtrees.`, "family")
        else if (isDirect) add("no-parents", issue.key, "Identify the parents", "No parents in the tree or the research graph.", "family")
      } else add("vital", issue.key, issue.label, "Look for the record that gives it, then add it in webtrees.", "facts")
    }
    for (const g of recordGaps(t, p)) add("gap", `gap-${g.from}`, `${g.to - g.from} years with no record, ${g.from}–${g.to}`, "Census, city directories, church and court records can fill this stretch.", "timeline", Math.min(g.to - g.from, 15))
    const onFacts = factCitationCount(p)
    if (!p.citations.length && !onFacts) add("no-sources", "no-sources", "No sources at all", "Every fact rests on memory or another tree. Find one record that confirms the person.", "evidence")
    else if (p.citations.length && !onFacts) add("unlinked", "unlinked", `${p.citations.length} sources not linked to facts`, "The sources are on the whole person. Link each one to the fact it supports.", "evidence")
  }
  return tasks.sort((a, b) => b.score - a.score || displayName(a.person).localeCompare(displayName(b.person)))
}

const SKIP_KEY = "openroots.skippedTasks"
export function skippedTasks(): Set<string> {
  if (typeof window === "undefined") return new Set()
  try { return new Set(JSON.parse(window.localStorage.getItem(SKIP_KEY) || "[]")) } catch { return new Set() }
}
export function saveSkipped(ids: Set<string>) {
  window.localStorage.setItem(SKIP_KEY, JSON.stringify([...ids]))
}
