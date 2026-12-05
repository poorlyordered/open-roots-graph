import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path

from app.research.fixture import PERSON, SOURCE
from app.research.models import ResearchResult


def now():
    return datetime.now(timezone.utc).isoformat()


def uid():
    return str(uuid.uuid4())


class WorkspaceError(Exception):
    pass


class ResearchStore:
    def __init__(self, path: Path, synthetic=True):
        self.path = path
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS person (id TEXT PRIMARY KEY, payload TEXT NOT NULL, revision INTEGER NOT NULL);
                CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL);
                CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs((1)) WHERE status IN ('queued','running');
                CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS findings (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS history (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
            """)
            if synthetic:
                db.execute("INSERT OR IGNORE INTO person VALUES (?, ?, 0)", (PERSON['id'], json.dumps(PERSON)))
                self.put(db, 'sources', {**SOURCE, 'id': SOURCE['key'], 'status': 'synthetic_record', 'created_at': now()}, ignore=True)
            # Runs interrupted by an API restart cannot silently stay active forever.
            for row in db.execute("SELECT payload FROM runs WHERE status IN ('queued','running')").fetchall():
                run = json.loads(row[0]); run.update(status='failed', error='Research was interrupted by an API restart. Start a new run.')
                self.save_run(db, run)
        path.chmod(0o600)

    @contextmanager
    def db(self):
        db = sqlite3.connect(self.path, timeout=15)
        db.row_factory = sqlite3.Row
        try:
            db.execute('BEGIN IMMEDIATE')
            yield db
            db.commit()
        except Exception:
            db.rollback()
            raise
        finally:
            db.close()

    @staticmethod
    def put(db, table, item, ignore=False):
        assert table in {'sources', 'findings', 'proposals', 'notes', 'history'}
        op = 'INSERT OR IGNORE' if ignore else 'INSERT OR REPLACE'
        db.execute(f'{op} INTO {table} VALUES (?, ?)', (item['id'], json.dumps(item)))

    @staticmethod
    def save_run(db, run):
        db.execute('INSERT OR REPLACE INTO runs VALUES (?, ?, ?)', (run['id'], json.dumps(run), run['status']))

    @staticmethod
    def person(db):
        row = db.execute('SELECT payload, revision FROM person WHERE id=?', (PERSON['id'],)).fetchone()
        return {**json.loads(row['payload']), 'revision': row['revision']}

    def snapshot(self):
        with self.db() as db:
            return {
                'mode': 'synthetic_only', 'person': self.person(db),
                **{table: [json.loads(row[0]) for row in db.execute(f'SELECT payload FROM {table} ORDER BY rowid DESC LIMIT 200')]
                   for table in ['runs', 'sources', 'findings', 'proposals', 'notes', 'history']},
            }

    def begin_run(self, goal, web_search):
        with self.db() as db:
            if db.execute("SELECT 1 FROM runs WHERE status IN ('queued','running')").fetchone():
                raise WorkspaceError('A research run is already active.')
            run = {'id': uid(), 'goal': goal, 'web_search': web_search, 'status': 'queued', 'created_at': now(),
                   'summary': '', 'error': '', 'base_revision': self.person(db)['revision']}
            self.save_run(db, run)
            return run

    def run_metadata(self, run_id, metadata):
        with self.db() as db:
            row = db.execute('SELECT payload FROM runs WHERE id=?', (run_id,)).fetchone()
            run = json.loads(row[0]); run.update(metadata)
            self.save_run(db, run)

    def run_status(self, run_id, status, error=''):
        with self.db() as db:
            row = db.execute('SELECT payload FROM runs WHERE id=?', (run_id,)).fetchone()
            if row is None:
                raise WorkspaceError('Research run not found.')
            run = json.loads(row[0]); run.update(status=status, error=error)
            self.save_run(db, run)

    def finish_run(self, run_id, result: ResearchResult):
        # All results are drafts. This method has no write path to the person or the Neo4j graph.
        with self.db() as db:
            run = json.loads(db.execute('SELECT payload FROM runs WHERE id=?', (run_id,)).fetchone()[0])
            if run['status'] != 'running':
                raise WorkspaceError('Run is no longer active.')
            person = self.person(db)
            if person['revision'] != run['base_revision']:
                raise WorkspaceError('The synthetic person changed during research. Start a new run.')
            mapping = {SOURCE['key']: SOURCE['key']}
            keys = [s.key for s in result.sources]
            if len(keys) != len(set(keys)):
                raise WorkspaceError('Duplicate source references in research output.')
            for source in result.sources:
                if source.key == SOURCE['key']:
                    if source.url != SOURCE['url']:
                        raise WorkspaceError('The bundled source reference was changed.')
                    continue
                if not run['web_search'] or source.url.startswith('synthetic:'):
                    raise WorkspaceError('Unexpected external or invented evidence source.')
                source_id = uid(); mapping[source.key] = source_id
                self.put(db, 'sources', {**source.model_dump(), 'id': source_id, 'run_id': run_id,
                                         'status': 'unverified_lead', 'created_at': now()})
            for finding in result.findings:
                if any(key not in mapping for key in finding.source_keys):
                    raise WorkspaceError('A finding cites an unknown source.')
                self.put(db, 'findings', {**finding.model_dump(exclude={'source_keys'}), 'id': uid(), 'run_id': run_id,
                                         'source_ids': [mapping[k] for k in finding.source_keys], 'created_at': now()})
            if run['goal'] != 'resolve_birth' and result.proposals:
                raise WorkspaceError('Planning and source discovery cannot propose profile edits.')
            seen = set()
            for proposal in result.proposals:
                if proposal.field in seen:
                    raise WorkspaceError('Conflicting proposals for the same field.')
                seen.add(proposal.field)
                # Fictional edits need the actual bundled record, never a web guide or search result.
                if proposal.source_keys != [SOURCE['key']]:
                    raise WorkspaceError('Person edits must cite the bundled fictional record only.')
                if proposal.field not in ('birth_date', 'birth_place'):
                    raise WorkspaceError('The bundled record does not support this field.')
                supported = {'birth_date': {'1 JAN 1900', '1900-01-01', '1 January 1900'}, 'birth_place': {'Example Township'}}
                if proposal.value not in supported[proposal.field]:
                    raise WorkspaceError('The proposed value is not supported by the fictional record.')
                if proposal.value == person[proposal.field]:
                    continue
                self.put(db, 'proposals', {
                    **proposal.model_dump(exclude={'source_keys', 'value'}), 'id': uid(), 'run_id': run_id,
                    'person_id': PERSON['id'], 'before': person[proposal.field], 'after': proposal.value,
                    'source_ids': [SOURCE['key']], 'status': 'pending', 'base_revision': person['revision'], 'created_at': now(),
                })
            run.update(status='completed', summary=result.summary, completed_at=now())
            self.save_run(db, run)

    def review(self, proposal_id, action, revision=None):
        with self.db() as db:
            row = db.execute('SELECT payload FROM proposals WHERE id=?', (proposal_id,)).fetchone()
            if not row:
                raise WorkspaceError('Proposal not found.')
            proposal = json.loads(row[0])
            if proposal['status'] != 'pending':
                raise WorkspaceError('This proposal has already been reviewed.')
            if action == 'reject':
                proposal.update(status='rejected', reviewed_at=now())
            else:
                person = self.person(db)
                if revision != person['revision'] or proposal['base_revision'] != person['revision'] or person[proposal['field']] != proposal['before']:
                    raise WorkspaceError('This proposal is stale. Research the current profile again before approving.')
                person[proposal['field']] = proposal['after']
                db.execute('UPDATE person SET payload=?, revision=revision+1 WHERE id=?', (json.dumps({k: v for k, v in person.items() if k != 'revision'}), PERSON['id']))
                proposal.update(status='applied', reviewed_at=now())
                self.put(db, 'history', {'id': uid(), 'proposal_id': proposal_id, 'field': proposal['field'],
                                         'before': proposal['before'], 'after': proposal['after'], 'applied_revision': person['revision']+1,
                                         'created_at': now(), 'status': 'applied', 'approved_by': 'local_user', 'source_ids': proposal['source_ids']})
            self.put(db, 'proposals', proposal)
            return proposal

    def undo(self, history_id, revision):
        with self.db() as db:
            row = db.execute('SELECT payload FROM history WHERE id=?', (history_id,)).fetchone()
            if not row:
                raise WorkspaceError('History entry not found.')
            entry = json.loads(row[0]); person = self.person(db)
            if entry['status'] != 'applied' or revision != person['revision'] or entry['applied_revision'] != person['revision'] or person[entry['field']] != entry['after']:
                raise WorkspaceError('Only the latest unchanged edit can be undone.')
            person[entry['field']] = entry['before']
            db.execute('UPDATE person SET payload=?, revision=revision+1 WHERE id=?', (json.dumps({k: v for k, v in person.items() if k != 'revision'}), PERSON['id']))
            entry.update(status='undone', undone_at=now()); self.put(db, 'history', entry)
            proposal = json.loads(db.execute('SELECT payload FROM proposals WHERE id=?', (entry['proposal_id'],)).fetchone()[0])
            proposal['status'] = 'undone'; self.put(db, 'proposals', proposal)
            return entry

    def add_note(self, text):
        note = {'id': uid(), 'text': text, 'created_at': now()}
        with self.db() as db:
            self.put(db, 'notes', note)
        return note

    def add_source(self, source):
        item = {**source.model_dump(), 'id': uid(), 'status': 'user_added_lead', 'created_at': now()}
        with self.db() as db:
            self.put(db, 'sources', item)
        return item
