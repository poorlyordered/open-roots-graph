import shutil
import subprocess

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.research.codex_runner import CodexRunner
from app.research.models import SourceDraft
from app.research.store import ResearchStore
from app.routers.research import get_settings, router

SOURCE = {
    'key': 'record',
    'title': 'Test record',
    'url': 'https://example.org/records/1',
    'repository': 'Test archive',
    'record_locator': 'Page 1, entry 1',
    'relevance': 'Test evidence.',
}


@pytest.mark.parametrize('url', ['http://example.com', 'https://localhost/a', 'https://127.0.0.1/a', 'https://10.0.0.1/a',
                                 'javascript:alert(1)', 'https://user:secret@example.com', 'https://example.com:8000/a',
                                 'synthetic://example/birth-ledger'])
def test_unsafe_source_urls_rejected(url):
    with pytest.raises(ValidationError):
        SourceDraft(**{**SOURCE, 'url': url})


def test_public_https_source_url_accepted():
    assert SourceDraft(**SOURCE).url == SOURCE['url']


def test_worker_mounts_do_not_expose_host_home_or_project(tmp_path):
    workspace = tmp_path/'workspace'; auth = tmp_path/'auth'; workspace.mkdir(); auth.mkdir()
    args = CodexRunner.command(workspace, auth, False)
    assert '/home/frosty' not in args
    assert '--clearenv' in args
    assert 'features.shell_tool=false' in args
    assert 'forced_login_method="chatgpt"' in args
    assert 'web_search="disabled"' in args
    assert '--ignore-user-config' in args
    if shutil.which('bwrap'):
        # Run a real filesystem visibility check through the exact worker isolation prefix.
        boundary = args.index('/usr/local/bin/codex')
        check = subprocess.run(args[:boundary]+['/bin/sh', '-c',
            'test ! -e /home/frosty && test ! -e /run/user && test ! -e /workspace/.env && test -d /auth && test -d /workspace'], capture_output=True)
        assert check.returncode == 0


def test_mutations_require_action_header_and_local_origin():
    class Settings:
        def save(self, model, effort):
            return {'model': model, 'reasoning_effort': effort}
    app = FastAPI(); app.include_router(router)
    app.dependency_overrides[get_settings] = lambda: Settings()
    body = {'model': 'default', 'reasoning_effort': 'low'}
    with TestClient(app) as client:
        assert client.post('/api/research/settings', json=body).status_code == 403
        assert client.post('/api/research/settings', headers={'X-Research-Workspace': 'synthetic-v1'}, json=body).status_code == 403
        assert client.post('/api/research/settings', headers={'X-Research-Workspace': 'research-v1', 'Origin': 'https://untrusted.example'}, json=body).status_code == 403
        assert client.post('/api/research/settings', headers={'X-Research-Workspace': 'research-v1'}, json=body).status_code == 200


def test_interrupted_runs_fail_on_restart(tmp_path):
    store = ResearchStore(tmp_path/'workspace.sqlite3')
    with store.db() as db:
        store.save_run(db, {'id': 'r1', 'status': 'running'})
    reopened = ResearchStore(store.path)
    with reopened.db() as db:
        assert db.execute("SELECT status FROM runs WHERE id='r1'").fetchone()[0] == 'failed'
