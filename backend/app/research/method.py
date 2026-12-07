"""The research method: GRA, the Genealogical Research Assistant by Steve Little.

GRA is CC-BY-NC-SA-4.0, so it is never copied into this repository. The API host
keeps the GRA folder (SKILL.md and references/) at RESEARCH_METHOD_DIR, and each run
reads it there. Codex runs with its shell tool off, so it cannot open files: the
method text goes into the prompt.
"""
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path

from app.research.store import WorkspaceError

CORE_FILES = ('SKILL.md', 'references/companion-reference.md')
# The full reference is long (about 85 KB): only deeper runs get it.
FULL_FILE = 'references/research-assistant-full.md'
DEEP_EFFORTS = {'high', 'xhigh', 'max', 'ultra'}
MAX_CHARACTERS = 300_000
FALLBACK_ATTRIBUTION = 'GRA (Genealogical Research Assistant) by Steve Little. CC-BY-NC-SA-4.0.'


class MethodUnavailable(WorkspaceError):
    pass


@dataclass(frozen=True)
class Method:
    version: str
    sha256: str
    files: tuple[str, ...]
    text: str
    attribution: str

    def record(self):
        """What a run stores about the method it used: never the text itself."""
        return {'method': 'GRA', 'method_version': self.version, 'method_sha256': self.sha256,
                'method_files': list(self.files)}


def _version(skill):
    match = re.search(r'^\s+version:\s*"?([^"\n]+?)"?\s*$', skill, re.MULTILINE)
    return match[1].strip() if match else 'unknown'


def _attribution(skill):
    match = re.search(r'<!--[^>]*attribution:start\s*-->(.*?)<!--[^>]*attribution:end\s*-->', skill, re.DOTALL)
    if not match:
        return FALLBACK_ATTRIBUTION
    text = ' '.join(match[1].replace('_', '').split())
    return text[:400] or FALLBACK_ATTRIBUTION


def load_method(directory, reasoning_effort='low'):
    if not directory:
        raise MethodUnavailable('No research method is set up. Set RESEARCH_METHOD_DIR to the GRA folder on the API host.')
    root = Path(directory)
    names = CORE_FILES + ((FULL_FILE,) if reasoning_effort in DEEP_EFFORTS else ())
    parts = []
    for name in names:
        try:
            parts.append((name, (root/name).read_text(encoding='utf-8')))
        except (OSError, UnicodeDecodeError):
            raise MethodUnavailable(f'The research method file {name} is missing or unreadable in RESEARCH_METHOD_DIR.') from None
    text = '\n\n'.join(f'===== GRA file: {name} =====\n{body.strip()}' for name, body in parts)
    if len(text) > MAX_CHARACTERS:
        raise MethodUnavailable('The research method files are larger than expected. Check RESEARCH_METHOD_DIR.')
    skill = parts[0][1]
    return Method(version=_version(skill), sha256=hashlib.sha256(text.encode()).hexdigest(), files=names,
                  text=text, attribution=_attribution(skill))


def method_status(directory):
    """For the research pages: whether runs can start, and the line to credit GRA."""
    try:
        method = load_method(directory)
    except MethodUnavailable as exc:
        return {'available': False, 'error': str(exc), 'attribution': FALLBACK_ATTRIBUTION}
    return {'available': True, 'name': 'GRA', 'version': method.version, 'attribution': method.attribution}
