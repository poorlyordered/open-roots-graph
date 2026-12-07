"""What a research run knows about one person, and the values a proposal changes.

People are keyed by their webtrees xref. The research graph names the same person
'@' + xref + '@'. The context joins two parts:
- the person's webtrees record, as the API user may see it (names, facts, citations
  and the titles of the cited Sources); and
- the research-graph claims about the person.
Research needs the webtrees record. The module answers 404 both for a person who is
not there and for one its privacy rules hide, and the two cannot be told apart, so a
404 refuses the run rather than reading the graph (which might hold a hidden, living
person).

Relatives (parents, siblings, spouses) are included only when webtrees shows them to
the API user and records their death: some relatives may be living, and a run must
never receive a living person. Records the user found and pasted back are added as
found_records, so a run can evaluate them.
"""
from app.research.graph import version_of
from app.research.store import WorkspaceError
from app.services.webtrees_client import WebtreesError

FIELDS = {'birth_date': ('BIRT', 'date'), 'birth_place': ('BIRT', 'place'),
          'death_date': ('DEAT', 'date'), 'death_place': ('DEAT', 'place')}
MAX_SOURCES = 15
MAX_RELATIVES = 12
RELATIVE_TAGS = ('BIRT', 'CHR', 'RESI', 'MARR', 'DEAT', 'BURI')


def graph_id(xref):
    return '@' + xref + '@'


def _webtrees_record(client, tree, xref):
    try:
        return client.get('trees', tree, 'individuals', xref)
    except WebtreesError as exc:
        if exc.status == 404:
            raise WorkspaceError('webtrees does not show this person to the API user: they are not in the tree, '
                                 'or its privacy rules hide them. Research needs a visible webtrees record.') from None
        raise


def _first(facts, tag):
    return next((fact for fact in facts if fact.get('tag') == tag), None)


def _webtrees_part(client, tree, record):
    titles = {}
    facts = []
    for fact in record.get('facts', []):
        citations = []
        for citation in fact.get('citations') or []:
            source = citation.get('source') or ''
            if source and source not in titles and len(titles) < MAX_SOURCES:
                try:
                    titles[source] = client.get('trees', tree, 'sources', source).get('title') or ''
                except WebtreesError:
                    titles[source] = ''
            citations.append({'source_title': titles.get(source, ''), 'page': citation.get('page') or ''})
        facts.append({key: fact.get(key) for key in ('tag', 'type', 'value', 'date', 'place')} | {'citations': citations})
    return {'names': [{'name': name.get('display') or '', 'type': name.get('type')} for name in record.get('names', [])],
            'sex': record.get('sex') or 'U', 'facts': facts}


def _graph_part(graph, xref):
    if graph is None:
        return None, None
    try:
        return graph.context(graph_id(xref))
    except WorkspaceError:
        # Not in the graph, or an ambiguous profile there: the webtrees part stands alone.
        return None, None


def _visible(client, tree, kind, xref):
    try:
        return client.get('trees', tree, kind, xref)
    except WebtreesError as exc:
        if exc.status in (403, 404):
            return None
        raise


def _relatives(client, tree, record):
    """Deceased parents, siblings and spouses, as role-tagged summaries."""
    wanted = []
    for link in record.get('child_of') or []:
        family = _visible(client, tree, 'families', link.get('family') or '') if link.get('family') else None
        if family:
            wanted += [('parent', x) for x in (family.get('husband'), family.get('wife')) if x]
            wanted += [('sibling', x) for x in family.get('children') or [] if x and x != record.get('xref')]
    for family_xref in record.get('spouse_in') or []:
        family = _visible(client, tree, 'families', family_xref)
        if family:
            wanted += [('spouse', x) for x in (family.get('husband'), family.get('wife')) if x and x != record.get('xref')]
    relatives, seen = [], set()
    for role, xref in wanted:
        if xref in seen or len(relatives) >= MAX_RELATIVES:
            continue
        seen.add(xref)
        person = _visible(client, tree, 'individuals', xref)
        facts = (person or {}).get('facts') or []
        if not person or _first(facts, 'DEAT') is None:
            continue  # Not shown, or no recorded death: possibly living, so never sent.
        names = person.get('names') or []
        relatives.append({'role': role, 'name': names[0].get('display') if names else 'Unknown', 'sex': person.get('sex') or 'U',
                          'facts': [{key: fact.get(key) for key in ('tag', 'date', 'place')}
                                    for fact in facts if fact.get('tag') in RELATIVE_TAGS]})
    return relatives


def person_context(xref, client, tree, graph, found_records=None):
    """(profile, context). The profile is for the app; the context goes to the model."""
    record = _webtrees_record(client, tree, xref)
    graph_profile, graph_context = _graph_part(graph, xref)
    webtrees = _webtrees_part(client, tree, record)
    names = webtrees['names']
    facts = record.get('facts', [])
    profile = {'xref': xref, 'person_id': graph_id(xref), 'in_webtrees': True, 'in_graph': graph_profile is not None,
               'name': names[0]['name'] if names else 'Unknown', 'webtrees_version': record.get('version'),
               'has_pending': bool(record.get('has_pending')), 'restriction': record.get('restriction'),
               'recorded_death': _first(facts, 'DEAT') is not None}
    for field, (tag, part) in FIELDS.items():
        profile[field] = (_first(facts, tag) or {}).get(part) or ''
    context = {'webtrees_record': webtrees}
    if graph_context is not None:
        context['research_graph'] = graph_context
    relatives = _relatives(client, tree, {**record, 'xref': xref})
    if relatives:
        context['relatives'] = relatives
    if found_records:
        context['found_records'] = found_records
    profile['context_version'] = version_of({'context': context, 'webtrees_version': profile['webtrees_version']})
    return profile, context
