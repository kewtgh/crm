-- Entity policy decisions are independent from profile activation and from revenue recognition.
-- The absence of an approved decision is the legacy three-person contract, revision zero.
create table public.revenue_control_requests (
 id uuid primary key default gen_random_uuid(),
 workspace_id uuid not null, entity_id uuid not null, revision integer not null check(revision>0),
 kind text not null check(kind in ('MODE','DUTIES')),
 mode text check(mode in ('TWO_PERSON','THREE_PERSON')),
 owner_duties text[] not null default '{}', approver_duties text[] not null default '{}',
 valid_until timestamptz, instrument text not null check(length(btrim(instrument)) between 1 and 200),
 maker uuid not null, checker uuid not null check(maker<>checker),
 submitted timestamptz not null default clock_timestamp(),
 decision text check(decision in ('APPROVE','REJECT','CANCEL')),
 decided_at timestamptz, decided_by uuid, reason text,
 unique(workspace_id,entity_id,revision),
 foreign key(workspace_id,entity_id) references public.revenue_reporting_profiles(workspace_id,reporting_entity_id),
 foreign key(workspace_id,maker) references public.workspace_memberships(workspace_id,user_id),
 foreign key(workspace_id,checker) references public.workspace_memberships(workspace_id,user_id),
 foreign key(workspace_id,decided_by) references public.workspace_memberships(workspace_id,user_id),
 check((kind='MODE' and mode is not null and valid_until is null and cardinality(owner_duties)+cardinality(approver_duties)=0)
  or (kind='DUTIES' and mode is null and valid_until is not null and isfinite(valid_until) and valid_until>submitted
    and cardinality(owner_duties)+cardinality(approver_duties)>0)),
 check(owner_duties <@ array['RECOGNITION_PREPARER','RECOGNITION_REVIEWER','POSTING_AUTHORITY','EVIDENCE_VERIFIER']
   and approver_duties <@ array['RECOGNITION_PREPARER','RECOGNITION_REVIEWER','POSTING_AUTHORITY','EVIDENCE_VERIFIER']),
 check((decision is null and decided_at is null and decided_by is null and reason is null) or
   (decision is not null and decided_at is not null and decided_by is not null and reason is not null
    and length(btrim(reason)) between 1 and 200 and (decision<>'APPROVE' or decided_by=checker)))
);
create unique index revenue_one_pending_control on public.revenue_control_requests(workspace_id,entity_id) where decision is null;
alter table public.revenue_control_requests enable row level security;
revoke all on public.revenue_control_requests from public,crm_app,crm_system,crm_worker;
-- Do not add columns to the assignment row. Open ordinary approvals hash its full JSON.
create table public.revenue_joint_grants (
 request_id uuid not null references public.revenue_control_requests(id),
 assignment_id uuid primary key references public.revenue_authority_assignments(id)
);
alter table public.revenue_joint_grants enable row level security;
revoke all on public.revenue_joint_grants from public,crm_app,crm_system,crm_worker;

create function public.guard_revenue_control() returns trigger language plpgsql set search_path=pg_catalog as $$
begin
 if tg_op='DELETE' or old.decision is not null or new.decision is null or
   (to_jsonb(new)-array['decision','decided_at','decided_by','reason']) is distinct from
   (to_jsonb(old)-array['decision','decided_at','decided_by','reason']) then
  raise exception 'revenue_control_immutable';
 end if;
 return new;
end $$;
create trigger revenue_control_retention before update or delete on public.revenue_control_requests
 for each row execute function public.guard_revenue_control();

-- Private routines are called only by the scoped, definer-rights commands below.
create function public.revenue_control_version(ws uuid,ent uuid) returns integer
language sql stable set search_path=pg_catalog,public as $$
 select coalesce(max(revision),0) from public.revenue_control_requests
 where workspace_id=ws and entity_id=ent and kind='MODE' and decision='APPROVE'
$$;

create function public.revenue_control_mode(ws uuid,ent uuid,ver int) returns text
language sql stable set search_path=pg_catalog,public as $$
 select case when ver=0 then 'THREE_PERSON' else
  (select mode from public.revenue_control_requests where workspace_id=ws and entity_id=ent
   and revision=ver and kind='MODE' and decision='APPROVE') end
$$;

-- The assignment must have existed at the signature and still be live. A later
-- reappointment cannot revive the earlier signature. No global role implies a duty.
create function public.revenue_signer(ws uuid,ent uuid,usr uuid,duty text,signed_at timestamptz) returns boolean
language sql stable set search_path=pg_catalog,public as $$
 select exists(select from public.revenue_authority_assignments a
  join public.workspace_memberships m on m.workspace_id=a.workspace_id and m.user_id=a.user_id
  join app_auth.accounts u on u.id=m.user_id
  where a.workspace_id=ws and a.reporting_entity_id=ent and a.user_id=usr and a.authority=duty
   and a.status='ACTIVE' and a.revoked_at is null and a.effective_from<=signed_at and a.created_at<=signed_at
   and a.effective_from<=statement_timestamp() and (a.effective_to is null or a.effective_to>statement_timestamp())
   and m.status='ACTIVE' and m.role in ('SUPER_ADMIN','ADMIN') and u.status='ACTIVE')
$$;

create function public.revenue_policy_pair(ws uuid,ent uuid,proposer uuid,reviewer uuid,at_time timestamptz)
returns boolean language sql stable set search_path=pg_catalog,public as $$
 select proposer<>reviewer and public.revenue_signer(ws,ent,proposer,'POLICY_OWNER',at_time)
  and public.revenue_signer(ws,ent,reviewer,'POLICY_APPROVER',at_time)
  and exists(select from public.workspace_memberships where workspace_id=ws and user_id in (proposer,reviewer)
    and role='SUPER_ADMIN' and status='ACTIVE')
$$;

create function public.revenue_control_apply(ws uuid,ent uuid,actor uuid,op text,d jsonb) returns jsonb
language plpgsql set search_path=pg_catalog,public as $$
declare r public.revenue_control_requests; seq integer; state text; start_at timestamptz;
begin
 select status into state from public.revenue_reporting_profiles where workspace_id=ws and reporting_entity_id=ent for share;
 if state is null or state not in ('ACTIVE','DRAFT','IN_REVIEW') then raise exception 'revenue_profile_inactive';end if;
 select coalesce(max(revision),0) into seq from public.revenue_control_requests where workspace_id=ws and entity_id=ent;
 if seq is distinct from (d->>'revision')::int or jsonb_typeof(d)<>'object' then raise exception 'revenue_version_conflict';end if;
 if length(btrim(coalesce(d->>'reference',''))) not between 1 and 200 then raise exception 'revenue_input_invalid';end if;
 if op='CONTROL_PROPOSE' then
  if exists(select from public.revenue_control_requests where workspace_id=ws and entity_id=ent and decision is null)
   then raise exception 'revenue_version_conflict';end if;
  r.maker:=actor; r.checker:=(d->>'checker')::uuid; r.kind:=d->>'kind';
  if r.kind='MODE' then
   r.mode:=d->>'mode';
   if (r.mode in ('TWO_PERSON','THREE_PERSON') and d-array['kind','mode','checker','reference','revision']='{}'::jsonb)
      is not true then raise exception 'revenue_input_invalid';end if;
  elsif r.kind='DUTIES' then
   if state<>'ACTIVE' then raise exception 'revenue_profile_inactive';end if;
   if (jsonb_typeof(d->'ownerDuties')='array' and jsonb_typeof(d->'approverDuties')='array'
    and d-array['kind','checker','reference','revision','ownerDuties','approverDuties','until']='{}'::jsonb)
    is not true then raise exception 'revenue_input_invalid';end if;
   r.owner_duties:=array(select jsonb_array_elements_text(d->'ownerDuties'));
   r.approver_duties:=array(select jsonb_array_elements_text(d->'approverDuties'));
   r.valid_until:=(d->>'until')::timestamptz;
   if (isfinite(r.valid_until) and r.valid_until>clock_timestamp()) is not true then raise exception 'revenue_control_expiry';end if;
  else raise exception 'revenue_input_invalid';end if;
 else
  if d-array['id','reference','revision']<>'{}'::jsonb then raise exception 'revenue_input_invalid';end if;
  select * into r from public.revenue_control_requests where workspace_id=ws and entity_id=ent
   and revision=seq and id=(d->>'id')::uuid and decision is null for update;
  if not found then raise exception 'revenue_version_conflict';end if;
  if (op='CONTROL_CANCEL' and actor<>r.maker) or (op='CONTROL_APPROVE' and actor<>r.checker)
   then raise exception 'revenue_authority_required';end if;
  if op='CONTROL_APPROVE' and state<>'ACTIVE' then raise exception 'revenue_profile_inactive';end if;
 end if;
 -- Serialize with staff disablement as well as the workspace revenue lock.
 perform 1 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
  where m.workspace_id=ws and m.user_id in (r.maker,r.checker,actor) order by m.user_id for share of m,a;
 start_at:=clock_timestamp();
 if op in ('CONTROL_PROPOSE','CONTROL_APPROVE') then
  if public.revenue_policy_pair(ws,ent,r.maker,r.checker,coalesce(r.submitted,start_at)) is not true
   then raise exception 'revenue_control_pair';end if;
  if r.kind='DUTIES' then
   if r.valid_until<=start_at then raise exception 'revenue_control_expiry';end if;
   if exists(select from public.revenue_authority_assignments a where workspace_id=ws and reporting_entity_id=ent
     and a.status in ('ACTIVE','IN_REVIEW') and revoked_at is null and (effective_to is null or effective_to>start_at)
     and effective_from<r.valid_until and ((user_id=r.maker and authority=any(r.owner_duties))
       or (user_id=r.checker and authority=any(r.approver_duties))))
    or (select count(distinct x) from unnest(r.owner_duties) x)<>cardinality(r.owner_duties)
    or (select count(distinct x) from unnest(r.approver_duties) x)<>cardinality(r.approver_duties)
    then raise exception 'revenue_control_duplicate';end if;
  end if;
 elsif op='CONTROL_REJECT' and actor<>r.checker and public.revenue_policy_pair(ws,ent,r.maker,r.checker,r.submitted)
   then raise exception 'revenue_authority_required';
 end if;
 if op='CONTROL_PROPOSE' then
  insert into public.revenue_control_requests(workspace_id,entity_id,revision,kind,mode,owner_duties,approver_duties,
     valid_until,instrument,maker,checker,submitted)
   values(ws,ent,seq+1,r.kind,r.mode,coalesce(r.owner_duties,'{}'),coalesce(r.approver_duties,'{}'),
     r.valid_until,d->>'reference',actor,r.checker,start_at) returning * into r;
 else
  update public.revenue_control_requests set decision=substr(op,9),decided_at=start_at,decided_by=actor,reason=d->>'reference'
    where id=r.id returning * into r;
  if r.decision='APPROVE' and r.kind='DUTIES' then
   -- Each duty is conferred by the OTHER signatory. No policy role is assignable here.
   with grants as (insert into public.revenue_authority_assignments(workspace_id,reporting_entity_id,user_id,authority,effective_from,
     effective_to,authority_reference,assigned_by)
    select ws,ent,r.maker,duty,start_at,r.valid_until,r.instrument,r.checker from unnest(r.owner_duties) duty
    union all
    select ws,ent,r.checker,duty,start_at,r.valid_until,r.instrument,r.maker from unnest(r.approver_duties) duty returning id)
   insert into public.revenue_joint_grants select r.id,id from grants;
  end if;
 end if;
 return jsonb_build_object('id',r.id,'revision',r.revision,'decision',r.decision);
end $$;

-- Ordinary appointments, including a third independent poster, still go through
-- guard_revenue_approval. Do not grant the ordinary approver their own duty.
create function public.revenue_staff_action(ws uuid,ent uuid,op text,d jsonb,key text) returns jsonb
language plpgsql set search_path=pg_catalog,public as $$
declare a public.revenue_authority_assignments; staff_id uuid; starts timestamptz:=clock_timestamp();
begin
 if length(btrim(coalesce(d->>'reference',''))) not between 1 and 200 then raise exception 'revenue_input_invalid';end if;
 if op='STAFF_ASSIGN' then
  select u.id into staff_id from app_auth.accounts u join public.workspace_memberships m on m.user_id=u.id
    where m.workspace_id=ws and u.username=d->>'username' and m.status='ACTIVE' and u.status='ACTIVE'
      and m.role in ('ADMIN','SUPER_ADMIN') for share of u,m;
  if staff_id is null then raise exception 'revenue_control_staff';end if;
  if (isfinite((d->>'until')::timestamptz) and (d->>'until')::timestamptz>starts) is not true
    then raise exception 'revenue_control_expiry';end if;
  if (d->>'duty' in ('EVIDENCE_VERIFIER','RECOGNITION_PREPARER','RECOGNITION_REVIEWER','POSTING_AUTHORITY')) is not true
   then raise exception 'revenue_authority_required';end if;
  if exists(select from public.revenue_authority_assignments where workspace_id=ws and reporting_entity_id=ent
    and user_id=staff_id and authority=d->>'duty' and status in ('ACTIVE','IN_REVIEW') and revoked_at is null
    and (effective_to is null or effective_to>starts)) then raise exception 'revenue_control_duplicate';end if;
  return public.revenue_foundation_command(ent,'AUTHORITY_ASSIGN',gen_random_uuid(),null,jsonb_build_object(
    'user_id',staff_id,'authority',d->>'duty','effective_from',starts,'effective_to',d->>'until','reference',d->>'reference'),key);
 end if;
 select * into a from public.revenue_authority_assignments where workspace_id=ws and reporting_entity_id=ent
  and id=(d->>'id')::uuid and authority in ('EVIDENCE_VERIFIER','RECOGNITION_PREPARER','RECOGNITION_REVIEWER','POSTING_AUTHORITY')
  and revision=(d->>'revision')::int for update;
 if not found then raise exception 'revenue_version_conflict';end if;
 if op='STAFF_REVOKE' and a.status='ACTIVE' then
  -- A joint signatory may withdraw only the grant they gave the other
  -- signatory. The ordinary command still forbids changing one's own duty.
  if a.assigned_by=app_auth.current_user_id() and a.user_id<>a.assigned_by and exists(
    select from public.revenue_joint_grants where assignment_id=a.id) then
   update public.revenue_authority_assignments set status='REVOKED',revoked_at=clock_timestamp(),revision=revision+1,
     authority_reference=d->>'reference' where id=a.id;
   return jsonb_build_object('id',a.id,'revision',a.revision+1);
  end if;
  if not public.revenue_has_authority(ent,'POLICY_APPROVER') then raise exception 'revenue_authority_required';end if;
  return public.revenue_foundation_command(ent,'AUTHORITY_REVOKE',a.id,a.revision,jsonb_build_object('reference',d->>'reference'),key);
 end if;
 if op not in ('STAFF_APPROVE','STAFF_REJECT') or a.status<>'IN_REVIEW' then raise exception 'revenue_version_conflict';end if;
 if op='STAFF_APPROVE' and (a.effective_to<=starts or not public.revenue_signer(ws,ent,a.assigned_by,'POLICY_OWNER',a.created_at)
     or not exists(select from public.workspace_memberships m join app_auth.accounts u on u.id=m.user_id where m.workspace_id=ws
      and u.id=a.user_id and m.status='ACTIVE' and u.status='ACTIVE' and m.role in ('ADMIN','SUPER_ADMIN') for share of m,u))
    then raise exception 'revenue_control_staff';end if;
 return public.decide_revenue_approval(a.approval_reference,a.revision,case when op='STAFF_APPROVE' then 'APPROVED' else 'REJECTED' end,d->>'reference',key);
end $$;

create function public.revenue_control_snapshot(ws uuid,ent uuid,actor uuid) returns jsonb
language sql stable set search_path=pg_catalog,public as $$
 with current_version as (select public.revenue_control_version(ws,ent) v),
 roster as materialized (
  select d.id,d.authority duty,d.user_id person,d.revision,d.user_id=actor mine,
   d.assigned_by<>actor and d.user_id<>actor independent,
   d.user_id<>actor and (public.revenue_has_authority(ent,'POLICY_APPROVER') or
     (d.assigned_by=actor and exists(select from public.revenue_joint_grants j where j.assignment_id=d.id))) revocable,d.authority_reference basis,
   case when m.status='ACTIVE' and u.status='ACTIVE' and m.role in ('ADMIN','SUPER_ADMIN') then u.username end as name,
   d.effective_from,d.effective_to,
   case when d.status in ('REVOKED','REJECTED') or d.revoked_at is not null then d.status
     when d.effective_to<=statement_timestamp() then 'EXPIRED'
     when m.status<>'ACTIVE' or u.status<>'ACTIVE' or m.role not in ('ADMIN','SUPER_ADMIN') then 'INACTIVE'
     when d.status='IN_REVIEW' then 'IN_REVIEW'
     when d.effective_from>statement_timestamp() then 'FUTURE' else 'ACTIVE' end as state
   from public.revenue_authority_assignments d join public.workspace_memberships m using(workspace_id,user_id)
    join app_auth.accounts u on u.id=m.user_id
   where d.workspace_id=ws and d.reporting_entity_id=ent
 ), decisions as (
  select r.id,r.kind,r.mode,r.revision,r.instrument,r.submitted,r.decision,r.reason,r.decided_at,r.valid_until,r.owner_duties,r.approver_duties,
    (select name from roster where person=r.maker limit 1) as proposer,
    (select name from roster where person=r.checker limit 1) as reviewer,
    r.maker=actor mine,r.checker=actor assigned, public.revenue_policy_pair(ws,ent,r.maker,r.checker,r.submitted)
      and (r.valid_until is null or r.valid_until>statement_timestamp()) valid
   from public.revenue_control_requests r where r.workspace_id=ws and r.entity_id=ent order by revision desc limit 20
 )
 select jsonb_build_object('version',v,'mode',public.revenue_control_mode(ws,ent,v),
   'effective',(select jsonb_build_object('basis',instrument,'since',decided_at) from public.revenue_control_requests
     where workspace_id=ws and entity_id=ent and revision=v),
   'maker',public.revenue_has_authority(ent,'POLICY_OWNER'),'checker',public.revenue_has_authority(ent,'POLICY_APPROVER'),
   'history',coalesce((select jsonb_agg(d order by revision desc) from decisions d),'[]'),
   'staff',coalesce((select jsonb_agg(x) from (select *,duty='POLICY_APPROVER' and state='ACTIVE' and
      public.revenue_policy_pair(ws,ent,actor,person,statement_timestamp()) eligible
       from roster order by state in ('ACTIVE','IN_REVIEW') desc,duty,name,id limit 100) x),'[]'),
   'staffed',exists(select from roster p join roster r on r.person<>p.person
     join roster a on a.person<>p.person and (r.person<>a.person or public.revenue_control_mode(ws,ent,v)='TWO_PERSON')
     where p.state='ACTIVE' and r.state='ACTIVE' and a.state='ACTIVE'
      and p.duty='RECOGNITION_PREPARER' and r.duty='RECOGNITION_REVIEWER' and a.duty='POSTING_AUTHORITY'))
 from current_version
$$;

-- Pin the approval contract independently of accounting inputs. Never rewrite a
-- previous digest. The successor names its stale predecessor, so re-evaluating
-- identical financial evidence can still produce a new and unique approval.
alter table public.revenue_recognition_candidates
 add column control_revision integer not null default 0,
 add column control_mode text not null default 'THREE_PERSON' check(control_mode in ('THREE_PERSON','TWO_PERSON')),
 add column financial_digest text,
 add column predecessor_id uuid references public.revenue_recognition_candidates(id);

create function public.revenue_pin_controls() returns trigger
language plpgsql security definer set search_path=pg_catalog,public as $$
begin
 new.control_revision:=public.revenue_control_version(new.workspace_id,new.reporting_entity_id);
 new.control_mode:=public.revenue_control_mode(new.workspace_id,new.reporting_entity_id,new.control_revision);
 new.financial_digest:=new.basis_digest;
 if new.candidate_kind='ORIGINAL' then
  select id into new.predecessor_id from public.revenue_recognition_candidates c
    where c.workspace_id=new.workspace_id and c.reporting_entity_id=new.reporting_entity_id and c.contract_id=new.contract_id
     and c.stable_service_key=new.stable_service_key and c.recognition_unit_key=new.recognition_unit_key
     and c.status='STALE' and c.candidate_kind='ORIGINAL'
    order by c.created_at desc,c.id desc limit 1;
 end if;
 if new.control_revision<>0 or new.predecessor_id is not null then
  new.basis_digest:=public.revenue_digest(jsonb_build_object('financial',new.financial_digest,
   'controls',new.control_revision,'mode',new.control_mode,'predecessor',new.predecessor_id));
 end if;
 return new;
end $$;
create trigger revenue_pin_controls before insert on public.revenue_recognition_candidates
 for each row execute function public.revenue_pin_controls();

create function public.revenue_control_current(c public.revenue_recognition_candidates) returns boolean
language sql stable set search_path=pg_catalog,public as $$
 select exists(select from public.recognized_revenue_facts f where f.candidate_id=c.id) or
   (c.control_revision=public.revenue_control_version(c.workspace_id,c.reporting_entity_id)
    and public.revenue_signer(c.workspace_id,c.reporting_entity_id,c.created_by,'RECOGNITION_PREPARER',c.created_at)
    and (c.status<>'APPROVED' or public.revenue_signer(c.workspace_id,c.reporting_entity_id,c.reviewed_by,'RECOGNITION_REVIEWER',c.reviewed_at)))
$$;

create function public.revenue_independent_poster(preparer uuid,reviewer uuid,poster uuid,mode text) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select (poster<>preparer and reviewer<>preparer and (poster<>reviewer or mode='TWO_PERSON')) is true
$$;

-- Patches below target the effective bodies (including the R5F function renamed
-- in 175). Fail installation on drift. CREATE OR REPLACE retains the existing ACL.
do $install$
declare change record; body text;
begin
 for change in select * from (values
 ('revenue_admin_configuration_read()', $old$'can_submit',p.status='DRAFT'$old$,
  $new$'controls',public.revenue_control_snapshot(ws,p.reporting_entity_id,actor),
     'can_submit',p.status='DRAFT'$new$),
 ('revenue_admin_configuration_command(text,uuid,jsonb,text)', $old$-- Check visibility$old$,
  $new$if command in ('CONTROL_PROPOSE','CONTROL_APPROVE','CONTROL_REJECT','CONTROL_CANCEL',
       'STAFF_ASSIGN','STAFF_APPROVE','STAFF_REJECT','STAFF_REVOKE') then
   if not (command='STAFF_REVOKE' and public.revenue_has_authority(entity,'POLICY_OWNER'))
    and not public.revenue_signer(ws,entity,actor,case when command in ('CONTROL_PROPOSE','CONTROL_CANCEL','STAFF_ASSIGN')
       then 'POLICY_OWNER' else 'POLICY_APPROVER' end,clock_timestamp()) then raise exception 'revenue_authority_required';end if;
   result:=public.commission_receipt(request_key,'REVENUE_ADMIN_CONFIGURATION',payload);
   if result is not null then return result;end if;
   if command like 'CONTROL%' then result:=public.revenue_control_apply(ws,entity,actor,command,data);
   else result:=public.revenue_staff_action(ws,entity,command,data,request_key||':duty');end if;
   perform public.revenue_audit('REVENUE_'||command,(result->>'id')::uuid,
    jsonb_build_object('entity',entity,'revision',result->'revision','receipt',request_key));
   return public.commission_finish(request_key,'REVENUE_ADMIN_CONFIGURATION',payload,result);
  end if;
  -- Check visibility$new$),

 ('revenue_candidate_current(uuid)', $old$return c.basis_digest=b->>'digest';$old$,
  $new$return coalesce(c.financial_digest,c.basis_digest)=b->>'digest' and public.revenue_control_current(c);$new$),
 ('revenue_ui_health(uuid)', $old$c.basis_digest<>b->>'digest'$old$,
  $new$coalesce(c.financial_digest,c.basis_digest)<>b->>'digest'$new$),
 ('revenue_ui_health(uuid)', $old$if not found then return jsonb_build_object$old$,
  $new$if found and not public.revenue_control_current(c) then
   return jsonb_build_object('health','STALE','reason','revenue_control_changed');
  end if;
  if not found then return jsonb_build_object$new$),
 ('revenue_candidate_command(uuid,text,uuid,integer,jsonb,text)',
  $old$and basis_digest=basis->>'digest';$old$,
  $new$and coalesce(financial_digest,basis_digest)=basis->>'digest'
    and status<>'STALE' and candidate_kind='ORIGINAL' order by created_at desc,id desc limit 1;$new$),
 ('revenue_candidate_command(uuid,text,uuid,integer,jsonb,text)',
  $old$'revision',c.revision+1,'digest',c.basis_digest$old$,
  $new$'revision',c.revision+1,'digest',c.basis_digest,'control',c.control_mode,'controlRevision',c.control_revision$new$),
 ('guard_revenue_candidate_approval()', $old$'reviewer',new.decided_by$old$,
  $new$'reviewer',new.decided_by,'control',c.control_mode,'controlRevision',c.control_revision$new$),
 ('revenue_post_candidate(uuid,uuid,integer,text,text)', $old$if actor=c.created_by or actor=c.reviewed_by then$old$,
  $new$perform 1 from public.workspace_memberships m join app_auth.accounts u on u.id=m.user_id
   where m.workspace_id=c.workspace_id and m.user_id in (actor,c.created_by,c.reviewed_by) order by m.user_id for share of m,u;
  if not public.revenue_signer(c.workspace_id,entity,actor,'POSTING_AUTHORITY',clock_timestamp()) then
   raise exception 'revenue_authority_required';end if;
  if not public.revenue_control_current(c) then raise exception 'revenue_stale_basis';end if;
  if not public.revenue_independent_poster(c.created_by,c.reviewed_by,actor,c.control_mode) then$new$),
 ('revenue_post_candidate(uuid,uuid,integer,text,text)', $old$'poster',actor$old$,
  $new$'poster',actor,'control',c.control_mode,'controlRevision',c.control_revision$new$),
 ('revenue_selected_workspace(uuid,uuid,integer,jsonb)', $old$poster and c.created_by<>actor and c.reviewed_by<>actor$old$,
  $new$poster and public.revenue_independent_poster(c.created_by,c.reviewed_by,actor,c.control_mode)$new$),
 ('revenue_selected_workspace(uuid,uuid,integer,jsonb)', $old$f.source_basis_digest,t.current_amount$old$,
  $new$f.source_basis_digest,rc.control_mode,rc.control_revision,t.current_amount$new$),
 ('revenue_selected_workspace(uuid,uuid,integer,jsonb)', $old$from public.recognized_revenue_facts f join public.contracts ct$old$,
  $new$from public.recognized_revenue_facts f join public.revenue_recognition_candidates rc on rc.id=f.candidate_id
    join public.contracts ct$new$),

 -- A verified policy owner can be either administrator. In both directions one
 -- of the signatories must be an active SUPER_ADMIN. Check again at decision.
 ('economic_policy_request(jsonb,uuid)', $old$maker:=public.current_crm_role()='SUPER_ADMIN' and$old$,
  $new$maker:=public.current_crm_role() in ('ADMIN','SUPER_ADMIN') and$new$),
 ('economic_policy_request(jsonb,uuid)', $old$r.user_id id,coalesce$old$,
  $new$r.user_id id,public.revenue_policy_pair(ws,ent,actor,r.user_id,clock_timestamp()) eligible,coalesce$new$),
 ('economic_policy_request(jsonb,uuid)', $old$if op<>'READ' then perform pg_advisory_xact_lock$old$,
  $new$if op<>'READ' then
   perform pg_advisory_xact_lock(hashtextextended('revenue:'||ws::text,0));
   perform pg_advisory_xact_lock$new$),
 ('economic_policy_request(jsonb,uuid)', $old$select * into prior from public.mutation_receipts$old$,
  $new$if op in ('PREVIEW','SUBMIT') and public.revenue_policy_pair(ws,ent,actor,(cmd->>'reviewer')::uuid,clock_timestamp()) is not true
   then raise exception 'POLICY_DENIED';end if;
  if op='APPROVE' and not exists(select from public.economic_policy_requests x where x.workspace_id=ws and x.entity_id=ent
    and x.id=(cmd->>'id')::uuid and x.reviewer=actor and public.revenue_policy_pair(ws,ent,x.issuer,actor,x.submitted))
   then raise exception 'POLICY_DENIED';end if;
  select * into prior from public.mutation_receipts$new$),
 ('economic_policy_request(jsonb,uuid)',
  $old$perform 1 from public.workspace_memberships where workspace_id=ws and user_id=p.issuer and status='ACTIVE' and role='SUPER_ADMIN' for share;
   if not found then raise exception 'POLICY_DENIED';end if;$old$,
  $new$perform 1 from public.workspace_memberships m join app_auth.accounts u on u.id=m.user_id
     where m.workspace_id=ws and m.user_id in (p.issuer,actor) order by m.user_id for share of m,u;
   if public.revenue_policy_pair(ws,ent,p.issuer,actor,p.submitted) is not true then raise exception 'POLICY_DENIED';end if;$new$),
 ('configure_economic_mandate(uuid,uuid,integer,text,text,text,uuid,uuid,timestamptz,timestamptz,uuid,boolean)',
  $old$maker<>checker$old$, $new$maker<>checker and public.revenue_policy_pair(ws,ent,maker,checker,clock_timestamp())$new$),
 ('current_mandate(uuid,uuid)', $old$where m.enabled$old$,
  $new$where public.revenue_policy_pair(ws,ent,a.issuer,a.reviewer,a.recorded) and m.enabled$new$)
 ) patches(signature,anchor,replacement) loop
  body:=replace(pg_get_functiondef(('public.'||change.signature)::regprocedure),chr(13),'');
  if strpos(body,change.anchor)=0 then raise exception 'Revenue contract drift in %',change.signature;end if;
  execute replace(body,change.anchor,change.replacement);
 end loop;
end $install$;

revoke all on function public.guard_revenue_control(),public.revenue_pin_controls(),
 public.revenue_control_version(uuid,uuid), public.revenue_control_mode(uuid,uuid,integer),
 public.revenue_signer(uuid,uuid,uuid,text,timestamptz),public.revenue_policy_pair(uuid,uuid,uuid,uuid,timestamptz),
 public.revenue_control_apply(uuid,uuid,uuid,text,jsonb),public.revenue_control_snapshot(uuid,uuid,uuid),
 public.revenue_staff_action(uuid,uuid,text,jsonb,text),
 public.revenue_control_current(public.revenue_recognition_candidates),
 public.revenue_independent_poster(uuid,uuid,uuid,text)
from public,crm_app,crm_system,crm_worker;
