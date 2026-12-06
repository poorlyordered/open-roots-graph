# Pre-implementation analysis

Scope and architecture agree. New dependencies are not required for the proxy
or authentication middleware. Production HTTPS and authentication are required
before genealogy is exposed. DNS must resolve the owner-selected hostname.
Research mutation Origin handling must remain compatible through the trusted
same-origin proxy; untrusted browser headers must not bypass the proxy guard.
CodexRunner is hardcoded to /usr/local/bin/codex inside bwrap: install there,
preserve its existing sandbox and use the already-present Aegis ChatGPT login.
No critical product ambiguities remain. DNS management capability is being
checked; missing DNS access cannot justify exposing an unprotected endpoint.
