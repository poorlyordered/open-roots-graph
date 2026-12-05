from functools import lru_cache
from pathlib import Path
from threading import Lock

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Request, Query

from app.research.codex_runner import CodexRunner, CodexUnavailable
from app.research.models import NoteRequest, ReviewRequest, RunRequest, SourceRequest, ModelPreferenceRequest, RealRunRequest, RealReviewRequest, SourceVerificationRequest
from app.research.store import ResearchStore, WorkspaceError
from app.research.settings import ModelSettings

router = APIRouter(prefix='/api/research', tags=['research'])
PRIVATE = Path(__file__).resolve().parents[3] / 'data' / 'research-synthetic'


_store = None
_store_lock = Lock()


def get_store():
    global _store
    with _store_lock:
        if _store is None:
            _store = ResearchStore(PRIVATE / 'workspace.sqlite3')
        return _store


@lru_cache
def get_runner():
    return CodexRunner(PRIVATE / 'runtime')


@lru_cache
def get_settings():
    return ModelSettings(PRIVATE.parent / 'research-settings.json')


def mutation_header(request: Request, x_research_workspace: str = Header(default='')):
    origin = request.headers.get('origin')
    if origin and origin not in {'http://127.0.0.1:3000', 'http://localhost:3000', 'http://127.0.0.1:8000', 'http://localhost:8000'}:
        raise HTTPException(403, 'Research changes must originate from the local app.')
    if x_research_workspace not in {'research-v1','synthetic-v1'}:
        raise HTTPException(403, 'A research workspace action header is required.')


def guarded(function, *args):
    try:
        return function(*args)
    except WorkspaceError as exc:
        raise HTTPException(409, str(exc)) from exc


def execute_run(store, runner, run):
    try:
        store.run_status(run['id'], 'running')
        result = runner.run(run['goal'], run['web_search'], model=run.get('model'), reasoning_effort=run.get('reasoning_effort', 'low'))
        store.finish_run(run['id'], result)
        if hasattr(runner, 'last_metadata'):
            store.run_metadata(run['id'], runner.last_metadata)
    except CodexUnavailable as exc:
        store.run_status(run['id'], 'failed', str(exc))
    except Exception:
        store.run_status(run['id'], 'failed', 'Research output could not be validated. No profile changes were applied.')


@router.get('/workspace')
def workspace(store=Depends(get_store), runner=Depends(get_runner)):
    return {**store.snapshot(), 'codex': runner.status()}


@router.post('/runs', status_code=202, dependencies=[Depends(mutation_header)])
def start_run(body: RunRequest, tasks: BackgroundTasks, store=Depends(get_store), runner=Depends(get_runner), settings=Depends(get_settings)):
    if not runner.status()['available']:
        raise HTTPException(503, 'Sign in to Codex with ChatGPT on Powerstation before starting research.')
    options = guarded(settings.resolve, body.model, body.reasoning_effort)
    run = guarded(store.begin_run, body.goal, body.web_search)
    store.run_metadata(run['id'], options); run.update(options)
    tasks.add_task(execute_run, store, runner, run)
    return run


@router.post('/proposals/{proposal_id}/approve', dependencies=[Depends(mutation_header)])
def approve(proposal_id: str, body: ReviewRequest, store=Depends(get_store)):
    return guarded(store.review, proposal_id, 'approve', body.expected_revision)


@router.post('/proposals/{proposal_id}/reject', dependencies=[Depends(mutation_header)])
def reject(proposal_id: str, store=Depends(get_store)):
    return guarded(store.review, proposal_id, 'reject')


@router.post('/history/{history_id}/undo', dependencies=[Depends(mutation_header)])
def undo(history_id: str, body: ReviewRequest, store=Depends(get_store)):
    return guarded(store.undo, history_id, body.expected_revision)


@router.post('/notes', status_code=201, dependencies=[Depends(mutation_header)])
def add_note(body: NoteRequest, store=Depends(get_store)):
    return store.add_note(body.text)


@router.post('/sources', status_code=201, dependencies=[Depends(mutation_header)])
def add_source(body: SourceRequest, store=Depends(get_store)):
    if body.url.startswith('synthetic:'):
        raise HTTPException(422, 'Use a public HTTPS URL for an additional source.')
    return store.add_source(body)



@router.get('/settings')
def model_settings(settings=Depends(get_settings)):
    return settings.snapshot()


@router.post('/settings', dependencies=[Depends(mutation_header)])
def save_model_settings(body: ModelPreferenceRequest, settings=Depends(get_settings)):
    return guarded(settings.save, body.model, body.reasoning_effort)


_real_store = None
_real_store_lock = Lock()


def get_real_store():
    global _real_store
    from app.dependencies import get_driver
    from app.research.graph import ResearchGraph
    from app.research.real_store import RealResearchStore
    with _real_store_lock:
        if _real_store is None:
            _real_store = RealResearchStore(PRIVATE.parent / 'research-real' / 'workspace.sqlite3', ResearchGraph(get_driver()))
        return _real_store


def execute_real_run(store, runner, run):
    try:
        store.run_status(run['id'], 'running')
        result = runner.run_real(run['context'], run['goal'], run['web_search'], model=run['model'], reasoning_effort=run['reasoning_effort'])
        store.finish_run(run['id'], result)
        if hasattr(runner, 'last_metadata'):
            store.run_metadata(run['id'], runner.last_metadata)
    except CodexUnavailable as exc:
        store.run_status(run['id'], 'failed', str(exc))
    except WorkspaceError as exc:
        store.run_status(run['id'], 'failed', str(exc))
    except Exception:
        store.run_status(run['id'], 'failed', 'Research output could not be validated. No profile changes were applied.')


@router.get('/real/surnames')
def real_surnames(store=Depends(get_real_store)):
    with store.graph.driver.session(default_access_mode='READ') as session:
        rows = session.run("""MATCH (i:Individual)
            RETURN coalesce(i.surname,'') AS surname,count(i) AS count ORDER BY toLower(surname),surname""")
        surnames = [dict(row) for row in rows]
        return {'data':surnames,'total':sum(row['count'] for row in surnames)}


@router.get('/real/families')
def real_families(store=Depends(get_real_store)):
    with store.graph.driver.session(default_access_mode='READ') as session:
        def read(tx):
            rows=tx.run("""MATCH (f:Family)
                OPTIONAL MATCH (p:Individual)-[:SPOUSE_IN]->(f)
                WITH f,p ORDER BY toLower(coalesce(p.surname,'')),toLower(coalesce(p.name,'')),p.id
                WITH f,collect(DISTINCT p{.id,.name,.surname}) AS parents
                OPTIONAL MATCH (m:Individual)-[membership:SPOUSE_IN|CHILD_OF]->(f)
                RETURN f.id AS id,parents,count(DISTINCT m) AS member_count,
                    count(DISTINCT CASE WHEN type(membership)='CHILD_OF' THEN m END) AS child_count,
                    collect(DISTINCT m.surname) AS surnames
            """)
            families=[]
            for row in rows:
                item=dict(row)
                item['label']=' + '.join(parent.get('name') or 'Unnamed parent' for parent in item['parents']) or 'Family '+item['id']
                families.append(item)
            families.sort(key=lambda item:(item['label'].casefold(),item['id']))
            ungrouped=tx.run("""MATCH (i:Individual)
                WHERE NOT EXISTS { MATCH (i)-[:SPOUSE_IN|CHILD_OF]->(:Family) }
                RETURN count(i) AS n""").single()['n']
            return {'data':families,'meta':{'total':len(families),'ungrouped_people':ungrouped}}
        return session.execute_read(read)


@router.get('/real/people')
def real_people(search: str = Query(default='',max_length=200), surname: str | None = Query(default=None,max_length=200),
                family_id: str | None = Query(default=None,max_length=200), ungrouped: bool = False,
                limit: int = Query(default=100,ge=1,le=500), offset: int = Query(default=0,ge=0), store=Depends(get_real_store)):
    where = """($search='' OR toLower(coalesce(i.name,'')) CONTAINS toLower($search)
                             OR toLower(coalesce(i.surname,'')) CONTAINS toLower($search))
               AND ($surname IS NULL OR coalesce(i.surname,'')=$surname)
               AND ($family IS NULL OR EXISTS { MATCH (i)-[:SPOUSE_IN|CHILD_OF]->(:Family {id:$family}) })
               AND (NOT $ungrouped OR NOT EXISTS { MATCH (i)-[:SPOUSE_IN|CHILD_OF]->(:Family) })"""
    with store.graph.driver.session(default_access_mode='READ') as session:
        def read(tx):
            total=tx.run('MATCH (i:Individual) WHERE '+where+' RETURN count(i) AS n',search=search,surname=surname,family=family_id,ungrouped=ungrouped).single()['n']
            rows=tx.run('MATCH (i:Individual) WHERE '+where+"""
                RETURN i.id AS id,i.name AS name,i.birth_year AS birth_year,i.death_year AS death_year,
                       i.death_date_raw IS NOT NULL AS recorded_death
                ORDER BY toLower(coalesce(i.surname,'')),toLower(coalesce(i.name,'')),i.birth_year,i.id
                SKIP $offset LIMIT $limit""",search=search,surname=surname,family=family_id,ungrouped=ungrouped,offset=offset,limit=limit)
            return {'data':[dict(row) for row in rows],'meta':{'total':total,'limit':limit,'offset':offset}}
        return session.execute_read(read)


@router.get('/real/people/{person_id}/workspace')
def real_workspace(person_id: str, store=Depends(get_real_store), runner=Depends(get_runner)):
    return {**guarded(store.snapshot_for,person_id),'codex':runner.status()}


@router.get('/real/people/{person_id}/preview')
def real_preview(person_id: str,store=Depends(get_real_store)):
    profile,context=guarded(store.graph.context,person_id)
    from app.research.graph import version_of
    return {'person':profile,'context':context,'context_version':version_of(context)}


@router.post('/real/people/{person_id}/runs', status_code=202, dependencies=[Depends(mutation_header)])
def real_run(person_id: str, body: 'RealRunRequest', tasks: BackgroundTasks,
             store=Depends(get_real_store), runner=Depends(get_runner), settings=Depends(get_settings)):
    if not runner.status()['available']:
        raise HTTPException(503,'Sign in to Codex with ChatGPT on Powerstation before starting research.')
    options=guarded(settings.resolve,body.model,body.reasoning_effort)
    run=guarded(store.begin_real_run,person_id,body.goal,body.web_search,body.expected_version,options,body.expected_context_version)
    tasks.add_task(execute_real_run,store,runner,run)
    return {k:v for k,v in run.items() if k not in ('context','base_profile')}


@router.post('/real/people/{person_id}/sources/{source_id}/verify',dependencies=[Depends(mutation_header)])
def verify_real_source(person_id: str,source_id: str,body: 'SourceVerificationRequest',store=Depends(get_real_store)):
    return guarded(store.verify_source,person_id,source_id,body.note,body.record_locator)


@router.post('/real/people/{person_id}/proposals/{proposal_id}/approve',dependencies=[Depends(mutation_header)])
def approve_real(person_id: str,proposal_id: str,body: 'RealReviewRequest',store=Depends(get_real_store)):
    return guarded(store.review_real,person_id,proposal_id,'approve',body.expected_version)


@router.post('/real/people/{person_id}/proposals/{proposal_id}/reject',dependencies=[Depends(mutation_header)])
def reject_real(person_id: str,proposal_id: str,store=Depends(get_real_store)):
    return guarded(store.review_real,person_id,proposal_id,'reject')


@router.post('/real/people/{person_id}/history/{change_id}/undo',dependencies=[Depends(mutation_header)])
def undo_real(person_id: str,change_id: str,body: 'RealReviewRequest',store=Depends(get_real_store)):
    return guarded(store.graph.undo,person_id,change_id,body.expected_version)


@router.post('/real/people/{person_id}/notes',status_code=201,dependencies=[Depends(mutation_header)])
def real_note(person_id: str,body: NoteRequest,store=Depends(get_real_store)):
    return guarded(store.add_person_note,person_id,body.text)


@router.post('/real/people/{person_id}/sources',status_code=201,dependencies=[Depends(mutation_header)])
def real_source(person_id: str,body: SourceRequest,store=Depends(get_real_store)):
    if body.url.startswith('synthetic:'):raise HTTPException(422,'Use a public HTTPS record URL.')
    return guarded(store.add_person_source,person_id,body)
