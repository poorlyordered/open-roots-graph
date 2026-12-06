// The research graph (Neo4j). Its individual IDs are the webtrees XREFs in @…@,
// because both were imported from the same GEDCOM file.

import type { GraphData, Individual as GraphIndividual, IndividualDetail } from "./types"

export const graphId = (xref: string) => `@${xref}@`
export const xrefOf = (graphIdValue: string) => graphIdValue.replace(/^@|@$/g, "")

async function get<T>(path: string): Promise<T> {
  const res = await fetch(path, { cache: "no-store" })
  if (!res.ok) throw new Error(`The research graph did not answer (HTTP ${res.status}).`)
  return res.json()
}

let graphPromise: Promise<GraphData> | null = null
export function loadGraph(): Promise<GraphData> {
  if (!graphPromise) {
    graphPromise = get<GraphData>("/api/graph")
    graphPromise.catch(() => { graphPromise = null })
  }
  return graphPromise
}

let peoplePromise: Promise<GraphIndividual[]> | null = null
/** Every individual in the graph, read in pages of 1000. */
export function loadGraphPeople(): Promise<GraphIndividual[]> {
  if (!peoplePromise) {
    peoplePromise = (async () => {
      const out: GraphIndividual[] = []
      for (let offset = 0; offset < 50000; offset += 1000) {
        const page = await get<{ data: GraphIndividual[]; meta: { total: number } }>(`/api/individuals?limit=1000&offset=${offset}`)
        out.push(...page.data)
        if (out.length >= page.meta.total || !page.data.length) break
      }
      return out
    })()
    peoplePromise.catch(() => { peoplePromise = null })
  }
  return peoplePromise
}

export function loadGraphPerson(xref: string) {
  return get<{ success: boolean; data?: IndividualDetail }>(`/api/individuals/${encodeURIComponent(graphId(xref))}`)
}

/** Parents of a graph individual: CHILD_OF a family, whose SPOUSE_IN members are the parents. */
export function graphParents(g: GraphData, id: string): string[] {
  const src = (l: GraphData["links"][number]) => (typeof l.source === "string" ? l.source : l.source.id)
  const tgt = (l: GraphData["links"][number]) => (typeof l.target === "string" ? l.target : l.target.id)
  const families = g.links.filter((l) => l.type === "CHILD_OF" && src(l) === id).map(tgt)
  return g.links.filter((l) => l.type === "SPOUSE_IN" && families.includes(tgt(l))).map(src)
}
