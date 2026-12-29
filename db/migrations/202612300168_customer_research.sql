-- Project membership is an additional restriction. CRM identities stay with their owner.
create table public.research_projects (
 id uuid primary key default gen_random_uuid(), workspace_id uuid not null references public.workspaces,
 owner_id uuid not null references app_auth.accounts, owner_role text not null,
 name text not null, question text not null, objective text not null, audience text not null,
 method text not null check(method in ('INTERVIEW','SURVEY','OBSERVATION','FEEDBACK','SALES','MIXED')),
 unit text not null check(unit in ('PERSON','HOUSEHOLD','STUDENT','ORGANIZATION')),
 starts date not null, ends date not null check(ends>=starts), expected int check(expected between 1 and 1000000),
 status text not null default 'DRAFT' check(status in ('DRAFT','PLANNED','IN_PROGRESS','IN_REVIEW','COMPLETED','CANCELLED')),
 closure text, revision int not null default 1, created_at timestamptz not null default now(), updated_at timestamptz not null default now(),
 unique(workspace_id,id)
);
create index research_project_order on public.research_projects(workspace_id,updated_at desc,id);
create table public.research_members (
 workspace_id uuid not null, project_id uuid not null, user_id uuid not null references app_auth.accounts,
 member_role text not null check(member_role in ('RESEARCHER','REVIEWER','VIEWER')), assigned_role text not null,
 primary key(project_id,user_id), foreign key(workspace_id,project_id) references public.research_projects(workspace_id,id)
);
create table public.research_products (
 workspace_id uuid not null, project_id uuid not null, product_id uuid not null references public.products,
 primary key(project_id,product_id), foreign key(workspace_id,project_id) references public.research_projects(workspace_id,id)
);
create table public.research_participants (
 workspace_id uuid not null, project_id uuid not null, id uuid primary key default gen_random_uuid(),
 sample_no integer not null, kind text not null check(kind in ('CONTACT','STUDENT','HOUSEHOLD','ORGANIZATION','ANONYMOUS')),
 respondent uuid references public.contacts on delete cascade,
 student_id uuid references public.students on delete cascade, household_id uuid references public.households on delete cascade,
 organization_id uuid references public.organizations on delete cascade, guardian uuid references public.contacts on delete cascade,
 participation text not null check(participation in ('BUYER','DECISION_MAKER','USER','BENEFICIARY','REPRESENTATIVE')),
 recruitment text not null, basis text not null check(basis in ('ANONYMOUS','CONSENT','APPROVED_PROTOCOL')),
 scope text not null check(length(trim(scope)) between 2 and 400), protocol text not null check(protocol ~ '^[a-zA-Z0-9_.-]{3,64}$'),
 authorized date not null, valid_until date not null, retain_until date not null,
 reuse boolean not null, recontact boolean not null,
 guardian_ref text, assent_ref text, adult_verified boolean not null, restricted_at timestamptz,
 status text not null check(status in ('INVITED','JOINED','WITHDRAWN')), withdrawn_at timestamptz,
 created_by uuid not null references app_auth.accounts, created_at timestamptz not null default now(),
 unique(project_id,sample_no), unique(workspace_id,project_id,id), foreign key(workspace_id,project_id) references public.research_projects(workspace_id,id),
 check((respondent is null)=(kind='ANONYMOUS') and (student_id is not null)=(kind='STUDENT')
   and (household_id is not null)=(kind='HOUSEHOLD') and (organization_id is not null)=(kind='ORGANIZATION')),
 check(authorized<=valid_until and valid_until<=retain_until),
 check((kind='ANONYMOUS')=(basis='ANONYMOUS')),
 check(guardian is null or (guardian_ref ~ '^[a-zA-Z0-9_.-]{3,64}$' and assent_ref ~ '^[a-zA-Z0-9_.-]{3,64}$' and not adult_verified)),
 check(kind<>'ANONYMOUS' or (not reuse and not recontact and guardian is null and adult_verified)),
 check((guardian is not null and guardian_ref is not null and assent_ref is not null) or
       (guardian is null and guardian_ref is null and assent_ref is null and adult_verified))
);
create unique index research_one_participation on public.research_participants
 (project_id,respondent,student_id,household_id,organization_id) nulls not distinct
 where respondent is not null and status<>'WITHDRAWN' and restricted_at is null;
create index research_participant_contact on public.research_participants(workspace_id,respondent);
create index research_expiry on public.research_participants(retain_until,id);
create table public.research_evidence (
 workspace_id uuid not null, project_id uuid not null, id uuid primary key default gen_random_uuid(),
 participant_id uuid not null, invalidated_at timestamptz, kind text not null check(kind in ('INTERVIEW','SURVEY','OBSERVATION','NOTE','ACTIVITY','FEEDBACK')),
 method text not null check(method in ('INTERVIEW','SURVEY','OBSERVATION','FEEDBACK','SALES','MIXED')),
 observed date not null, summary text not null check(length(btrim(summary)) between 2 and 800),
 activity_id uuid references public.crm_activities on delete set null,
 feedback_id uuid references public.report_feedback on delete set null, fingerprint text,
 created_by uuid not null references app_auth.accounts, created_at timestamptz not null default now(),
 unique(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,participant_id) references public.research_participants(workspace_id,project_id,id) on delete cascade
);
create index research_materials on public.research_evidence(project_id,observed desc,id);
create index research_evidence_sample on public.research_evidence(participant_id);
create unique index research_source_activity on public.research_evidence(project_id,activity_id,fingerprint);
create unique index research_source_feedback on public.research_evidence(project_id,feedback_id,fingerprint);

-- Findings, segments and personas share a version/review lifecycle. No identity data belongs here.
create table public.research_documents (
 workspace_id uuid not null, project_id uuid not null, id uuid primary key default gen_random_uuid(),
 kind text not null check(kind in ('FINDING','SEGMENT','PERSONA')),
 title text not null, narrative text not null, audience text not null, limits text not null,
 hypothesis text, next_review date, question text,
 stage text, customer_role text, goals text, needs text, decisions text, inclusion text, exclusion text,
 jobs text, pain text, barriers text, expectations text,
 version integer not null, previous_id uuid unique, created_by uuid not null references app_auth.accounts,
 created_at timestamptz not null default now(), retired_at timestamptz, erased_at timestamptz,
 unique(workspace_id,project_id,id), foreign key(workspace_id,project_id) references public.research_projects(workspace_id,id),
 foreign key(workspace_id,project_id,previous_id) references public.research_documents(workspace_id,project_id,id)
);
create index research_documents_kinds on public.research_documents(project_id,kind,created_at desc,id);
create table public.research_citations (
 workspace_id uuid not null, project_id uuid not null, document_id uuid not null, evidence_id uuid not null, counter boolean not null,
 primary key(document_id,evidence_id),
 foreign key(workspace_id,project_id,document_id) references public.research_documents(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,evidence_id) references public.research_evidence(workspace_id,project_id,id) on delete cascade
);
create index research_cited_material on public.research_citations(evidence_id);
create table public.research_links (
 workspace_id uuid not null, project_id uuid not null, document_id uuid not null, source_id uuid not null,
 primary key(document_id,source_id),
 foreign key(workspace_id,project_id,document_id) references public.research_documents(workspace_id,project_id,id),
 foreign key(workspace_id,project_id,source_id) references public.research_documents(workspace_id,project_id,id)
);
create index research_link_source on public.research_links(source_id);
create table public.research_reviews (
 workspace_id uuid not null, project_id uuid not null, document_id uuid primary key,
 verdict text not null check(verdict in ('REVIEWED','INSUFFICIENT','CONFLICT')),
 reviewer uuid not null references app_auth.accounts, reviewed_at timestamptz not null default now(),
 foreign key(workspace_id,project_id,document_id) references public.research_documents(workspace_id,project_id,id)
);

create function public.research_role(target uuid) returns text language sql stable security definer set search_path=pg_catalog,public as $$
 select case when p.owner_id=app_auth.current_user_id() and p.owner_role=public.ai_actor_role(p.workspace_id)
             and public.report_manager() then 'OWNER'
       when m.assigned_role=public.ai_actor_role(p.workspace_id) and public.staff_role_table_access('students',false)
             then m.member_role end
 from public.research_projects p left join public.research_members m on m.project_id=p.id and m.user_id=app_auth.current_user_id()
 where p.id=target and p.workspace_id=public.current_workspace_id()
$$;

-- Only live underlying relationships. Secondary use never supplies a missing CRM permission.
create function public.research_subject(p public.research_participants) returns boolean language plpgsql stable
security definer set search_path=pg_catalog,public as $$
declare s public.students; c public.contacts;
begin
 if p.workspace_id<>public.current_workspace_id() or p.restricted_at is not null then return false; end if;
 if p.kind='ANONYMOUS' then return p.adult_verified; end if;
 select * into c from public.contacts where id=p.respondent and workspace_id=p.workspace_id;
 if not found or not public.contact_record_access(c.id,false) then return false; end if;
 if p.kind='HOUSEHOLD' and not exists(select 1 from public.households h join public.household_members m on m.household_id=h.id
    where h.id=p.household_id and h.workspace_id=p.workspace_id and m.workspace_id=h.workspace_id and h.archived_at is null
     and h.status='ACTIVE' and m.contact_id=c.id and public.customer_subject_access('HOUSEHOLD',h.id,false)) then return false; end if;
 if p.kind='ORGANIZATION' and (p.organization_id is distinct from c.organization_id or not exists(
   select 1 from public.organizations o where o.id=p.organization_id and o.workspace_id=p.workspace_id
    and public.customer_subject_access('ORGANIZATION',o.id,false))) then return false; end if;
 if p.kind='STUDENT' then
   select * into s from public.students where id=p.student_id and workspace_id=p.workspace_id;
   if not found or not public.student_identity_is_live(s) or not public.contact_record_access(s.person_id,false)
     or not public.education_business_student_access(s.id,false)
     or (c.id<>s.person_id and c.id is distinct from p.guardian) then return false; end if;
   if p.guardian is not null then
    if not public.contact_record_access(p.guardian,false) or not exists(
      select 1 from public.student_guardian_relationships g where g.workspace_id=p.workspace_id and g.student_id=s.id
      and g.guardian_contact_id=p.guardian and g.legal_authority) then return false; end if;
   elsif s.birth_date is null or s.birth_date>current_date-interval '18 years' then return false;
   end if;
 elsif p.guardian is not null or exists(select 1 from public.students k where k.workspace_id=p.workspace_id
     and k.person_id=c.id and (not public.student_identity_is_live(k) or k.birth_date is null or k.birth_date>current_date-interval '18 years'))
     then return false;
 end if;
 return not exists(select 1 from public.privacy_restrictions b where b.workspace_id=p.workspace_id and b.active
    and (b.ends_at is null or b.ends_at>now()) and b.contact_id in (p.respondent,p.guardian,s.person_id));
end $$;

create function public.research_participant_live(target uuid) returns boolean language sql stable
security definer set search_path=pg_catalog,public as $$
 select p.status<>'WITHDRAWN' and p.authorized<=current_date and current_date<=p.valid_until
  and public.research_role(p.project_id) in ('OWNER','RESEARCHER','REVIEWER') and public.research_subject(p)
 from public.research_participants p where p.id=target
$$;

-- Return only the current approved reference stamp. No original notes, names or feedback text.
create function public.research_stamp(p public.research_participants, source_kind text, source uuid)
returns text language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare v text;
begin
 if not p.reuse then return null; end if;
 if source_kind='FEEDBACK' and public.report_manager() then
   select jsonb_build_array(f.id,f.kind,f.body,extract(epoch from f.created_at),g.id,g.relationship_revision,r.revision)::text
    into v from public.report_feedback f join public.report_grants g on g.id=f.grant_id join public.student_reports r on r.id=g.report_id
    where f.id=source and f.workspace_id=p.workspace_id and g.recipient_id=p.respondent
     and r.student_id=p.student_id and public.report_visible(r) and public.report_eligible(g);
 elsif source_kind='ACTIVITY' and public.staff_role_table_access('crm_activities',false) then
   select jsonb_build_array(a.id,a.activity_type,a.summary_zh,a.summary_en,a.next_step_zh,a.next_step_en,extract(epoch from a.occurred_at),a.owner_id)::text
    into v from public.crm_activities a where a.id=source and a.workspace_id=p.workspace_id and a.archived_at is null
     and a.contact_id=p.respondent and a.organization_id is null and a.opportunity_id is null
     and (a.owner_id=app_auth.current_user_id() or public.current_crm_role() in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR'));
 end if;
 return encode(sha256(convert_to(v,'UTF8')),'hex');
end $$;

-- NULL = outside scope, STALE = no further use. Never return inaccessible content as history.
create function public.research_evidence_state(target uuid) returns text language plpgsql stable
security definer set search_path=pg_catalog,public as $$
declare e public.research_evidence; p public.research_participants; stamp text;
begin
 select * into e from public.research_evidence where id=target;
 if not found or public.research_role(e.project_id) is null then return null; end if;
 select * into p from public.research_participants where id=e.participant_id;
 if not found or public.research_subject(p) is not true then return null; end if;
 if e.kind in ('FEEDBACK','ACTIVITY') then
   stamp:=public.research_stamp(p,e.kind,coalesce(e.feedback_id,e.activity_id));
   if stamp is null then return null; end if;
   if stamp<>e.fingerprint then return 'STALE'; end if;
 end if;
 if e.invalidated_at is not null or p.status<>'JOINED' or current_date not between p.authorized and p.valid_until then return 'STALE'; end if;
 return 'VALID';
end $$;

create function public.research_document_state(target uuid) returns text language plpgsql stable
security definer set search_path=pg_catalog,public as $$
declare d public.research_documents; dep record; s text; stale boolean:=false;
begin
 select * into d from public.research_documents where id=target;
 if not found or public.research_role(d.project_id) is null or d.erased_at is not null then return null; end if;
 for dep in select evidence_id from public.research_citations where document_id=target loop
  s:=public.research_evidence_state(dep.evidence_id);
  if s is null then return null; end if;
  stale:=stale or s='STALE';
 end loop;
 for dep in select source_id from public.research_links where document_id=target loop
  s:=public.research_document_state(dep.source_id);
  if s is null then return null; end if;
  stale:=stale or s<>'VALID';
 end loop;
 if stale then return 'STALE'; end if;
 if d.retired_at is not null then return 'RETIRED'; end if;
 return 'VALID';
end $$;

create function public.research_can_read(target uuid, resource text) returns boolean language plpgsql stable
security definer set search_path=pg_catalog,public as $$
declare d public.research_documents;
begin
 if resource='EVIDENCE' then
   return exists(select 1 from public.research_evidence e where id=target
    and public.research_role(e.project_id) in ('OWNER','RESEARCHER','REVIEWER')
    and public.research_evidence_state(e.id)='VALID');
 end if;
 select * into d from public.research_documents where id=target;
 return found and public.research_document_state(target) in ('VALID','RETIRED')
  and (public.research_role(d.project_id)<>'VIEWER' or (d.retired_at is null and
    exists(select 1 from public.research_reviews r where r.document_id=target and verdict='REVIEWED')));
end $$;

-- A restricted source cannot be enumerated here. Stale rows retain no description or sample key.
create function public.research_attention(target uuid) returns table(id uuid,kind text,version int,created_at timestamptz)
language sql stable security definer set search_path=pg_catalog,public as $$
 select d.id,d.kind,d.version,d.created_at from public.research_documents d where d.project_id=target
  and d.retired_at is null and public.research_role(target) in ('OWNER','RESEARCHER','REVIEWER')
  and public.research_document_state(d.id)='STALE'
 union all
 select e.id,'EVIDENCE',1,e.created_at from public.research_evidence e where e.project_id=target
  and public.research_role(target) in ('OWNER','RESEARCHER','REVIEWER') and public.research_evidence_state(e.id)='STALE'
$$;

-- CRM selectors use the same secondary-use and live relationship tests as final writes.
create function public.research_sources(target uuid, sample uuid, k text)
returns table(id uuid, label text, fingerprint text, observed date, report uuid)
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare p public.research_participants;
begin
 select * into p from public.research_participants where project_id=target and research_participants.id=sample;
 if not found or public.research_participant_live(sample) is not true or not p.reuse or p.status<>'JOINED' then return; end if;
 if k='FEEDBACK' then
   return query select f.id,f.kind,public.research_stamp(p,k,f.id),f.created_at::date,g.report_id
     from public.report_grants g join public.report_feedback f on f.grant_id=g.id where g.recipient_id=p.respondent
     and public.research_stamp(p,k,f.id) is not null;
 elsif k='ACTIVITY' then
   return query select a.id,a.activity_type,public.research_stamp(p,k,a.id),a.occurred_at::date,null::uuid
    from public.crm_activities a where a.contact_id=p.respondent and public.research_stamp(p,k,a.id) is not null;
 end if;
end $$;

do $$declare t text;
begin
 foreach t in array array['research_projects','research_members','research_products','research_participants','research_evidence',
 'research_documents','research_citations','research_links','research_reviews'] loop
  execute format('alter table public.%I enable row level security',t);
  execute format('revoke all on public.%I from public,crm_app,crm_system,crm_worker',t);
  execute format('grant select on public.%I to crm_app',t);
 end loop;
end $$;
create policy research_read on public.research_projects for select to crm_app using(public.research_role(id) is not null);
create policy research_read on public.research_members for select to crm_app using(public.research_role(project_id) is not null);
create policy research_read on public.research_products for select to crm_app using(public.research_role(project_id) is not null
 and exists(select 1 from public.products p where p.id=product_id and p.archived_at is null));
create policy research_read on public.research_participants for select to crm_app using(public.research_participant_live(id));
create policy research_read on public.research_evidence for select to crm_app using(public.research_can_read(id,'EVIDENCE'));
create policy research_read on public.research_documents for select to crm_app using(public.research_can_read(id,'DOCUMENT'));
create policy research_read on public.research_reviews for select to crm_app using(public.research_can_read(document_id,'DOCUMENT'));
create policy research_read on public.research_citations for select to crm_app using(
 public.research_can_read(document_id,'DOCUMENT') and public.research_can_read(evidence_id,'EVIDENCE'));
create policy research_read on public.research_links for select to crm_app using(
 public.research_can_read(document_id,'DOCUMENT') and public.research_can_read(source_id,'DOCUMENT'));
revoke all on function public.research_subject(public.research_participants),public.research_stamp(public.research_participants,text,uuid),
 public.research_evidence_state(uuid),public.research_document_state(uuid),public.research_role(uuid),public.research_attention(uuid),
 public.research_can_read(uuid,text),public.research_participant_live(uuid),public.research_sources(uuid,uuid,text) from public;
grant execute on function public.research_role(uuid),public.research_can_read(uuid,text),public.research_participant_live(uuid),
 public.research_attention(uuid),public.research_sources(uuid,uuid,text) to crm_app;

-- One aggregate revision serialises edits, role changes, evidence admission and review.
create function public.research_commit(cmd jsonb, session_id uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,public as $$
declare
 ws uuid:=public.current_workspace_id(); actor uuid:=app_auth.current_user_id(); actor_role text:=public.ai_actor_role(ws);
 op text:=cmd->>'op'; req text:='research-'||(cmd->>'requestKey')::uuid;
 signature text:=encode(sha256(convert_to(cmd::text,'UTF8')),'hex');
 target uuid:=(cmd->>'project')::uuid; subject uuid:=(cmd->>'id')::uuid; member text;
 prior public.mutation_receipts; result jsonb; project public.research_projects; sample public.research_participants;
 doc public.research_documents; parent public.research_documents; source record; item uuid; v int:=1; k text:=cmd->>'kind';
 manager boolean:=public.report_manager(); next_status text:=cmd->>'status';
begin
 if pg_column_size(cmd)>32768 or jsonb_array_length(coalesce(cmd->'products','[]'))>12
  or jsonb_array_length(coalesce(cmd->'counter','[]'))>12 or jsonb_array_length(coalesce(cmd->'support','[]'))>12
  or jsonb_array_length(coalesce(cmd->'findings','[]'))>12 then raise exception 'RESEARCH_INVALID'; end if;
 if public.ai_active_session(ws,session_id) is not true or public.staff_role_table_access('students',false) is not true
  or req is null or op is null or (op='create' and manager is not true) then raise exception 'RESEARCH_DENIED'; end if;
 perform pg_advisory_xact_lock(hashtextextended(req,0));
 select * into prior from public.mutation_receipts where workspace_id=ws and request_key=req;
 if found then
  if prior.created_by is distinct from actor or prior.operation<>'RESEARCH' or prior.result->>'hash' is distinct from signature
    or public.research_role((prior.result->>'project')::uuid) is distinct from prior.result->>'member'
    or (op in ('participant','join') and public.research_participant_live((prior.result->>'id')::uuid) is not true)
    or (op='evidence' and public.research_can_read((prior.result->>'id')::uuid,'EVIDENCE') is not true)
    or (op in ('document','review') and public.research_can_read((prior.result->>'id')::uuid,'DOCUMENT') is not true)
    or (op='review' and current_setting('app.aal',true) is distinct from 'aal2')
    then raise exception 'RESEARCH_DENIED'; end if;
  -- Replays return no original payload, participant identity or material.
  return (prior.result-'hash'-'member'-'id')||jsonb_build_object('replayed',true);
 end if;
 if op='create' then
  insert into public.research_projects(workspace_id,owner_id,owner_role,name,question,objective,audience,method,unit,starts,ends,expected)
   values(ws,actor,actor_role,cmd->>'name',cmd->>'question',cmd->>'objective',cmd->>'audience',cmd->>'method',cmd->>'unit',
    (cmd->>'starts')::date,(cmd->>'ends')::date,(cmd->>'expected')::int) returning * into project;
  target:=project.id; member:='OWNER';
  for item in select value::uuid from jsonb_array_elements_text(cmd->'products') loop
   perform 1 from public.products where id=item and workspace_id=ws and archived_at is null for share;
   if not found then raise exception 'RESEARCH_DENIED'; end if;
   insert into public.research_products values(ws,target,item);
  end loop;
 else
  select * into project from public.research_projects where id=target and workspace_id=ws for update;
  member:=public.research_role(target);
  if member is null or member='VIEWER' or (member<>'OWNER' and
    (op in ('member','status') or (op='review' and member<>'REVIEWER') or (op<>'review' and member<>'RESEARCHER')))
    or public.staff_role_table_access('students',true) is not true then raise exception 'RESEARCH_DENIED'; end if;
  if project.revision is distinct from (cmd->>'revision')::int then raise exception 'RESEARCH_CONFLICT'; end if;
  if op not in ('member','status','withdraw','retire','invalidate') and project.status not in ('IN_PROGRESS','IN_REVIEW')
    then raise exception 'RESEARCH_STAGE'; end if;
  if op='member' then
   if subject=project.owner_id then raise exception 'RESEARCH_DENIED'; end if;
   if cmd->>'role'='REMOVE' then
    delete from public.research_members where project_id=target and user_id=subject;
    if not found then raise exception 'RESEARCH_CONFLICT'; end if;
   else
    insert into public.research_members(workspace_id,project_id,user_id,member_role,assigned_role)
    select ws,target,m.user_id,cmd->>'role',m.role from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
     where m.workspace_id=ws and m.user_id=subject and m.status='ACTIVE' and a.status='ACTIVE'
     and m.role not like 'FINANCE_%' and (m.role<>'CUSTOMER_SUCCESS_SPECIALIST' or cmd->>'role'='VIEWER')
    on conflict(project_id,user_id) do update set member_role=excluded.member_role,assigned_role=excluded.assigned_role;
    if not found then raise exception 'RESEARCH_DENIED'; end if;
   end if;
  elsif op='status' then
   if (case project.status
    when 'DRAFT' then next_status in ('PLANNED','IN_PROGRESS','CANCELLED')
    when 'PLANNED' then next_status in ('IN_PROGRESS','CANCELLED')
    when 'IN_PROGRESS' then next_status in ('IN_REVIEW','CANCELLED')
    when 'IN_REVIEW' then next_status in ('IN_PROGRESS','COMPLETED','CANCELLED')
    else false end) is not true or (next_status in ('COMPLETED','CANCELLED') and coalesce(length(btrim(cmd->>'closure')),0)<2)
     then raise exception 'RESEARCH_STAGE'; end if;
   update public.research_projects set status=next_status,closure=cmd->>'closure' where id=target;
  elsif op='participant' then
   if k='STUDENT' then perform 1 from public.students where id=subject and workspace_id=ws for share; end if;
   perform 1 from public.contacts where workspace_id=ws and id in ((cmd->>'respondent')::uuid,(cmd->>'guardian')::uuid) order by id for share;
   if project.status<>'IN_PROGRESS' or (project.unit<>'PERSON' and k<>project.unit)
    or (cmd->>'authorized')::date>current_date or (cmd->>'validUntil')::date<current_date
    or (cmd->>'retainUntil')::date>current_date+1826 or next_status not in ('INVITED','JOINED')
    or (k='ANONYMOUS' and (cmd->>'id' is not null or cmd->>'basis'<>'ANONYMOUS'))
    or (k<>'ANONYMOUS' and cmd->>'basis'='ANONYMOUS')
    then raise exception 'RESEARCH_BASIS'; end if;
   -- A fresh approval replaces expired participation without reviving old materials.
   update public.research_participants set restricted_at=now() where project_id=target and status<>'WITHDRAWN'
     and valid_until<current_date and restricted_at is null and respondent=(cmd->>'respondent')::uuid
     and kind=k and coalesce(student_id,household_id,organization_id) is not distinct from subject;
   insert into public.research_participants(workspace_id,project_id,sample_no,kind,respondent,student_id,household_id,organization_id,guardian,
    participation,recruitment,basis,scope,protocol,authorized,valid_until,retain_until,reuse,recontact,guardian_ref,assent_ref,
    adult_verified,status,created_by)
    values(ws,target,project.revision,k,(cmd->>'respondent')::uuid,case when k='STUDENT' then subject end,
     case when k='HOUSEHOLD' then subject end,case when k='ORGANIZATION' then subject end,(cmd->>'guardian')::uuid,
     cmd->>'participation',cmd->>'recruitment',cmd->>'basis',cmd->>'scope',cmd->>'protocol',
     (cmd->>'authorized')::date,(cmd->>'validUntil')::date,(cmd->>'retainUntil')::date,(cmd->>'reuse')::boolean,
     (cmd->>'recontact')::boolean,cmd->>'guardianRef',cmd->>'assentRef',(cmd->>'adult')::boolean,next_status,actor)
    returning * into sample;
   if public.research_subject(sample) is not true then raise exception 'RESEARCH_BASIS'; end if;
   subject:=sample.id;
  elsif op in ('join','withdraw') then
   if public.research_participant_live(subject) is not true then raise exception 'RESEARCH_DENIED'; end if;
   update public.research_participants set status=case when op='join' then 'JOINED' else 'WITHDRAWN' end,
    withdrawn_at=case when op='withdraw' then now() end
   where project_id=target and id=subject and (op='withdraw' or (status='INVITED' and project.status='IN_PROGRESS'));
   if not found then raise exception 'RESEARCH_STAGE'; end if;
  elsif op='invalidate' then
   if public.research_can_read(subject,'EVIDENCE') is not true then raise exception 'RESEARCH_DENIED'; end if;
   update public.research_evidence set invalidated_at=now() where id=subject and project_id=target and invalidated_at is null;
   if not found then raise exception 'RESEARCH_CONFLICT'; end if;
  elsif op='evidence' then
   select * into sample from public.research_participants where project_id=target and id=(cmd->>'participant')::uuid for share;
   if not found or sample.status<>'JOINED' or public.research_participant_live(sample.id) is not true then raise exception 'RESEARCH_DENIED'; end if;
   if k in ('FEEDBACK','ACTIVITY') then
    if k='FEEDBACK' then perform 1 from public.report_feedback where id=subject and workspace_id=ws for share;
    else perform 1 from public.crm_activities where id=subject and workspace_id=ws for share; end if;
    select * into source from public.research_sources(target,sample.id,k) where id=subject;
    if not found or source.fingerprint is distinct from cmd->>'fingerprint' then raise exception 'RESEARCH_STALE'; end if;
    cmd:=cmd||jsonb_build_object('observed',source.observed);
   elsif (cmd->>'observed')::date<sample.authorized then raise exception 'RESEARCH_BASIS'; end if;
   if (cmd->>'observed')::date>current_date then raise exception 'RESEARCH_BASIS'; end if;
   insert into public.research_evidence(workspace_id,project_id,participant_id,kind,method,observed,summary,activity_id,feedback_id,fingerprint,created_by)
    values(ws,target,sample.id,k,cmd->>'method',(cmd->>'observed')::date,cmd->>'summary',
     case when k='ACTIVITY' then subject end,case when k='FEEDBACK' then subject end,cmd->>'fingerprint',actor) returning id into subject;
  elsif op='document' then
   if subject is not null then
    select * into parent from public.research_documents where project_id=target and id=subject and kind=k and retired_at is null for update;
    if not found or public.research_document_state(subject) is null then raise exception 'RESEARCH_DENIED'; end if;
    v:=parent.version+1;
    update public.research_documents set retired_at=now() where id=subject;
   end if;
   insert into public.research_documents(workspace_id,project_id,kind,title,narrative,audience,limits,hypothesis,next_review,question,stage,
    customer_role,goals,needs,decisions,inclusion,exclusion,jobs,pain,barriers,expectations,version,previous_id,created_by)
   values(ws,target,k,cmd->>'title',cmd->>'narrative',cmd->>'audience',cmd->>'limits',cmd->>'hypothesis',(cmd->>'nextReview')::date,
    cmd->>'question',cmd->>'stage',cmd->>'customerRole',cmd->>'goals',cmd->>'needs',cmd->>'decisions',cmd->>'inclusion',
    cmd->>'exclusion',cmd->>'jobs',cmd->>'pain',cmd->>'barriers',cmd->>'expectations',v,subject,actor) returning * into doc;
   subject:=doc.id;
   if k='PERSONA' then
    if cmd->>'segment' is null or jsonb_typeof(cmd->'findings') is distinct from 'array' then raise exception 'RESEARCH_INVALID'; end if;
    for item in select value::uuid from jsonb_array_elements_text((cmd->'findings')||jsonb_build_array(cmd->>'segment')) loop
     perform 1 from public.research_documents d where d.id=item and d.project_id=target and
       d.kind=case when item=(cmd->>'segment')::uuid then 'SEGMENT' else 'FINDING' end
       and public.research_document_state(d.id)='VALID';
     if not found then raise exception 'RESEARCH_STALE'; end if;
     insert into public.research_links values(ws,target,subject,item);
    end loop;
    if not exists(select 1 from public.research_links where document_id=subject) then raise exception 'RESEARCH_STALE'; end if;
   else
    insert into public.research_citations
     select ws,target,subject,value::uuid,false from jsonb_array_elements_text(cmd->'support')
     union all select ws,target,subject,value::uuid,true from jsonb_array_elements_text(cmd->'counter');
   end if;
   if public.research_document_state(subject) is distinct from 'VALID' then raise exception 'RESEARCH_STALE'; end if;
  elsif op='review' then
   -- A simultaneous erasure or source correction must precede review or invalidate it afterwards.
   perform 1 from public.research_participants t join public.research_evidence e on e.participant_id=t.id
    join public.research_citations c on c.evidence_id=e.id where t.project_id=target
    and (c.document_id=subject or c.document_id in (select source_id from public.research_links where document_id=subject))
    order by t.id for share of t,e;
   if (cmd->>'checked') is distinct from 'true' or current_setting('app.aal',true) is distinct from 'aal2'
    or public.research_document_state(subject) is distinct from 'VALID'
    or not exists(select 1 from public.research_documents d where d.project_id=target and d.id=subject)
    then raise exception 'RESEARCH_DENIED'; end if;
   if cmd->>'verdict'='REVIEWED' and not (
    exists(select 1 from public.research_citations where document_id=subject and not counter)
    or (exists(select 1 from public.research_links l join public.research_documents d on d.id=l.source_id
          where l.document_id=subject and d.kind='FINDING')
      and not exists(select 1 from public.research_links l where l.document_id=subject and not exists(
        select 1 from public.research_reviews r where r.document_id=l.source_id and r.verdict='REVIEWED'))))
    then raise exception 'RESEARCH_SUPPORT'; end if;
   insert into public.research_reviews values(ws,target,subject,cmd->>'verdict',actor,now());
  elsif op='retire' then
   if public.research_document_state(subject) is null then raise exception 'RESEARCH_DENIED'; end if;
   update public.research_documents set retired_at=now() where project_id=target and id=subject and retired_at is null;
   if not found then raise exception 'RESEARCH_CONFLICT'; end if;
  else raise exception 'RESEARCH_INVALID'; end if;
  update public.research_projects set revision=revision+1,updated_at=now() where id=target returning * into project;
 end if;
 result:=jsonb_strip_nulls(jsonb_build_object('project',target,'revision',project.revision,'id',subject,'member',member,'hash',signature));
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by) values(ws,req,'RESEARCH',result,actor);
 insert into public.audit_events(workspace_id,actor_id,action,entity_type,entity_id,after_data)
  values(ws,actor,'RESEARCH_'||upper(op),'RESEARCH_PROJECT',target,jsonb_build_object('revision',project.revision,'status',project.status));
 return result-'hash'-'member';
end $$;
revoke all on function public.research_commit(jsonb,uuid) from public;
grant execute on function public.research_commit(jsonb,uuid) to crm_app;

-- Remove material and dependent text even if the CRM retains a redacted subject.
create function public.research_scrub() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 with recursive affected(id) as (
  select document_id from public.research_citations where evidence_id=old.id
  union select l.document_id from public.research_links l join affected a on l.source_id=a.id
 )
 update public.research_documents set title='',narrative='',limits='',audience='',hypothesis=null,question=null,
  stage=null,customer_role=null,goals=null,needs=null,decisions=null,inclusion=null,exclusion=null,jobs=null,pain=null,
  barriers=null,expectations=null,erased_at=now(),retired_at=coalesce(retired_at,now())
 where id in(select id from affected) and erased_at is null;
 return old;
end $$;
create trigger research_erasure before delete on public.research_evidence for each row execute function public.research_scrub();

create function public.research_restrict() returns trigger language plpgsql security definer set search_path=pg_catalog,public as $$
declare subject uuid;
begin
 if tg_table_name='contacts' then
  subject:=new.id;
  if new.do_not_contact_reason like 'PRIVACY_DELETION:%' then
   delete from public.research_participants where workspace_id=new.workspace_id and
    (subject in (respondent,guardian) or student_id in(select id from public.students where person_id=subject));
   return null;
  end if;
 elsif tg_table_name='privacy_restrictions' then subject:=new.contact_id;
 elsif tg_table_name='students' then
  update public.research_participants set restricted_at=now() where student_id=old.id and restricted_at is null;
  subject:=old.person_id;
 elsif tg_table_name='student_guardian_relationships' then
  update public.research_participants set restricted_at=now() where student_id=old.student_id and guardian=old.guardian_contact_id
    and restricted_at is null;
  return null;
 end if;
 update public.research_participants set restricted_at=now() where restricted_at is null and workspace_id=new.workspace_id
  and (subject in (respondent,guardian) or student_id in(select id from public.students where person_id=subject));
 return null;
end $$;
create trigger research_contact after update of do_not_contact_reason,archived_at on public.contacts
 for each row when(new.archived_at is not null or new.do_not_contact_reason like 'PRIVACY_DELETION:%')
 execute function public.research_restrict();
create trigger research_student after update of archived_at,status,person_id,identity_revoked_at on public.students
 for each row when(not public.student_identity_is_live(new) or new.person_id is distinct from old.person_id)
 execute function public.research_restrict();
create trigger research_restriction after insert or update on public.privacy_restrictions
 for each row when(new.active) execute function public.research_restrict();
create trigger research_guardian after update or delete on public.student_guardian_relationships
 for each row execute function public.research_restrict();
create function public.research_expire() returns int language plpgsql security definer set search_path=pg_catalog,public as $$
declare n int;
begin
 delete from public.research_participants where id in (
  select p.id from public.research_participants p join public.workspaces w on w.id=p.workspace_id
  where p.retain_until<(now() at time zone w.business_timezone)::date
  order by p.retain_until,p.id limit 50 for update of p skip locked
 );
 get diagnostics n=row_count;
 return n;
end $$;
revoke all on function public.research_scrub(),public.research_restrict(),public.research_expire() from public;
grant execute on function public.research_expire() to crm_worker;

alter function public.academic_privacy_records(uuid,uuid) rename to academic_privacy_before_research;
revoke all on function public.academic_privacy_before_research(uuid,uuid) from public,crm_worker;
create function public.academic_privacy_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=pg_catalog,public as $$
declare checked jsonb; subject uuid; ws uuid;
begin
 checked:=public.academic_privacy_before_research(job_id,token);
 select workspace_id,(parameters->>'contactId')::uuid into ws,subject from public.generated_jobs where id=job_id;
 return checked||jsonb_build_object('research',coalesce((
  select jsonb_agg(jsonb_build_object('basis',p.basis,'authorized',p.authorized,'validUntil',p.valid_until,
    'retainUntil',p.retain_until,'withdrawn',p.withdrawn_at,'restricted',p.restricted_at,
    'respondent',subject=p.respondent,'reuse',p.reuse,'recontact',case when subject=p.respondent then p.recontact end,
    'materials',case when subject=p.respondent and p.status='JOINED' and p.restricted_at is null and p.valid_until>=current_date and p.kind='CONTACT' then
      (select jsonb_agg(jsonb_build_object('kind',e.kind,'date',e.observed))
       from public.research_evidence e where e.participant_id=p.id and e.kind not in ('ACTIVITY','FEEDBACK')) end))
  from public.research_participants p where p.workspace_id=ws and (subject in (p.respondent,p.guardian)
   or p.student_id in(select id from public.students where person_id=subject and workspace_id=ws))),'[]'));
end $$;
revoke all on function public.academic_privacy_records(uuid,uuid) from public;
grant execute on function public.academic_privacy_records(uuid,uuid) to crm_worker;
