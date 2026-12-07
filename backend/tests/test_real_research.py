"""Research on real people, end to end against a fake webtrees and a fake research graph.

A run's proposals stay in the app until approved; approval sends a pending change to
webtrees, cited to a Source. Made-up people only.
"""
import json

import httpx
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient

from app.research.models import ApproveRequest, ResearchResult
from app.research.real_store import RealResearchStore, gedcom_date
from app.research.store import WorkspaceError
from app.services.webtrees_client import WebtreesClient
from tests.test_research_method import SKILL, result

VERSION = 'a' * 40
HEADERS = {'X-Research-Workspace': 'research-v1'}


class FakeWebtrees:
    """Answers the module routes research uses, and records what it was sent."""

    def __init__(self):
        self.sent = []
        self.version = VERSION
        self.birth = {'tag': 'BIRT', 'type': None, 'value': None, 'date': 'ABT 1851', 'place': 'Ohio',
                      'citations': [{'source': 'S1', 'page': 'family Bible'}]}
        self.change_status = 'pending'
        self.revert_status = 'pending'
        self.hidden = False

    def __call__(self, request):
        route = request.url.params['route'].removeprefix('/api/openroots/v1/trees/family')
        body = json.loads(request.content) if request.content else None
        self.sent.append((request.method, route, body))
        reply = self.answer(request.method, route, body)
        if isinstance(reply, int):
            return httpx.Response(reply, json={'error': {'status': reply, 'message': f'Refused ({reply}).'}})
        return httpx.Response(200, json=reply)

    def answer(self, method, route, body):
        if route == '/individuals/I1' and method == 'GET':
            if self.hidden:
                return 403
            return {'xref': 'I1', 'version': self.version, 'has_pending': False, 'restriction': None, 'sex': 'F',
                    'names': [{'display': 'Ada Example', 'type': None}], 'notes': [{'text': 'A private note.'}],
                    'facts': [self.birth], 'gedcom': '0 @I1@ INDI'}
        if route.startswith('/individuals/') and method == 'GET':
            return 404
        if route == '/sources/S1':
            return {'xref': 'S1', 'title': 'Example family Bible'}
        if route == '/individuals/I1/facts' and method == 'PUT':
            if body['expected_version'] != self.version:
                return 409
            source = ({'xref': body['citation']['source_xref'], 'new': False} if 'source_xref' in body['citation']
                      else {'xref': None if body['dry_run'] else 'S9', 'new': True})
            if body['dry_run']:
                return {'dry_run': True, 'status': 'preview', 'new_facts': ['1 BIRT'], 'source': source}
            return {'dry_run': False, 'status': 'pending', 'change_id': 21, 'change_ids': [20, 21], 'source': source}
        if route == '/changes/21' and method == 'GET':
            return {'change_id': 21, 'status': self.change_status}
        if route == '/changes/21' and method == 'DELETE':
            return {'change_id': 21, 'status': 'rejected', 'also_withdrawn': [20]}
        if route == '/changes/30' and method == 'GET':
            return {'change_id': 30, 'status': self.revert_status}
        if route == '/changes/30' and method == 'DELETE':
            self.revert_status = 'rejected'
            return {'change_id': 30, 'status': 'rejected', 'also_withdrawn': []}
        if route == '/changes/21/revert':
            return {'dry_run': body['dry_run'], 'status': 'preview' if body['dry_run'] else 'pending', 'change_id': 30}
        return 404


class FakeGraph:
    def __init__(self, people):
        self.people = people

    def context(self, person_id):
        if person_id not in self.people:
            raise WorkspaceError('The selected person was not found or has a duplicate ID.')
        profile = self.people[person_id]
        return profile, {'person': {k: profile[k] for k in ('name', 'birth_date', 'birth_place', 'death_date', 'death_place')},
                         'existing_claims': [{'field': 'birth_date', 'value': '1850', 'status': 'proposed', 'record_titles': []}]}


GRAPH_ONLY = {'name': 'Graph Only', 'birth_date': '1800', 'birth_place': '', 'death_date': '1870', 'death_place': '',
              'recorded_death': True}


@pytest.fixture
def webtrees():
    return FakeWebtrees()


@pytest.fixture
def store(tmp_path, webtrees):
    client = WebtreesClient('http://wt', 't' * 64, transport=httpx.MockTransport(webtrees))
    graph = FakeGraph({'@I1@': {**GRAPH_ONLY, 'name': 'Ada Example'}, '@I2@': GRAPH_ONLY})
    return RealResearchStore(tmp_path/'research.sqlite3', graph, client, 'family')


@pytest.fixture
def method_dir(tmp_path):
    folder = tmp_path/'gra'; (folder/'references').mkdir(parents=True)
    (folder/'SKILL.md').write_text(SKILL)
    (folder/'references/companion-reference.md').write_text('Stand-in companion reference.')
    return folder


PROPOSAL = {'action': 'change', 'field': 'birth_date', 'value': '1850-03-12', 'rationale': 'The register entry names Ada and her parents.',
            'source_keys': ['r'], 'confidence': 'probable'}


class Runner:
    def __init__(self, output):
        self.output = output
        self.calls = []

    def status(self):
        return {'available': True}

    def run_real(self, context, goal, web, method, **kwargs):
        self.calls.append((context, method))
        return ResearchResult.model_validate(self.output)


def app_for(store, runner, method_dir, tmp_path):
    from app.research.settings import ModelSettings
    from app.routers import research
    app = FastAPI(); app.include_router(research.router)
    app.dependency_overrides[research.get_real_store] = lambda: store
    app.dependency_overrides[research.get_runner] = lambda: runner
    app.dependency_overrides[research.get_method_dir] = lambda: str(method_dir)
    app.dependency_overrides[research.get_settings] = lambda: ModelSettings(tmp_path/'s.json', tmp_path/'none.json')
    return TestClient(app)


def start(client, xref='I1', **change):
    preview = client.get(f'/api/research/people/{xref}/preview').json()
    body = {'goal': 'investigate', 'web_search': True, 'confirmed_deceased': True, 'confirmed_sharing': True,
            'expected_context_version': preview['context_version'], **change}
    return client.post(f'/api/research/people/{xref}/runs', headers=HEADERS, json=body)


def test_context_joins_the_webtrees_record_and_the_graph_without_notes(store):
    profile, context = store.context('I1')
    assert profile['in_webtrees'] and profile['in_graph'] and profile['person_id'] == '@I1@'
    assert profile['birth_date'] == 'ABT 1851' and profile['birth_place'] == 'Ohio' and profile['webtrees_version'] == VERSION
    birth = context['webtrees_record']['facts'][0]
    assert birth['citations'] == [{'source_title': 'Example family Bible', 'page': 'family Bible'}]
    assert context['research_graph']['existing_claims']
    assert 'private note' not in json.dumps(context) and 'gedcom' not in json.dumps(context)


def test_people_webtrees_does_not_show_are_never_read_from_the_graph(store, webtrees):
    # webtrees answers 404 for a hidden person as for a missing one: the graph's copy
    # of person I2 must not be used.
    with pytest.raises(WorkspaceError, match='privacy rules hide them'):
        store.context('I2')
    with pytest.raises(WorkspaceError, match='privacy rules hide them'):
        store.context('I3')
    webtrees.hidden = True
    from app.services.webtrees_client import WebtreesError
    with pytest.raises(WebtreesError):
        store.context('I1')


def test_run_records_method_plan_and_searches_and_holds_proposals(store, method_dir, tmp_path, webtrees):
    runner = Runner(result(proposals=[PROPOSAL]))
    with app_for(store, runner, method_dir, tmp_path) as client:
        response = start(client)
        assert response.status_code == 202, response.text
        run = response.json()
        assert run['method'] == 'GRA' and run['method_version'] == 'v0.0.1 Test Edition' and len(run['method_sha256']) == 64
        assert run['schema_version'] == 3 and 'context' not in run
        workspace = client.get('/api/research/people/I1/workspace').json()
    assert runner.calls[0][1].text.startswith('===== GRA file: SKILL.md')
    finished = workspace['runs'][0]
    assert finished['status'] == 'completed' and finished['plan']['start_here'][0]['cost'] == 'free'
    assert finished['searches'][0]['outcome'] == 'nothing_found' and 'context' not in finished
    proposal = workspace['proposals'][0]
    assert proposal['before'] == 'ABT 1851' and proposal['after'] == '12 MAR 1850' and proposal['status'] == 'pending'
    assert workspace['method']['attribution'].startswith('Stand-in attribution')
    assert not [s for s in webtrees.sent if s[0] != 'GET']


def test_runs_refuse_without_the_method_or_after_the_person_changed(store, method_dir, tmp_path, webtrees):
    runner = Runner(result())
    with app_for(store, runner, tmp_path/'missing', tmp_path) as client:
        refused = start(client)
        assert refused.status_code == 409 and 'RESEARCH_METHOD_DIR' in refused.json()['detail']
    with app_for(store, runner, method_dir, tmp_path) as client:
        preview = client.get('/api/research/people/I1/preview').json()
        webtrees.birth = {**webtrees.birth, 'date': '1849'}
        body = {'goal': 'investigate', 'web_search': True, 'confirmed_deceased': True, 'confirmed_sharing': True,
                'expected_context_version': preview['context_version']}
        assert client.post('/api/research/people/I1/runs', headers=HEADERS, json=body).status_code == 409
        assert client.post('/api/research/people/I1/runs', json=body).status_code == 403
        assert client.post('/api/research/people/I1/runs', headers=HEADERS, json={**body, 'confirmed_deceased': False}).status_code == 422
    assert runner.calls == []


def test_a_bad_proposed_date_drops_only_that_proposal(store, method_dir, tmp_path):
    runner = Runner(result(proposals=[{**PROPOSAL, 'value': 'March 1850'}]))
    with app_for(store, runner, method_dir, tmp_path) as client:
        start(client)
        workspace = client.get('/api/research/people/I1/workspace').json()
    assert workspace['runs'][0]['status'] == 'completed' and workspace['proposals'] == []
    assert workspace['runs'][0]['dropped_proposals'][0]['value'] == 'March 1850'


def test_approval_sends_a_cited_pending_change_after_the_source_is_checked(store, method_dir, tmp_path, webtrees):
    runner = Runner(result(proposals=[PROPOSAL]))
    with app_for(store, runner, method_dir, tmp_path) as client:
        start(client)
        workspace = client.get('/api/research/people/I1/workspace').json()
        proposal = workspace['proposals'][0]; source = workspace['sources'][0]
        base = '/api/research/people/I1/proposals/' + proposal['id']
        unchecked = client.post(base + '/approve', headers=HEADERS, json={'confirmed': True})
        assert unchecked.status_code == 409 and 'Check every' in unchecked.json()['detail']
        checked = client.post(f'/api/research/people/I1/sources/{source["id"]}/verify', headers=HEADERS,
                              json={'confirmed': True, 'note': 'I read the register entry myself.', 'record_locator': 'Register 3, entry 41'})
        assert checked.status_code == 200
        preview = client.post(base + '/approve', headers=HEADERS, json={'confirmed': True})
        assert preview.status_code == 200 and preview.json()['dry_run'] is True
        assert client.get('/api/research/people/I1/workspace').json()['proposals'][0]['status'] == 'pending'
        sent = client.post(base + '/approve', headers=HEADERS, json={'confirmed': True, 'dry_run': False, 'review_note': 'Looks right.'})
        assert sent.status_code == 200, sent.text
        stored = sent.json()['proposal']
        assert stored['status'] == 'sent' and stored['change_id'] == 21 and stored['change_ids'] == [20, 21]
        assert client.post(base + '/approve', headers=HEADERS, json={'confirmed': True}).status_code == 409
    method, route, body = [s for s in webtrees.sent if s[0] == 'PUT'][-1]
    assert route == '/individuals/I1/facts' and body['dry_run'] is False and body['expected_version'] == VERSION
    assert body['changes'] == [{'tag': 'BIRT', 'date': '12 MAR 1850'}]
    assert body['citation'] == {'page': 'Register 3, entry 41', 'note': 'I read the register entry myself.',
                                'new_source': {'title': '1850 census, made-up county', 'author': '',
                                               'publication': 'Example archive', 'url': 'https://example.org/1850/1'}}
    assert body['reason'] == PROPOSAL['rationale'] and body['review_note'] == 'Looks right.'


def checked_proposal(store):
    profile, _ = store.context('I1')
    run = store.begin_real_run('I1', 'investigate', True, profile['context_version'], {'model': 'm', 'reasoning_effort': 'low'},
                               type('M', (), {'record': lambda self: {'method': 'GRA'}})(), True)
    store.run_status(run['id'], 'running')
    store.finish_run(run['id'], ResearchResult.model_validate(result(proposals=[PROPOSAL])))
    snapshot = store.snapshot_for('I1')
    store.verify_source('I1', snapshot['sources'][0]['id'], 'I read the register entry myself.', 'Register 3, entry 41')
    return snapshot['proposals'][0]


def test_an_existing_source_can_be_cited_instead(store, webtrees):
    proposal = checked_proposal(store)
    store.approve('I1', proposal['id'], ApproveRequest(confirmed=True, source_xref='S1', dry_run=False))
    body = [s for s in webtrees.sent if s[0] == 'PUT'][-1][2]
    assert body['citation']['source_xref'] == 'S1' and 'new_source' not in body['citation']


def test_a_value_changed_in_webtrees_blocks_approval_but_other_edits_do_not(store, webtrees):
    proposal = checked_proposal(store)
    webtrees.version = 'b' * 40
    webtrees.birth = {**webtrees.birth, 'place': 'Greene County, Ohio'}
    store.approve('I1', proposal['id'], ApproveRequest(confirmed=True))
    assert [s for s in webtrees.sent if s[0] == 'PUT'][-1][2]['expected_version'] == 'b' * 40
    webtrees.birth = {**webtrees.birth, 'date': '1849'}
    with pytest.raises(WorkspaceError, match='changed in webtrees'):
        store.approve('I1', proposal['id'], ApproveRequest(confirmed=True))


def test_withdraw_while_pending_and_revert_once_accepted(store, webtrees):
    proposal = checked_proposal(store)
    store.approve('I1', proposal['id'], ApproveRequest(confirmed=True, dry_run=False))
    with pytest.raises(WorkspaceError, match='accepted in webtrees'):
        store.revert('I1', proposal['id'])
    withdrawn = store.withdraw('I1', proposal['id'])
    assert withdrawn['proposal']['status'] == 'withdrawn' and withdrawn['also_withdrawn'] == [20]
    assert ('DELETE', '/changes/21', None) in webtrees.sent

    second = checked_proposal(store)
    store.approve('I1', second['id'], ApproveRequest(confirmed=True, dry_run=False))
    webtrees.change_status = 'accepted'
    assert store.snapshot_for('I1')['proposals'][0]['status'] == 'accepted'
    with pytest.raises(WorkspaceError, match='still pending'):
        store.withdraw('I1', second['id'])
    assert store.revert('I1', second['id'])['dry_run'] is True
    reverting = store.revert('I1', second['id'], dry_run=False)['proposal']
    assert reverting['status'] == 'reverting' and reverting['revert_change_id'] == 30
    assert store.snapshot_for('I1')['proposals'][0]['status'] == 'reverting'
    webtrees.revert_status = 'accepted'
    assert store.snapshot_for('I1')['proposals'][0]['status'] == 'reverted'


def test_a_rejected_or_withdrawn_revert_leaves_the_fact_accepted(store, webtrees):
    proposal = checked_proposal(store)
    store.approve('I1', proposal['id'], ApproveRequest(confirmed=True, dry_run=False))
    webtrees.change_status = 'accepted'
    store.revert('I1', proposal['id'], dry_run=False)
    webtrees.revert_status = 'rejected'
    current = store.snapshot_for('I1')['proposals'][0]
    assert current['status'] == 'accepted' and 'revert_change_id' not in current and current['rejected_revert_ids'] == [30]
    webtrees.revert_status = 'pending'
    store.revert('I1', proposal['id'], dry_run=False)
    withdrawn = store.withdraw('I1', proposal['id'])['proposal']
    assert withdrawn['status'] == 'accepted' and ('DELETE', '/changes/30', None) in webtrees.sent


def test_a_moderator_rejection_in_webtrees_is_reflected(store, webtrees):
    proposal = checked_proposal(store)
    store.approve('I1', proposal['id'], ApproveRequest(confirmed=True, dry_run=False))
    webtrees.change_status = 'rejected'
    assert store.snapshot_for('I1')['proposals'][0]['status'] == 'rejected_in_webtrees'


def test_rejection_keeps_the_reason_and_sends_nothing(store, method_dir, tmp_path, webtrees):
    proposal = checked_proposal(store)
    with app_for(store, Runner(result()), method_dir, tmp_path) as client:
        rejected = client.post(f'/api/research/people/I1/proposals/{proposal["id"]}/reject', headers=HEADERS,
                               json={'reason': 'The register is for a different Ada.'})
        assert rejected.status_code == 200 and rejected.json()['reject_reason'] == 'The register is for a different Ada.'
        assert client.get('/api/research/proposals').json()['data'] == []
        assert len(client.get('/api/research/proposals?status=all').json()['data']) == 1
        assert client.get('/api/research/people/I%201/workspace').status_code == 422
    assert not [s for s in webtrees.sent if s[0] != 'GET']


@pytest.mark.parametrize('value,expected', [('1850', '1850'), ('1850-03', 'MAR 1850'), ('abt 12 mar 1850', 'ABT 12 MAR 1850'),
                                            ('BET 1849 AND 1851', 'BET 1849 AND 1851')])
def test_dates_become_gedcom(value, expected):
    assert gedcom_date(value) == expected


@pytest.mark.parametrize('value', ['March 1850', '1850-02-31', '1850-13', '9999', '31 FEB 1900'])
def test_unusable_dates_refused(value):
    with pytest.raises((ValueError, WorkspaceError)):
        gedcom_date(value)
