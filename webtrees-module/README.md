# Open Roots API: webtrees module

A webtrees module that adds a token-protected JSON API. open-roots-graph uses it to read the decided family tree from webtrees, and to send reviewed names and birth/death facts back. Because it runs inside webtrees, every read and write goes through webtrees' own record, access-control and pending-changes code. The module never writes database tables itself.

It targets the webtrees 2.3 development branch (the `poorlyordered/webtrees` fork), which has the new routing code. It will not load on webtrees 2.1 or 2.2.

## Install

1. Put this folder in webtrees' `modules_v4/` folder under the name `openroots_api`. The name may only contain letters, digits and underscores. On a server, a bind mount or symlink of `webtrees-module/` works.
2. Create a webtrees user for the API, or use your own admin account. The API sees what that user sees. To use the write routes, the user needs the Editor role (or higher) on the tree, and "Automatically accept changes made by this user" must be off: the module refuses to write otherwise, so that every edit waits for a moderator.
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
| `GET /trees/{tree}/sources?q=&limit=` | Accepted sources whose title contains `q` (at most 50), to cite an existing source |
| `GET /trees/{tree}/sources/{xref}` | Title, author, publication, repositories |
| `PUT /trees/{tree}/individuals/{xref}/names` | Replace the person's names with reviewed names, as a pending change. See below. |
| `PUT /trees/{tree}/individuals/{xref}/facts` | Set the date and place of a birth or death, with a citation, as a pending change. See below. |
| `GET /trees/{tree}/changes/{change_id}` | The status of one change: `pending`, `accepted` or `rejected` |
| `DELETE /trees/{tree}/changes/{change_id}` | Withdraw (reject) a pending change that this API made, with any new source only it cites |
| `PUT /trees/{tree}/changes/{change_id}/revert` | Undo an accepted name or fact change that this API made, as a new pending change |

Record responses include:

- `version`: SHA-1 of the record's GEDCOM. It matches the version in `/records`, so a sync can skip unchanged records.
- `has_pending`: whether webtrees holds an unapproved edit. The API returns only accepted data, never pending edits.
- `citations[].ancestry_record_id`: the Ancestry `_APID` value, when the citation has one.
- `external_ids`: `REFN` values with their `TYPE`, plus `_UID`, `RIN` and `_APID`.
- `restriction`: the record's `RESN` value (`confidential`, `privacy`, `locked`), if any.

Errors are JSON: `{"error": {"status": 404, "message": "Individual not found."}}`.

### Writing names

`PUT /trees/{tree}/individuals/{xref}/names` takes a JSON body:

```json
{
  "expected_version": "<the version from GET /individuals/{xref}>",
  "names": [{"given": "Mary", "surname": "Smith", "type": "birth", "nick": "Molly"},
            {"given": "Mary", "surname": "Jones", "type": "married"}],
  "original_text": "Mary (Molly) Jones Nee Smith",
  "review_note": "",
  "dry_run": true
}
```

- With `dry_run: true` nothing is written. The response shows `old_names`, `new_names`, the `note` that will be added, the citations that move (`carried`) and the name lines that are replaced (`dropped`).
- With `dry_run: false` the module calls webtrees' own `updateRecord()`, which stores a **pending change**. The response gives its `change_id`. A moderator accepts or rejects it in webtrees under Pending changes.
- The new names replace every old `NAME` entry, at the place of the first one. Citations, notes and media under the old names move to the first new name. A person note keeps the original text, the date and the API user, as docs/name-rules.md asks.
- Refusals: `409` when `expected_version` is not the current accepted version, when the person already has a pending change, when a name carries `RESN`, when the names are already the same, or when the API user accepts changes automatically. `403` when the API user may not edit the person, or when its privacy rules hide part of the names or their citations (a preview would show what the read routes hide). `422` for a bad name: parts may not contain `/`, `@` or control characters.
- Concurrency: webtrees runs each request in a database transaction. A write locks the person's row, then checks the version and the pending changes again under the lock, so a second write or an accept in webtrees waits and cannot slip in between the check and the write.
- Undo: `DELETE /changes/{id}` while the change is pending (refused if someone has edited the person on top of it). After it is accepted, `PUT /changes/{id}/revert` (with `dry_run` as above) puts the old names back and removes the note, as a new pending change. It is refused when the names have changed since.

### Writing facts

`PUT /trees/{tree}/individuals/{xref}/facts` sets the date and place of a birth or death from a reviewed research proposal:

```json
{
  "expected_version": "<the version from GET /individuals/{xref}>",
  "changes": [{"tag": "BIRT", "date": "12 MAR 1850", "place": "Springfield, Greene County, Ohio, USA"}],
  "citation": {"source_xref": "S12", "page": "p. 12, line 30", "note": "Same household as the parents."},
  "reason": "The census age and birthplace agree with the family Bible.",
  "review_note": "",
  "dry_run": true
}
```

- `changes`: one or two of `BIRT` and `DEAT`, each with a GEDCOM `date`, a `place`, or both. The first matching fact gets the new `DATE` and `PLAC` (an old place's map lines go with it); its other lines and citations stay. A missing fact is added: a birth after the names and sex, a death after the birth.
- `citation`: either `source_xref` (an accepted source the API user can see; find one with `GET /sources?q=`) or `new_source` (`title`, and optionally `author`, `publication` and an `https` `url`, kept as the source's note). `page` says where in the source; `note` says why the record matches the person. The citation goes under each changed fact.
- A `new_source` becomes its own pending SOUR record, created with webtrees' `createRecord()`, so a moderator sees and accepts it too. The response's `source` gives its `xref` and `change_id`, and `change_ids` lists both changes.
- A person note starts "Facts researched by Open Roots on <date>." and keeps the reason, the API user and the review note.
- Refusals are as for names: `409` for a stale version, a pending change, a fact with `RESN`, more than one birth or death, or no change at all; `403` for permissions or hidden data in the facts; `422` for bad input. Concurrency works the same way.
- Undo: withdrawing the fact change also withdraws a new source that no other pending change cites (`also_withdrawn` in the response); the new source cannot be withdrawn on its own while the fact change cites it. After acceptance, `PUT /changes/{id}/revert` puts the old birth or death back (or removes an added one) and removes the note; a source the change created stays.

The write routes use `PUT` and `DELETE`, not `POST`: webtrees checks a session CSRF token on every `POST` before module middleware runs, and this API authenticates with its own token instead of a session.

### Keeping a copy in sync

1. After a GEDCOM import, page through `/records` for each type and fetch records whose version changed. Imports do not create change rows.
2. Remember `latest_change` from `/trees/{tree}`.
3. Later, call `/changes?after=<last change ID>` and fetch the records it lists. Repeat while `more` is true.

## Security notes

- The token gives the API user's view of the tree, including living people if that user can see them. Keep it on the server that calls the API, never in a browser.
- Responses apply the API user's webtrees privacy rules: hidden records return 404, and restricted facts and links to hidden records are removed from both the parsed fields and the raw `gedcom`. `version` is still a hash of the full record, so it changes even when only a hidden fact changes.
- Search checks each match with webtrees' own name-visibility rule, so names the API user may not see are left out.
- Write routes only ever create pending changes. They only change NAME entries, or the date and place of a birth or death with a citation, plus one note, and may create one source record. Only changes made by the API user can be withdrawn or reverted through the API.
- Each request runs as the configured user and logs out again before the session is saved, so no logged-in session is left behind.
- Responses carry `Cache-Control: no-store`.

## Known issues

- **Command-line imports hide living people's names from search.** `php index.php tree-import` builds the name index without admin rights, so people webtrees treats as private are indexed as "Private". The records themselves are complete; only `/search` misses them. Uploading the GEDCOM through the web page as an admin avoids this.

## Tests

Unit tests for the GEDCOM parser need only PHP:

```bash
php webtrees-module/tests/unit.php
```

The integration test runs webtrees with the module in a container, imports `examples/ancestry-style-sample.ged`, and checks every endpoint. It needs a webtrees folder with `composer install` already run; it works on a temporary copy. It installs webtrees from the command line, so it also checks that webtrees seeded its default tree, user and privacy rows; webtrees versions that seed only from the web setup wizard fail those checks. Use the `poorlyordered/webtrees` fork with the seed fix (branch `fix/seed-new-installs`, poorlyordered/webtrees#1, until it is merged).

```bash
podman build -t openroots-webtrees-test webtrees-module/tests
```

```bash
webtrees-module/tests/integration.sh /path/to/webtrees
```
