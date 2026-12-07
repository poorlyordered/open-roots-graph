"""Read-only views of the research graph for research runs. Model-generated queries are never executed.

Decided facts live in webtrees: research writes go there as pending changes, never here."""
import hashlib
import json
import re
from datetime import date

from app.research.store import WorkspaceError
from scripts.import_tree import normalize_date


def version_of(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()


def date_properties(raw):
    raw = raw.strip()
    iso = re.fullmatch(r'(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?', raw)
    if iso:
        year, month, day = int(iso[1]), int(iso[2] or 1), int(iso[3] or 1)
        date(year, month, day)
        parsed = {'iso': raw, 'year': year}
    else:
        parsed = normalize_date(raw)
        if not parsed or not parsed.get('iso'):
            raise WorkspaceError('The proposed date could not be normalized. Check the source and date format.')
        year = parsed['year']
        date(year, parsed.get('month') or 1, parsed.get('day') or 1)
    if not 1 <= parsed['year'] <= date.today().year:
        raise WorkspaceError('The proposed year is outside the supported historical range.')
    return {'raw': raw, 'iso': parsed['iso'], 'year': parsed['year']}


class ResearchGraph:
    def __init__(self, driver):
        self.driver = driver

    @staticmethod
    def profile_tx(tx, person_id):
        rows = list(tx.run('''
            MATCH (i:Individual {id: $id})
            OPTIONAL MATCH (i)-[br:BORN_IN]->(bp:Place)
            WITH i, collect(DISTINCT {place: bp.normalized, props: properties(br)}) AS births
            OPTIONAL MATCH (i)-[dr:DIED_IN]->(dp:Place)
            RETURN i{.id, .name, .birth_date_raw, .birth_date_iso, .birth_year,
                     .death_date_raw, .death_date_iso, .death_year, .research_revision} AS person,
                   births, collect(DISTINCT {place: dp.normalized, props: properties(dr)}) AS deaths
        ''', id=person_id))
        if len(rows) != 1:
            raise WorkspaceError('The selected person was not found or has a duplicate ID.')
        row = rows[0]; props = dict(row['person'])
        births = [dict(x) for x in row['births'] if x['place'] is not None]
        deaths = [dict(x) for x in row['deaths'] if x['place'] is not None]
        if len(births) > 1 or len(deaths) > 1:
            raise WorkspaceError('This profile has multiple birth or death places. Resolve that ambiguity in the evidence first.')
        core = {'props': props, 'births': births, 'deaths': deaths}
        profile = {'id': person_id, 'name': props.get('name') or 'Unknown',
                   'birth_date': props.get('birth_date_raw') or '', 'death_date': props.get('death_date_raw') or '',
                   'birth_place': births[0]['place'] if births else '', 'death_place': deaths[0]['place'] if deaths else '',
                   'revision': props.get('research_revision') or 0, 'version': version_of(core)}
        profile['recorded_death'] = bool(profile['death_date'] or profile['death_place'])
        return profile, core

    def profile(self, person_id):
        with self.driver.session(default_access_mode='READ') as session:
            return session.execute_read(lambda tx: self.profile_tx(tx, person_id)[0])

    def context(self, person_id):
        with self.driver.session(default_access_mode='READ') as session:
            def read(tx):
                profile, _ = self.profile_tx(tx, person_id)
                claims = tx.run('''
                    MATCH (c:Claim)-[:ABOUT]->(:Individual {id: $id})
                    WHERE c.claim_type IN ['name','birth_date','birth_place','death_date','death_place']
                      AND c.status <> 'rejected'
                    OPTIONAL MATCH (c)-[:EXTRACTED_FROM]->(r:Record)
                    RETURN c.claim_type AS field, c.value AS value, c.status AS status,
                           collect(DISTINCT r.title)[..3] AS record_titles
                    ORDER BY field LIMIT 20
                ''', id=person_id)
                payload = {'person': {k: profile[k] for k in ['name','birth_date','birth_place','death_date','death_place']},
                           'existing_claims': [dict(row) for row in claims]}
                return profile, payload
            return session.execute_read(read)
