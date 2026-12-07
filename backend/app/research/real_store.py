"""Research runs on real people, and the route from a proposal to webtrees.

A run's sources, findings, plan and proposals stay here (SQLite) until the user
reviews them. An approved proposal goes to webtrees as a pending change, cited to a
webtrees Source; nothing reaches the tree until a moderator accepts it there. Undo is
a withdraw (while pending) or a revert (once accepted), both through webtrees.
"""
import json
import re

from app.research.brief import lead_brief
from app.research.context import FIELDS, graph_id, person_context
from app.research.graph import date_properties
from app.research.models import SCHEMA_VERSION
from app.research.store import ResearchStore, WorkspaceError, now, uid
from app.services.webtrees_client import WebtreesError
from scripts.import_tree import normalize_place

TABLES = ['runs', 'sources', 'findings', 'proposals', 'notes', 'leads']
LEAD_STATES = {'open', 'in_progress', 'found', 'nothing_found', 'not_accessible', 'dismissed'}
PRIORITY = {'high': 0, 'medium': 1, 'low': 2}
MAX_FOUND_RECORDS = 10
RECORD_FIELDS = ('title', 'url', 'repository', 'record_locator', 'transcription', 'source_type', 'information_type',
                 'informant', 'identity_match')
QUALIFIERS = {'ABT', 'CAL', 'EST', 'BEF', 'AFT', 'BET', 'AND', 'FROM', 'TO'}
MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
# Proposal states. 'sent': a pending change in webtrees. 'accepted' may be reverted;
# 'reverting': the revert is a pending change in webtrees. The rest are final.
WEBTREES_STATES = {'pending': 'sent', 'accepted': 'accepted', 'rejected': 'rejected_in_webtrees'}
# What a moderator's decision on a pending revert makes of the proposal.
REVERT_STATES = {'pending': 'reverting', 'accepted': 'reverted', 'rejected': 'accepted'}


def gedcom_date(value):
    """A proposed date in the GEDCOM form webtrees stores; ISO dates are converted."""
    value = ' '.join(value.split())
    date_properties(value)
    iso = re.fullmatch(r'(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?', value)
    if not iso:
        value = value.upper()
        if len(value) > 60 or any(not token.isdigit() and token not in MONTHS and token not in QUALIFIERS
                                  for token in value.split()):
            raise ValueError('Not a GEDCOM date.')
        return value
    year, month, day = iso.groups()
    if day:
        return f'{int(day)} {MONTHS[int(month)-1]} {year}'
    return f'{MONTHS[int(month)-1]} {year}' if month else year


class RealResearchStore(ResearchStore):
    def __init__(self, path, graph, client, tree):
        self.graph = graph
        self.client = client
        self.tree = tree
        super().__init__(path)

    # Reading

    def context(self, xref, records=True):
        """records=False skips the found records, for callers holding the database lock."""
        found = self.found_records(graph_id(xref)) if records else None
        return person_context(xref, self.client, self.tree, self.graph, found)

    def found_records(self, person_id):
        """Records the user found for this person, as a run sees them (newest first)."""
        with self.db() as db:
            rows = db.execute("SELECT payload FROM sources WHERE json_extract(payload,'$.person_id')=? "
                              "AND json_extract(payload,'$.origin')='lead_result' ORDER BY rowid DESC LIMIT ?",
                              (person_id, MAX_FOUND_RECORDS)).fetchall()
        return [{'key': 'record:' + source['id'], **{field: source.get(field, '') for field in RECORD_FIELDS},
                 'checked_by_user': source['status'] == 'verified_record'}
                for source in (json.loads(row[0]) for row in rows)]

    def snapshot_for(self, xref):
        profile, _ = self.context(xref)
        self.refresh_statuses(profile['person_id'])
        with self.db() as db:
            tables = {table: [json.loads(row[0]) for row in db.execute(
                f"SELECT payload FROM {table} WHERE json_extract(payload, '$.person_id')=? ORDER BY rowid DESC LIMIT 200",
                (profile['person_id'],))] for table in TABLES}
        for run in tables['runs']:
            run.pop('context', None); run.pop('base_profile', None)
        return {'mode': 'real_data', 'person': profile, **tables}

    def proposals(self, status=None, limit=200):
        """Proposals across people, newest first, for Review."""
        with self.db() as db:
            rows = db.execute('SELECT payload FROM proposals ORDER BY rowid DESC').fetchall()
        items = [json.loads(row[0]) for row in rows]
        return [item for item in items if status is None or item['status'] == status][:limit]

    def refresh_statuses(self, person_id):
        """Bring proposals sent to webtrees up to date with what moderators did there."""
        with self.db() as db:
            waiting = [json.loads(row[0]) for row in db.execute(
                "SELECT payload FROM proposals WHERE json_extract(payload,'$.person_id')=? "
                "AND json_extract(payload,'$.status') IN ('sent','reverting')", (person_id,))]
        for proposal in waiting:
            reverting = proposal['status'] == 'reverting'
            change_id = proposal['revert_change_id'] if reverting else proposal['change_id']
            try:
                change = self.client.get('trees', self.tree, 'changes', str(change_id))
            except WebtreesError:
                continue
            state = (REVERT_STATES if reverting else WEBTREES_STATES).get(change.get('status'))
            if not state or state == proposal['status']:
                continue
            with self.db() as db:
                current = self._proposal(db, person_id, proposal['id'])
                if current['status'] != proposal['status']:
                    continue
                current.update(status=state, status_checked_at=now())
                if reverting:
                    current['revert_status'] = change['status']
                    if state == 'accepted':
                        # The revert was rejected: the researched fact stands, and may be reverted again.
                        current['rejected_revert_ids'] = [*current.get('rejected_revert_ids', []), change_id]
                        current.pop('revert_change_id', None)
                else:
                    current['webtrees_status'] = change['status']
                self.put(db, 'proposals', current)

    # Runs

    def runs_today(self):
        day = now()[:10]
        with self.db() as db:
            return db.execute("SELECT COUNT(*) FROM runs WHERE substr(json_extract(payload,'$.created_at'),1,10)=?",
                              (day,)).fetchone()[0]

    def usage_today(self):
        """Runs started today (UTC) and the web searches they made."""
        day = now()[:10]
        with self.db() as db:
            runs = [json.loads(row[0]) for row in db.execute(
                "SELECT payload FROM runs WHERE substr(json_extract(payload,'$.created_at'),1,10)=?", (day,))]
        return {'day': day, 'runs': len(runs),
                'web_searches': sum((run.get('usage') or {}).get('web_searches', 0) for run in runs),
                'seconds': sum((run.get('usage') or {}).get('duration_seconds', 0) for run in runs)}

    def begin_real_run(self, xref, goal, web_search, expected_context_version, options, method, confirmed_deceased,
                       runs_per_day=None):
        profile, context = self.context(xref)
        if profile['context_version'] != expected_context_version:
            raise WorkspaceError('The person changed after the preview. Refresh it before starting research.')
        if goal == 'evaluate' and not context.get('found_records'):
            raise WorkspaceError('Paste a found record for this person before evaluating.')
        with self.db() as db:
            if db.execute("SELECT 1 FROM runs WHERE status IN ('queued','running')").fetchone():
                raise WorkspaceError('A research run is already active.')
            if runs_per_day is not None and db.execute(
                    "SELECT COUNT(*) FROM runs WHERE substr(json_extract(payload,'$.created_at'),1,10)=?",
                    (now()[:10],)).fetchone()[0] >= runs_per_day:
                raise WorkspaceError(f'Today\u2019s limit of {runs_per_day} research runs is used up. It resets at midnight UTC.')
            run = {'id': uid(), 'person_id': profile['person_id'], 'xref': xref, 'goal': goal, 'web_search': web_search,
                   'context': context, 'base_profile': profile, 'webtrees_version': profile['webtrees_version'],
                   'context_version': profile['context_version'], 'schema_version': SCHEMA_VERSION,
                   'eligibility': 'confirmed_deceased_checkbox' if confirmed_deceased else 'rule',
                   'created_at': now(), 'status': 'queued', 'summary': '', 'error': '', **method.record(), **options}
            self.save_run(db, run)
            return run

    def finish_run(self, run_id, result):
        with self.db() as db:
            run = json.loads(db.execute('SELECT payload FROM runs WHERE id=?', (run_id,)).fetchone()[0])
            if run['status'] != 'running':
                raise WorkspaceError('Run is no longer active.')
            person_id = run['person_id']; profile = run['base_profile']
            keys = {}
            for source in result.sources:
                if source.key in keys or source.key.startswith('record:') or not run['web_search']:
                    raise WorkspaceError('Invalid or unexpected research source.')
                keys[source.key] = uid()
            # Records the user found travel in the context, keyed record:<source id>.
            for record in run['context'].get('found_records') or []:
                keys[record['key']] = record['key'].removeprefix('record:')
            # A model sometimes cites its own input (e.g. "webtrees_record.facts.BIRT") as a source.
            # Such citations are dropped and noted, not allowed to sink the whole run.
            unknown_citations = []
            def ids(source_keys, where):
                for key in source_keys:
                    if key not in keys:
                        unknown_citations.append({'where': where, 'key': key[:120]})
                return [keys[key] for key in source_keys if key in keys]
            for source in result.sources:
                self.put(db, 'sources', {**source.model_dump(), 'id': keys[source.key], 'person_id': person_id,
                                         'run_id': run_id, 'status': 'unverified_lead', 'created_at': now()})
            for finding in result.findings:
                self.put(db, 'findings', {**finding.model_dump(exclude={'source_keys'}), 'id': uid(), 'person_id': person_id,
                                          'run_id': run_id, 'source_ids': ids(finding.source_keys, 'finding'), 'created_at': now()})
            may_propose = run['goal'] == 'evaluate' or (run['goal'] == 'investigate' and run['web_search'])
            if result.proposals and not may_propose:
                raise WorkspaceError('Only documentary research and evaluation runs may propose changes.')
            seen = set(); dropped = []
            for proposal in result.proposals:
                if proposal.field in seen:
                    raise WorkspaceError('Two proposals change the same field.')
                seen.add(proposal.field)
                # A value webtrees could not store drops that proposal, not the whole run.
                if proposal.field.endswith('_date'):
                    try:
                        value = gedcom_date(proposal.value)
                    except (ValueError, TypeError, IndexError, WorkspaceError):
                        dropped.append({'field': proposal.field, 'value': proposal.value, 'reason': 'Not a valid GEDCOM date.'})
                        continue
                else:
                    place = normalize_place(proposal.value)
                    if not place or not place['normalized'] or len(place['normalized']) > 200 or '@' in place['normalized']:
                        dropped.append({'field': proposal.field, 'value': proposal.value, 'reason': 'Not a usable place.'})
                        continue
                    value = place['normalized']
                source_ids = ids(proposal.source_keys, f'proposal {proposal.field}')
                if not source_ids:
                    dropped.append({'field': proposal.field, 'value': proposal.value,
                                    'reason': 'It cites no source this run recorded.'})
                    continue
                action = getattr(proposal, 'action', 'change')
                if action == 'change' and value == profile[proposal.field]:
                    continue  # Nothing to change.
                if action == 'cite' and value != profile[proposal.field]:
                    dropped.append({'field': proposal.field, 'value': proposal.value,
                                    'reason': 'A citation must be for the value webtrees holds.'})
                    continue
                self.put(db, 'proposals', {**proposal.model_dump(exclude={'value', 'source_keys'}), 'id': uid(),
                                           'person_id': person_id, 'xref': run['xref'], 'name': profile['name'], 'run_id': run_id,
                                           'before': profile[proposal.field], 'after': value, 'source_ids': source_ids,
                                           'in_webtrees': profile['in_webtrees'], 'base_webtrees_version': profile['webtrees_version'],
                                           'status': 'pending', 'created_at': now()})
            for conflict in result.conflicts:
                for row in conflict.evidence:
                    if row.source_key and row.source_key not in keys:
                        unknown_citations.append({'where': 'conflict', 'key': row.source_key[:120]})
            leads_added = self._add_leads(db, run, result)
            run.update(status='completed', summary=result.summary, completed_at=now(), leads_added=leads_added,
                       plan=result.plan.model_dump() if result.plan else None,
                       conflicts=[{**c.model_dump(), 'evidence': [{**row.model_dump(), 'source_id': keys.get(row.source_key)}
                                                                  for row in c.evidence]} for c in result.conflicts],
                       searches=[search.model_dump() for search in result.searches], dropped_proposals=dropped,
                       unknown_citations=unknown_citations)
            self.save_run(db, run)

    # Leads: records a run located but could not read, for the user to follow up

    @staticmethod
    def _lead_key(person_id, lead):
        url = (lead.get('url') or '').strip().rstrip('/').lower()
        return person_id + '|' + (url or ' '.join(lead['title'].lower().split()))

    def _add_leads(self, db, run, result):
        existing = {json.loads(row[0]).get('dedupe_key') for row in db.execute(
            "SELECT payload FROM leads WHERE json_extract(payload,'$.person_id')=?", (run['person_id'],))}
        added = 0
        for draft in getattr(result, 'leads', None) or []:
            lead = draft.model_dump()
            key = self._lead_key(run['person_id'], lead)
            if key in existing:
                continue
            existing.add(key)
            self.put(db, 'leads', {**lead, 'id': uid(), 'person_id': run['person_id'], 'xref': run['xref'],
                                   'name': run['base_profile']['name'], 'run_id': run['id'], 'dedupe_key': key,
                                   'status': 'open', 'created_at': now()})
            added += 1
        return added

    def leads(self, status=None, limit=200):
        """Leads across people: high priority first, then oldest first. status=None lists all."""
        with self.db() as db:
            items = [json.loads(row[0]) for row in db.execute('SELECT payload FROM leads ORDER BY rowid')]
        if status == 'active':
            items = [item for item in items if item['status'] in ('open', 'in_progress')]
        elif status:
            items = [item for item in items if item['status'] == status]
        return sorted(items, key=lambda item: (PRIORITY.get(item['priority'], 3), item['created_at']))[:limit]

    @staticmethod
    def _lead(db, person_id, lead_id):
        row = db.execute('SELECT payload FROM leads WHERE id=?', (lead_id,)).fetchone()
        if row is None:
            raise WorkspaceError('Lead not found.')
        lead = json.loads(row[0])
        if lead['person_id'] != person_id:
            raise WorkspaceError('Lead belongs to a different person.')
        return lead

    def set_lead_status(self, xref, lead_id, status):
        with self.db() as db:
            lead = self._lead(db, graph_id(xref), lead_id)
            if lead['status'] not in ('open', 'in_progress', 'dismissed'):
                raise WorkspaceError('This lead already has a result.')
            lead.update(status=status, updated_at=now())
            self.put(db, 'leads', lead)
            return lead

    def brief(self, xref, lead_id):
        """The text to hand a browsing agent (Codex desktop or CLI) for one lead."""
        profile, context = self.context(xref)
        with self.db() as db:
            lead = self._lead(db, profile['person_id'], lead_id)
        return {'lead': lead, 'brief': lead_brief(lead, context['webtrees_record'], profile)}

    def lead_result(self, xref, lead_id, result):
        """Record what the user found. A found record joins the source register, unchecked."""
        profile, _ = self.context(xref)
        with self.db() as db:
            lead = self._lead(db, profile['person_id'], lead_id)
            if lead['status'] not in ('open', 'in_progress'):
                raise WorkspaceError('This lead is closed. Reopen it to record another result.')
            source = None
            if result.outcome == 'found':
                record = result.record.model_dump()
                source = {**record, 'id': uid(), 'person_id': profile['person_id'], 'origin': 'lead_result', 'lead_id': lead_id,
                          'key': 'lead', 'relevance': record['identity_match'], 'status': 'unverified_lead', 'created_at': now()}
                self.put(db, 'sources', source)
            lead.update(status=result.outcome, result={'searches': [search.model_dump() for search in result.searches],
                                                       'notes': result.notes, 'source_id': source['id'] if source else None},
                        completed_at=now())
            self.put(db, 'leads', lead)
            return {'lead': lead, 'source': source}

    # Sources and notes

    def verify_source(self, xref, source_id, note, locator):
        with self.db() as db:
            row = db.execute('SELECT payload FROM sources WHERE id=?', (source_id,)).fetchone()
            if row is None:
                raise WorkspaceError('Source not found.')
            source = json.loads(row[0])
            if source['person_id'] != graph_id(xref):
                raise WorkspaceError('Source belongs to a different person.')
            if source['status'] == 'verified_record':
                raise WorkspaceError('This record was already checked. Add a new source to correct its citation.')
            if not locator.strip():
                raise WorkspaceError('An exact record locator is required.')
            source.update(status='verified_record', review_note=note, record_locator=locator.strip(), reviewed_at=now())
            self.put(db, 'sources', source)
            return source

    def add_person_note(self, xref, text):
        profile, _ = self.context(xref)
        note = {'id': uid(), 'person_id': profile['person_id'], 'text': text, 'created_at': now()}
        with self.db() as db:
            self.put(db, 'notes', note)
        return note

    def add_person_source(self, xref, source):
        profile, _ = self.context(xref)
        item = {**source.model_dump(), 'id': uid(), 'person_id': profile['person_id'], 'status': 'user_added_lead', 'created_at': now()}
        with self.db() as db:
            self.put(db, 'sources', item)
        return item

    # Review

    @staticmethod
    def _proposal(db, person_id, proposal_id):
        row = db.execute('SELECT payload FROM proposals WHERE id=?', (proposal_id,)).fetchone()
        if row is None:
            raise WorkspaceError('Proposal not found.')
        proposal = json.loads(row[0])
        if proposal['person_id'] != person_id:
            raise WorkspaceError('Proposal belongs to a different person.')
        return proposal

    def _webtrees(self, method, *segments, body=None):
        return self.client.request(method, 'trees', self.tree, *segments, body=body)

    def reject(self, xref, proposal_id, reason=''):
        with self.db() as db:
            proposal = self._proposal(db, graph_id(xref), proposal_id)
            if proposal['status'] != 'pending':
                raise WorkspaceError('This proposal was already reviewed.')
            proposal.update(status='rejected', reject_reason=reason.strip(), reviewed_at=now())
            self.put(db, 'proposals', proposal)
            return proposal

    def approve(self, xref, proposal_id, body):
        """Send a proposal to webtrees: a preview when body.dry_run, else a pending change.

        The SQLite write lock is held across the webtrees call, so one proposal cannot be
        sent twice; webtrees also refuses a second pending change on the same person.
        """
        with self.db() as db:
            proposal = self._proposal(db, graph_id(xref), proposal_id)
            if proposal['status'] != 'pending':
                raise WorkspaceError('This proposal was already reviewed.')
            sources = []
            for source_id in proposal['source_ids']:
                row = db.execute('SELECT payload FROM sources WHERE id=?', (source_id,)).fetchone()
                source = json.loads(row[0]) if row else {}
                if source.get('status') != 'verified_record' or source.get('person_id') != proposal['person_id']:
                    raise WorkspaceError('Check every cited original record and its identity match in the source register before approving.')
                sources.append(source)
            cited = next((s for s in sources if s['id'] == body.source_id), None) if body.source_id else sources[0]
            if cited is None:
                raise WorkspaceError('Cite one of the sources this proposal rests on.')
            profile, _ = self.context(xref, records=False)
            if profile[proposal['field']] != proposal['before']:
                raise WorkspaceError('This value changed in webtrees after the research. Research the person again.')
            tag, part = FIELDS[proposal['field']]
            citation = {'page': cited['record_locator'], 'note': cited.get('review_note', '')[:500]}
            if body.source_xref:
                citation['source_xref'] = body.source_xref
            else:
                citation['new_source'] = {'title': cited['title'][:248], 'author': '',
                                          'publication': cited.get('repository', '')[:248], 'url': cited['url']}
            request = {'expected_version': profile['webtrees_version'], 'changes': [{'tag': tag, part: proposal['after']}],
                       'citation': citation, 'reason': proposal['rationale'][:500], 'review_note': body.review_note,
                       'dry_run': body.dry_run}
            result = self._webtrees('PUT', 'individuals', xref, 'facts', body=request)
            if body.dry_run:
                return {**result, 'proposal': proposal}
            proposal.update(status='sent', webtrees_status='pending', change_id=result.get('change_id'),
                            change_ids=result.get('change_ids') or [], webtrees_source=result.get('source'),
                            cited_source_id=cited['id'], review_note=body.review_note, reviewed_at=now())
            self.put(db, 'proposals', proposal)
            return {**result, 'proposal': proposal}

    def withdraw(self, xref, proposal_id):
        """Take back a change still pending in webtrees (and any new Source only it cited).

        For a pending revert, this withdraws the revert: the accepted fact stands.
        """
        self.refresh_statuses(graph_id(xref))
        with self.db() as db:
            proposal = self._proposal(db, graph_id(xref), proposal_id)
            if proposal['status'] == 'reverting':
                result = self._webtrees('DELETE', 'changes', str(proposal['revert_change_id']))
                proposal.update(status='accepted', revert_status='rejected',
                                rejected_revert_ids=[*proposal.get('rejected_revert_ids', []), proposal['revert_change_id']])
                proposal.pop('revert_change_id')
                self.put(db, 'proposals', proposal)
                return {**result, 'proposal': proposal}
            if proposal['status'] != 'sent':
                raise WorkspaceError('Only a change still pending in webtrees can be withdrawn.')
            result = self._webtrees('DELETE', 'changes', str(proposal['change_id']))
            proposal.update(status='withdrawn', webtrees_status='rejected', withdrawn_at=now())
            self.put(db, 'proposals', proposal)
            return {**result, 'proposal': proposal}

    def revert(self, xref, proposal_id, dry_run=True):
        """Undo an accepted change, as a new pending change in webtrees."""
        self.refresh_statuses(graph_id(xref))
        with self.db() as db:
            proposal = self._proposal(db, graph_id(xref), proposal_id)
            if proposal['status'] != 'accepted':
                raise WorkspaceError('Only a change accepted in webtrees can be reverted. Withdraw a pending one instead.')
            result = self._webtrees('PUT', 'changes', str(proposal['change_id']), 'revert', body={'dry_run': dry_run})
            if dry_run:
                return {**result, 'proposal': proposal}
            proposal.update(status='reverting', revert_change_id=result.get('change_id'), revert_status='pending', revert_sent_at=now())
            self.put(db, 'proposals', proposal)
            return {**result, 'proposal': proposal}
