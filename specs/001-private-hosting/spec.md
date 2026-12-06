# Private Vercel frontend and Aegis backend

Approved scope: deploy the existing frontend privately on Vercel and move the
FastAPI backend alongside the migrated Neo4j database on aegis-prod. The owner
selected roots-api.littletownlabs.com for backend HTTPS.

Acceptance criteria:
1. Every Vercel deployment URL requires Vercel authentication.
2. Unauthenticated backend requests cannot read genealogy or mutate records.
3. Browser requests use a same-origin API proxy; backend credentials remain server-only.
4. Cross-origin mutation requests are denied before proxying. Existing research
   workspace checks and sandbox constraints remain effective.
5. The Aegis backend uses the existing Neo4j graph and persistent research state.
6. Existing Aegis Codex sign-in is reused without copying Powerstation credentials;
   runtime and isolation are checked with synthetic data only.
7. Dashboard, people, research workspace and proposal safety continue to work;
   rollback retains original services, state and database volumes.

Non-goals: database schema changes, genealogy edits, additional model/API billing,
public family access, GitHub governance adoption, automatic merge, or broad
infrastructure changes. Existing Powerstation services stay available until the
new flow passes verification and its research state has been copied consistently.
