import json
from pathlib import Path

import pytest

from app.research.settings import ModelSettings
from app.research.store import WorkspaceError
from app.research.codex_runner import CodexRunner, CodexUnavailable


@pytest.fixture
def settings(tmp_path):
    cache=tmp_path/'models.json'
    cache.write_text(json.dumps({'fetched_at':'test','identity':{'never_return':'secret'},'models':[
        {'slug':'model-one','display_name':'One','visibility':'list','priority':1,'default_reasoning_level':'low','supported_reasoning_levels':[{'effort':'low'},{'effort':'high'}]},
        {'slug':'model-two','display_name':'Two','visibility':'list','priority':2,'default_reasoning_level':'medium','supported_reasoning_levels':[{'effort':'medium'}]},
        {'slug':'hidden','visibility':'hide','supported_reasoning_levels':[{'effort':'low'}]},
    ]}))
    return ModelSettings(tmp_path/'settings.json',cache)


def test_model_preferences_persist_and_catalog_does_not_expose_identity(settings):
    assert settings.resolve()=={'model':'model-one','reasoning_effort':'low'}
    settings.save('model-one','high')
    assert ModelSettings(settings.path,settings.cache).resolve()['reasoning_effort']=='high'
    assert 'identity' not in settings.snapshot()
    assert len(settings.snapshot()['models'])==2


def test_unsupported_model_or_effort_rejected(settings):
    with pytest.raises(WorkspaceError):settings.save('hidden','low')
    with pytest.raises(WorkspaceError):settings.save('model-two','high')
    with pytest.raises(WorkspaceError):settings.save('--dangerously-bypass-approvals-and-sandbox','low')


def test_worker_passes_exact_model_and_reasoning_without_relaxing_sandbox(tmp_path):
    args=CodexRunner.command(tmp_path,tmp_path,False,'model-one','high')
    assert args[args.index('--model')+1]=='model-one'
    assert 'model_reasoning_effort="high"' in args
    assert args[args.index('--sandbox')+1]=='read-only'
    assert 'features.shell_tool=false' in args
    assert not any('bypass' in arg for arg in args)
    with pytest.raises(CodexUnavailable):CodexRunner.command(tmp_path,tmp_path,False,'model-one','high";bad')
