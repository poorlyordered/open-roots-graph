export default function LegacyLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className="legacy">
      <div className="px-4 py-2 text-xs" style={{ background: "#141428", color: "#9aa", borderBottom: "1px solid rgba(100,100,200,.2)" }}>
        Older view. It is being replaced by the new research pages.
      </div>
      {children}
    </div>
  )
}
