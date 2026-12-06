"use client"

import { useRouter } from "next/navigation"
import { useEffect, useMemo, useRef, useState } from "react"
import { displayName, indexTree, loadSnapshot, type TreeIndex, yearSpan } from "@/lib/tree"

type Status = { configured: boolean; reachable: boolean }

export default function TopBar() {
  const router = useRouter()
  const [status, setStatus] = useState<Status | null>(null)
  const [tree, setTree] = useState<TreeIndex | null>(null)
  const [query, setQuery] = useState("")
  const [open, setOpen] = useState(false)
  const [cursor, setCursor] = useState(0)
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => {
    fetch("/api/webtrees/status", { cache: "no-store" })
      .then((r) => r.json()).then(setStatus).catch(() => setStatus({ configured: true, reachable: false }))
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); input.current?.focus() }
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  const ensureTree = () => { if (!tree) loadSnapshot().then((s) => setTree(indexTree(s))).catch(() => {}) }

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!tree || !q) return []
    return [...tree.people.values()]
      .filter((p) => p.names.some((n) => n.display.toLowerCase().includes(q)))
      .slice(0, 8)
  }, [tree, query])

  const go = (xref: string) => { setOpen(false); setQuery(""); router.push(`/people/${xref}`) }

  const ok = status?.reachable
  return (
    <header className="flex flex-wrap items-center gap-3 border-b border-line bg-panel px-7 py-3.5">
      <div className="relative flex-1 basis-80">
        <label className="flex items-center gap-2 rounded-lg border border-control px-3 py-2 text-muted">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
          <span className="sr-only">Search people</span>
          <input
            ref={input}
            value={query}
            onFocus={() => { ensureTree(); setOpen(true) }}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onChange={(e) => { setQuery(e.target.value); setCursor(0); setOpen(true) }}
            onKeyDown={(e) => {
              if (e.key === "ArrowDown") { e.preventDefault(); setCursor((c) => Math.min(c + 1, matches.length - 1)) }
              if (e.key === "ArrowUp") { e.preventDefault(); setCursor((c) => Math.max(c - 1, 0)) }
              if (e.key === "Enter" && matches[cursor]) go(matches[cursor].xref)
              if (e.key === "Escape") setOpen(false)
            }}
            placeholder="Search people (Ctrl K)"
            role="combobox"
            aria-expanded={open && matches.length > 0}
            aria-controls="person-search-results"
            className="flex-1 border-0 bg-transparent text-ink outline-none"
          />
        </label>
        {open && matches.length > 0 && (
          <ul id="person-search-results" role="listbox" className="absolute left-0 right-0 top-full z-20 mt-1 overflow-hidden rounded-lg border border-line bg-panel shadow-lg">
            {matches.map((p, n) => (
              <li key={p.xref} role="option" aria-selected={n === cursor}>
                <button type="button" onMouseDown={() => go(p.xref)} className={`flex w-full justify-between gap-3 px-3 py-2 text-left ${n === cursor ? "bg-accent-soft" : ""}`}>
                  <span className="font-medium">{displayName(p)}</span>
                  <span className="text-xs text-muted">{yearSpan(p)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <span className={`flex items-center gap-1.5 text-[13px] ${ok ? "text-[#3F6B3A]" : "text-warn-ink"}`}>
        <span className={`h-2 w-2 rounded-full ${ok ? "bg-[#3F8F4F]" : status ? "bg-warn" : "bg-control"}`} />
        {status === null ? "Checking webtrees" : ok ? "webtrees connected" : status.configured ? "webtrees unreachable" : "webtrees not set up"}
      </span>
    </header>
  )
}
