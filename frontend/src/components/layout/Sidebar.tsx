"use client"

import Link from "next/link"
import { usePathname } from "next/navigation"

type Item = { href: string; label: string }
const GROUPS: { title: string; items: Item[] }[] = [
  { title: "WORK", items: [
    { href: "/", label: "Research desk" },
    { href: "/queue", label: "Queue" },
    { href: "/review", label: "Review" },
  ] },
  { title: "TREE", items: [
    { href: "/people", label: "People" },
    { href: "/tree", label: "Tree" },
    { href: "/sources", label: "Sources" },
    { href: "/places", label: "Places" },
  ] },
  { title: "EXPLORE", items: [
    { href: "/timeline", label: "Timeline" },
    { href: "/migration", label: "Migration map" },
    { href: "/network", label: "Network" },
    { href: "/statistics", label: "Statistics" },
  ] },
  { title: "OLDER VIEWS", items: [
    { href: "/assistant", label: "Research assistant" },
  ] },
]

function active(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(href + "/")
}

export default function Sidebar() {
  const pathname = usePathname()
  return (
    <nav aria-label="Main" className="flex w-[230px] flex-shrink-0 flex-col gap-[18px] overflow-y-auto bg-side px-3.5 py-5 text-side-ink">
      <div className="px-1.5">
        <div className="text-[15px] font-bold text-white">Open Roots</div>
        <div className="text-[11px] text-[#9DB0B0]">Research workspace</div>
      </div>
      {GROUPS.map((g) => (
        <div key={g.title} className="flex flex-col gap-0.5">
          <div className="px-2 py-1 text-[11px] tracking-[.08em] text-side-muted">{g.title}</div>
          {g.items.map((item) => {
            const on = active(pathname, item.href)
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={on ? "page" : undefined}
                className={`rounded-md p-2 no-underline hover:bg-side-hover hover:text-white ${on ? "bg-side-hover font-semibold text-white" : "text-side-ink"}`}
              >
                {item.label}
              </Link>
            )
          })}
        </div>
      ))}
    </nav>
  )
}
