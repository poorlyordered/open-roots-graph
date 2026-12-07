// Recognises the name patterns in docs/name-rules.md in the research graph's name text,
// and proposes webtrees names for the patterns the user has decided.

export type ProposedName = { given: string; surname: string; type: "birth" | "adopted" | "married" | "aka" | null; nick?: string }
export type NameReview = {
  pattern: string
  decided: boolean // the user has decided how this pattern is split
  proposal: ProposedName[] // empty when the user must decide
  note?: string
}

const clean = (s: string) => s.replace(/\s+/g, " ").trim()
const SUFFIX = /\b(Jr|Sr|II|III|IV|V)\.?$/
const PREFIX = /^(Dr|Rev|Capt|Mrs|Mr|Miss|Col|Lt|Sgt)\.?\s/
const MARKERS = /^\d+\.\s|\b\d+(st|nd|rd|th) G+g?[mf]\b|\(\d+\)\s*Dna\b|\*|\?/i

function nick(given: string): { given: string; nick?: string } {
  const m = given.match(/"([^"]+)"/)
  return m ? { given: clean(given.replace(m[0], "")), nick: clean(m[1]) } : { given }
}

/** Split "First Middle Last" text into a given name and the last word as surname. */
function splitFull(text: string): { given: string; surname: string } {
  const words = clean(text).split(" ")
  return words.length > 1 ? { given: words.slice(0, -1).join(" "), surname: words[words.length - 1] } : { given: "", surname: words[0] || "" }
}

export function reviewName(full: string): NameReview | null {
  const name = clean(full)

  // Semicolon-separated married surnames come first: the head may carry its own birth/adopted note.
  if (name.includes(";")) {
    const [rawFirst, ...rawMarried] = name.split(";").map(clean)
    const first = clean(rawFirst.replace(/\(Adopted Name\)/i, ""))
    const married = rawMarried.filter(Boolean)
    const inner = first.match(/\((?:Birth Name\s+([^)]+)|([^)]+?)\s+Birth Name)\)/i)
    const head = splitFull(inner ? first.replace(inner[0], "") : first)
    const lead: ProposedName[] = inner
      ? [{ ...head, type: "adopted" }, { ...splitFull(inner[1] || inner[2]), type: "birth" }]
      : [{ ...head, type: null }]
    return {
      pattern: "Several surnames",
      decided: true,
      proposal: [...lead, ...married.map((s) => ({ given: head.given, surname: s, type: "married" as const }))],
      note: "Check each married surname against a marriage in the graph.",
    }
  }

  const birth = name.match(/\((?:Birth Name\s+([^)]+)|([^)]+?)\s+Birth Name)\)/i)
  if (birth && /\(Adopted Name\)/i.test(name)) {
    const birthText = clean(birth[1] || birth[2])
    const rest = clean(name.replace(birth[0], "").replace(/\(Adopted Name\)/i, ""))
    const adopted = splitFull(rest)
    const b = splitFull(birthText)
    const partial = b.given.split(" ").some((w) => /^[A-Z]\.?$/.test(w))
    return {
      pattern: "Birth name and adopted name",
      decided: !partial,
      proposal: [{ ...adopted, type: "adopted" }, { ...b, type: "birth" }],
      note: partial ? "The birth name is given only partly (an initial). Ask for the full form." : undefined,
    }
  }

  const infant = name.match(/\(Infant Adoption\s+([^)]+)\)/i)
  if (infant) {
    const rest = splitFull(name.replace(infant[0], ""))
    return {
      pattern: "Infant adoption",
      decided: true,
      proposal: [{ given: rest.given, surname: clean(infant[1]), type: "adopted" }, { ...rest, type: "birth" }],
      note: "Keeping the given name for the adopted name is an assumption; say so in the note.",
    }
  }

  const nee = name.match(/^(.*?)\s+Nee\s+(\S+)(?:\s+\(([^)]+)\))?$/i)
  if (nee && !/[\\/]/.test(name)) {
    const before = splitFull(nee[1])
    const n = nick(before.given.replace(/\(([^)]+)\)/, '"$1"'))
    const out: ProposedName[] = [{ given: n.given, surname: nee[2], type: "birth", nick: n.nick }]
    if (before.surname) out.push({ given: n.given, surname: before.surname, type: "married" })
    if (nee[3]) out.push({ given: n.given, surname: clean(nee[3]), type: "married" })
    return { pattern: "Nee (maiden name)", decided: true, proposal: out }
  }

  const withoutNick = clean(name.replace(/"[^"]+"/, ""))
  const severalNicks = (name.match(/"[^"]+"/g) || []).length > 1
  const otherPattern = /[\\/()]/.test(withoutNick) || MARKERS.test(withoutNick) || SUFFIX.test(withoutNick) || PREFIX.test(withoutNick)
  if (/"[^"]+"/.test(name) && !otherPattern && !severalNicks) {
    const parts = splitFull(withoutNick)
    const n = nick(name)
    return { pattern: "Nickname in quotes", decided: true, proposal: [{ given: clean(n.given.replace(new RegExp(`\\s*${parts.surname}$`), "")), surname: parts.surname, type: null, nick: n.nick }] }
  }

  if (severalNicks) return { pattern: "Several nicknames", decided: false, proposal: [], note: "Proposed rule: the first nickname goes to NICK, the others become AKA names." }
  if (/[\\/]/.test(name)) return { pattern: "Two forms (\\ or /)", decided: false, proposal: [], note: "Proposed rule: the first form is the main name, the others become AKA names." }
  if (MARKERS.test(name)) return { pattern: "Research marker in the name", decided: false, proposal: [], note: "Proposed rule: move the marker to the note." }
  if (/\(([^)]+)\)/.test(name)) return { pattern: "Text in parentheses", decided: false, proposal: [], note: "Could be a nickname, a maiden or married name, or an alias. Check the person's families." }
  if (SUFFIX.test(name)) return { pattern: "Suffix", decided: false, proposal: [], note: "Proposed rule: the suffix goes to NSFX." }
  if (PREFIX.test(name)) return { pattern: "Title or prefix", decided: false, proposal: [], note: "Proposed rule: the title goes to NPFX; Mrs means the birth surname is unknown." }
  if (/\b\w{2,}\.(\s|$)|[,.]$/.test(name)) return { pattern: "Stray punctuation", decided: false, proposal: [], note: "Proposed rule: remove periods after whole words and trailing punctuation." }
  return null
}

export function gedcomLines(p: ProposedName[]): string {
  return p.map((n) => {
    const lines = [`1 NAME ${n.nick && !n.given.includes(`"${n.nick}"`) ? `${n.given} "${n.nick}"` : n.given} /${n.surname}/`]
    if (n.given) lines.push(`2 GIVN ${n.given.replace(/"[^"]*"/g, "").replace(/\s+/g, " ").trim()}`)
    if (n.surname) lines.push(`2 SURN ${n.surname}`)
    if (n.nick) lines.push(`2 NICK ${n.nick}`)
    if (n.type) lines.push(`2 TYPE ${n.type}`)
    return lines.join("\n")
  }).join("\n")
}

export const nameText = (n: ProposedName) => `${n.given}${n.nick && !n.given.includes(`"${n.nick}"`) ? ` "${n.nick}"` : ""} ${n.surname}`.trim()
