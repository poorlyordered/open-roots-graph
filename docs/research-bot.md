# Genealogy Research Bot

Research runs one deceased person through Codex CLI, signed in with ChatGPT (no OpenAI API key, no OpenRouter). The bot follows GRA, the Genealogical Research Assistant by Steve Little: a research method aligned with the Genealogical Proof Standard. Approved findings go to webtrees as pending changes, cited to a webtrees Source, and reach the tree only when a moderator accepts them there.

## Where it is in the app

- **Person page, Research tab** (`/people/{xref}?tab=research`): start a run (goal, web search, model and effort, a preview of exactly what is sent, and the two confirmations), then read the summary, the "Start here" list, the evidence table, conflicts and searches. Check sources in the source register, keep notebook notes, and send, reject, withdraw or revert proposals.
- **Review, Research tab**: every proposal waiting for review or pending in webtrees, across people. Send to webtrees opens a dialog to pick the record to cite and the webtrees Source (an existing one found by title, or a new one), preview the change, then send it.
- **Queue**: tasks for a missing date or place have a "Research this" link.

The old `/assistant` page is gone.

## The research method (GRA)

GRA is licensed CC-BY-NC-SA-4.0, so it is not part of this repository. The API host keeps the GRA folder (`SKILL.md` and `references/`) and `RESEARCH_METHOD_DIR` points to it. Without it, runs refuse to start and say so.

Codex runs with its shell tool off and cannot open files, so each run puts the method text at the start of the prompt: `SKILL.md` and `references/companion-reference.md` (about 45 KB), plus `references/research-assistant-full.md` (about 85 KB) at high reasoning effort or above. Each run records the method version, the files used and a SHA-256 of the text, never the text itself. `GET /api/research/method` reports whether runs can start and returns GRA's attribution line, which the app shows wherever results appear.

## Model and reasoning controls

Available models and effort levels come from the local Codex model cache. Hidden models are omitted, and cache identity and authentication metadata are never returned. The backend rejects unknown models and unsupported combinations before creating a job. Saved defaults live in `data/research-settings.json`.

Each run records its model and reasoning effort. Runs have a four-minute limit at low effort, six minutes at medium and fifteen minutes at high or above. Model choice does not relax isolation, skip review or grant database access.

## Who and what a run sees

People are keyed by their webtrees xref (`/api/research/people/{xref}/…`). The research graph names the same person `@xref@`. The context sent to Codex has two parts:

- **The webtrees record**, as the API user may see it: names, sex, facts with dates and places, and their citations with the cited Sources' titles. Notes, media, raw GEDCOM and relatives are left out (relatives may be living). If webtrees hides the person or cannot be reached, the run is refused; it never falls back to the graph.
- **The research graph**: the person's summary and up to 20 claims with their record titles.

Research needs a webtrees record the API user can see. webtrees answers "not found" both for a person who is not in the tree and for one its privacy rules hide, so either way the run is refused, and the research graph is not used in its place.

`GET …/preview` shows exactly this context and its version. Starting a run needs that version (any change since the preview means a fresh preview), plus confirmation that the person is deceased and that the context may be sent. Both confirmations are recorded on the run.

## What a run returns (schema version 2)

Results follow GRA's three layers:

- **Sources**: title, public HTTPS URL, repository, exact record locator and relevance, classified as original, derivative or authored, with primary, secondary or indeterminate information and the informant.
- **Findings**: observations, hypotheses, conflicts and next steps, each with its evidence type (direct, indirect or negative) and a GPS proof level (proved, probable, possible, not proved, disproved).
- **Conflicts**: the question, the evidence on each side, and whether it is resolved (with the reasoning) or deferred.
- **Searches**: every search made, including those that found nothing.
- **Plan**: the objective, a "Start here" list of 3 to 5 actions (each with cost and channel), sources to search, and the FAN cluster.
- **Proposals**: a new birth or death date or place, with its rationale and cited sources.

GRA's `"[cannot fill]"` placeholder is accepted where a classification cannot be supported. Runs from before schema version 2 still load.

Only investigate runs with web search may propose changes, and only for a conclusion that is proved or probable. Dates are stored in GEDCOM form (ISO dates are converted); a proposed value webtrees could not store is dropped from the run, with the reason recorded, rather than failing the run.

## From proposal to webtrees

1. **Check the sources.** Open each cited record, give its exact locator (it becomes the citation's PAGE) and explain the identity match, then mark it checked. A proposal cannot be approved until every source it cites is checked.
2. **Preview.** `POST …/proposals/{id}/approve` with `dry_run` (the default) returns the webtrees preview: the old and new fact, the citation and the note.
3. **Send.** The same call with `"dry_run": false` writes a pending change through the module's facts route. It cites an existing webtrees Source when `source_xref` is given; otherwise webtrees gets a new pending Source built from the checked source. The proposal stores the webtrees change ids.
4. **Accept in webtrees.** Nothing reaches the tree until a moderator accepts the change (and any new Source) there. The app picks up accepted or rejected changes when it next reads the person.

If the value changed in webtrees after the research, approval is refused: research the person again. Other edits to the person do not block it.

**Undo**: withdraw a change while it is still pending in webtrees (`…/withdraw`); this also withdraws a new Source that only it cited. Revert an accepted change (`…/revert`, with a dry-run preview first); the revert is itself a pending change. The proposal shows as reverting until a moderator decides: accepted, it is reverted; rejected (or withdrawn with `…/withdraw`), the fact stands and can be reverted again.

Rejecting a proposal sends nothing and keeps your reason. `GET /api/research/proposals` lists pending proposals across people for Review (`?status=all` for every one).

Only birth and death dates and places can change. Names, relationships, merges and deletions are never proposed.

## Storage

Runs, sources, findings, proposals and notes are kept in SQLite under Git-ignored `data/research-real/`, scoped to the person. Notebook notes and sources you add stay local and are not sent to Codex.

## Subscription worker and privacy

The API host needs Codex CLI signed in with ChatGPT (`codex login`), Bubblewrap (`bwrap`) and network access. This is cloud inference: the confirmed context goes to OpenAI, and web research sends search terms to search providers. Nothing is sent just by opening a page.

The worker runs `codex exec` with a strict result schema, forced ChatGPT authentication, the read-only Codex sandbox, shell, code and browser tools off, user configuration and rules ignored, and a cleared environment. A filesystem namespace exposes only system runtime files, an empty temporary workspace and a temporary copy of the CLI authentication file. Temporary files are removed after each run.

The model has no database or webtrees access. Its output is validated, and changes reach webtrees only through your approval. Model-written Cypher or SQL is never run. Unavailable sign-in, unsupported settings, subscription limits, timeouts and invalid output fail the run without sending anything. One run can be active at a time.

## Validation

Run `python -m pytest -q` from `backend/`. The research tests use a made-up stand-in for GRA, a fake webtrees and a fake research graph. They cover method loading and the missing-method refusal, prompt order, the version 2 schema, the confirmation and preview checks, source checks before approval, the facts write and its citation, withdraw and revert, and status updates from webtrees.
