// The decided family tree, read from webtrees through the backend snapshot route,
// and the helpers the research pages use to read it.

export const TREE = process.env.NEXT_PUBLIC_WEBTREES_TREE || "family"

export type Citation = { source: string | null; page: string | null; quality: string | null; text: string | null }
export type Note = { note: string | null; text: string | null }
export type Fact = {
  tag: string; value: string | null; type: string | null; date: string | null; place: string | null
  citations: Citation[]; gedcom: string
}
export type Name = { value: string; display: string; given: string | null; surname: string | null; suffix: string | null; type: string | null }
export type Individual = {
  xref: string; version: string; names: Name[]; sex: string | null
  child_of: { family: string; pedigree: string | null }[]; spouse_in: string[]
  facts: Fact[]; citations: Citation[]; notes: Note[]; restriction: string | null
  has_pending: boolean; last_change: string | null
}
export type Family = {
  xref: string; version: string; husband: string | null; wife: string | null; children: string[]
  facts: Fact[]; citations: Citation[]; notes: Note[]; has_pending: boolean; last_change: string | null
}
export type Source = { xref: string; version: string; title: string | null; author: string | null; publication: string | null; abbreviation: string | null }
export type Snapshot = {
  tree: string; title: string | null; counts: Record<string, number> | null; latest_change: number | null
  generated_at: string; individuals: Individual[]; families: Family[]; sources: Source[]
}

// ---------- loading ----------

let pending: Promise<Snapshot> | null = null
let loadedAt = 0
/** How long pages reuse a snapshot before asking the backend again (it caches for 120 s itself). */
const CLIENT_CACHE_MS = 60_000

export function loadSnapshot(refresh = false): Promise<Snapshot> {
  if (!pending || refresh || Date.now() - loadedAt > CLIENT_CACHE_MS) {
    loadedAt = Date.now()
    const request: Promise<Snapshot> = fetch(`/api/webtrees/trees/${encodeURIComponent(TREE)}/snapshot${refresh ? "?refresh=true" : ""}`, { cache: "no-store" })
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(typeof body.detail === "string" ? body.detail : `Could not read the tree (HTTP ${res.status}).`)
        }
        return res.json() as Promise<Snapshot>
      })
    request.then(() => { loadedAt = Date.now() }, () => { if (pending === request) pending = null })
    pending = request
  }
  return pending
}

// ---------- dates ----------

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"]
export type Precision = "full" | "month" | "year" | "about" | "range" | "none"
export type ParsedDate = { year: number | null; sort: number; precision: Precision; text: string }

const titleMonth = (m: string) => m.charAt(0) + m.slice(1).toLowerCase()

function simple(s: string): { year: number | null; month: number; day: number; text: string } {
  const parts = s.trim().split(/\s+/)
  let day = 0, month = 0, year: number | null = null
  const words: string[] = []
  for (const p of parts) {
    const m = MONTHS.indexOf(p.toUpperCase())
    if (m >= 0) { month = m + 1; words.push(titleMonth(p.toUpperCase())) }
    else if (/^\d{3,4}(\/\d{2})?$/.test(p)) { year = parseInt(p, 10); words.push(p) }
    else if (/^\d{1,2}$/.test(p)) { day = parseInt(p, 10); words.push(p) }
  }
  return { year, month, day, text: words.join(" ") }
}

export function parseDate(raw: string | null | undefined): ParsedDate {
  if (!raw || !raw.trim()) return { year: null, sort: Number.POSITIVE_INFINITY, precision: "none", text: "" }
  const s = raw.trim().toUpperCase()
  const range = s.match(/^(BET|FROM)\s+(.+?)\s+(AND|TO)\s+(.+)$/)
  if (range) {
    const a = simple(range[2]), b = simple(range[4])
    const word = range[1] === "BET" ? ["bet", "and"] : ["from", "to"]
    return { year: a.year, sort: (a.year ?? 0) * 10000 + a.month * 100 + a.day, precision: "range", text: `${word[0]} ${a.text} ${word[1]} ${b.text}` }
  }
  const qual = s.match(/^(ABT|EST|CAL|BEF|AFT|FROM|TO|INT)\s+(.+)$/)
  if (qual) {
    const d = simple(qual[2])
    const word = { ABT: "abt", EST: "est", CAL: "calc", BEF: "before", AFT: "after", FROM: "from", TO: "to", INT: "" }[qual[1]] || ""
    return { year: d.year, sort: (d.year ?? 0) * 10000 + d.month * 100 + d.day, precision: "about", text: `${word} ${d.text}`.trim() }
  }
  const d = simple(s)
  const precision: Precision = d.year === null ? "none" : d.day ? "full" : d.month ? "month" : "year"
  return { year: d.year, sort: d.year === null ? Number.POSITIVE_INFINITY : d.year * 10000 + d.month * 100 + d.day, precision, text: d.text || raw }
}

export const dateText = (raw: string | null | undefined) => parseDate(raw).text

// ---------- facts ----------

export const FACT_LABELS: Record<string, string> = {
  BIRT: "Birth", CHR: "Christening", BAPM: "Baptism", DEAT: "Death", BURI: "Burial", CREM: "Cremation",
  RESI: "Residence", CENS: "Census", MARR: "Marriage", DIV: "Divorce", ENGA: "Engagement", ADOP: "Adoption",
  OCCU: "Occupation", EDUC: "Education", GRAD: "Graduation", RETI: "Retirement", RELI: "Religion",
  IMMI: "Immigration", EMIG: "Emigration", NATU: "Naturalisation", PROB: "Probate", WILL: "Will",
  _MILT: "Military service", EVEN: "Event", FACT: "Fact", SSN: "Social Security number", TITL: "Title",
}
export const factLabel = (f: Fact) => f.type && (f.tag === "EVEN" || f.tag === "FACT") ? f.type : (FACT_LABELS[f.tag] || f.tag)

/** Sub-lines of a fact other than its date, place and citations (address, note, age, cause). */
export function factDetails(f: Fact): { label: string; text: string }[] {
  const names: Record<string, string> = { ADDR: "Address", NOTE: "Note", AGE: "Age", CAUS: "Cause", AGNC: "Agency", TYPE: "Type" }
  const out: { label: string; text: string }[] = []
  const lines = f.gedcom.split("\n").slice(1)
  let current: { label: string; text: string } | null = null
  let skip = false
  for (const line of lines) {
    const m = line.match(/^(\d+)\s+(\S+)\s?(.*)$/)
    if (!m) continue
    const level = parseInt(m[1], 10), tag = m[2], value = m[3]
    if (level === 2) {
      current = null
      skip = !(tag in names) || (tag === "TYPE" && (f.tag === "EVEN" || f.tag === "FACT"))
      if (!skip) { current = { label: names[tag], text: value }; out.push(current) }
    } else if (level === 3 && current && !skip && (tag === "CONT" || tag === "CONC")) {
      current.text += (tag === "CONT" ? "\n" : "") + value
    }
  }
  return out
}

// ---------- places ----------

export const placeParts = (p: string | null | undefined) => (p || "").split(",").map((s) => s.trim()).filter(Boolean)

export function placeState(p: string | null | undefined): string | null {
  const parts = placeParts(p)
  if (!parts.length) return null
  if (parts[parts.length - 1] === "USA") return parts.length > 1 ? parts[parts.length - 2] : null
  return parts[parts.length - 1]
}

export function placeShort(p: string | null | undefined): string {
  const parts = placeParts(p)
  if (parts.length <= 2) return parts.join(", ")
  const state = placeState(p)
  return state && state !== parts[0] ? `${parts[0]}, ${state}` : parts[0]
}

/** How specific a place is: a town, only a county, only a state, or nothing. */
export function placeLevel(p: string | null | undefined): "town" | "county" | "state" | "none" {
  const parts = placeParts(p)
  const us = parts[parts.length - 1] === "USA"
  const n = us ? parts.length - 1 : parts.length
  if (!parts.length) return "none"
  if (n >= 3) return "town"
  if (n === 2) return /County|Parish|Borough/.test(parts[0]) ? "county" : "town"
  return "state"
}

// Country names seen at the end of places. Historical ones count: places are written as at the time.
const COUNTRIES = new Set([
  "USA", "Canada", "Mexico", "England", "Scotland", "Wales", "Ireland", "Northern Ireland", "United Kingdom",
  "Germany", "Prussia", "Bavaria", "Austria", "Austria-Hungary", "Hungary", "Switzerland", "France", "Netherlands",
  "Belgium", "Luxembourg", "Denmark", "Norway", "Sweden", "Finland", "Poland", "Russia", "Bohemia", "Czechoslovakia",
  "Italy", "Spain", "Portugal", "Greece", "British Colonies", "Australia", "New Zealand",
])

/** Ways a place differs from the house style in docs/name-rules.md. */
export function placeProblems(p: string): string[] {
  const parts = placeParts(p)
  const out: string[] = []
  if (parts[parts.length - 1] === "USA" && parts.length === 4 && !/ (County|Parish|Borough)$/.test(parts[1])) out.push("County not written out")
  if (parts.length >= 2 && !COUNTRIES.has(parts[parts.length - 1])) out.push("No country")
  if (/ - |\(|\)/.test(p)) out.push("Extra text in the place")
  return out
}

// ---------- people ----------

export type TreeIndex = {
  snap: Snapshot
  people: Map<string, Individual>
  families: Map<string, Family>
  sources: Map<string, Source>
}

export function indexTree(snap: Snapshot): TreeIndex {
  return {
    snap,
    people: new Map(snap.individuals.map((i) => [i.xref, i])),
    families: new Map(snap.families.map((f) => [f.xref, f])),
    sources: new Map(snap.sources.map((s) => [s.xref, s])),
  }
}

export const displayName = (i: Individual | undefined | null) => i?.names[0]?.display || (i ? `Unnamed (${i.xref})` : "Unknown")
export const surnameOf = (i: Individual) => i.names[0]?.surname || ""
export const firstFact = (i: Individual, tag: string) => i.facts.find((f) => f.tag === tag)
export const birthOf = (i: Individual) => firstFact(i, "BIRT") || firstFact(i, "CHR") || firstFact(i, "BAPM")
export const deathOf = (i: Individual) => firstFact(i, "DEAT") || firstFact(i, "BURI")
export const birthYear = (i: Individual) => parseDate(birthOf(i)?.date).year
export const deathYear = (i: Individual) => parseDate(firstFact(i, "DEAT")?.date || firstFact(i, "BURI")?.date).year

export function lifeSpan(i: Individual): string {
  const b = birthOf(i), d = firstFact(i, "DEAT")
  const bt = b?.date ? dateText(b.date) : ""
  const dt = d?.date ? dateText(d.date) : d ? "?" : ""
  if (!bt && !dt) return ""
  return `${bt || "?"} – ${dt}`.trim()
}
export function yearSpan(i: Individual): string {
  const b = birthYear(i), d = deathYear(i)
  if (b === null && d === null) return ""
  return `${b ?? "?"}–${d ?? (firstFact(i, "DEAT") ? "?" : "")}`
}

export type Relative = { person: Individual; family: Family; pedigree?: string | null }

export function parentsOf(t: TreeIndex, i: Individual): { family: Family; pedigree: string | null; father?: Individual; mother?: Individual }[] {
  return i.child_of.flatMap(({ family, pedigree }) => {
    const f = t.families.get(family)
    if (!f) return []
    return [{ family: f, pedigree, father: f.husband ? t.people.get(f.husband) : undefined, mother: f.wife ? t.people.get(f.wife) : undefined }]
  })
}

/** Birth parents: a FAMC with pedigree birth, or with no pedigree (GEDCOM's default). */
export function birthFamily(t: TreeIndex, i: Individual) {
  return parentsOf(t, i).find((p) => !p.pedigree || p.pedigree === "birth")
}

export function spousesOf(t: TreeIndex, i: Individual): { family: Family; spouse?: Individual; children: Individual[] }[] {
  return i.spouse_in.flatMap((x) => {
    const f = t.families.get(x)
    if (!f) return []
    const other = f.husband === i.xref ? f.wife : f.husband
    return [{ family: f, spouse: other ? t.people.get(other) : undefined, children: f.children.map((c) => t.people.get(c)).filter(Boolean) as Individual[] }]
  })
}

export function siblingsOf(t: TreeIndex, i: Individual): Individual[] {
  const seen = new Set<string>([i.xref])
  const out: Individual[] = []
  for (const p of parentsOf(t, i)) for (const c of p.family.children) {
    if (seen.has(c)) continue
    seen.add(c)
    const s = t.people.get(c)
    if (s) out.push(s)
  }
  return out.sort((a, b) => (birthYear(a) ?? 9999) - (birthYear(b) ?? 9999))
}

// ---------- open questions ----------

/** soft issues are research leads (such as no parents yet), not problems with what is recorded. */
export type Issue = { key: string; label: string; soft?: boolean }
const THIS_YEAR = new Date().getFullYear()

export function likelyLiving(i: Individual): boolean {
  if (firstFact(i, "DEAT") || firstFact(i, "BURI")) return false
  const b = birthYear(i)
  return b !== null && THIS_YEAR - b < 105
}

export function factCitationCount(i: Individual): number {
  return i.facts.reduce((n, f) => n + f.citations.length, 0)
}

export function issuesOf(t: TreeIndex, i: Individual): Issue[] {
  const out: Issue[] = []
  const adop = firstFact(i, "ADOP")
  if (adop && !parentsOf(t, i).some((p) => p.pedigree === "adopted")) out.push({ key: "adoption", label: "Adoptive parents unknown" })
  const b = birthOf(i)
  if (!b || !b.date) out.push({ key: "birth-date", label: "No birth date" })
  else if (!b.place) out.push({ key: "birth-place", label: "No birthplace" })
  const d = firstFact(i, "DEAT")
  if (d && !d.date) out.push({ key: "death-date", label: "Death date unknown" })
  const by = birthYear(i)
  if (!d && !firstFact(i, "BURI") && by !== null && THIS_YEAR - by >= 105) out.push({ key: "no-death", label: "No death record" })
  if (!parentsOf(t, i).length) out.push({ key: "no-parents", label: "No parents in tree", soft: true })
  return out
}

// ---------- events ----------

export type LifeEvent = {
  key: string; tag: string; label: string; date: ParsedDate; place: string | null
  who: "self" | "family"; person: Individual; relation?: string; fact: Fact
}

export function ownEvents(t: TreeIndex, i: Individual): LifeEvent[] {
  const out: LifeEvent[] = i.facts.map((f, n) => ({ key: `${i.xref}-${n}`, tag: f.tag, label: factLabel(f), date: parseDate(f.date), place: f.place, who: "self", person: i, fact: f }))
  for (const s of spousesOf(t, i)) s.family.facts.forEach((f, n) => {
    out.push({ key: `${s.family.xref}-${n}`, tag: f.tag, label: factLabel(f) + (s.spouse ? ` to ${displayName(s.spouse)}` : ""), date: parseDate(f.date), place: f.place, who: "self", person: i, fact: f })
  })
  return out
}

/** A person's own events plus births and deaths of close family, in date order. */
export function lifeTimeline(t: TreeIndex, i: Individual): LifeEvent[] {
  const out = ownEvents(t, i)
  const add = (p: Individual | undefined, relation: string, tags: string[]) => {
    if (!p) return
    for (const tag of tags) {
      const f = firstFact(p, tag)
      if (f && f.date) out.push({ key: `${p.xref}-${tag}`, tag, label: `${relation} ${displayName(p)} ${tag === "BIRT" ? "born" : "died"}`, date: parseDate(f.date), place: f.place, who: "family", person: p, relation, fact: f })
    }
  }
  for (const p of parentsOf(t, i)) {
    add(p.father, p.pedigree === "adopted" ? "Adoptive father" : "Father", ["DEAT"])
    add(p.mother, p.pedigree === "adopted" ? "Adoptive mother" : "Mother", ["DEAT"])
  }
  for (const s of siblingsOf(t, i)) add(s, s.sex === "F" ? "Sister" : s.sex === "M" ? "Brother" : "Sibling", ["BIRT", "DEAT"])
  for (const s of spousesOf(t, i)) {
    add(s.spouse, "Spouse", ["DEAT"])
    for (const c of s.children) add(c, c.sex === "F" ? "Daughter" : c.sex === "M" ? "Son" : "Child", ["BIRT", "DEAT"])
  }
  return out.sort((a, b) => a.date.sort - b.date.sort)
}

export type Gap = { from: number; to: number }
export const GAP_YEARS = 15

/** Stretches of GAP_YEARS or more between a person's own dated events. */
export function recordGaps(t: TreeIndex, i: Individual): Gap[] {
  const years = [...new Set(ownEvents(t, i).map((e) => e.date.year).filter((y): y is number => y !== null))].sort((a, b) => a - b)
  const out: Gap[] = []
  for (let n = 1; n < years.length; n++) if (years[n] - years[n - 1] >= GAP_YEARS) out.push({ from: years[n - 1], to: years[n] })
  return out
}

// ---------- sources ----------

export type SourceKind = "original" | "derivative" | "authored" | "unknown"

/** A first guess at the kind of source from its title. The user can correct it later. */
export function sourceKind(title: string | null): SourceKind {
  const t = title || ""
  if (/\b(index|indexes|records|database|abstracts?|transcriptions?|extracts?)\b/i.test(t)) return "derivative"
  if (/family trees?|member trees?|findagrave|memorials?|genealog(y|ies) of/i.test(t)) return "authored"
  if (/census|certificates?|draft cards?|director(y|ies)|yearbooks?|registers?|newspapers?|passenger lists?|wills?|deeds?/i.test(t)) return "original"
  return "unknown"
}

export type SourceUse = { source: Source; people: Set<string>; families: Set<string>; citations: number; onFacts: number }

export function sourceUses(t: TreeIndex): Map<string, SourceUse> {
  const uses = new Map<string, SourceUse>()
  const get = (x: string | null) => {
    if (!x) return null
    if (!uses.has(x)) {
      const source = t.sources.get(x) || { xref: x, version: "", title: null, author: null, publication: null, abbreviation: null }
      uses.set(x, { source, people: new Set(), families: new Set(), citations: 0, onFacts: 0 })
    }
    return uses.get(x)!
  }
  for (const s of t.snap.sources) get(s.xref)
  for (const i of t.snap.individuals) {
    for (const c of i.citations) { const u = get(c.source); if (u) { u.citations++; u.people.add(i.xref) } }
    for (const f of i.facts) for (const c of f.citations) { const u = get(c.source); if (u) { u.citations++; u.onFacts++; u.people.add(i.xref) } }
  }
  for (const f of t.snap.families) {
    for (const c of f.citations) { const u = get(c.source); if (u) { u.citations++; u.families.add(f.xref) } }
    for (const fact of f.facts) for (const c of fact.citations) { const u = get(c.source); if (u) { u.citations++; u.onFacts++; u.families.add(f.xref) } }
  }
  return uses
}

/** Which of a person's facts a person-level source probably supports, judged from its title. */
export function suggestFacts(t: TreeIndex, i: Individual, source: Source | undefined): LifeEvent[] {
  const title = source?.title || ""
  const events = ownEvents(t, i)
  const census = title.match(/\b(1[789]\d0)\b[^,]*census/i)
  if (census) {
    const y = parseInt(census[1], 10)
    return events.filter((e) => (e.tag === "RESI" || e.tag === "CENS") && (e.date.year === y || (y === 1940 && e.date.year === 1935)))
  }
  if (/draft card/i.test(title)) return events.filter((e) => e.tag === "BIRT" || (e.tag === "RESI" && (e.date.year ?? 0) >= 1940 && (e.date.year ?? 0) <= 1947))
  if (/birth/i.test(title)) return events.filter((e) => e.tag === "BIRT")
  if (/marriage/i.test(title)) return events.filter((e) => e.tag === "MARR")
  if (/death|obituar|grave|burial|social security/i.test(title)) return events.filter((e) => e.tag === "DEAT" || e.tag === "BURI")
  if (/yearbook/i.test(title)) return events.filter((e) => e.tag === "RESI" || e.tag === "EDUC")
  return []
}

// ---------- home person ----------

const HOME_KEY = "openroots.homePerson"

export function ancestorCount(t: TreeIndex, i: Individual, depth = 0, seen = new Set<string>()): number {
  if (depth > 12 || seen.has(i.xref)) return 0
  seen.add(i.xref)
  const f = birthFamily(t, i)
  if (!f) return 0
  return [f.father, f.mother].reduce((n, p) => n + (p ? 1 + ancestorCount(t, p, depth + 1, seen) : 0), 0)
}

export function homePerson(t: TreeIndex): Individual | undefined {
  if (typeof window !== "undefined") {
    const saved = window.localStorage.getItem(HOME_KEY)
    if (saved && t.people.has(saved)) return t.people.get(saved)
  }
  return [...t.people.values()].sort((a, b) => ancestorCount(t, b) - ancestorCount(t, a) || (birthYear(a) ?? 0) - (birthYear(b) ?? 0))[0]
}

export function setHomePerson(xref: string) {
  window.localStorage.setItem(HOME_KEY, xref)
}

// ---------- generations and households ----------

/** Generation of each person relative to the home person: parents +1, children -1, spouses 0. */
export function generations(t: TreeIndex, home: Individual): Map<string, number> {
  const gen = new Map<string, number>([[home.xref, 0]])
  const queue = [home]
  while (queue.length) {
    const p = queue.shift()!
    const g = gen.get(p.xref)!
    const visit = (q: Individual | undefined, d: number) => {
      if (q && !gen.has(q.xref)) { gen.set(q.xref, g + d); queue.push(q) }
    }
    for (const f of parentsOf(t, p)) { visit(f.father, 1); visit(f.mother, 1) }
    for (const s of spousesOf(t, p)) { visit(s.spouse, 0); s.children.forEach((c) => visit(c, -1)) }
  }
  return gen
}

/** Direct ancestors of a person through birth parents. */
export function ancestorsOf(t: TreeIndex, i: Individual): Set<string> {
  const out = new Set<string>()
  const walk = (p: Individual, depth: number) => {
    if (depth > 20) return
    const f = birthFamily(t, p)
    for (const q of [f?.father, f?.mother]) if (q && !out.has(q.xref)) { out.add(q.xref); walk(q, depth + 1) }
  }
  walk(i, 0)
  return out
}

export type Household = { place: string; year: number; people: Individual[] }

/** Residence records that put two or more people at the same place in the same year. */
export function sharedResidences(t: TreeIndex): Household[] {
  const map = new Map<string, Household>()
  for (const p of t.people.values()) for (const f of p.facts) {
    if ((f.tag !== "RESI" && f.tag !== "CENS") || !f.place) continue
    const year = parseDate(f.date).year
    if (year === null) continue
    const key = `${f.place}|${year}`
    const h = map.get(key) || { place: f.place, year, people: [] }
    if (!h.people.includes(p)) h.people.push(p)
    map.set(key, h)
  }
  return [...map.values()].filter((h) => h.people.length > 1).sort((a, b) => a.year - b.year)
}

export function allEvents(t: TreeIndex): { fact: Fact; people: Individual[] }[] {
  const out: { fact: Fact; people: Individual[] }[] = []
  for (const p of t.people.values()) for (const f of p.facts) out.push({ fact: f, people: [p] })
  for (const fam of t.families.values()) {
    const who = [fam.husband, fam.wife].map((x) => (x ? t.people.get(x) : undefined)).filter(Boolean) as Individual[]
    for (const f of fam.facts) out.push({ fact: f, people: who })
  }
  return out
}

// ---------- recently opened people ----------

const RECENT_KEY = "openroots.recentPeople"
export function rememberPerson(xref: string) {
  const list = recentPeople().filter((x) => x !== xref)
  window.localStorage.setItem(RECENT_KEY, JSON.stringify([xref, ...list].slice(0, 8)))
}
export function recentPeople(): string[] {
  if (typeof window === "undefined") return []
  try { return JSON.parse(window.localStorage.getItem(RECENT_KEY) || "[]") } catch { return [] }
}
