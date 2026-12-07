# Genealogy Research Bot

Research runs one deceased person through Codex CLI, signed in with ChatGPT (no OpenAI API key, no OpenRouter). The bot follows GRA, the Genealogical Research Assistant by Steve Little: a research method aligned with the Genealogical Proof Standard. Approved findings go to webtrees as pending changes, cited to a webtrees Source, and reach the tree only when a moderator accepts them there.

## Where it is in the app

- **Person page, Research tab** (`/people/{xref}?tab=research`): start a run (goal, web search, model and effort, a preview of exactly what is sent, and the two confirmations), then read the summary, the "Start here" list, the evidence table, conflicts and searches. Work the person's leads, check sources in the source register, keep notebook notes, and send, reject, withdraw or revert proposals.
- **Research desk, Follow-ups**: open leads across people, high priority first, and today's runs and searches.
- **Review, Research tab**: every proposal waiting for review or pending in webtrees, across people. Send to webtrees opens a dialog to pick the record to cite and the webtrees Source (an existing one found by title, or a new one), preview the change, then send it.
- **Queue**: tasks for a missing date or place have a "Research this" link.

The old `/assistant` page is gone.

## The research method (GRA)

GRA is licensed CC-BY-NC-SA-4.0, so it is not part of this repository. The API host keeps the GRA folder (`SKILL.md` and `references/`) and `RESEARCH_METHOD_DIR` points to it. Without it, runs refuse to start and say so.

Codex runs with its shell tool off and cannot open files, so each run puts the method text at the start of the prompt: `SKILL.md` and `references/companion-reference.md` (about 45 KB), plus `references/research-assistant-full.md` (about 85 KB) at high reasoning effort. Each run records the method version, the files used and a SHA-256 of the text, never the text itself. `GET /api/research/method` reports whether runs can start and returns GRA's attribution line, which the app shows wherever results appear.

## Model and reasoning controls

Available models and effort levels come from the local Codex model cache. Hidden models are omitted, and cache identity and authentication metadata are never returned. The backend rejects unknown models and unsupported combinations before creating a job. Saved defaults live in `data/research-settings.json`.

Runs use low, medium or high reasoning effort only; higher levels are not offered and the API refuses them. Medium is the default.

Each effort has limits (`app/research/limits.py`):

| | Low | Medium | High |
|---|---|---|---|
| Time per run | 4 min | 6 min | 10 min |
| Web-search actions (searches and page opens) | 6 | 10 | 20 |

The run is told its budget. The runner counts web-search actions in Codex's event stream as they happen and stops the run five past the budget; a stopped run keeps nothing. Manual runs are capped at 10 a day (UTC). The limits can be overridden within fixed ranges with `POST /api/research/settings/limits`; `GET /api/research/settings` shows them. Each run records its usage (duration, searches, page opens and tokens), failed runs included, and `GET /api/research/usage` totals today's.

Each run records its model and reasoning effort. Model choice does not relax isolation, skip review or grant database access.

## Who and what a run sees

People are keyed by their webtrees xref (`/api/research/people/{xref}/…`). The research graph names the same person `@xref@`. The context sent to Codex has two parts:

- **The webtrees record**, as the API user may see it: names, sex, facts with dates and places, and their citations with the cited Sources' titles. Notes, media, raw GEDCOM and relatives are left out (relatives may be living). If webtrees hides the person or cannot be reached, the run is refused; it never falls back to the graph.
- **The research graph**: the person's summary and up to 20 claims with their record titles.
- **Deceased relatives**: parents, siblings and spouses that webtrees shows the API user and that have a recorded death, with their names and birth, christening, residence, marriage, death and burial events. Anyone without a recorded death is left out, because they may be living. Relatives let a run tell the person apart from others of the same name and plan family, associates and neighbours (FAN) research; a run never proposes changes to them.

Runs with web search (other than research plans) also follow the family outward. A child appears in a census only inside a household indexed under its head, so when a source or the relatives name the person's parents, the run spends about a third of its search budget looking for the parents' household in each released census of the person's childhood. A household it finds becomes a source with its enumeration district, sheet and line, and a finding; the family link stays a hypothesis unless the entry states it. A household it can't open becomes a lead. Households never support a proposal.
- **Found records**: the records you found by following up leads (below), with their transcriptions, keyed `record:<id>`.

Research needs a webtrees record the API user can see. webtrees answers "not found" both for a person who is not in the tree and for one its privacy rules hide, so either way the run is refused, and the research graph is not used in its place.

`GET …/preview` shows exactly this context and its version. Starting a run needs that version (any change since the preview means a fresh preview), plus confirmation that the person is deceased and that the context may be sent. Both confirmations are recorded on the run.

## What a run returns (schema version 3)

Results follow GRA's three layers:

- **Sources**: title, public HTTPS URL, repository, exact record locator and relevance, classified as original, derivative or authored, with primary, secondary or indeterminate information and the informant.
- **Findings**: observations, hypotheses, conflicts and next steps, each with its evidence type (direct, indirect or negative) and a GPS proof level (proved, probable, possible, not proved, disproved).
- **Conflicts**: the question, the evidence on each side, and whether it is resolved (with the reasoning) or deferred.
- **Searches**: every search made, including those that found nothing.
- **Plan**: the objective, a "Start here" list of 3 to 5 actions (each with cost and channel), sources to search, and the FAN cluster.
- **Leads**: up to 8 records the run located but could not open or read (a sign-in, a paywall, an image with no index, an office). See below.
- **Proposals**: a new birth or death date or place (`change`), or a citation for the value webtrees already holds (`cite`), with its rationale and cited sources.

GRA's `"[cannot fill]"` placeholder is accepted where a classification cannot be supported. Runs from earlier schema versions still load.

Investigate runs with web search, and evaluate runs, may make proposals, and only for a conclusion that is proved or probable. A `cite` for a value webtrees does not hold is dropped. Dates are stored in GEDCOM form (ISO dates are converted); a proposed value webtrees could not store is dropped from the run, with the reason recorded, rather than failing the run.

## Leads: records for you to follow up

A run can find where a record should be without being able to read it. It returns that as a lead: who it is about (this person, or a relative by role), the record type and title, where to look, the search terms, the expected location (for example "ED 12, sheet 3B"), what it would prove, the access (free, sign-in, paywall, written request or in person) and a priority. The same lead is never added twice for a person. `GET /api/research/leads` lists open and in-progress leads across people, high priority first (`?status=all` for every one).

To work a lead:

1. **Do it yourself**, or **copy its brief** (`GET …/leads/{id}/brief`) and paste it into a new Codex task, desktop or CLI, on your own machine, where your record-site sign-ins work. The brief names the record, the person (deceased; names and life events only) and the rules (transcribe exactly, never guess, say how the record matches the person, record every search), and asks for a JSON block at the end.
2. **Paste the result** (`POST …/leads/{id}/result`): the JSON block, or the same fields typed by hand. The outcome is found, nothing found or not accessible. A found record joins the person's source register as unchecked, with its transcription; the lead is closed.
3. **Evaluate**: an `evaluate` run reads the found records under GRA, correlates them with the rest of the evidence, and may propose a change or a citation, citing the record by its key. Check the record in the source register before sending anything to webtrees, as for any source.

The app never receives your record-site sign-ins, and the agent you hand a brief to posts nothing to the app: you paste its answer.

## From proposal to webtrees

1. **Check the sources.** Open each cited record, give its exact locator (it becomes the citation's PAGE) and explain the identity match, then mark it checked. A proposal cannot be approved until every source it cites is checked.
2. **Preview.** `POST …/proposals/{id}/approve` with `dry_run` (the default) returns the webtrees preview: the old and new fact, the citation and the note.
3. **Send.** The same call with `"dry_run": false` writes a pending change through the module's facts route. It cites an existing webtrees Source when `source_xref` is given; otherwise webtrees gets a new pending Source built from the checked source. The proposal stores the webtrees change ids.
4. **Accept in webtrees.** Nothing reaches the tree until a moderator accepts the change (and any new Source) there. The app picks up accepted or rejected changes when it next reads the person.

If the value changed in webtrees after the research, approval is refused: research the person again. Other edits to the person do not block it.

**Undo**: withdraw a change while it is still pending in webtrees (`…/withdraw`); this also withdraws a new Source that only it cited. Revert an accepted change (`…/revert`, with a dry-run preview first); the revert is itself a pending change. The proposal shows as reverting until a moderator decides: accepted, it is reverted; rejected (or withdrawn with `…/withdraw`), the fact stands and can be reverted again.

Rejecting a proposal sends nothing and keeps your reason. `GET /api/research/proposals` lists pending proposals across people for Review (`?status=all` for every one).

Only birth and death dates and places can change or gain a citation. A `cite` proposal sends the value webtrees already holds with the new citation. Names, relationships, merges and deletions are never proposed.

## Storage

Runs, sources, findings, proposals, leads and notes are kept in SQLite under Git-ignored `data/research-real/`, scoped to the person. Notebook notes and sources you add stay local and are not sent to Codex.

## Subscription worker and privacy

The API host needs Codex CLI signed in with ChatGPT (`codex login`), Bubblewrap (`bwrap`) and network access. This is cloud inference: the confirmed context goes to OpenAI, and web research sends search terms to search providers. Nothing is sent just by opening a page.

The worker runs `codex exec` with a strict result schema, forced ChatGPT authentication, the read-only Codex sandbox, shell, code and browser tools off, plugins, hooks, skills search and the code-mode host off (Codex would otherwise download OpenAI's curated plugins into the run's fresh home and start their servers), user configuration and rules ignored, and a cleared environment. A filesystem namespace exposes only system runtime files, an empty temporary workspace and a temporary copy of the CLI authentication file. Temporary files are removed after each run.

The model has no database or webtrees access. Its output is validated, and changes reach webtrees only through your approval. Model-written Cypher or SQL is never run. Unavailable sign-in, unsupported settings, subscription limits, timeouts and invalid output fail the run without sending anything. One run can be active at a time.

## Validation

Run `python -m pytest -q` from `backend/`. The research tests use a made-up stand-in for GRA, a fake webtrees and a fake research graph. They cover method loading and the missing-method refusal, prompt order, the result schema, the confirmation and preview checks, source checks before approval, the facts write and its citation, withdraw and revert, and status updates from webtrees. `tests/test_research_leads.py` covers the effort and run limits, the search cap, usage, leads and their brief, pasted results, evaluation, cite proposals and which relatives are sent.
