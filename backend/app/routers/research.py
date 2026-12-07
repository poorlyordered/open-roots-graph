from functools import lru_cache
from pathlib import Path
from threading import Lock

from fastapi import APIRouter, BackgroundTasks, Depends, Header, HTTPException, Query, Request
from fastapi import Path as PathParam

from app.config import settings as app_settings
from app.research import limits as run_limits
from app.research.codex_runner import CodexRunner, CodexUnavailable
from app.research.method import load_method, method_status
from app.research.models import (
    ApproveRequest,
    LeadResult,
    LeadStatusRequest,
    LimitsRequest,
    ModelPreferenceRequest,
    NoteRequest,
    RejectRequest,
    RevertRequest,
    RunRequest,
    SourceRequest,
    SourceVerificationRequest,
)
from app.research.settings import ModelSettings
from app.research.store import WorkspaceError
from app.services.webtrees_client import WebtreesError

router = APIRouter(prefix='/api/research', tags=['research'])
DATA = Path(__file__).resolve().parents[3] / 'data'


@lru_cache
def get_runner():
    return CodexRunner(DATA / 'research-runtime')


@lru_cache
def get_settings():
    return ModelSettings(DATA / 'research-settings.json')


def mutation_header(request: Request, x_research_workspace: str = Header(default='')):
    origin = request.headers.get('origin')
    if origin and origin not in {'http://127.0.0.1:3000', 'http://localhost:3000', 'http://127.0.0.1:8000', 'http://localhost:8000'}:
        raise HTTPException(403, 'Research changes must originate from the local app.')
    if x_research_workspace != 'research-v1':
        raise HTTPException(403, 'A research workspace action header is required.')


def guarded(function, *args):
    try:
        return function(*args)
    except WorkspaceError as exc:
        raise HTTPException(409, str(exc)) from exc
    except WebtreesError as exc:
        raise HTTPException(exc.status, exc.message) from exc


@router.get('/settings')
def model_settings(settings=Depends(get_settings)):
    return settings.snapshot()


@router.post('/settings', dependencies=[Depends(mutation_header)])
def save_model_settings(body: ModelPreferenceRequest, settings=Depends(get_settings)):
    return guarded(settings.save, body.model, body.reasoning_effort)


@router.post('/settings/limits', dependencies=[Depends(mutation_header)])
def save_limits(body: LimitsRequest, settings=Depends(get_settings)):
    """Override run limits (time and searches per effort, runs per day), within fixed ranges."""
    return guarded(settings.save_limits, body.limits)


_real_store = None
_real_store_lock = Lock()
XREF = PathParam(pattern=r'^[A-Za-z0-9:_.-]{1,20}$')


def get_real_store():
    global _real_store
    from app.dependencies import get_driver
    from app.research.graph import ResearchGraph
    from app.research.real_store import RealResearchStore
    from app.routers.webtrees import get_client
    with _real_store_lock:
        if _real_store is None:
            _real_store = RealResearchStore(DATA / 'research-real' / 'workspace.sqlite3', ResearchGraph(get_driver()),
                                            get_client(), app_settings.webtrees_tree)
        return _real_store


def get_method_dir():
    return app_settings.research_method_dir


def forget_snapshot(tree):
    # A pending change alters the person's has_pending flag in the tree snapshot.
    from app.routers.webtrees import snapshot_cache
    snapshot_cache.forget(tree)


def execute_real_run(store, runner, run, method, limits=None):
    try:
        store.run_status(run['id'], 'running')
        result = runner.run_real(run['context'], run['goal'], run['web_search'], method,
                                 model=run['model'], reasoning_effort=run['reasoning_effort'], limits=limits)
        store.finish_run(run['id'], result)
        if hasattr(runner, 'last_metadata'):
            store.run_metadata(run['id'], runner.last_metadata)
    except CodexUnavailable as exc:
        store.run_status(run['id'], 'failed', str(exc))
    except WorkspaceError as exc:
        store.run_status(run['id'], 'failed', str(exc))
    except Exception:
        store.run_status(run['id'], 'failed', 'Research output could not be validated. Nothing was sent to webtrees.')
    finally:
        # A stopped or failed run still used time and searches.
        usage = getattr(runner, 'last_usage', None)
        if usage:
            store.run_metadata(run['id'], {'usage': usage})


@router.get('/method')
def research_method(method_dir=Depends(get_method_dir)):
    """Whether runs can start, and the line that credits GRA wherever results appear."""
    return method_status(method_dir)


@router.get('/proposals')
def all_proposals(status: str | None = Query(default='pending', max_length=40), store=Depends(get_real_store)):
    """Proposals across people, for Review. status=all lists every one."""
    return {'data': store.proposals(None if status == 'all' else status)}


@router.get('/leads')
def all_leads(status: str | None = Query(default='active', max_length=40), store=Depends(get_real_store)):
    """Leads across people, high priority first. status: active (open or in progress), all, or one state."""
    return {'data': store.leads(None if status == 'all' else status)}


@router.get('/usage')
def usage(store=Depends(get_real_store), settings=Depends(get_settings)):
    """Today's runs and web searches, against the limits."""
    return {**store.usage_today(), 'limits': settings.limits()}


@router.get('/people/{xref}/workspace')
def workspace(xref: str = XREF, store=Depends(get_real_store), runner=Depends(get_runner), method_dir=Depends(get_method_dir)):
    return {**guarded(store.snapshot_for, xref), 'codex': runner.status(), 'method': method_status(method_dir)}


@router.get('/people/{xref}/preview')
def preview(xref: str = XREF, store=Depends(get_real_store)):
    """Exactly what a run would send to Codex about this person."""
    profile, context = guarded(store.context, xref)
    return {'person': profile, 'context': context, 'context_version': profile['context_version']}


@router.post('/people/{xref}/runs', status_code=202, dependencies=[Depends(mutation_header)])
def start_run(body: RunRequest, tasks: BackgroundTasks, xref: str = XREF, store=Depends(get_real_store),
              runner=Depends(get_runner), settings=Depends(get_settings), method_dir=Depends(get_method_dir)):
    if not runner.status()['available']:
        raise HTTPException(503, 'Sign in to Codex with ChatGPT on the API host before starting research.')
    options = guarded(settings.resolve, body.model, body.reasoning_effort)
    method = guarded(load_method, method_dir, options['reasoning_effort'])
    limits = settings.limits()
    seconds, budget, hard_stop = run_limits.for_effort(limits, options['reasoning_effort'])
    run = guarded(store.begin_real_run, xref, body.goal, body.web_search, body.expected_context_version,
                  {**options, 'limits': {'seconds': seconds, 'budget': budget, 'hard_stop': hard_stop}},
                  method, body.confirmed_deceased, limits['runs_per_day'])
    tasks.add_task(execute_real_run, store, runner, run, method, run['limits'])
    return {k: v for k, v in run.items() if k not in ('context', 'base_profile')}


@router.post('/people/{xref}/sources/{source_id}/verify', dependencies=[Depends(mutation_header)])
def verify_source(body: SourceVerificationRequest, source_id: str, xref: str = XREF, store=Depends(get_real_store)):
    return guarded(store.verify_source, xref, source_id, body.note, body.record_locator)


@router.post('/people/{xref}/proposals/{proposal_id}/approve', dependencies=[Depends(mutation_header)])
def approve(body: ApproveRequest, proposal_id: str, xref: str = XREF, store=Depends(get_real_store)):
    """Send a proposal to webtrees, cited to a Source. dry_run (the default) only previews it."""
    result = guarded(store.approve, xref, proposal_id, body)
    if not body.dry_run:
        forget_snapshot(store.tree)
    return result


@router.post('/people/{xref}/proposals/{proposal_id}/reject', dependencies=[Depends(mutation_header)])
def reject(proposal_id: str, body: RejectRequest | None = None, xref: str = XREF, store=Depends(get_real_store)):
    return guarded(store.reject, xref, proposal_id, body.reason if body else '')


@router.post('/people/{xref}/proposals/{proposal_id}/withdraw', dependencies=[Depends(mutation_header)])
def withdraw(proposal_id: str, xref: str = XREF, store=Depends(get_real_store)):
    """Take back a change still pending in webtrees."""
    result = guarded(store.withdraw, xref, proposal_id)
    forget_snapshot(store.tree)
    return result


@router.post('/people/{xref}/proposals/{proposal_id}/revert', dependencies=[Depends(mutation_header)])
def revert(body: RevertRequest, proposal_id: str, xref: str = XREF, store=Depends(get_real_store)):
    """Undo an accepted change, as a new pending change in webtrees."""
    result = guarded(store.revert, xref, proposal_id, body.dry_run)
    if not body.dry_run:
        forget_snapshot(store.tree)
    return result


@router.post('/people/{xref}/leads/{lead_id}/status', dependencies=[Depends(mutation_header)])
def lead_status(body: LeadStatusRequest, lead_id: str, xref: str = XREF, store=Depends(get_real_store)):
    return guarded(store.set_lead_status, xref, lead_id, body.status)


@router.get('/people/{xref}/leads/{lead_id}/brief')
def lead_brief(lead_id: str, xref: str = XREF, store=Depends(get_real_store)):
    """The task text to paste into Codex (desktop or CLI) for this lead."""
    return guarded(store.brief, xref, lead_id)


@router.post('/people/{xref}/leads/{lead_id}/result', dependencies=[Depends(mutation_header)])
def lead_result(body: LeadResult, lead_id: str, xref: str = XREF, store=Depends(get_real_store)):
    """What the user found. A found record joins the source register, unchecked."""
    return guarded(store.lead_result, xref, lead_id, body)


@router.post('/people/{xref}/notes', status_code=201, dependencies=[Depends(mutation_header)])
def add_note(body: NoteRequest, xref: str = XREF, store=Depends(get_real_store)):
    return guarded(store.add_person_note, xref, body.text)


@router.post('/people/{xref}/sources', status_code=201, dependencies=[Depends(mutation_header)])
def add_source(body: SourceRequest, xref: str = XREF, store=Depends(get_real_store)):
    return guarded(store.add_person_source, xref, body)
