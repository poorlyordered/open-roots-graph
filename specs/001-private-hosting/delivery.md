# Deployment evidence — 2026-12-06

Frontend: https://open-roots-graph.vercel.app
Vercel project prj_9wdcD5DLZ25UDnqAqv5VNYPL8j3Q; deployment
dpl_9R6RrGuuGwzJzXxYA8phrDCtZXZs (production, ready).
The initial deployment used base b1b644a plus the private-hosting changes now
prepared for publication on codex/private-vercel-aegis. The owner authorized
committing and pushing this branch after deployment verification. Automatic
Vercel Git integration remains disconnected. Deploy from the worktree root
with project rootDirectory set to frontend. Connect main only after the private
API boundary has been merged and reviewed.

## Verification

- Backend suite: 46 passed, 9 skipped; database integration tests were not run
  against the production graph. Auth boundary regression tests included.
- Proxy tests: 4 passed. Frontend lint and Next 16.5.0 production build passed;
  npm audit reported zero vulnerabilities after updating Next and transitive fixes.
- Vercel SSO protection set to all deployment URLs. Unauthenticated production
  alias returns 302 to Vercel authentication. Owner browser loads the application
  and preserved research workspace. Automated authenticated generated deployment
  requests return 200 for dashboard, people and research workspace.
- Dashboard: 638 individuals, 169 families, 476 places. No graph edits made.
- Direct HTTPS backend genealogy requests return 401; public /healthz returns 200.
- Same-origin cache invalidation POST returns 200; foreign Origin returns 403.
- Research workspace reports Codex available, subscription signed in, isolation
  available. Existing synthetic findings, sources, notes and pending proposals load.
  No new model run, proposal approval or genealogy change was performed.
- Exact bwrap sandbox CLI preflight passed. No model generation was tested.
- TLS renewal dry-run succeeded. Daily state backup ran and SQLite integrity
  checks passed. Prior source data and migration snapshots retained.

## Quality review

Reviewed scope, integrated diff, tests and deployment evidence for correctness,
readability, architecture, security and performance. Authentication is outside
CORS; missing required secrets fail closed. The proxy forwards a restricted set
of headers, strips browser credentials, rejects external writes and redirects,
and streams private responses with no-store. Authenticated production POST
verified the deployment Origin behavior. No unresolved fix-before-merge finding.
Service limits bound the backend; no performance improvement is claimed.
Review performed by the accountable lead; no independent reviewer was dispatched.

## Operations and rollback

Aegis root /opt/open-roots-api. System service open-roots-api runs as ubuntu,
serving on 172.24.0.1:18082 behind ea-prod-nginx-1. The bridge-only INPUT rule
is persisted by open-roots-api-firewall.service. Neo4j remains loopback-only.
Backend secret config is in backend.env (0600); Vercel uses server-only encrypted
URL and sensitive API token. Never expose these as NEXT_PUBLIC variables.

DNS is an A record in Netlify DNS only; frontend hosting is Vercel.
Nginx vhost and dedicated Lets Encrypt store are under the API root.
open-roots-api-cert-renew.timer renews daily; dry-run succeeded.
open-roots-api-backup.timer snapshots research SQLite databases with SQLite's
backup API daily at 03:30 America/Chicago plus jitter. Backups and env copies
are root-only under backups/. Neo4j has its separate daily 03:00 backup timer.
These daily backups remain on Aegis; the initial migration snapshot is also
retained on Powerstation. No off-host daily replication was added.

Original Powerstation API and web services were disabled after verification;
unit files, source, state and original Neo4j volume remain available. Do not
start a second writer against stale notebooks. For rollback, stop Aegis writes,
snapshot its latest SQLite state, reconcile/copy that state back, restore the
local services and update hosting routes as needed. Restore graph data only
with an explicit restore decision; frontend rollback alone does not require it.

Vercel CLI created a protection bypass for automated verification; it is a
project secret and does not make URLs public. Keep it private and revoke it
through Deployment Protection when automation access is no longer needed.
