"""The task text for a browsing agent (Codex desktop or CLI) that follows up one lead.

The user pastes it into a new task on their own machine, where their record-site
sign-ins work. The agent answers with a JSON block that the user pastes back into
the app (models.LeadResult). Only what identifies the person goes in: their names,
sex and life events from the webtrees record. Nothing about living relatives.
"""
import json

IDENTIFYING_TAGS = ('BIRT', 'CHR', 'RESI', 'MARR', 'DEAT', 'BURI')
LABELS = {'BIRT': 'Birth', 'CHR': 'Christening', 'RESI': 'Residence', 'MARR': 'Marriage', 'DEAT': 'Death', 'BURI': 'Burial'}
ACCESS = {'free': 'free online', 'sign_in': 'free, but needs a sign-in', 'paywall': 'subscription site',
          'written_request': 'by written request', 'in_person': 'in person'}

TEMPLATE = {
    'outcome': 'found | nothing_found | not_accessible',
    'record': {
        'title': 'what the record is, e.g. "1920 U.S. census, Elliott County, Kentucky, population schedule"',
        'url': 'https:// link to the record page or image, or ""',
        'repository': 'who holds or publishes it, e.g. "Internet Archive (NARA microfilm T625, roll 567)"',
        'record_locator': 'exactly where in it, e.g. "ED 78, sheet 5A, dwelling 75, lines 22-31"',
        'transcription': 'the entry word for word, keeping spellings; [illegible] where unreadable',
        'source_type': 'original | derivative | authored | [cannot fill]',
        'information_type': 'primary | secondary | indeterminate | [cannot fill]',
        'informant': 'who gave the information, or "unknown"',
        'identity_match': 'why this entry is (or may be) this person: which details agree, which do not',
    },
    'searches': [{'what': 'search terms', 'where': 'site and collection', 'outcome': 'found | nothing_found | not_accessible'}],
    'notes': 'anything else worth knowing, e.g. other candidates seen',
}


def _person_lines(record, profile):
    names = [name['name'] for name in record.get('names', []) if name.get('name')]
    lines = [f'- Name: {names[0] if names else profile["name"]}']
    if len(names) > 1:
        lines.append('- Also recorded as: ' + '; '.join(names[1:]))
    lines.append(f'- Sex: {record.get("sex") or "U"}')
    for fact in record.get('facts', []):
        if fact.get('tag') in IDENTIFYING_TAGS and (fact.get('date') or fact.get('place')):
            parts = [part for part in (fact.get('date'), fact.get('place')) if part]
            lines.append(f'- {LABELS[fact["tag"]]}: ' + ', '.join(parts))
    return lines


def lead_brief(lead, record, profile):
    lines = [
        '# Family history research task',
        '',
        'Find one record for a family-history project and report what it says. Use your browser.',
        'If a site needs a sign-in, use the one already open in the browser; never create accounts, pay or get past a paywall.',
        '',
        '## The record to find',
        f'- Looking for: {lead["title"]} ({lead["record_type"]})',
        f'- About: {lead["subject"]}',
        f'- Where: {lead["where"]}',
    ]
    if lead.get('url'):
        lines.append(f'- Start at: {lead["url"]}')
    if lead.get('search_terms'):
        lines.append(f'- Search terms: {lead["search_terms"]}')
    if lead.get('locator_hint'):
        lines.append(f'- Expected location: {lead["locator_hint"]}')
    lines += [
        f'- Access: {ACCESS.get(lead.get("access"), lead.get("access", ""))}',
        f'- Why it matters: {lead["proves"]}',
        '',
        '## The person (deceased)',
        *_person_lines(record, profile),
        '',
        '## Rules',
        '- Never guess or fill gaps. Transcribe exactly what the record says, spellings included.',
        '- Do not treat a matching name as proof. Say which details agree and which do not.',
        ('- Original means the first record of the event (a register entry, a census sheet, a certificate); '
         'derivative means a copy, index or abstract; authored means someone\'s compiled work (a family tree, a memorial page).'),
        '- Primary information comes from someone who witnessed the event; secondary from someone who did not.',
        '- Record every search, including those that found nothing.',
        '- Look up only this record and what you need to identify it. Do not research living people.',
        '',
        '## Report',
        'End your answer with one JSON block in exactly this shape (leave "record" null unless the outcome is found):',
        '',
        '```json',
        json.dumps(TEMPLATE, indent=2, ensure_ascii=False),
        '```',
    ]
    return '\n'.join(lines)
