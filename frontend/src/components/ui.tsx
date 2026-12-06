import Link from "next/link"
import type { ReactNode } from "react"

type Tone = "ok" | "open" | "plain" | "bad" | "info"
const TONES: Record<Tone, string> = {
  ok: "bg-ok-bg text-ok-ink",
  open: "bg-open-bg text-open-ink",
  plain: "bg-plain-bg text-plain-ink",
  bad: "bg-bad-bg text-bad-ink",
  info: "bg-info-bg text-info-ink",
}

export function Chip({ tone = "plain", children, title }: { tone?: Tone; children: ReactNode; title?: string }) {
  return <span title={title} className={`inline-block whitespace-nowrap rounded-full px-2.5 py-0.5 text-xs font-semibold ${TONES[tone]}`}>{children}</span>
}

export function Panel({ children, className = "", tone }: { children: ReactNode; className?: string; tone?: "warn" }) {
  const look = tone === "warn" ? "border-warn-line bg-warn-soft" : "border-line bg-panel"
  return <section className={`rounded-[10px] border ${look} ${className}`}>{children}</section>
}

export function PageHeader({ title, intro, actions, crumbs }: { title: ReactNode; intro?: ReactNode; actions?: ReactNode; crumbs?: { href?: string; label: string }[] }) {
  return (
    <div className="flex flex-col gap-2">
      {crumbs && (
        <nav aria-label="Breadcrumb" className="text-[13px] text-muted">
          {crumbs.map((c, n) => (
            <span key={n}>{n > 0 && " / "}{c.href ? <Link href={c.href}>{c.label}</Link> : c.label}</span>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="m-0 font-serif text-[32px] font-semibold leading-tight">{title}</h1>
          {intro && <div className="mt-1.5 text-[#5A5E63]">{intro}</div>}
        </div>
        {actions && <div className="flex flex-wrap gap-2.5">{actions}</div>}
      </div>
    </div>
  )
}

export function Page({ children }: { children: ReactNode }) {
  return <div className="mx-auto flex w-full max-w-[1240px] flex-col gap-4 px-7 py-6">{children}</div>
}

export function TreeState({ error, reload }: { error: string | null; reload: () => void }) {
  if (error) {
    return (
      <Panel tone="warn" className="p-5">
        <h2 className="m-0 text-[15px] font-semibold text-warn-ink">The tree could not be read from webtrees</h2>
        <p className="mb-3 mt-1 text-[13px] text-ink-2">{error}</p>
        <button type="button" onClick={reload} className="rounded-lg border border-control bg-panel px-3 py-2 text-[13px]">Try again</button>
      </Panel>
    )
  }
  return <p className="text-muted" role="status">Reading the tree from webtrees…</p>
}

export function Button({ children, onClick, primary, type = "button", disabled, title }: { children: ReactNode; onClick?: () => void; primary?: boolean; type?: "button" | "submit"; disabled?: boolean; title?: string }) {
  const look = primary ? "bg-accent text-white border-accent font-semibold" : "bg-panel text-ink border-control"
  return <button type={type} onClick={onClick} disabled={disabled} title={title} className={`rounded-lg border px-4 py-2.5 text-sm disabled:cursor-not-allowed disabled:opacity-50 ${look}`}>{children}</button>
}

export function SectionTitle({ children, id }: { children: ReactNode; id?: string }) {
  return <h2 id={id} className="m-0 mb-2.5 text-[15px] font-semibold">{children}</h2>
}

export function Eyebrow({ children }: { children: ReactNode }) {
  return <div className="text-[11px] tracking-[.06em] text-muted">{children}</div>
}
