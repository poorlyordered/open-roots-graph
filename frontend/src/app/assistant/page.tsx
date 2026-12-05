"use client"

import { useCallback, useEffect, useState, useRef } from "react"
import { researchApi, type ResearchWorkspace, type ResearchModelCatalog, type ResearchPersonChoice, type ResearchSource, type ResearchFamilyGroup } from "@/lib/research"

const panel = "rounded-xl border border-[var(--border)] bg-[var(--surface)] p-5"
const inputStyle = "w-full rounded-lg border border-[var(--border)] bg-[var(--background)] p-2 text-sm"
const buttonStyle = "rounded-lg bg-[var(--accent)] px-4 py-2 text-sm font-medium text-white disabled:opacity-40 disabled:cursor-not-allowed"
type Preview = { context: unknown; person: { id: string; version: string }; context_version: string }

const fields = { birth_date: "Birth date", birth_place: "Birth place", death_date: "Death date", death_place: "Death place" }

export default function AssistantPage() {
  const [mode, setMode] = useState("synthetic")
  const [selectedPerson, setSelectedPerson] = useState("")
  const [personSearch, setPersonSearch] = useState("")
  const [surnameFilter, setSurnameFilter] = useState("")
  const [surnames, setSurnames] = useState<{ surname: string; count: number }[]>([])
  const [familyGroups, setFamilyGroups] = useState<ResearchFamilyGroup[]>([])
  const [familyFilter, setFamilyFilter] = useState("")
  const [familySearch, setFamilySearch] = useState("")
  const [ungroupedPeople, setUngroupedPeople] = useState(0)
  const [graphPeopleTotal, setGraphPeopleTotal] = useState(0)
  const [peopleTotal, setPeopleTotal] = useState(0)
  const [peopleOffset, setPeopleOffset] = useState(0)
  const [peopleLoading, setPeopleLoading] = useState(false)
  const peopleLimit = 100
  const [people, setPeople] = useState<ResearchPersonChoice[]>([])
  const [preview, setPreview] = useState<Preview | null>(null)
  const [deceased, setDeceased] = useState(false)
  const [sharing, setSharing] = useState(false)
  const [catalog, setCatalog] = useState<ResearchModelCatalog | null>(null)
  const [model, setModel] = useState("")
  const [effort, setEffort] = useState("low")
  const real = mode === "real"
  const ready = !real || !!selectedPerson
  const base = real && selectedPerson ? `/real/people/${encodeURIComponent(selectedPerson)}` : ""
  const currentBase = useRef(base)
  useEffect(() => { currentBase.current = base }, [base])
  const [workspace, setWorkspace] = useState<ResearchWorkspace | null>(null)
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const [goal, setGoal] = useState("resolve_birth")
  const [web, setWeb] = useState(false)
  const [note, setNote] = useState("")
  const [sourceTitle, setSourceTitle] = useState("")
  const [sourceUrl, setSourceUrl] = useState("")
  const [sourceRelevance, setSourceRelevance] = useState("")
  const [sourceRepository, setSourceRepository] = useState("")
  const [sourceLocator, setSourceLocator] = useState("")
  const [reviewed, setReviewed] = useState<Record<string, boolean>>({})

  const refresh = useCallback(async () => {
    if (!ready) return
    try {
      const value = await researchApi<ResearchWorkspace>(`${base}/workspace`)
      if (currentBase.current !== base) return
      const context = base ? await researchApi<Preview>(`${base}/preview`) : null
      if (currentBase.current !== base) return
      setPreview(context)
      setWorkspace(value)
    }
    catch (e) { setError(e instanceof Error ? e.message : "Could not load the research workspace.") }
  }, [base, ready])

  useEffect(() => { void refresh() }, [refresh])
  useEffect(() => {
    researchApi<ResearchModelCatalog>("/settings").then(value => { setCatalog(value); setModel(value.preferences.model); setEffort(value.preferences.reasoning_effort) }).catch(e => setError(e.message))
  }, [])
  useEffect(() => {
    setDeceased(false); setSharing(false); setReviewed({}); setNote(""); setSourceTitle(""); setSourceUrl(""); setSourceRelevance(""); setSourceRepository(""); setSourceLocator(""); setGoal(real ? "investigate" : "resolve_birth")
  }, [real, selectedPerson])
  useEffect(() => {
    if (!real) return
    let cancelled = false
    researchApi<{ data: { surname: string; count: number }[]; total: number }>("/real/surnames")
      .then(result => { if (!cancelled) { setSurnames(result.data); setGraphPeopleTotal(result.total) } })
      .catch(e => { if (!cancelled) setError(e.message) })
    researchApi<{ data: ResearchFamilyGroup[]; meta: { ungrouped_people: number } }>("/real/families")
      .then(result => { if (!cancelled) { setFamilyGroups(result.data); setUngroupedPeople(result.meta.ungrouped_people) } })
      .catch(e => { if (!cancelled) setError(e.message) })
    return () => { cancelled = true }
  }, [real])
  useEffect(() => {
    if (!real) return
    let cancelled = false
    setPeopleLoading(true)
    const timer = setTimeout(() => {
      const params = new URLSearchParams({ search: personSearch, limit: String(peopleLimit), offset: String(peopleOffset) })
      if (surnameFilter) params.set("surname", surnameFilter)
      if (familyFilter === "__ungrouped__") params.set("ungrouped", "true")
      else if (familyFilter) params.set("family_id", familyFilter)
      researchApi<{ data: ResearchPersonChoice[]; meta: { total: number } }>(`/real/people?${params}`)
        .then(result => { if (!cancelled) { setPeople(result.data); setPeopleTotal(result.meta.total) } })
        .catch(e => { if (!cancelled) setError(e.message) })
        .finally(() => { if (!cancelled) setPeopleLoading(false) })
    }, personSearch ? 250 : 0)
    return () => { cancelled = true; clearTimeout(timer) }
  }, [real, personSearch, surnameFilter, familyFilter, peopleOffset])
  const running = workspace?.runs.some(run => ["queued", "running"].includes(run.status)) || false
  useEffect(() => {
    if (!running) return
    const timer = setInterval(() => { void refresh() }, 2000)
    return () => clearInterval(timer)
  }, [running, refresh])

  async function act(path: string, body: unknown, done?: () => void) {
    setBusy(true); setError("")
    try { await researchApi(path === "/settings" ? path : `${base}${path}`, body); done?.(); await refresh() }
    catch (e) { setError(e instanceof Error ? e.message : "The action failed.") }
    finally { setBusy(false) }
  }

  function citations(ids: string[]) {
    return ids.map(id => <a key={id} href={`#source-${id}`} className="mr-3 text-xs underline text-[var(--accent)]">
      {workspace?.sources.find(source => source.id === id)?.title || "Source"}
    </a>)
  }

  const selectionPanel = <section className={panel}>
    <label htmlFor="workspace-mode" className="text-sm font-medium">Research workspace</label>
    <select id="workspace-mode" className={`${inputStyle} mt-2`} value={mode} onChange={e => setMode(e.target.value)} disabled={busy || running}>
      <option value="synthetic">Synthetic training example</option><option value="real">My family tree — deceased ancestors</option>
    </select>
    {real && <div className="mt-4 space-y-3">
      <label className="text-sm block">Find a person<input className={`${inputStyle} mt-1`} value={personSearch} onChange={e => { setPersonSearch(e.target.value); setPeopleOffset(0) }} placeholder="Search all names and surnames" disabled={busy || running} /></label>
      <label className="text-sm block">Surname filter<select aria-label="Surname filter" className={`${inputStyle} mt-1`} value={surnameFilter} onChange={e => { setSurnameFilter(e.target.value); setFamilyFilter(""); setPeopleOffset(0) }} disabled={busy || running}>
        <option value="">All surnames · {graphPeopleTotal} people</option>
        {surnames.filter(item => item.surname).map(item => <option key={item.surname} value={item.surname}>{item.surname} ({item.count})</option>)}
      </select></label>
      <div className="grid md:grid-cols-2 gap-3">
        <label className="text-sm block">Find a family group<input className={`${inputStyle} mt-1`} value={familySearch} onChange={e => setFamilySearch(e.target.value)} placeholder="Search parents, spouses or surnames" disabled={busy || running} /></label>
        <label className="text-sm block">Family group<select aria-label="Family group" className={`${inputStyle} mt-1`} value={familyFilter} disabled={busy || running} onChange={e => { setFamilyFilter(e.target.value); setSurnameFilter(""); setPersonSearch(""); setPeopleOffset(0) }}>
          <option value="">All people · {familyGroups.length} family units</option>
          <option value="__ungrouped__">No recorded family link ({ungroupedPeople} people)</option>
          {familyFilter && familyFilter !== "__ungrouped__" && !familyGroups.some(group => group.id === familyFilter && `${group.label} ${group.surnames.join(" ")}`.toLowerCase().includes(familySearch.toLowerCase())) && <option value={familyFilter}>{familyGroups.find(group => group.id === familyFilter)?.label || "Selected family"}</option>}
          {familyGroups.filter(group => `${group.label} ${group.surnames.join(" ")}`.toLowerCase().includes(familySearch.toLowerCase())).map(group => <option key={group.id} value={group.id}>{group.label} · {group.child_count} children · {group.member_count} members</option>)}
        </select></label>
      </div>
      <p className="text-xs text-gray-500">Surname groups follow name branches. Family units include the recorded parents/spouses and their children, including people with different surnames.</p>
      <div className="flex flex-wrap items-center justify-between gap-3 text-xs text-gray-400">
        <p aria-live="polite">{peopleLoading ? "Loading people…" : peopleTotal ? `Showing ${peopleOffset + 1}–${Math.min(peopleOffset + people.length, peopleTotal)} of ${peopleTotal} matching people` : "No people match this search."} {familyFilter ? "Family group filter applied." : surnameFilter ? "Surname filter applied." : "All surnames included."}</p>
        <div className="flex gap-4">
          {(personSearch || surnameFilter || familyFilter || peopleOffset > 0) && <button type="button" className="underline disabled:opacity-40" disabled={busy || running} onClick={() => { setPersonSearch(""); setSurnameFilter(""); setFamilyFilter(""); setFamilySearch(""); setPeopleOffset(0) }}>Show everyone</button>}
          <button type="button" className="underline disabled:opacity-40" disabled={busy || running || peopleLoading || peopleOffset === 0} onClick={() => setPeopleOffset(Math.max(0, peopleOffset - peopleLimit))}>Previous people</button>
          <button type="button" className="underline disabled:opacity-40" disabled={busy || running || peopleLoading || peopleOffset + peopleLimit >= peopleTotal} onClick={() => setPeopleOffset(peopleOffset + peopleLimit)}>Next people</button>
        </div>
      </div>
      <label className="text-sm block">Selected person<select aria-label="Selected person" className={`${inputStyle} mt-1`} value={selectedPerson} onChange={e => setSelectedPerson(e.target.value)} disabled={busy || running || peopleLoading}>
        <option value="">Choose a deceased ancestor…</option>
        {selectedPerson && !people.some(person => person.id === selectedPerson) && <option value={selectedPerson}>{workspace?.person.id === selectedPerson ? workspace.person.name : "Selected ancestor"}</option>}
        {people.map(person => <option key={person.id} value={person.id}>{person.name} · {person.birth_year || "?"}–{person.death_year || "?"}{person.recorded_death ? "" : " · confirm deceased"}</option>)}
      </select></label>
    </div>}
  </section>
  if (!ready || !workspace || real !== (workspace.mode === "real_data") || (real && workspace.person.id !== selectedPerson)) {
    return <div className="max-w-6xl mx-auto p-6 space-y-6"><h1 className="text-2xl font-semibold">Genealogy Research Bot</h1>{selectionPanel}<p role="status" className="text-sm text-gray-400">{error || (ready ? "Loading research workspace…" : "Select a deceased ancestor to preview their research context.")}</p></div>
  }

  return (
    <div className="max-w-6xl mx-auto p-6 space-y-6">
      <header>
        <p className="text-xs uppercase tracking-widest text-[var(--accent)] mb-2">{real ? "Family tree research workspace" : "Synthetic research workspace"}</p>
        <h1 className="text-2xl font-semibold">Genealogy Research Bot</h1>
        <p className="text-sm text-gray-400 mt-2 max-w-3xl">Investigate evidence, keep findings and sources together, and review every proposed edit before saving it.</p>
      </header>

      {selectionPanel}
      <div className="rounded-xl border border-amber-700/50 bg-amber-950/20 p-4 text-sm text-amber-100">
        {real ? <><strong>One selected deceased ancestor.</strong> Codex receives this person’s name, birth/death facts and up to 20 existing claim summaries. Relatives, the full tree, notebook notes and manual sources are excluded. Web research may send search terms to search providers. Edits to your real tree require checked records and a separate approval.</> : <><strong>Fictional data only.</strong> This workspace is separate from your imported family tree. Codex receives only the bundled fictional profile, fictional ledger, and selected research goal. Notes and manually added sources stay local and are not sent to Codex. Approved edits affect this synthetic profile only.</>}

      </div>

      {error && <div role="alert" className="rounded-lg border border-red-700 p-3 text-red-300">{error}</div>}

      <div className="grid lg:grid-cols-2 gap-5">
        <section className={panel} aria-label={real ? "Selected ancestor profile" : "Synthetic profile"}>
          <h2 className="font-semibold mb-3">{workspace.person.name}</h2>
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {Object.entries(fields).map(([key, label]) => <div key={key}>
              <dt className="text-gray-400">{label}</dt>
              <dd>{workspace.person[key as keyof typeof fields] || "Not recorded"}</dd>
            </div>)}
          </dl>
          <p className="text-xs text-gray-500 mt-4">Profile revision {workspace.person.revision} · changes require approval</p>
        </section>

        <section className={panel}>
          <h2 className="font-semibold">Start research</h2>
          <p className="text-xs text-gray-400 mt-1 mb-4">{workspace.codex.available ? "Codex is signed in with ChatGPT. Runs use your subscription allowance." : "Codex is unavailable. Sign in with ChatGPT using codex login on Powerstation."}</p>
          <label className="block text-sm mb-2" htmlFor="goal">Research goal</label>
          <select id="goal" className={inputStyle} value={goal} onChange={e => setGoal(e.target.value)} disabled={busy || running}>
            {real ? <option value="investigate">Investigate dates, places and conflicting records</option> : <option value="resolve_birth">Compare birth details with the fictional ledger</option>}
            <option value="research_plan">Create a research plan</option>
            <option value="find_sources">Find relevant research guides and collections</option>
          </select>
          {catalog && <div className="grid grid-cols-2 gap-3 mt-4">
            <label className="text-sm">Model<select aria-label="Model" className={`${inputStyle} mt-1`} value={model} disabled={busy || running} onChange={e => {
              setModel(e.target.value); setEffort(catalog.models.find(item => item.id === e.target.value)?.default_effort || "low")
            }}>{catalog.models.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}</select></label>
            <label className="text-sm">Reasoning effort<select aria-label="Reasoning effort" className={`${inputStyle} mt-1`} value={effort} disabled={busy || running} onChange={e => setEffort(e.target.value)}>
              {catalog.models.find(item => item.id === model)?.efforts.map(item => <option key={item.value} value={item.value}>{item.value}</option>)}
            </select></label>
            <p className="col-span-2 text-xs text-gray-400">{catalog.models.find(item => item.id === model)?.efforts.find(item => item.value === effort)?.description} Higher effort can take longer and use more of your subscription allowance.</p>
            <button className="col-span-2 justify-self-start text-xs underline" disabled={busy || running} onClick={() => void act("/settings", { model, reasoning_effort: effort })}>Save model and effort as my defaults</button>
          </div>}
          {real && <div className="mt-4 space-y-3">
            <details className="text-sm"><summary className="cursor-pointer underline">Preview exactly what will be sent to Codex</summary><pre className="text-xs mt-2 p-3 rounded bg-black/30 whitespace-pre-wrap break-words">{JSON.stringify(preview?.context, null, 2)}</pre></details>
            {!workspace.person.recorded_death && <p className="text-xs text-amber-200">This import has no recorded death date or place. Confirm this person is deceased from your knowledge before researching.</p>}
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={deceased} onChange={e => setDeceased(e.target.checked)} />I confirm this person is deceased.</label>
            <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={sharing} onChange={e => setSharing(e.target.checked)} />Send the previewed context to Codex for this run.</label>
          </div>}
          <label className="flex items-start gap-2 text-sm mt-4">
            <input type="checkbox" checked={web} onChange={e => setWeb(e.target.checked)} disabled={busy || running} className="mt-1" />
            <span>Use Codex web search for records, research guides and collections. Links remain unverified leads until you inspect the original source.</span>
          </label>
          <button className={`${buttonStyle} mt-4`} disabled={busy || running || !workspace.codex.available || !model || (real && (!deceased || !sharing || preview?.person.id !== workspace.person.id || preview?.person.version !== workspace.person.version))} onClick={() => void act("/runs", { goal, web_search: web, model, reasoning_effort: effort, ...(real ? { confirmed_deceased: true, confirmed_sharing: true, expected_version: workspace.person.version, expected_context_version: preview?.context_version } : {}) })}>
            {running ? "Research in progress…" : real ? "Research selected ancestor" : "Research synthetic example"}
          </button>
          <p className="text-xs text-gray-500 mt-3">Research saves draft findings and proposals. It never applies profile edits automatically. Higher reasoning settings can take several minutes, with a limit of up to 15 minutes.</p>
        </section>
      </div>

      <section className={panel}>
        <h2 className="text-lg font-semibold mb-4">Research findings</h2>
        {!workspace.runs.length && <p className="text-sm text-gray-400">Start a run to create a research summary and evidence-linked findings.</p>}
        <div className="space-y-5">
          {workspace.runs.map(run => <article key={run.id} className="border-b border-[var(--border)] pb-4 last:border-0">
            <div className="flex flex-wrap justify-between gap-2 text-xs text-gray-400">
              <span>{new Date(run.created_at).toLocaleString()} · {run.web_search ? "Web research enabled" : "Bundled evidence only"}</span>
              <span role="status">{run.status} · {run.model || "Codex default"} · {run.reasoning_effort || "low"}</span>
            </div>
            {run.error && <p className="text-sm text-red-300 mt-2">{run.error}</p>}
            {run.summary && <p className="whitespace-pre-wrap text-sm mt-3">{run.summary}</p>}
            <div className="grid md:grid-cols-2 gap-3 mt-3">
              {workspace.findings.filter(finding => finding.run_id === run.id).map(finding => <div key={finding.id} className="rounded-lg bg-black/20 p-3">
                <span className="text-xs uppercase tracking-wide text-[var(--accent)]">{finding.kind.replace("_", " ")}</span>
                <p className="whitespace-pre-wrap text-sm mt-1 mb-2">{finding.text}</p>
                {citations(finding.source_ids)}
              </div>)}
            </div>
          </article>)}
        </div>
      </section>

      <section className={panel}>
        <h2 className="text-lg font-semibold mb-1">Review proposed changes</h2>
        <p className="text-sm text-gray-400 mb-4">Compare the current and proposed values and inspect the cited record. Confidence is the bot’s assessment, not proof.</p>
        {!workspace.proposals.length && <p className="text-sm text-gray-400">No changes proposed yet.</p>}
        <div className="space-y-4">
          {workspace.proposals.map(proposal => {
            const stale = proposal.status === "pending" && (real ? proposal.base_version !== workspace.person.version : proposal.base_revision !== workspace.person.revision)
            const sourcesChecked = !real || proposal.source_ids.every(id => workspace.sources.find(source => source.id === id)?.status === "verified_record")
            return <article key={proposal.id} className="rounded-lg border border-[var(--border)] p-4">
              <div className="flex justify-between"><h3 className="font-medium">{fields[proposal.field as keyof typeof fields]}</h3><span className="text-xs text-gray-400">{stale ? "stale — research again" : proposal.status} · {proposal.confidence} confidence</span></div>
              <div className="grid grid-cols-2 gap-4 my-3 text-sm">
                <div><p className="text-xs text-gray-400 mb-1">Before</p><p>{proposal.before || "Not recorded"}</p></div>
                <div><p className="text-xs text-gray-400 mb-1">Proposed</p><p className="text-green-300">{proposal.after}</p></div>
              </div>
              <p className="text-sm whitespace-pre-wrap mb-2">{proposal.rationale}</p>
              {citations(proposal.source_ids)}
              {proposal.status === "pending" && <div className="mt-4">
                {!sourcesChecked && <p className="text-xs text-amber-200 mb-3">Check every cited record and its identity match in the source register before approval.</p>}
                <label className="flex gap-2 text-sm"><input type="checkbox" checked={!!reviewed[proposal.id]} disabled={stale || busy || !sourcesChecked} onChange={e => setReviewed({ ...reviewed, [proposal.id]: e.target.checked })} />I reviewed the evidence and this exact change.</label>
                <div className="flex gap-3 mt-3">
                  <button className={buttonStyle} disabled={busy || stale || !reviewed[proposal.id] || !sourcesChecked} onClick={() => void act(`/proposals/${proposal.id}/approve`, { ...(real ? { expected_version: workspace.person.version } : { expected_revision: workspace.person.revision }), confirmed: true })}>{real ? "Approve & save to my tree" : "Approve & save to synthetic profile"}</button>
                  <button className="text-sm px-3 py-2 underline" disabled={busy} onClick={() => void act(`/proposals/${proposal.id}/reject`, {})}>Reject</button>
                </div>
              </div>}
            </article>
          })}
        </div>
      </section>

      <section className={panel}>
        <h2 className="text-lg font-semibold mb-1">Source register</h2>
        <p className="text-sm text-gray-400 mb-4">Keep relevant records, collections, and research guides with their locator and purpose. Web leads need independent review. These dates record when a source was added, not when its contents were verified.</p>
        <div className="space-y-4">
          {workspace.sources.map(source => <article key={source.id} id={`source-${source.id}`} className="rounded-lg bg-black/20 p-4 scroll-mt-4">
            <div className="flex flex-wrap justify-between gap-2"><h3 className="font-medium">{source.title}</h3><span className="text-xs text-amber-200">{source.status.replaceAll("_", " ")}</span></div>
            {source.url.startsWith("https://") && <a href={source.url} rel="noopener noreferrer" target="_blank" className="text-xs text-[var(--accent)] underline break-all">{source.url}</a>}
            <p className="text-xs text-gray-400 mt-2">{[source.repository, source.record_locator].filter(Boolean).join(" · ")}</p>
            <p className="text-sm whitespace-pre-wrap mt-2">{source.relevance}</p>
            <p className="text-xs text-gray-500 mt-2">Added {new Date(source.created_at).toLocaleString()}</p>
            {real && source.status !== "verified_record" && <SourceCheck source={source} busy={busy} onVerify={(note, locator) => void act(`/sources/${source.id}/verify`, { confirmed: true, note, record_locator: locator })} />}
            {source.review_note && <p className="text-xs text-green-300 mt-2">Your source check: {source.review_note}</p>}
          </article>)}
        </div>
        <form className="grid md:grid-cols-2 gap-3 mt-5" onSubmit={e => {
          e.preventDefault(); void act("/sources", { key: "user-source", title: sourceTitle, url: sourceUrl, repository: sourceRepository, record_locator: sourceLocator, relevance: sourceRelevance }, () => { setSourceTitle(""); setSourceUrl(""); setSourceRelevance(""); setSourceRepository(""); setSourceLocator("") })
        }}>
          <label className="text-sm">Source title<input required maxLength={250} className={`${inputStyle} mt-1`} value={sourceTitle} onChange={e => setSourceTitle(e.target.value)} /></label>
          <label className="text-sm">Public HTTPS URL<input required type="url" maxLength={2000} className={`${inputStyle} mt-1`} value={sourceUrl} onChange={e => setSourceUrl(e.target.value)} /></label>
          <label className="text-sm">Repository or collection<input maxLength={250} className={`${inputStyle} mt-1`} value={sourceRepository} onChange={e => setSourceRepository(e.target.value)} /></label>
          <label className="text-sm">Record locator or page<input maxLength={500} className={`${inputStyle} mt-1`} value={sourceLocator} onChange={e => setSourceLocator(e.target.value)} /></label>
          <label className="text-sm md:col-span-2">Why this source is relevant<textarea required maxLength={1500} className={`${inputStyle} mt-1`} value={sourceRelevance} onChange={e => setSourceRelevance(e.target.value)} /></label>
          <button className={`${buttonStyle} justify-self-start`} disabled={busy}>Save source lead locally</button>
        </form>
      </section>

      <section className={panel}>
        <h2 className="text-lg font-semibold mb-2">Research notebook</h2>
        <p className="text-sm text-gray-400 mb-3">Keep your observations, questions, and next steps here. Notes are local and do not change the profile.</p>
        <form onSubmit={e => { e.preventDefault(); void act("/notes", { text: note }, () => setNote("")) }}>
          <label htmlFor="research-note" className="sr-only">Research note</label>
          <textarea id="research-note" required maxLength={4000} rows={3} className={inputStyle} value={note} onChange={e => setNote(e.target.value)} placeholder="What did you find? What should you check next?" />
          <button className={`${buttonStyle} mt-3`} disabled={busy || !note.trim()}>Save note locally</button>
        </form>
        <div className="space-y-3 mt-5">{workspace.notes.map(item => <article key={item.id} className="border-l-2 border-[var(--accent)] pl-3"><p className="text-sm whitespace-pre-wrap">{item.text}</p><p className="text-xs text-gray-500 mt-1">{new Date(item.created_at).toLocaleString()}</p></article>)}</div>
      </section>

      <section className={panel}>
        <h2 className="text-lg font-semibold mb-3">Change history</h2>
        {!workspace.history.length && <p className="text-sm text-gray-400">No approved changes have been saved.</p>}
        {workspace.history.map(item => <article key={item.id} className="border-b border-[var(--border)] py-3 last:border-0 flex justify-between items-start gap-4">
          <div><p className="text-sm">{fields[item.field as keyof typeof fields]}: {item.before || "Not recorded"} → {item.after}</p><p className="text-xs text-gray-400 mt-1">{item.status} · {new Date(item.created_at).toLocaleString()}</p></div>
          {item.status === "applied" && (real ? item.after_version === workspace.person.version : item.applied_revision === workspace.person.revision) && <button className="text-sm underline" disabled={busy} onClick={() => void act(`/history/${item.id}/undo`, { ...(real ? { expected_version: workspace.person.version } : { expected_revision: workspace.person.revision }), confirmed: true })}>Undo this change</button>}
        </article>)}
      </section>
    </div>
  )
}


function SourceCheck({ source, busy, onVerify }: { source: ResearchSource; busy: boolean; onVerify: (note: string, locator: string) => void }) {
  const [note, setNote] = useState("")
  const [locator, setLocator] = useState(source.record_locator)
  const [checked, setChecked] = useState(false)
  return <details className="mt-3 text-sm">
    <summary className="cursor-pointer underline">Check this record before using it as evidence</summary>
    <form className="space-y-3 mt-3" onSubmit={e => { e.preventDefault(); onVerify(note, locator) }}>
      <label className="block">Exact record locator<input className={`${inputStyle} mt-1`} required maxLength={500} value={locator} onChange={e => setLocator(e.target.value)} /></label>
      <label className="block">Why this record matches the ancestor<textarea className={`${inputStyle} mt-1`} required minLength={8} maxLength={1500} value={note} onChange={e => setNote(e.target.value)} /></label>
      <label className="flex gap-2"><input type="checkbox" checked={checked} onChange={e => setChecked(e.target.checked)} />I checked the original record and it matches this person, not just a similar name.</label>
      <button className={buttonStyle} disabled={busy || !checked || note.trim().length < 8 || !locator.trim()}>Mark original record checked</button>
    </form>
  </details>
}
