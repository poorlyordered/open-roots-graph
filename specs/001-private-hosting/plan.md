# Deployment plan

Classification: brownfield / feature / production. Lead owns all mutations.
Base: b1b644a. Branch: codex/private-vercel-aegis. Isolated worktree under
/home/frosty/.codex/worktrees/open-roots-private-hosting/open-roots-graph.

Discovery: indexed open-roots-private-hosting. Targeted source reads confirmed
FastAPI startup in backend/app/main.py, local-only mutation_header in
backend/app/routers/research.py, SQLite stores under data/research-*, and the
sandboxed CodexRunner under backend/app/research/codex_runner.py. Frontend
next.config.ts currently rewrites /api directly to localhost.

Design: authenticated server-side Next route proxy; API middleware fails closed
when production authentication is required. Browser credentials are Vercel's
own protection. The proxy rejects cross-origin writes, forwards only needed
headers, never follows upstream redirects with credentials and never caches
private responses. Backend runs as ubuntu via systemd with a private env file,
persistent data directory and private Docker-bridge binding, behind existing nginx HTTPS.
Neo4j remains independently managed. Existing Aegis Codex sign-in and model
cache are used with the same CLI version and existing bwrap sandbox.

Trust boundaries: browser -> Vercel identity gate -> server-side proxy -> HTTPS
Aegis API credential gate -> Neo4j. Protect genealogy, research notes, API/DB
credentials and Codex credentials. Abuse checks cover direct backend bypass,
missing configuration, forged Origin, path traversal and redirect-based token
leakage. No actual genealogy or credentials enter Git or deployment logs.

Validation: focused auth/proxy regression tests, full existing backend suite,
frontend lint/build and audit, unauthenticated HTTPS denial, authenticated data
checks and private Vercel access. Copy SQLite through its backup API during a
short write pause. Preserve the prior data and runtime settings for rollback.

No project-managed Spec Kit/SSSF installation exists. This bounded packet
records the required scope, plan, tasks and analysis without adopting or
stamping new project governance as a deployment side effect.
