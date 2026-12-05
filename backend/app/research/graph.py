"""Small, explicit graph operations. Model-generated queries are never executed."""
import hashlib
import json
import re
from datetime import date

from app.research.store import WorkspaceError
from scripts.import_tree import normalize_date, normalize_place

FIELDS = {'birth_date', 'death_date', 'birth_place', 'death_place'}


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

    def history(self, person_id):
        with self.driver.session(default_access_mode='READ') as session:
            rows = session.run('''
                MATCH (h:ResearchChange {person_id: $id})
                RETURN h{.id,.field,.before,.after,.status,.created_at,.applied_revision,.after_version} AS entry
                ORDER BY h.created_at DESC LIMIT 200
            ''', id=person_id)
            return [dict(row['entry']) for row in rows]

    @staticmethod
    def lock_person(tx, person_id):
        count = tx.run('MATCH (i:Individual {id: $id}) SET i._research_lock = coalesce(i._research_lock, 0) + 1 RETURN count(i) AS n', id=person_id).single()['n']
        if count != 1:
            raise WorkspaceError('The selected person no longer has a unique ID.')

    @staticmethod
    def set_field(tx, person_id, field, value):
        if field not in FIELDS:
            raise WorkspaceError('This field is not editable.')
        if field.endswith('_date'):
            prefix = field.removesuffix('_date'); parts = date_properties(value)
            tx.run(f'''MATCH (i:Individual {{id: $id}})
                       SET i.{prefix}_date_raw=$raw, i.{prefix}_date_iso=$iso, i.{prefix}_year=$year''', id=person_id, **parts).consume()
        else:
            relation = 'BORN_IN' if field == 'birth_place' else 'DIED_IN'
            place = normalize_place(value)
            if not place or not place['normalized']:
                raise WorkspaceError('A nonempty place is required.')
            tx.run(f'MATCH (i:Individual {{id:$id}})-[r:{relation}]->() DELETE r', id=person_id).consume()
            tx.run(f'''MATCH (i:Individual {{id:$id}})
                MERGE (p:Place {{normalized:$normalized}})
                ON CREATE SET p.city=$city,p.county=$county,p.state=$state,p.country=$country
                MERGE (i)-[:{relation}]->(p)''', id=person_id,
                   **{k: place[k] for k in ['normalized','city','county','state','country']}).consume()

    def apply(self, proposal, expected_version, sources):
        person_id = proposal['person_id']; change_id = proposal['id']
        if proposal['field'] not in FIELDS or not sources:
            raise WorkspaceError('Unsupported edit or missing checked sources.')
        with self.driver.session() as session:
            def write(tx):
                self.lock_person(tx, person_id)
                existing = tx.run('MATCH (h:ResearchChange {id:$id,person_id:$person}) RETURN h.status AS status', id=change_id, person=person_id).single()
                if existing:
                    # Idempotency also recovers a graph commit whose local SQLite acknowledgement failed.
                    return existing['status']
                profile, before = self.profile_tx(tx, person_id)
                if profile['version'] != expected_version or proposal['base_version'] != expected_version or profile[proposal['field']] != proposal['before']:
                    raise WorkspaceError('This proposal is stale. Refresh and research the current profile again.')
                self.set_field(tx, person_id, proposal['field'], proposal['after'])
                tx.run('MATCH (i:Individual {id:$id}) SET i.research_revision=coalesce(i.research_revision,0)+1', id=person_id).consume()
                after, _ = self.profile_tx(tx, person_id)
                tx.run('''MATCH (i:Individual {id:$person})
                    CREATE (h:ResearchChange {id:$id,person_id:$person,field:$field,before:$before,after:$after,
                        before_json:$before_json,status:'applied',approved_by:'local_user',created_at:toString(datetime()),
                        applied_revision:$revision,after_version:$version})
                    CREATE (h)-[:ABOUT]->(i)
                    CREATE (c:Claim {id:$claim,claim_type:$field,value:$after,confidence:$confidence,status:'accepted',
                                    extracted_by:'codex_reviewed',created_at:datetime()})
                    CREATE (c)-[:ABOUT]->(i)
                    CREATE (h)-[:ADDED_CLAIM]->(c)
                ''', person=person_id, id=change_id, field=proposal['field'], before=proposal['before'], after=proposal['after'],
                       before_json=json.dumps(before,default=str), revision=after['revision'], version=after['version'],
                       claim='research-claim-'+change_id, confidence={'low':0.3,'medium':0.6,'high':0.85}[proposal['confidence']]).consume()
                for source in sources:
                    tx.run('''MATCH (i:Individual {id:$person}), (c:Claim {id:$claim})
                        MERGE (s:Source {id:$source}) ON CREATE SET s.title=$title,s.url=$url,s.publisher=$repository
                        MERGE (r:Record {id:$record}) ON CREATE SET r.title=$title,r.url=$url,r.record_type='reviewed_web_record',
                            r.record_locator=$locator,r.review_note=$note,r.created_at=datetime()
                        MERGE (r)-[:FROM_SOURCE]->(s)
                        MERGE (c)-[:EXTRACTED_FROM]->(r)
                        MERGE (i)-[:CITED_IN]->(s)
                    ''', person=person_id, claim='research-claim-'+change_id, source='research-source-'+source['id'], record='research-record-'+source['id'],
                           title=source['title'], url=source['url'], repository=source['repository'], locator=source['record_locator'], note=source['review_note']).consume()
                if proposal['field'].endswith('_place'):
                    tx.run('MATCH (c:Claim {id:$claim}), (p:Place {normalized:$place}) MERGE (c)-[:ASSERTS_PLACE]->(p)',
                           claim='research-claim-'+change_id, place=proposal['after']).consume()
                return 'applied'
            return session.execute_write(write)

    def undo(self, person_id, change_id, expected_version):
        with self.driver.session() as session:
            def write(tx):
                self.lock_person(tx, person_id)
                entry = tx.run('MATCH (h:ResearchChange {id:$id,person_id:$person}) RETURN h', id=change_id, person=person_id).single()
                if not entry:
                    raise WorkspaceError('Change not found.')
                entry = dict(entry['h']); profile, _ = self.profile_tx(tx, person_id)
                if entry['status'] != 'applied' or expected_version != profile['version'] or entry['after_version'] != profile['version']:
                    raise WorkspaceError('Only the latest unchanged edit can be undone.')
                before = json.loads(entry['before_json']); field = entry['field']
                if field not in FIELDS:
                    raise WorkspaceError('Unsupported history field.')
                if field.endswith('_date'):
                    prefix = field.removesuffix('_date')
                    props = {key: before['props'].get(key) for key in [prefix+'_date_raw',prefix+'_date_iso',prefix+'_year']}
                    tx.run('MATCH (i:Individual {id:$id}) SET i += $props', id=person_id, props=props).consume()
                else:
                    relation = 'BORN_IN' if field == 'birth_place' else 'DIED_IN'
                    tx.run(f'MATCH (i:Individual {{id:$id}})-[r:{relation}]->() DELETE r', id=person_id).consume()
                    for link in before['births' if field == 'birth_place' else 'deaths']:
                        tx.run(f'''MATCH (i:Individual {{id:$id}}), (p:Place {{normalized:$place}})
                                   CREATE (i)-[r:{relation}]->(p) SET r=$props''', id=person_id, place=link['place'], props=link['props'] or {}).consume()
                tx.run('''MATCH (i:Individual {id:$person}), (h:ResearchChange {id:$id})
                    SET i.research_revision=coalesce(i.research_revision,0)+1,h.status='undone',h.undone_at=toString(datetime())
                    WITH h OPTIONAL MATCH (h)-[:ADDED_CLAIM]->(c:Claim) SET c.status='rejected'
                ''', person=person_id, id=change_id).consume()
                return {'status':'undone','id':change_id}
            return session.execute_write(write)
