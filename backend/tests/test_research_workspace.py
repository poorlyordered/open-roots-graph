import json
import shutil
import subprocess
from pathlib import Path

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import ValidationError

from app.research.codex_runner import CodexRunner
from app.research.fixture import PERSON, SOURCE
from app.research.models import ResearchResult, RunRequest, SourceDraft
from app.research.store import ResearchStore, WorkspaceError
from app.routers.research import get_runner, get_store, router


def result(value='1900-01-01'):
    return ResearchResult.model_validate({
        'summary': 'The bundled fictional ledger refines the birth date.',
        'sources': [SOURCE],
        'findings': [{'kind': 'observation', 'text': 'The fictional ledger gives a full date.', 'source_keys': ['demo-ledger']}],
        'proposals': [{'field': 'birth_date', 'value': value, 'rationale': 'Bundled fictional ledger, entry 7.', 'source_keys': ['demo-ledger'], 'confidence': 'high'}],
    })


@pytest.fixture
def store(tmp_path):
    return ResearchStore(tmp_path/'workspace.sqlite3')


def complete(store, output=None, web=False):
    run = store.begin_run('resolve_birth', web)
    store.run_status(run['id'], 'running')
    store.finish_run(run['id'], output or result())
    return store.snapshot()['proposals'][0]


def test_drafts_do_not_edit_person_and_approval_is_persistent_and_reversible(store):
    proposal = complete(store)
    assert store.snapshot()['person']['birth_date'] == '1900'
    assert not store.snapshot()['history']
    store.review(proposal['id'], 'approve', 0)
    snap = store.snapshot()
    assert snap['person']['birth_date'] == '1900-01-01'
    assert snap['person']['revision'] == 1
    assert ResearchStore(store.path).snapshot()['person'] == snap['person']
    with pytest.raises(WorkspaceError):
        store.review(proposal['id'], 'approve', 1)
    store.undo(snap['history'][0]['id'], 1)
    assert store.snapshot()['person']['birth_date'] == '1900'
    assert store.snapshot()['history'][0]['status'] == 'undone'
    with pytest.raises(WorkspaceError):
        store.undo(snap['history'][0]['id'], 2)


def test_rejection_never_changes_profile(store):
    proposal = complete(store)
    store.review(proposal['id'], 'reject')
    snap = store.snapshot()
    assert snap['person']['birth_date'] == '1900'
    assert snap['person']['revision'] == 0
    assert snap['history'] == []
    with pytest.raises(WorkspaceError):
        store.review(proposal['id'], 'approve', 0)


def test_stale_approval_is_rejected(store):
    one = complete(store)
    two = complete(store)
    store.review(one['id'], 'approve', 0)
    with pytest.raises(WorkspaceError, match='stale'):
        store.review(two['id'], 'approve', 1)
    assert len(store.snapshot()['history']) == 1


def test_revision_mismatch_cannot_save(store):
    proposal = complete(store)
    with pytest.raises(WorkspaceError, match='stale'):
        store.review(proposal['id'], 'approve', 99)
    assert store.snapshot()['person']['revision'] == 0


def test_unknown_citation_rolls_back_all_drafts(store):
    output = result()
    output.findings[0].source_keys = ['invented-source']
    run = store.begin_run('resolve_birth', False)
    store.run_status(run['id'], 'running')
    with pytest.raises(WorkspaceError, match='unknown source'):
        store.finish_run(run['id'], output)
    assert store.snapshot()['findings'] == []
    assert store.snapshot()['proposals'] == []
    assert store.snapshot()['person']['birth_date'] == '1900'


@pytest.mark.parametrize('field,value', [('birth_date', '1999-01-01'), ('death_date', '1980')])
def test_unsupported_person_edits_rejected(store, field, value):
    output = result(); output.proposals[0].field = field; output.proposals[0].value = value
    run = store.begin_run('resolve_birth', False); store.run_status(run['id'], 'running')
    with pytest.raises(WorkspaceError):
        store.finish_run(run['id'], output)
    assert store.snapshot()['proposals'] == []


def test_web_leads_are_registered_and_cannot_support_person_edit(store):
    output = result()
    output.sources.append(SourceDraft(key='guide', title='Genealogy guide', url='https://www.archives.gov/research/genealogy', repository='National Archives', record_locator='', relevance='General research guidance, not evidence for a fictional person.'))
    output.proposals[0].source_keys = ['guide']
    run = store.begin_run('find_sources', True); store.run_status(run['id'], 'running')
    with pytest.raises(WorkspaceError):
        store.finish_run(run['id'], output)
    output.proposals = []
    output.findings[0].source_keys = ['guide']
    store.finish_run(run['id'], output)
    snap = store.snapshot()
    assert snap['sources'][0]['status'] == 'unverified_lead'
    assert snap['findings'][0]['source_ids'] == [snap['sources'][0]['id']]
    assert snap['person']['revision'] == 0


def test_single_active_run_and_local_notes(store):
    run = store.begin_run('resolve_birth', False)
    with pytest.raises(WorkspaceError, match='already active'):
        store.begin_run('resolve_birth', False)
    store.add_note('A local research question.')
    assert store.snapshot()['notes'][0]['text'] == 'A local research question.'
    store.run_status(run['id'], 'failed', 'Cancelled test')
    store.begin_run('research_plan', False)


@pytest.mark.parametrize('url', ['http://example.com', 'https://localhost/a', 'https://127.0.0.1/a', 'https://10.0.0.1/a', 'javascript:alert(1)', 'https://user:secret@example.com', 'https://example.com:8000/a'])
def test_unsafe_source_urls_rejected(url):
    with pytest.raises(ValidationError):
        SourceDraft(**{**SOURCE, 'url': url})


def test_request_rejects_real_profile_or_freeform_context():
    with pytest.raises(ValidationError):
        RunRequest.model_validate({'goal': 'resolve_birth', 'person_id': '@real@'})
    with pytest.raises(ValidationError):
        RunRequest.model_validate({'goal': 'resolve_birth', 'prompt': 'Research a private person'})
    prompt = CodexRunner.prompt('resolve_birth', False)
    assert PERSON['name'] in prompt
    assert 'Web research is disabled' in prompt


def test_http_requires_explicit_confirmation_and_action_header(store):
    class Runner:
        def status(self):
            return {'available': True}
        def run(self, goal, web, **kwargs):
            return result()
    app = FastAPI(); app.include_router(router)
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_runner] = lambda: Runner()
    headers = {'X-Research-Workspace': 'synthetic-v1'}
    with TestClient(app) as client:
        assert client.post('/api/research/runs', json={'goal': 'resolve_birth'}).status_code == 403
        assert client.post('/api/research/runs', headers={**headers, 'Origin': 'https://untrusted.example'}, json={'goal': 'resolve_birth'}).status_code == 403
        assert client.post('/api/research/runs', headers=headers, json={'goal': 'resolve_birth', 'person_id': '@real@'}).status_code == 422
        assert client.post('/api/research/runs', headers=headers, json={'goal': 'resolve_birth'}).status_code == 202
        snapshot = client.get('/api/research/workspace').json()
        proposal = snapshot['proposals'][0]
        url = '/api/research/proposals/'+proposal['id']+'/approve'
        assert client.post(url, headers=headers, json={'expected_revision': 0}).status_code == 422
        assert client.post(url, headers=headers, json={'expected_revision': 0, 'confirmed': False}).status_code == 422
        assert store.snapshot()['person']['birth_date'] == '1900'
        assert client.post(url, headers=headers, json={'expected_revision': 0, 'confirmed': True}).status_code == 200
        assert client.post(url, headers=headers, json={'expected_revision': 1, 'confirmed': True}).status_code == 409


def test_worker_mounts_do_not_expose_host_home_or_project(tmp_path):
    workspace=tmp_path/'workspace'; auth=tmp_path/'auth'; workspace.mkdir(); auth.mkdir()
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


def test_failed_worker_never_changes_profile(store):
    from app.routers.research import execute_run
    from app.research.codex_runner import CodexUnavailable
    class FailingRunner:
        def run(self, *args, **kwargs):
            raise CodexUnavailable('Subscription is unavailable.')
    run = store.begin_run('resolve_birth', False)
    execute_run(store, FailingRunner(), run)
    snap = store.snapshot()
    assert snap['runs'][0]['status'] == 'failed'
    assert snap['person']['revision'] == 0
    assert not snap['proposals']


def test_planning_runs_cannot_propose_edits(store):
    run = store.begin_run('research_plan', False)
    store.run_status(run['id'], 'running')
    with pytest.raises(WorkspaceError, match='cannot propose'):
        store.finish_run(run['id'], result())
    assert not store.snapshot()['proposals']


def test_http_worker_unavailable_is_clear_and_creates_no_job(store):
    app = FastAPI(); app.include_router(router)
    class UnavailableRunner:
        def status(self):
            return {'available': False}
    app.dependency_overrides[get_store] = lambda: store
    app.dependency_overrides[get_runner] = lambda: UnavailableRunner()
    with TestClient(app) as client:
        response = client.post('/api/research/runs', headers={'X-Research-Workspace':'synthetic-v1'}, json={'goal':'resolve_birth'})
        assert response.status_code == 503
        assert not store.snapshot()['runs']
