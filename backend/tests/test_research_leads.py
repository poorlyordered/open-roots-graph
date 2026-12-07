"""Bounded runs, leads for the user, pasted results, evaluation and cite proposals.

Made-up people only.
"""
import io
import sys
import json

import httpx
import pytest

from app.research import limits as run_limits
from app.research.codex_runner import OFF_SWITCHES, CodexRunner, CodexUnavailable, watch_events
from app.research.models import ApproveRequest, LeadResult, ResearchResult
from app.research.real_store import RealResearchStore
from app.research.settings import ModelSettings
from app.research.store import WorkspaceError
from app.services.webtrees_client import WebtreesClient
from tests.test_real_research import (
    GRAPH_ONLY,
    HEADERS,
    PROPOSAL,
    FakeGraph,
    FakeWebtrees,
    Runner,
    app_for,
    method_dir,  # noqa: F401
    start,
    store,
    webtrees,
)
from tests.test_research_method import result

LEAD = {'subject': 'this person', 'record_type': 'census', 'title': '1860 census, made-up county',
        'where': 'Example archive, 1860 population schedules', 'url': 'https://example.org/1860',
        'search_terms': 'Ada Example 1851', 'locator_hint': 'ED 4, sheet 2', 'proves': 'Her age and birthplace in 1860.',
        'access': 'sign_in', 'priority': 'high'}
FOUND = {'outcome': 'found', 'record': {
    'title': '1860 census, made-up county', 'url': 'https://example.org/1860/2', 'repository': 'Example archive',
    'record_locator': 'ED 4, sheet 2, line 7', 'transcription': 'Ada Example, 9, F, born Ohio',
    'source_type': 'original', 'information_type': 'indeterminate', 'informant': 'unknown',
    'identity_match': 'Name, age and birthplace agree.'},
    'searches': [{'what': 'Ada Example', 'where': 'Example archive', 'outcome': 'found'}], 'notes': ''}
METHOD = type('M', (), {'record': lambda self: {'method': 'GRA'}})()


def begin(store, goal='investigate', **kwargs):
    profile, _ = store.context('I1')
    run = store.begin_real_run('I1', goal, True, profile['context_version'], {'model': 'm', 'reasoning_effort': 'low'},
                               METHOD, True, **kwargs)
    store.run_status(run['id'], 'running')
    return run


def finish(store, output, goal='investigate'):
    run = begin(store, goal)
    store.finish_run(run['id'], ResearchResult.model_validate(output))
    return store.snapshot_for('I1')


# Bounds

def catalog(tmp_path, efforts=('low', 'medium', 'high', 'xhigh', 'max'), default='xhigh'):
    path = tmp_path/'models.json'
    path.write_text(json.dumps({'models': [{'slug': 'gpt-test', 'visibility': 'list', 'default_reasoning_level': default,
                                            'supported_reasoning_levels': [{'effort': e} for e in efforts]}]}))
    return ModelSettings(tmp_path/'settings.json', path)


def test_runs_use_low_medium_or_high_effort_only(tmp_path):
    settings = catalog(tmp_path)
    model = settings.catalog()['models'][0]
    assert [e['value'] for e in model['efforts']] == ['low', 'medium', 'high']
    assert model['default_effort'] == 'medium'
    with pytest.raises(WorkspaceError, match='low, medium or high'):
        settings.resolve('gpt-test', 'xhigh')
    assert settings.resolve('gpt-test', 'high')['reasoning_effort'] == 'high'
    with pytest.raises(CodexUnavailable):
        CodexRunner.command(tmp_path, tmp_path, True, 'gpt-test', 'xhigh')


def test_limits_per_effort_and_range_checked_overrides(tmp_path):
    settings = catalog(tmp_path)
    assert run_limits.for_effort(settings.limits(), 'medium') == (360, 10, 15)
    assert run_limits.for_effort(settings.limits(), 'high') == (600, 20, 25)
    settings.save_limits({'minutes': {'high': 8}, 'runs_per_day': 3})
    assert settings.limits()['minutes'] == {'low': 4, 'medium': 6, 'high': 8} and settings.limits()['runs_per_day'] == 3
    for bad in ({'minutes': {'high': 60}}, {'searches': {'xhigh': 5}}, {'budget': 3}, {'runs_per_day': True}):
        with pytest.raises(WorkspaceError):
            settings.save_limits(bad)
    settings.save('gpt-test', 'low')
    assert settings.limits()['minutes']['high'] == 8  # Saving the model keeps the limits.


def test_runs_have_plugins_and_tools_switched_off(tmp_path):
    args = CodexRunner.command(tmp_path, tmp_path, True, 'gpt-test', 'medium')
    for name in ('plugins', 'remote_plugin', 'unified_exec', 'computer_use'):
        assert f'features.{name}=false' in args
    assert set(OFF_SWITCHES) <= set(args) and args.index(OFF_SWITCHES[1]) > args.index('/usr/local/bin/codex')


def test_web_search_keeps_the_code_mode_host(tmp_path):
    # Codex 0.166 sends web search through the code-mode host; turning it off breaks search.
    args = CodexRunner.command(tmp_path, tmp_path, True, 'gpt-test', 'medium')
    assert 'features.code_mode_host=false' not in args and 'web_search="live"' in args


def events(*items):
    lines = [json.dumps({'type': 'turn.started'})]
    for kind in items:
        lines.append(json.dumps({'type': 'item.started', 'item': {'type': 'web_search', 'action': {'type': 'other'}}}))
        lines.append(json.dumps({'type': 'item.completed', 'item': {'type': 'web_search', 'action': {'type': kind}}}))
    lines.append(json.dumps({'type': 'turn.completed', 'usage': {'input_tokens': 100, 'output_tokens': 7}}))
    return io.StringIO('\n'.join(lines) + '\n')


def test_the_event_watcher_counts_searches_and_stops_past_the_cap():
    stopped = []
    counts = watch_events(events('search', 'open_page', 'search'), io.StringIO(), 5, lambda: stopped.append(1))
    assert counts['web_searches'] == 3 and counts['searches'] == 2 and counts['page_opens'] == 1
    assert counts['usage'] == {'input_tokens': 100, 'output_tokens': 7} and not stopped
    counts = watch_events(events(*['search'] * 7), io.StringIO(), 5, lambda: stopped.append(1))
    assert counts['stopped_over_budget'] and stopped == [1]


def test_the_daily_cap_refuses_another_run(store):
    run = begin(store, runs_per_day=1)
    store.finish_run(run['id'], ResearchResult.model_validate(result()))
    with pytest.raises(WorkspaceError, match='limit of 1'):
        begin(store, runs_per_day=1)
    assert store.usage_today()['runs'] == 1


def test_a_failed_run_still_records_its_usage(store, method_dir, tmp_path):
    class Stopped(Runner):
        def run_real(self, *args, **kwargs):
            from app.research.codex_runner import CodexUnavailable
            self.last_usage = {'duration_seconds': 30, 'web_searches': 16, 'searches': 16, 'page_opens': 0,
                               'search_budget': 10, 'tokens': None}
            raise CodexUnavailable('The run went past its budget of 10 web searches and was stopped.')
    with app_for(store, Stopped(result()), method_dir, tmp_path) as client:
        assert start(client, reasoning_effort='medium').status_code == 409  # No model catalog: CLI default only.
        assert start(client).status_code == 202
        run = client.get('/api/research/people/I1/workspace').json()['runs'][0]
        assert run['status'] == 'failed' and 'budget of 10' in run['error'] and run['usage']['web_searches'] == 16
        assert run['limits']['budget'] == 6  # The CLI default model runs at low effort.
        assert client.get('/api/research/usage').json()['web_searches'] == 16


# Leads

def test_leads_are_stored_once_and_ranked(store):
    finish(store, result(leads=[LEAD, {**LEAD, 'title': 'A low lead', 'url': '', 'priority': 'low'}]))
    snapshot = finish(store, result(leads=[{**LEAD, 'url': 'https://example.org/1860/'}]))
    assert len(snapshot['leads']) == 2 and snapshot['runs'][0]['leads_added'] == 0
    leads = store.leads('active')
    assert [lead['priority'] for lead in leads] == ['high', 'low'] and leads[0]['name'] == 'Ada Example'
    store.set_lead_status('I1', leads[1]['id'], 'dismissed')
    assert len(store.leads('active')) == 1 and len(store.leads()) == 2


def test_the_brief_names_the_lead_and_the_person_and_asks_for_json(store):
    lead = finish(store, result(leads=[LEAD]))['leads'][0]
    brief = store.brief('I1', lead['id'])['brief']
    for text in ('1860 census, made-up county', 'ED 4, sheet 2', 'Ada Example', 'Birth: ABT 1851, Ohio',
                 'free, but needs a sign-in', '```json', '"identity_match"'):
        assert text in brief
    assert 'private note' not in brief


def test_a_pasted_result_joins_the_register_unchecked_and_reaches_the_next_run(store):
    lead = finish(store, result(leads=[LEAD]))['leads'][0]
    saved = store.lead_result('I1', lead['id'], LeadResult.model_validate(FOUND))
    source = saved['source']
    assert saved['lead']['status'] == 'found' and saved['lead']['result']['source_id'] == source['id']
    assert source['status'] == 'unverified_lead' and source['origin'] == 'lead_result'
    with pytest.raises(WorkspaceError, match='closed'):
        store.lead_result('I1', lead['id'], LeadResult.model_validate(FOUND))
    _, context = store.context('I1')
    record = context['found_records'][0]
    assert record['key'] == 'record:' + source['id'] and record['transcription'].startswith('Ada Example, 9')
    assert record['checked_by_user'] is False


def test_lead_routes(store, method_dir, tmp_path):
    lead = finish(store, result(leads=[LEAD]))['leads'][0]
    with app_for(store, Runner(result()), method_dir, tmp_path) as client:
        assert client.get('/api/research/leads').json()['data'][0]['id'] == lead['id']
        base = f'/api/research/people/I1/leads/{lead["id"]}'
        assert 'Ada Example' in client.get(base + '/brief').json()['brief']
        assert client.post(base + '/status', json={'status': 'in_progress'}).status_code == 403
        assert client.post(base + '/status', headers=HEADERS, json={'status': 'in_progress'}).json()['status'] == 'in_progress'
        assert client.post(base + '/result', headers=HEADERS, json={'outcome': 'found'}).status_code == 422
        done = client.post(base + '/result', headers=HEADERS, json=FOUND)
        assert done.status_code == 200 and done.json()['lead']['status'] == 'found'
        assert client.get('/api/research/leads').json()['data'] == []


# Evaluation and cite proposals

def found_record(store):
    lead = finish(store, result(leads=[LEAD]))['leads'][0]
    return store.lead_result('I1', lead['id'], LeadResult.model_validate(FOUND))['source']


def test_evaluate_needs_a_found_record(store):
    with pytest.raises(WorkspaceError, match='Paste a found record'):
        begin(store, 'evaluate')


def test_evaluate_cites_found_records_by_key_and_can_cite_an_existing_fact(store, webtrees):
    source = found_record(store)
    key = 'record:' + source['id']
    cite = {**PROPOSAL, 'action': 'cite', 'value': 'ABT 1851', 'source_keys': [key]}
    change = {**PROPOSAL, 'field': 'birth_place', 'value': 'Ohio', 'source_keys': [key]}  # Same value: nothing to change.
    output = result(sources=[], proposals=[cite, change],
                    findings=[{'kind': 'observation', 'text': 'Age 9 in 1860 fits ABT 1851.', 'source_keys': [key],
                               'evidence_type': 'indirect', 'confidence': 'probable'}])
    before = len(store.snapshot_for('I1')['sources'])
    snapshot = finish(store, output, 'evaluate')
    assert len(snapshot['sources']) == before  # The record was cited, not copied.
    assert snapshot['findings'][0]['source_ids'] == [source['id']]
    [proposal] = snapshot['proposals']
    assert proposal['action'] == 'cite' and proposal['before'] == proposal['after'] == 'ABT 1851'
    store.verify_source('I1', source['id'], 'I read the census sheet myself.', 'ED 4, sheet 2, line 7')
    store.approve('I1', proposal['id'], ApproveRequest(confirmed=True, dry_run=False))
    body = [s for s in webtrees.sent if s[0] == 'PUT'][-1][2]
    assert body['changes'] == [{'tag': 'BIRT', 'date': 'ABT 1851'}]
    assert body['citation']['page'] == 'ED 4, sheet 2, line 7'


def test_a_cite_for_a_different_value_is_dropped(store):
    snapshot = finish(store, result(proposals=[{**PROPOSAL, 'action': 'cite'}]))
    assert snapshot['proposals'] == [] and 'value webtrees holds' in snapshot['runs'][0]['dropped_proposals'][0]['reason']


def test_unknown_citations_are_dropped_not_fatal(store):
    snapshot = finish(store, result(
        findings=[{'kind': 'observation', 'text': 'Born 1850 per the tree.', 'source_keys': ['webtrees_record.facts.BIRT', 'r'],
                   'evidence_type': 'direct', 'confidence': 'possible'}],
        proposals=[{**PROPOSAL, 'source_keys': ['record:nope']}],
        conflicts=[{'question': 'Which year?', 'evidence': [
            {'source_key': 'research_graph.existing_claims.birth_date', 'statement': '1850', 'assessment': 'A tree entry.'},
            {'source_key': 'r', 'statement': '1851', 'assessment': 'The census age.'}], 'status': 'deferred',
            'resolution': 'Find the register.'}]))
    run = snapshot['runs'][0]
    assert run['status'] == 'completed' and snapshot['proposals'] == []
    assert 'no source this run recorded' in run['dropped_proposals'][0]['reason']
    assert [c['key'] for c in run['unknown_citations']] == [
        'webtrees_record.facts.BIRT', 'record:nope', 'research_graph.existing_claims.birth_date']
    assert len(snapshot['findings'][0]['source_ids']) == 1
    assert [row['source_id'] is None for row in run['conflicts'][0]['evidence']] == [True, False]


def test_runs_with_web_search_look_for_the_parents_household():
    method = type('M', (), {'text': 'Stand-in method.'})()
    prompt = CodexRunner.real_prompt({}, 'investigate', True, method, 10)
    assert '## Family households' in prompt and 'head\u2019s name' in prompt
    assert 'A household entry never supports a proposal' in prompt
    assert prompt.index('## Family households') < prompt.index('# Person context')
    for goal, web in (('investigate', False), ('research_plan', True), ('evaluate', False)):
        assert '## Family households' not in CodexRunner.real_prompt({}, goal, web, method, 10)


def test_the_prompt_forbids_citing_the_context():
    method = type('M', (), {'text': 'Stand-in method.'})()
    prompt = CodexRunner.real_prompt({'webtrees_record': {}}, 'investigate', True, method, 10)
    assert 'Never cite parts of the context' in prompt


# Relatives

class FamilyWebtrees(FakeWebtrees):
    """Ada (I1) is a child of F1: father I4 died, mother I5 has no recorded death, brother I6 is hidden."""

    def answer(self, method, route, body):
        reply = super().answer(method, route, body)
        if route == '/individuals/I1' and isinstance(reply, dict):
            return {**reply, 'child_of': [{'family': 'F1', 'pedigree': None}], 'spouse_in': ['F2']}
        if route == '/families/F1':
            return {'xref': 'F1', 'husband': 'I4', 'wife': 'I5', 'children': ['I1', 'I6']}
        if route == '/families/F2':
            return {'xref': 'F2', 'husband': 'I7', 'wife': 'I1', 'children': ['I8']}
        people = {'I4': ('Abel Example', [{'tag': 'BIRT', 'date': '1820', 'place': 'Ohio'}, {'tag': 'DEAT', 'date': '1880', 'place': 'Ohio'},
                                          {'tag': 'OCCU', 'date': None, 'place': None}]),
                  'I5': ('Bea Example', [{'tag': 'BIRT', 'date': '1825', 'place': 'Ohio'}]),
                  'I7': ('Cal Sample', [{'tag': 'DEAT', 'date': '1901', 'place': 'Iowa'}]),
                  'I8': ('Dot Sample', [{'tag': 'DEAT', 'date': '1950', 'place': 'Iowa'}])}
        xref = route.removeprefix('/individuals/')
        if method == 'GET' and xref in people:
            name, facts = people[xref]
            return {'xref': xref, 'sex': 'U', 'names': [{'display': name}], 'facts': facts, 'notes': [{'text': 'secret'}]}
        return reply


def test_only_shown_deceased_parents_siblings_and_spouses_join_the_context(tmp_path):
    client = WebtreesClient('http://wt', 't' * 64, transport=httpx.MockTransport(FamilyWebtrees()))
    store = RealResearchStore(tmp_path/'r.sqlite3', FakeGraph({'@I1@': {**GRAPH_ONLY, 'name': 'Ada Example'}}), client, 'family')
    _, context = store.context('I1')
    relatives = context['relatives']
    assert [(r['role'], r['name']) for r in relatives] == [('parent', 'Abel Example'), ('spouse', 'Cal Sample')]
    assert relatives[0]['facts'] == [{'tag': 'BIRT', 'date': '1820', 'place': 'Ohio'}, {'tag': 'DEAT', 'date': '1880', 'place': 'Ohio'}]
    text = json.dumps(context)
    assert 'Bea Example' not in text and 'Dot Sample' not in text and 'secret' not in text


def test_older_runs_still_load(store):
    with store.db() as db:
        store.save_run(db, {'id': 'old', 'person_id': '@I1@', 'xref': 'I1', 'schema_version': 2, 'status': 'completed',
                            'summary': 'Older run.', 'created_at': '2026-12-01T00:00:00+00:00'})
    snapshot = store.snapshot_for('I1')
    assert snapshot['runs'][0]['id'] == 'old' and snapshot['leads'] == []


class SleepyRunner(CodexRunner):
    """Runs a stand-in for Codex that makes one web search, then hangs."""

    def status(self):
        return {'available': True}

    @staticmethod
    def command(workspace, auth, web_search, model=None, reasoning_effort='low'):
        event = json.dumps({'type': 'item.completed', 'item': {'type': 'web_search', 'action': {'type': 'search'}}})
        return [sys.executable, '-c', f'import sys, time; print({event!r}, flush=True); time.sleep(30)']


def test_a_timed_out_run_still_reports_its_usage(tmp_path):
    auth = tmp_path/'auth.json'; auth.write_text('{}')
    runner = SleepyRunner(tmp_path/'runtime', auth)
    with pytest.raises(CodexUnavailable, match='limit'):
        runner._execute('prompt', True, 'gpt-test', 'low', {'seconds': 1, 'budget': 10, 'hard_stop': 15})
    assert runner.last_usage['web_searches'] == 1 and runner.last_usage['duration_seconds'] >= 1


def test_an_evaluate_run_without_web_search_may_still_propose():
    method = type('M', (), {'text': 'Stand-in method.'})()
    evaluate = CodexRunner.real_prompt({}, 'evaluate', False, method)
    assert 'evaluate context.found_records, and propose only what they support' in evaluate
    assert 'propose no changes' not in evaluate
    assert 'propose no changes' in CodexRunner.real_prompt({}, 'investigate', False, method)
