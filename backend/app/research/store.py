import json
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path


def now():
    return datetime.now(timezone.utc).isoformat()


def uid():
    return str(uuid.uuid4())


class WorkspaceError(Exception):
    pass


class ResearchStore:
    """SQLite storage for research runs, sources, findings, proposals, notes and leads."""

    def __init__(self, path: Path):
        self.path = path
        path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
        with self.db() as db:
            db.executescript("""
                CREATE TABLE IF NOT EXISTS runs (id TEXT PRIMARY KEY, payload TEXT NOT NULL, status TEXT NOT NULL);
                CREATE UNIQUE INDEX IF NOT EXISTS one_active_run ON runs((1)) WHERE status IN ('queued','running');
                CREATE TABLE IF NOT EXISTS sources (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS findings (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS proposals (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS notes (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
                CREATE TABLE IF NOT EXISTS leads (id TEXT PRIMARY KEY, payload TEXT NOT NULL);
            """)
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
        assert table in {'sources', 'findings', 'proposals', 'notes', 'leads'}
        op = 'INSERT OR IGNORE' if ignore else 'INSERT OR REPLACE'
        db.execute(f'{op} INTO {table} VALUES (?, ?)', (item['id'], json.dumps(item)))

    @staticmethod
    def save_run(db, run):
        db.execute('INSERT OR REPLACE INTO runs VALUES (?, ?, ?)', (run['id'], json.dumps(run), run['status']))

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
