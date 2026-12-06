# Open Roots API: webtrees module

A webtrees module that adds a token-protected, read-only JSON API. open-roots-graph uses it to read the decided family tree from webtrees. Because it runs inside webtrees, every read goes through webtrees' own record and access-control code. The module never writes to the database.

It targets the webtrees 2.3 development branch (the `poorlyordered/webtrees` fork), which has the new routing code. It will not load on webtrees 2.1 or 2.2.

## Install

1. Put this folder in webtrees' `modules_v4/` folder under the name `openroots_api`. The name may only contain letters, digits and underscores. On a server, a bind mount or symlink of `webtrees-module/` works.
2. Create a webtrees user for the API, or use your own admin account. The API sees what that user sees.
3. Generate a token and keep it for the API client. Store only its SHA-256 hash on the webtrees server:

   ```bash
   TOKEN=$(openssl rand -hex 32); echo "$TOKEN"
   ```

   ```bash
   printf '%s' "$TOKEN" | sha256sum
   ```

4. Give webtrees the hash and user name, in either place:
   - environment variables `OPENROOTS_API_TOKEN_SHA256` and `OPENROOTS_API_USER`, or
   - a file `data/openroots-api.ini.php` in webtrees:

     ```ini
     ; <?php return; ?>
     token_sha256 = "<the sha256 hash>"
     user = "<webtrees user name>"
     ```

     The first line stops the file from being served as text, as with webtrees' own `config.ini.php`.

The module is enabled as soon as webtrees finds it. Check it under Control panel › Modules › All modules.

## Calling the API

Every request needs:

- `Authorization: Bearer <token>`, or `X-OpenRoots-Token: <token>` where the server drops the Authorization header.
- A `User-Agent` header. webtrees' bad-bot blocker rejects requests without one (HTTP 406).

With pretty URLs on, paths look like `https://tree.example/api/openroots/v1/status`. With them off, pass the path in `route`: `https://tree.example/index.php?route=/api/openroots/v1/status`.

| Method and path | Returns |
| --- | --- |
| `GET /status` | API and webtrees versions, and the acting user. Use it to check the token. |
| `GET /trees` | Trees the acting user can see |
| `GET /trees/{tree}` | Record counts, the latest change ID, and Ancestry tree name and ID from the GEDCOM header |
| `GET /trees/{tree}/records?type=INDI&after=&limit=` | Every record ID of one type (`INDI`, `FAM`, `SOUR`) with its version, in pages; pass `next_after` as `after` |
| `GET /trees/{tree}/changes?after=<change_id>&limit=` | Accepted edits after a change ID, oldest first, with `created`, `updated` or `deleted` |
| `GET /trees/{tree}/search?q=&limit=` | Individuals whose name contains `q` (at most 100) |
| `GET /trees/{tree}/individuals/{xref}` | Names, sex, facts with citations, family links, notes, media, external IDs, raw GEDCOM |
| `GET /trees/{tree}/families/{xref}` | Spouses, children, facts with citations |
| `GET /trees/{tree}/sources/{xref}` | Title, author, publication, repositories |

Record responses include:

- `version`: SHA-1 of the record's GEDCOM. It matches the version in `/records`, so a sync can skip unchanged records.
- `has_pending`: whether webtrees holds an unapproved edit. The API returns only accepted data, never pending edits.
- `citations[].ancestry_record_id`: the Ancestry `_APID` value, when the citation has one.
- `external_ids`: `REFN` values with their `TYPE`, plus `_UID`, `RIN` and `_APID`.
- `restriction`: the record's `RESN` value (`confidential`, `privacy`, `locked`), if any.

Errors are JSON: `{"error": {"status": 404, "message": "Individual not found."}}`.

### Keeping a copy in sync

1. After a GEDCOM import, page through `/records` for each type and fetch records whose version changed. Imports do not create change rows.
2. Remember `latest_change` from `/trees/{tree}`.
3. Later, call `/changes?after=<last change ID>` and fetch the records it lists. Repeat while `more` is true.

## Security notes

- The token gives the API user's view of the tree, including living people if that user can see them. Keep it on the server that calls the API, never in a browser.
- Responses apply the API user's webtrees privacy rules: hidden records return 404, and restricted facts and links to hidden records are removed from both the parsed fields and the raw `gedcom`. `version` is still a hash of the full record, so it changes even when only a hidden fact changes.
- Search checks each match with webtrees' own name-visibility rule, so names the API user may not see are left out.
- Each request runs as the configured user and logs out again before the session is saved, so no logged-in session is left behind.
- Responses carry `Cache-Control: no-store`.

## Known issues

- **Command-line imports hide living people's names from search.** `php index.php tree-import` builds the name index without admin rights, so people webtrees treats as private are indexed as "Private". The records themselves are complete; only `/search` misses them. Uploading the GEDCOM through the web page as an admin avoids this.

## Tests

Unit tests for the GEDCOM parser need only PHP:

```bash
php webtrees-module/tests/unit.php
```

The integration test runs webtrees with the module in a container, imports `examples/ancestry-style-sample.ged`, and checks every endpoint. It needs a webtrees folder with `composer install` already run; it works on a temporary copy.

```bash
podman build -t openroots-webtrees-test webtrees-module/tests
```

```bash
webtrees-module/tests/integration.sh /path/to/webtrees
```
