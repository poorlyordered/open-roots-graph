"""Integration tests opt in to a dedicated, disposable fixture database only."""
import json
import os
from pathlib import Path

import pytest
from neo4j import GraphDatabase

from app.research.graph import ResearchGraph, date_properties
from app.research.models import ResearchResult, RealRunRequest
from app.research.real_store import RealResearchStore
from app.research.store import WorkspaceError
from app.research.codex_runner import CodexRunner


@pytest.fixture
def graph():
    config_path=os.getenv('OPEN_ROOTS_RESEARCH_TEST_CONFIG')
    if not config_path:pytest.skip('Dedicated disposable Neo4j integration database not configured.')
    cfg=json.loads(Path(config_path).read_text())
    assert cfg['uri']=='bolt://127.0.0.1:17687','Refusing to reset any other Neo4j address.'
    driver=GraphDatabase.driver(cfg['uri'],auth=('neo4j',cfg['password']))
    driver.verify_connectivity()
    with driver.session() as session:
        # The port assertion above and a separate ephemeral container isolate these synthetic tests.
        assert cfg.get('test_marker'), 'The disposable test database marker is required.'
        assert session.run('MATCH (m:ResearchTestDatabase {id:$id}) RETURN count(m) AS n', id=cfg['test_marker']).single()['n']==1, 'Refusing to reset a database without the exact test marker.'
        session.run('MATCH (n) WHERE NOT n:ResearchTestDatabase DETACH DELETE n').consume()
        session.run("CREATE (:Individual {id:'test-person',name:'Fictional Ancestor',birth_date_raw:'1900',birth_date_iso:'1900',birth_year:1900,death_date_raw:'1980',death_year:1980})").consume()
    yield ResearchGraph(driver)
    driver.close()


@pytest.fixture
def store(tmp_path,graph):return RealResearchStore(tmp_path/'real.sqlite3',graph)


def output(field='birth_date',value='1900-01-01'):
    return ResearchResult.model_validate({'summary':'Synthetic documentary research.',
        'sources':[{'key':'record','title':'Synthetic test record','url':'https://example.org/records/1','repository':'Test archive','record_locator':'Page 1, entry 1','relevance':'Synthetic test evidence.'}],
        'findings':[{'kind':'observation','text':'Fictional test finding.','source_keys':['record']}],
        'proposals':[{'field':field,'value':value,'source_keys':['record'],'confidence':'medium','rationale':'Synthetic test record supports this change.'}]})


def complete(store,field='birth_date',value='1900-01-01'):
    p=store.graph.profile('test-person')
    run=store.begin_real_run('test-person','investigate',True,p['version'],{'model':'test-model','reasoning_effort':'high'})
    store.run_status(run['id'],'running');store.finish_run(run['id'],output(field,value))
    return store.snapshot_for('test-person')


def checked(store,snapshot):
    source=snapshot['sources'][0]
    store.verify_source('test-person',source['id'],'I checked this synthetic original record and identity match.','Page 1, entry 1')


def test_real_drafts_cannot_write_until_source_check_and_approval(store):
    snap=complete(store);proposal=snap['proposals'][0]
    assert snap['person']['birth_date']=='1900'
    assert not snap['history']
    with pytest.raises(WorkspaceError,match='Check every'):
        store.review_real('test-person',proposal['id'],'approve',snap['person']['version'])
    checked(store,snap)
    store.review_real('test-person',proposal['id'],'approve',snap['person']['version'])
    applied=store.snapshot_for('test-person')
    assert applied['person']['birth_date']=='1900-01-01'
    assert applied['person']['revision']==1
    with store.graph.driver.session() as session:
        row=session.run("MATCH (i:Individual {id:'test-person'}) RETURN i.birth_date_iso AS iso,i.birth_year AS year").single()
        assert row['iso']=='1900-01-01' and row['year']==1900
        assert session.run('MATCH (c:Claim {extracted_by:"codex_reviewed"})-[:EXTRACTED_FROM]->(:Record)-[:FROM_SOURCE]->(:Source) RETURN count(c) AS n').single()['n']==1
    store.graph.undo('test-person',proposal['id'],applied['person']['version'])
    restored=store.snapshot_for('test-person')
    assert restored['person']['birth_date']=='1900' and restored['history'][0]['status']=='undone'
    with store.graph.driver.session() as session:
        assert session.run('MATCH (c:Claim {extracted_by:"codex_reviewed"}) RETURN c.status AS status').single()['status']=='rejected'


def test_real_rejection_never_writes_graph(store):
    snap=complete(store);store.review_real('test-person',snap['proposals'][0]['id'],'reject')
    assert store.graph.profile('test-person')['version']==snap['person']['version']
    assert not store.graph.history('test-person')


def test_external_profile_change_invalidates_approval_even_without_revision_bump(store):
    snap=complete(store);checked(store,snap)
    with store.graph.driver.session() as session:
        session.run("MATCH (i:Individual {id:'test-person'}) SET i.birth_year=1901").consume()
    with pytest.raises(WorkspaceError,match='stale'):
        store.review_real('test-person',snap['proposals'][0]['id'],'approve',snap['person']['version'])
    assert not store.graph.history('test-person')


def test_place_edit_and_undo_restore_relationship_properties(store):
    with store.graph.driver.session() as session:
        session.run("MATCH (i:Individual {id:'test-person'}) CREATE (i)-[:BORN_IN {legacy:'preserve'}]->(:Place {normalized:'Old Place'})").consume()
    snap=complete(store,'birth_place','Example County, USA');checked(store,snap)
    proposal=snap['proposals'][0]
    store.review_real('test-person',proposal['id'],'approve',snap['person']['version'])
    applied=store.graph.profile('test-person');assert applied['birth_place']=='Example County, USA'
    store.graph.undo('test-person',proposal['id'],applied['version'])
    assert store.graph.profile('test-person')['birth_place']=='Old Place'
    with store.graph.driver.session() as session:
        assert session.run("MATCH (:Individual {id:'test-person'})-[r:BORN_IN]->() RETURN r.legacy AS legacy").single()['legacy']=='preserve'


def test_graph_apply_is_idempotent_after_missing_local_acknowledgement(store):
    snap=complete(store);checked(store,snap)
    proposal=snap['proposals'][0];source=store.snapshot_for('test-person')['sources'][0]
    assert store.graph.apply(proposal,snap['person']['version'],[source])=='applied'
    # SQLite is deliberately still pending, simulating a process failure after graph commit.
    assert store.graph.apply(proposal,snap['person']['version'],[source])=='applied'
    assert len(store.graph.history('test-person'))==1
    assert store.snapshot_for('test-person')['proposals'][0]['status']=='applied'


def test_preview_contains_selected_facts_only_and_detects_staleness(store):
    profile,context=store.graph.context('test-person')
    assert set(context['person'])=={'name','birth_date','birth_place','death_date','death_place'}
    assert 'id' not in context['person']
    prompt=CodexRunner.real_prompt(context,'investigate',True)
    assert 'Fictional Ancestor' in prompt and 'No commands' in prompt
    with pytest.raises(WorkspaceError,match='changed'):
        store.begin_real_run('test-person','investigate',True,'0'*64,{'model':'test-model','reasoning_effort':'low'})


def test_real_notes_and_sources_are_scoped_to_selected_person(store):
    store.add_person_note('test-person','Local note stays out of the model prompt.')
    with store.graph.driver.session() as session:
        session.run("CREATE (:Individual {id:'second-person',name:'Second Fictional Person'})").consume()
    assert not store.snapshot_for('second-person')['notes']
    assert 'Local note' not in str(store.graph.context('test-person'))


@pytest.mark.parametrize('value',['1900-02-31','1900-13','1 XXX 1900','9999','31 FEB 1900'])
def test_invalid_dates_rejected(value):
    with pytest.raises((ValueError,WorkspaceError)):date_properties(value)


def test_real_run_requires_deceased_and_sharing_confirmation():
    from pydantic import ValidationError
    with pytest.raises(ValidationError):RealRunRequest(goal='investigate',expected_version='0'*64)


def test_real_http_preview_confirmation_source_review_and_undo(store):
    from fastapi import FastAPI
    from fastapi.testclient import TestClient
    from app.routers.research import router, get_real_store, get_runner
    class Runner:
        def status(self):return {'available':True}
        def run_real(self,context,goal,web,**kwargs):
            assert context['person']['name']=='Fictional Ancestor'
            assert kwargs['model'] and kwargs['reasoning_effort']
            return output()
    app=FastAPI();app.include_router(router)
    app.dependency_overrides[get_real_store]=lambda:store
    app.dependency_overrides[get_runner]=lambda:Runner()
    headers={'X-Research-Workspace':'synthetic-v1'};base='/api/research/real/people/test-person'
    with TestClient(app) as client:
        preview=client.get(base+'/preview').json()
        body={'goal':'investigate','web_search':True,'confirmed_deceased':True,'confirmed_sharing':True,
              'expected_version':preview['person']['version'],'expected_context_version':preview['context_version']}
        assert client.post(base+'/runs',headers=headers,json={**body,'confirmed_deceased':False}).status_code==422
        assert client.post(base+'/runs',headers=headers,json={**body,'confirmed_sharing':False}).status_code==422
        assert client.post(base+'/runs',headers=headers,json=body).status_code==202
        snapshot=client.get(base+'/workspace').json();proposal=snapshot['proposals'][0];source=snapshot['sources'][0]
        approval={'confirmed':True,'expected_version':snapshot['person']['version']}
        assert client.post(base+'/proposals/'+proposal['id']+'/approve',headers=headers,json=approval).status_code==409
        assert client.post(base+'/sources/'+source['id']+'/verify',headers=headers,json={'confirmed':True,'note':'Checked fictional record identity.','record_locator':'Page 1, entry 1'}).status_code==200
        assert client.post(base+'/proposals/'+proposal['id']+'/approve',headers=headers,json=approval).status_code==200
        current=client.get(base+'/workspace').json();assert current['person']['birth_date']=='1900-01-01'
        assert client.post(base+'/history/'+proposal['id']+'/undo',headers=headers,json={'confirmed':True,'expected_version':current['person']['version']}).status_code==200
        assert client.get(base+'/workspace').json()['person']['birth_date']=='1900'


def test_changed_claim_context_invalidates_sharing_preview(store):
    from app.research.graph import version_of
    profile,context=store.graph.context('test-person')
    with store.graph.driver.session() as session:
        session.run("MATCH (i:Individual {id:'test-person'}) CREATE (:Claim {claim_type:'birth_date',value:'1901',status:'accepted'})-[:ABOUT]->(i)").consume()
    assert store.graph.profile('test-person')['version']==profile['version']
    with pytest.raises(WorkspaceError,match='shared context changed'):
        store.begin_real_run('test-person','investigate',True,profile['version'],{'model':'test-model','reasoning_effort':'low'},version_of(context))
