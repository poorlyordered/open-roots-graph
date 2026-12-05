import json

from app.research.graph import date_properties, version_of
from app.research.store import ResearchStore, WorkspaceError, now, uid
from scripts.import_tree import normalize_place


class RealResearchStore(ResearchStore):
    def __init__(self, path, graph):
        self.graph = graph
        super().__init__(path, synthetic=False)

    def snapshot_for(self, person_id):
        profile = self.graph.profile(person_id)
        history = self.graph.history(person_id)
        reviewed = {entry['id']:entry['status'] for entry in history}
        with self.db() as db:
            tables = {table: [json.loads(row[0]) for row in db.execute(
                f"SELECT payload FROM {table} WHERE json_extract(payload, '$.person_id')=? ORDER BY rowid DESC LIMIT 200", (person_id,))]
                for table in ['runs','sources','findings','proposals','notes']}
        for proposal in tables['proposals']:
            if proposal['id'] in reviewed:
                proposal['status'] = reviewed[proposal['id']]
        return {'mode':'real_data','person':profile,'history':history,**tables}

    def begin_real_run(self, person_id, goal, web_search, expected_version, options, expected_context_version=None):
        profile, context = self.graph.context(person_id)
        if profile['version'] != expected_version:
            raise WorkspaceError('The profile changed after the preview. Refresh it before starting research.')
        if expected_context_version is not None and version_of(context) != expected_context_version:
            raise WorkspaceError('The shared context changed after the preview. Refresh before starting research.')
        with self.db() as db:
            if db.execute("SELECT 1 FROM runs WHERE status IN ('queued','running')").fetchone():
                raise WorkspaceError('A real-data research run is already active.')
            run = {'id':uid(),'person_id':person_id,'goal':goal,'web_search':web_search,'context':context,
                   'base_profile':profile,'base_version':profile['version'],'created_at':now(),
                   'status':'queued','summary':'','error':'',**options}
            self.save_run(db,run)
            return run

    def finish_run(self, run_id, result):
        with self.db() as db:
            run = json.loads(db.execute('SELECT payload FROM runs WHERE id=?',(run_id,)).fetchone()[0])
            if run['status'] != 'running':
                raise WorkspaceError('Run is no longer active.')
            person_id = run['person_id']; profile = run['base_profile']
            if self.graph.profile(person_id)['version'] != run['base_version']:
                raise WorkspaceError('The profile changed during research. Refresh and run research again.')
            mapping = {}
            for source in result.sources:
                if source.key in mapping or source.url.startswith('synthetic:') or not run['web_search']:
                    raise WorkspaceError('Invalid or unexpected research source.')
                source_id=uid();mapping[source.key]=source_id
                self.put(db,'sources',{**source.model_dump(),'id':source_id,'person_id':person_id,'run_id':run_id,
                                       'status':'unverified_lead','created_at':now()})
            for finding in result.findings:
                if any(key not in mapping for key in finding.source_keys):
                    raise WorkspaceError('A finding cites an unknown source.')
                self.put(db,'findings',{**finding.model_dump(exclude={'source_keys'}),'id':uid(),'person_id':person_id,
                                        'run_id':run_id,'source_ids':[mapping[key] for key in finding.source_keys],'created_at':now()})
            if result.proposals and (run['goal'] != 'investigate' or not run['web_search']):
                raise WorkspaceError('Only documentary research runs may propose real-profile edits.')
            seen=set()
            for proposal in result.proposals:
                if proposal.field in seen or any(key not in mapping for key in proposal.source_keys):
                    raise WorkspaceError('A proposal has conflicting fields or unknown citations.')
                seen.add(proposal.field)
                value=proposal.value.strip()
                if proposal.field.endswith('_date'):
                    try:date_properties(value)
                    except (ValueError, TypeError):raise WorkspaceError('The proposed date is invalid.') from None
                else:
                    place=normalize_place(value)
                    if not place or not place['normalized']:
                        raise WorkspaceError('The proposed place is invalid.')
                    value=place['normalized']
                if value==profile[proposal.field]:continue
                self.put(db,'proposals',{**proposal.model_dump(exclude={'value','source_keys'}),'id':uid(),'person_id':person_id,
                                         'run_id':run_id,'before':profile[proposal.field],'after':value,'source_ids':[mapping[key] for key in proposal.source_keys],
                                         'base_version':run['base_version'],'base_revision':profile['revision'],'status':'pending','created_at':now()})
            run.update(status='completed',summary=result.summary,completed_at=now());self.save_run(db,run)

    def verify_source(self, person_id, source_id, note, locator):
        with self.db() as db:
            row=db.execute('SELECT payload FROM sources WHERE id=?',(source_id,)).fetchone()
            if row is None:raise WorkspaceError('Source not found.')
            source=json.loads(row[0])
            if source['person_id']!=person_id:raise WorkspaceError('Source belongs to a different person.')
            if source['status']=='verified_record':raise WorkspaceError('This record was already checked. Add a new source to correct its citation.')
            if not locator.strip():raise WorkspaceError('An exact record locator is required.')
            source.update(status='verified_record',review_note=note,record_locator=locator.strip(),reviewed_at=now());self.put(db,'sources',source)
            return source

    def review_real(self, person_id, proposal_id, action, expected_version=None):
        # SQLite serializes source review with application. Neo4j's own transaction is authoritative.
        with self.db() as db:
            row=db.execute('SELECT payload FROM proposals WHERE id=?',(proposal_id,)).fetchone()
            if row is None:raise WorkspaceError('Proposal not found.')
            proposal=json.loads(row[0])
            if proposal['person_id']!=person_id:raise WorkspaceError('Proposal belongs to a different person.')
            committed=next((entry for entry in self.graph.history(person_id) if entry['id']==proposal_id),None)
            if committed:
                proposal['status']=committed['status'];self.put(db,'proposals',proposal)
                return proposal
            if proposal['status']!='pending':raise WorkspaceError('This proposal was already reviewed.')
            if action=='reject':proposal.update(status='rejected',reviewed_at=now())
            else:
                sources=[]
                for source_id in proposal['source_ids']:
                    row=db.execute('SELECT payload FROM sources WHERE id=?',(source_id,)).fetchone()
                    source=json.loads(row[0]) if row else {}
                    if source.get('status')!='verified_record' or source.get('person_id')!=person_id:
                        raise WorkspaceError('Check every cited original record and its identity match in the source register before approving.')
                    sources.append(source)
                proposal['status']=self.graph.apply(proposal,expected_version,sources)
                proposal['reviewed_at']=now()
            self.put(db,'proposals',proposal)
            return proposal

    def add_person_note(self,person_id,text):
        self.graph.profile(person_id)
        note={'id':uid(),'person_id':person_id,'text':text,'created_at':now()}
        with self.db() as db:self.put(db,'notes',note)
        return note

    def add_person_source(self,person_id,source):
        self.graph.profile(person_id)
        item={**source.model_dump(),'id':uid(),'person_id':person_id,'status':'user_added_lead','created_at':now()}
        with self.db() as db:self.put(db,'sources',item)
        return item
