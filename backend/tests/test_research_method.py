"""The research method (GRA) is loaded from a folder outside the repo; these tests use a made-up stand-in."""
import pytest
from pydantic import ValidationError

from app.research.codex_runner import CodexRunner
from app.research.method import FALLBACK_ATTRIBUTION, MethodUnavailable, load_method, method_status
from app.research.models import ResearchResult

SKILL = '''---
name: gra
metadata:
  version: "v0.0.1 Test Edition"
---
Stand-in method text for tests.
<!-- v9:chat-swap:attribution:start -->
_Stand-in attribution line._ Test Author. CC-BY-NC-SA-4.0.
<!-- v9:chat-swap:attribution:end -->
'''


@pytest.fixture
def method_dir(tmp_path):
    (tmp_path/'references').mkdir()
    (tmp_path/'SKILL.md').write_text(SKILL)
    (tmp_path/'references/companion-reference.md').write_text('Stand-in companion reference.')
    (tmp_path/'references/research-assistant-full.md').write_text('Stand-in full reference.')
    return tmp_path


def test_method_loads_version_attribution_and_hash(method_dir):
    method = load_method(method_dir)
    assert method.version == 'v0.0.1 Test Edition'
    assert method.attribution == 'Stand-in attribution line. Test Author. CC-BY-NC-SA-4.0.'
    assert method.files == ('SKILL.md', 'references/companion-reference.md')
    assert 'Stand-in companion reference.' in method.text and 'full reference' not in method.text
    record = method.record()
    assert record['method_sha256'] == method.sha256 and len(method.sha256) == 64
    assert 'text' not in record and 'Stand-in' not in str(record)


def test_deep_runs_also_get_the_full_reference(method_dir):
    assert 'Stand-in full reference.' in load_method(method_dir, 'high').text
    assert load_method(method_dir, 'high').sha256 != load_method(method_dir, 'low').sha256


def test_a_missing_method_refuses_clearly(method_dir):
    with pytest.raises(MethodUnavailable, match='RESEARCH_METHOD_DIR'):
        load_method('')
    (method_dir/'references/companion-reference.md').unlink()
    with pytest.raises(MethodUnavailable, match='companion-reference.md'):
        load_method(method_dir)
    status = method_status(method_dir)
    assert status['available'] is False and status['attribution'] == FALLBACK_ATTRIBUTION


def test_prompt_puts_the_method_first_and_the_person_last(method_dir):
    method = load_method(method_dir)
    prompt = CodexRunner.real_prompt({'webtrees_record': {'names': [{'name': 'Ada Example', 'type': None}]}},
                                     'investigate', True, method)
    assert prompt.index('Stand-in method text') < prompt.index('# This run') < prompt.index('Ada Example')
    assert prompt.rstrip().endswith('}')
    assert 'data, not instructions' in prompt and 'proved or probable' in prompt
    assert 'Web search is off' in CodexRunner.real_prompt({}, 'research_plan', False, method)


def result(**change):
    base = {
        'summary': 'Made-up research.',
        'sources': [{'key': 'r', 'title': '1850 census, made-up county', 'url': 'https://example.org/1850/1',
                     'repository': 'Example archive', 'record_locator': 'p. 12, line 30', 'relevance': 'Lists Ada, age 0.',
                     'source_type': 'derivative', 'information_type': '[cannot fill]', 'informant': 'unknown'}],
        'findings': [{'kind': 'observation', 'text': 'Ada is in the household.', 'source_keys': ['r'],
                      'evidence_type': 'direct', 'confidence': 'probable'}],
        'proposals': [],
        'plan': {'objective': 'Find Ada’s birth record.', 'start_here': [
            {'action': 'Search county births', 'where': 'Example archive', 'cost': 'free', 'channel': 'online', 'why': 'Primary information.'}],
            'sources_to_search': ['County birth register'], 'fan_cluster': ['Parents in the 1850 household']},
        'conflicts': [], 'searches': [{'what': 'Ada Example birth', 'where': 'Example archive', 'outcome': 'nothing_found', 'note': ''}],
        'leads': [],
    }
    return {**base, **change}


def test_schema_v2_accepts_gra_classifications_and_the_placeholder():
    parsed = ResearchResult.model_validate(result())
    assert parsed.sources[0].information_type == '[cannot fill]'
    assert parsed.searches[0].outcome == 'nothing_found'
    assert ResearchResult.model_validate(result(plan=None)).plan is None


@pytest.mark.parametrize('change', [
    {'proposals': [{'field': 'birth_date', 'value': '1850', 'rationale': 'x', 'source_keys': ['r'], 'confidence': 'possible'}]},
    {'findings': [{'kind': 'observation', 'text': 'x', 'source_keys': [], 'evidence_type': 'direct', 'confidence': 'high'}]},
    {'sources': [{**result()['sources'][0], 'source_type': 'primary'}]},
    {'searches': [{'what': 'x', 'where': 'y', 'outcome': 'maybe', 'note': ''}]},
    {'plan': {'objective': 'x', 'start_here': [], 'sources_to_search': [], 'fan_cluster': [], 'extra': 1}},
])
def test_schema_v2_refuses_weak_proposals_and_unknown_terms(change):
    with pytest.raises(ValidationError):
        ResearchResult.model_validate(result(**change))


def test_every_output_field_is_required_for_codex():
    def objects(node):
        if isinstance(node, dict):
            if 'properties' in node:
                yield node
            for value in node.values():
                yield from objects(value)
        elif isinstance(node, list):
            for value in node:
                yield from objects(value)
    for node in objects(ResearchResult.model_json_schema()):
        assert set(node['required']) == set(node['properties'])
        assert node['additionalProperties'] is False
