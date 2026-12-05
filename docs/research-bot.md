# Genealogy Research Bot

Open `/assistant` in the local app. Choose **Synthetic training example** or **My family tree — deceased ancestors**. Both use the existing ChatGPT sign-in in Codex CLI, not an OpenAI API key or OpenRouter.

## Model and reasoning controls

Choose a model and reasoning effort under Start research. Available models and supported effort levels come from the local Codex model cache. Hidden models are omitted; cache identity/authentication metadata is never returned. When you change model, effort resets to that model's default. The backend rejects unknown models and unsupported combinations before creating a job.

Use **Save model and effort as my defaults** to persist your selection locally. A fresh installation selects the first visible model in Codex's priority order and its default effort. If no cache is available, the page offers the Codex CLI default with low effort. Subscription access is checked when Codex runs; the cached list is not a guarantee of current availability. There is no fallback to API billing or to another named model.

Each run records its model and reasoning effort, including the requested settings if the run fails. The worker also reads the actual model from the CLI startup header when available. Higher reasoning effort can take longer and consume more of the subscription allowance. Runs have a four-minute limit at low effort, six minutes at medium effort, and fifteen minutes at high effort or above. The model selection does not relax filesystem isolation, disable review, or grant database tools.

## Research a real deceased ancestor

1. Select the real-tree workspace and browse everyone, filter a surname branch, or choose an actual family unit. Family-unit labels show recorded parents/spouses; their person list includes spouses and children even when surnames differ. The family-group search matches parents/spouses and surnames. The name search narrows the current group. People without family links have their own view and remain in All people. Previous/Next paging reaches the complete graph; Show everyone clears the filters. Selecting a family clears the surname filter so differently named spouses are included. Select an ancestor to research.
2. Expand the preview of the exact context that will be sent: the person's name, birth/death dates and places, plus up to 20 existing claim summaries and their record titles. No relatives, full GEDCOM, notebook notes, manual source entries, or database credentials are included.
3. Confirm the person is deceased and that the displayed context may be sent to Codex for this run. People without recorded death details can still be researched using your explicit confirmation. The context and profile are checked again before submission; changes require a fresh preview.
4. Choose a goal, model and effort. Enable web research if desired, then start the run.
5. Read the findings and inspect linked sources. All external results start as unverified leads. A search hit or similar name is not proof of identity.
6. Before an edit can be approved, open each cited source, inspect the original record, provide its exact locator and your identity-match explanation, and mark the record checked in the source register.
7. Review the exact before/after proposal and its rationale, check the review box, then choose **Approve & save to my tree**. Rejecting a proposal never changes the graph.

Only birth/death dates and birth/death places can be edited in this version. Research planning and source discovery cannot propose edits. Even an investigation run can return no proposals when it lacks specific documentary support. Names, merges, relationship changes, deletions, freeform model queries, and automatic changes are not supported.

Approved changes update Neo4j's current person conclusion and the corresponding date/year/ISO fields or place relationship. They also add an accepted Claim linked to the reviewed source Records and Sources, and a ResearchChange audit entry preserving the previous value and properties. Existing evidence is retained. The original GEDCOM is never rewritten.

Profile version fingerprints detect changes from other tools, including edits that do not increment the research revision. Neo4j locks, validation and the update/audit/evidence writes share one transaction. A unique proposal identifier makes retries idempotent, including recovery if the graph committed before the local notebook acknowledged it. Neo4j is authoritative for applied-change status.

The latest unchanged edit can be undone from Change history. Undo restores the prior properties or place relationship, preserves the audit and source records, and marks the added claim rejected. It does not erase the research history. An edit cannot be undone if someone has subsequently changed the profile.

## Findings, sources and notes

Summaries, findings and proposals are drafts until reviewed. Findings distinguish observations, hypotheses, conflicts and next steps. Sources retain URLs, repositories, locators, relevance, and when they were added. This date is not a claim that the content was independently verified. Research notebooks and manually added sources remain local and are not included in model prompts.

Real research is stored under Git-ignored `data/research-real/`; synthetic work remains separately under `data/research-synthetic/`. Real runs, notes, proposals and sources are scoped to the selected person. Model preferences are in `data/research-settings.json`. The page currently displays the latest 200 entries per category and person.

The synthetic workspace remains available for training and validation. It uses a fictional person and bundled fictional ledger; approvals there only affect a separate SQLite profile, never the real graph.

## Subscription worker and privacy

Powerstation needs Codex CLI signed in with ChatGPT (`codex login`), Linux Bubblewrap (`bwrap`), and network access. This is cloud inference: the authorized context goes to OpenAI. Web research can send search terms to search providers. No real-data research is submitted just by opening the page or selecting a person; submission requires the explicit run action.

The worker runs `codex exec` with a strict result schema, forced ChatGPT authentication, read-only Codex sandbox, shell/code/browser tools disabled, user configuration/rules ignored, and a cleared environment. An outer filesystem namespace exposes system runtime files, a temporary empty workspace, and a temporary copy of the CLI authentication file. It does not expose the host home, project, graph files, environment files, sessions, plugins, or MCP configuration. Temporary files are removed after each run. If the copied credential cannot refresh, sign in normally and retry.

The model has no direct graph access. Its structured proposals are validated and later applied only through explicit application operations. Arbitrary Cypher and SQL from the model are never executed. Unavailable authentication, unsupported model settings, subscription limits, timeouts, interrupted jobs and invalid output fail without applying edits. One run per workspace can be active at a time.

## Validation and operation

Run `python -m pytest -q` from `backend/`, plus frontend lint and build. Optional Neo4j integration tests require a separately provisioned disposable fixture database on `127.0.0.1:17687`, an exact random database marker, and `OPEN_ROOTS_RESEARCH_TEST_CONFIG` pointing to its private client configuration. They refuse to reset another address or any database without the marker. Never configure tests to use the private family database.

Validation covers confirmation and sharing gates, stale previews, source verification, atomic date/place changes, exact undo, evidence links, idempotent retry, per-person isolation, model settings persistence/validation, and the worker filesystem boundary. Live model smoke tests use fictional data only.

The existing loopback-only API and frontend services serve this page. Restart the API after backend edits; rebuild and restart the frontend after UI edits. Starting services never imports, clears, or migrates the tree. The old OpenRouter assistant remains disabled.
