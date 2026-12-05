"""Local model catalog and preferences. Never load or return authentication metadata."""
import json
import re
import threading
from pathlib import Path

from app.research.store import WorkspaceError

EFFORTS = {'none', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra'}


class ModelSettings:
    def __init__(self, path, cache=None):
        self.path = Path(path)
        self.cache = cache or Path.home()/'.codex/models_cache.json'
        self.lock = threading.Lock()

    def catalog(self):
        try:
            payload = json.loads(self.cache.read_text())
        except (OSError, ValueError):
            payload = {}
        if not isinstance(payload, dict):payload = {}
        models = []
        for model in sorted(payload.get('models', []), key=lambda item: item.get('priority', 999)):
            slug = model.get('slug', '')
            if model.get('visibility') != 'list' or not re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9._-]{0,80}', slug):
                continue
            efforts = [{'value': entry['effort'], 'description': entry.get('description', '')}
                       for entry in model.get('supported_reasoning_levels', []) if entry.get('effort') in EFFORTS]
            if efforts:
                default = model.get('default_reasoning_level', efforts[0]['value'])
                models.append({'id': slug, 'name': model.get('display_name', slug), 'efforts': efforts, 'default_effort': default})
        # Fail clearly for unknown named models; an uncached installation can still use CLI defaults.
        if not models:
            models = [{'id': 'default', 'name': 'Codex CLI default', 'efforts': [{'value':'low','description':'Low reasoning effort'}], 'default_effort':'low'}]
        return {'models': models, 'catalog_cached_at': payload.get('fetched_at'), 'default_model': models[0]['id']}

    def resolve(self, model=None, effort=None):
        catalog = self.catalog(); saved = {}
        try:
            saved = json.loads(self.path.read_text())
        except (OSError, ValueError):
            pass
        if not isinstance(saved, dict):saved = {}
        selected = model or saved.get('model') or catalog['default_model']
        entry = next((m for m in catalog['models'] if m['id'] == selected), None)
        if entry is None:
            if model:
                raise WorkspaceError('This model is not in the local Codex catalog. Refresh the page to choose an available model.')
            entry = catalog['models'][0]; selected = entry['id']
        level = effort or (saved.get('reasoning_effort') if selected == saved.get('model') else None) or entry['default_effort']
        supported = [e['value'] for e in entry['efforts']]
        if level not in supported:
            if effort:
                raise WorkspaceError('This reasoning effort is not supported by the selected model.')
            level = entry['default_effort']
        return {'model': selected, 'reasoning_effort': level}

    def snapshot(self):
        return {**self.catalog(), 'preferences': self.resolve()}

    def save(self, model, effort):
        selected = self.resolve(model, effort)
        with self.lock:
            self.path.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
            temporary = self.path.with_suffix('.tmp')
            temporary.write_text(json.dumps(selected)); temporary.chmod(0o600)
            temporary.replace(self.path)
        return selected
