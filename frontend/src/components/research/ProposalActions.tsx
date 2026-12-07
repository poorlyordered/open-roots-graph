"use client"

import { useState } from "react"
import { SendDialog } from "./SendDialog"
import { rejectProposal, withdrawProposal, type Proposal, type ResearchSource } from "@/lib/research"

const small = "rounded-md border px-2.5 py-1 text-xs disabled:opacity-50"

/** Send, reject, withdraw or revert one proposal. onChange reloads the caller's data. */
export function ProposalActions({ xref, name, proposal, sources, hasPending, onChange, onMessage }: {
  xref: string; name: string; proposal: Proposal; sources: ResearchSource[]; hasPending?: boolean
  onChange: () => void; onMessage: (message: string) => void
}) {
  const [dialog, setDialog] = useState<"send" | "revert" | null>(null)
  const [busy, setBusy] = useState(false)
  const act = async (work: () => Promise<string>) => {
    setBusy(true)
    try { onMessage(await work()); onChange() } catch (e) { onMessage((e as Error).message) } finally { setBusy(false) }
  }
  const reject = () => {
    const reason = window.prompt("Reject this proposal? Say why if you like: the reason is kept and will help later research.", "")
    if (reason === null) return
    void act(async () => { await rejectProposal(xref, proposal.id, reason); return "Rejected. Nothing was sent to webtrees." })
  }
  const withdraw = () => {
    const reverting = proposal.status === "reverting"
    const id = reverting ? proposal.revert_change_id : proposal.change_id
    if (!window.confirm(reverting
      ? `Withdraw the pending revert (change ${id})? The accepted fact stays as it is.`
      : `Withdraw pending change ${id}? webtrees marks it rejected, along with a new Source only it cited.`)) return
    void act(async () => {
      const done = await withdrawProposal(xref, proposal.id)
      return `Withdrew change ${id}${done.also_withdrawn?.length ? ` and new Source change ${done.also_withdrawn.join(", ")}` : ""}.`
    })
  }
  return (
    <div className="flex flex-wrap justify-end gap-2">
      {proposal.status === "pending" && (
        <button type="button" disabled={busy || hasPending} title={hasPending ? "Accept or reject the person’s pending change in webtrees first" : "Choose the citation, preview, then send as a webtrees pending change"}
          onClick={() => setDialog("send")} className={`${small} border-accent bg-accent text-white`}>Send to webtrees</button>
      )}
      {proposal.status === "pending" && <button type="button" disabled={busy} onClick={reject} className={`${small} border-control bg-panel`}>Reject</button>}
      {(proposal.status === "sent" || proposal.status === "reverting") && <button type="button" disabled={busy} onClick={withdraw} className={`${small} border-control bg-panel`}>Withdraw</button>}
      {proposal.status === "accepted" && <button type="button" disabled={busy} onClick={() => setDialog("revert")} className={`${small} border-control bg-panel`}>Revert</button>}
      {dialog && (
        <SendDialog xref={xref} name={name} proposal={proposal} sources={sources} mode={dialog}
          onClose={() => setDialog(null)} onDone={(message) => { setDialog(null); onMessage(message); onChange() }} />
      )}
    </div>
  )
}
