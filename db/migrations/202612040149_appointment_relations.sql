set search_path=public,app_auth,extensions;

-- Typed links are authoritative here. Appointment legacy columns remain as historical
-- evidence and for the untyped label accepted by the old creation contract.
alter table public.appointments add unique (workspace_id,id);
create table public.appointment_relations (
 workspace_id uuid not null,
 appointment_id uuid not null,
 relation_type text not null check (relation_type in ('CONTACT','ORGANIZATION','USER')),
 relation_id uuid not null,
 historical boolean not null default false,
 primary key(workspace_id,appointment_id,relation_type,relation_id),
 foreign key(workspace_id,appointment_id) references public.appointments(workspace_id,id) on delete cascade
);
create index appointment_relations_target_idx
 on public.appointment_relations(workspace_id,relation_type,relation_id,appointment_id);
alter table public.appointment_relations enable row level security;
revoke all on public.appointment_relations from public,crm_app,crm_worker,crm_system;

create function public.calendar_target_live(ws uuid,kind text,target uuid) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
 select case kind
   when 'CONTACT' then exists(select 1 from public.contacts c where c.workspace_id=ws and c.id=target and public.contact_identity_is_live(c))
   when 'ORGANIZATION' then exists(select 1 from public.organizations o where o.workspace_id=ws and o.id=target and o.archived_at is null)
   when 'USER' then public.calendar_member_active(ws,target)
   else false end
$$;
create function public.calendar_target_access(ws uuid,kind text,target uuid,edit boolean) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
 select ws=public.current_workspace_id() and public.is_workspace_member(ws) and
   case kind
     when 'CONTACT' then public.contact_record_access(target,edit)
     when 'ORGANIZATION' then exists(select 1 from public.organizations o where o.workspace_id=ws and o.id=target
       and o.archived_at is null and public.can_access_owned_record(ws,kind,target,o.owner_id,edit))
     when 'USER' then public.calendar_member_active(ws,target)
     else false end
$$;
insert into public.appointment_relations(workspace_id,appointment_id,relation_type,relation_id,historical)
 select a.workspace_id,a.id,a.related_type,a.related_id,not public.calendar_target_live(a.workspace_id,a.related_type,a.related_id)
 from public.appointments a where a.related_id is not null and a.related_type in ('CONTACT','ORGANIZATION','USER');

create function public.calendar_is_invited(ws uuid,event uuid,actor uuid) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
 select exists(select 1 from public.appointment_relations r where r.workspace_id=ws and r.appointment_id=event
   and r.relation_type='USER' and r.relation_id=actor and not r.historical)
   and public.calendar_member_active(ws,actor)
$$;
create function public.calendar_appointment_visible(ws uuid,event uuid) returns boolean
language sql stable security definer set search_path=public,app_auth as $$
 select ws=public.current_workspace_id() and public.is_workspace_member(ws) and exists(
   select 1 from public.appointments a where a.workspace_id=ws and a.id=event and a.archived_at is null and (
     public.calendar_is_invited(ws,event,app_auth.current_user_id()) or
     (public.can_access_owned_record(ws,'APPOINTMENT',a.id,a.owner_id,false) and not exists(
       select 1 from public.appointment_relations r join public.contacts c on c.workspace_id=ws and c.id=r.relation_id
       where r.workspace_id=ws and r.appointment_id=event and r.relation_type='CONTACT' and not r.historical
         and public.contact_identity_is_live(c) and not public.contact_owner_access(ws,c.id,c.owner_id,false)
     ))
   )
 )
$$;

drop policy calendar_invited_member_read on public.appointments;
drop policy appointment_contact_boundary on public.appointments;
alter policy "scoped read appointments" on public.appointments using(public.calendar_appointment_visible(workspace_id,id));
revoke select,insert on public.appointments from crm_app;
grant select(id,workspace_id,title_zh,title_en,appointment_type,starts_at,ends_at,channel,reminder_minutes,
 status,completed_at,event_version,created_by,owner_id,created_at,updated_at,archived_at) on public.appointments to crm_app;

-- The table gateway selects whole rows. This invoker view applies appointment RLS
-- while giving it a projection that excludes the frozen legacy reference columns.
create view public.calendar_appointment_records with(security_invoker=true) as
 select id,title_zh,title_en,appointment_type,starts_at,channel,reminder_minutes,status,completed_at,event_version
 from public.appointments;
revoke all on public.calendar_appointment_records from public,crm_worker,crm_system;
grant select on public.calendar_appointment_records to crm_app;

create function public.calendar_read_associations(p_ids uuid[])
returns table(appointment_id uuid,relations jsonb,legacy_label text,incoming boolean,can_edit boolean,unavailable integer,relations_locked boolean)
language sql stable security definer set search_path=public,app_auth as $$
 select a.id,
   coalesce(x.items,'[]'::jsonb),
   case when owned.visible and a.related_type is null and a.related_id is null then a.related_label else '' end,
   a.created_by<>app_auth.current_user_id() and public.calendar_is_invited(a.workspace_id,a.id,app_auth.current_user_id()),
   owned.editable,
   case when owned.visible then x.hidden else 0 end,
   owned.editable and x.restricted
 from public.appointments a
 cross join lateral (select public.can_access_owned_record(a.workspace_id,'APPOINTMENT',a.id,a.owner_id,false) as visible,
   public.can_access_owned_record(a.workspace_id,'APPOINTMENT',a.id,a.owner_id,true) as editable) owned
 cross join lateral (
   select jsonb_agg(jsonb_build_object('type',r.relation_type,'id',r.relation_id,
     'labelZh',coalesce(c.name_zh,o.name_zh,p.display_name_zh,''),'labelEn',coalesce(c.name_en,o.name_en,p.display_name_en,''))
     order by r.relation_type,r.relation_id) filter(where readable.allowed) as items,
     count(*) filter(where not readable.allowed)::integer as hidden,
     coalesce(bool_or(not r.historical and not readable.allowed and
       public.calendar_target_live(r.workspace_id,r.relation_type,r.relation_id)),false) as restricted
   from public.appointment_relations r
   cross join lateral (select not r.historical and public.calendar_target_access(r.workspace_id,r.relation_type,r.relation_id,false) as allowed) readable
   left join public.contacts c on r.relation_type='CONTACT' and c.workspace_id=r.workspace_id and c.id=r.relation_id
   left join public.organizations o on r.relation_type='ORGANIZATION' and o.workspace_id=r.workspace_id and o.id=r.relation_id
   left join public.user_profiles p on r.relation_type='USER' and p.user_id=r.relation_id
   where r.workspace_id=a.workspace_id and r.appointment_id=a.id
 ) x
 where cardinality(p_ids)<=1000 and a.id=any(p_ids) and public.calendar_appointment_visible(a.workspace_id,a.id)
$$;

create function public.calendar_customer_options(p_query text,p_kind text)
returns table(id uuid,label_zh text,label_en text)
language sql stable security definer set search_path=public,app_auth as $$
 select candidate.id,candidate.name_zh,candidate.name_en
 from (
   select c.id,c.name_zh,c.name_en,c.updated_at,concat_ws(' ',c.name_zh,c.name_en) as search
   from public.contacts c where p_kind='CONTACT' and c.workspace_id=public.current_workspace_id()
   union all
   select o.id,o.name_zh,o.name_en,o.updated_at,concat_ws(' ',o.name_zh,o.name_en,o.short_name)
   from public.organizations o where p_kind='ORGANIZATION' and o.workspace_id=public.current_workspace_id()
 ) candidate
 where strpos(lower(candidate.search),lower(left(trim(coalesce(p_query,'')),80)))>0
   and public.calendar_target_access(public.current_workspace_id(),p_kind,candidate.id,true)
 order by candidate.updated_at desc,candidate.id limit 12
$$;

create function public.calendar_normalize_links(p_links jsonb) returns jsonb
language plpgsql immutable set search_path=public as $$
declare canonical jsonb; valid integer;
begin
 if jsonb_typeof(p_links) is distinct from 'array' then raise exception 'appointment_relation_invalid';end if;
 if jsonb_array_length(p_links)>30 then raise exception 'appointment_relation_invalid';end if;
 select count(distinct (p.kind,p.id)),coalesce(jsonb_agg(jsonb_build_object('type',p.kind,'id',p.id) order by p.kind,p.id),'[]')
 into valid,canonical from (
   select entry->>'type' kind,(entry->>'id')::uuid id
   from jsonb_array_elements(p_links) entry
   where entry->>'type' in ('CONTACT','ORGANIZATION','USER') and nullif(entry->>'id','') is not null
 ) p;
 if valid<>jsonb_array_length(p_links) then raise exception 'appointment_relation_invalid';end if;
 return canonical;
exception when invalid_text_representation then raise exception 'appointment_relation_invalid';
end $$;

create function public.calendar_replace_links(ws uuid,event uuid,p_links jsonb) returns void
language plpgsql set search_path=public,app_auth as $$
declare link record; existing boolean; retained_historical boolean;
begin
 -- A full replacement cannot silently remove another user's still-live private relation.
 if exists(select 1 from public.appointment_relations r where r.workspace_id=ws and r.appointment_id=event
   and not r.historical and public.calendar_target_live(ws,r.relation_type,r.relation_id)
   and not public.calendar_target_access(ws,r.relation_type,r.relation_id,false)) then
   raise exception 'appointment_relation_invalid';
 end if;
 for link in select x.type,x.id from jsonb_to_recordset(p_links) x(type text,id uuid) order by x.type,x.id loop
   select not historical,historical into existing,retained_historical
   from public.appointment_relations where workspace_id=ws and appointment_id=event
     and relation_type=link.type and relation_id=link.id;
   if not public.calendar_target_access(ws,link.type,link.id,not coalesce(existing,false)) then
     if link.type='USER' then raise exception 'appointment_member_unavailable';end if;
     raise exception 'appointment_relation_invalid';
   end if;
   case link.type
     when 'CONTACT' then
       if not public.lock_live_contact(ws,link.id,true) then raise exception 'appointment_relation_invalid';end if;
     when 'ORGANIZATION' then
       perform 1 from public.organizations o where o.workspace_id=ws and o.id=link.id and o.archived_at is null for share;
       if not found then raise exception 'appointment_relation_invalid';end if;
     when 'USER' then
       perform 1 from public.workspace_memberships m join app_auth.accounts a on a.id=m.user_id
       where m.workspace_id=ws and a.id=link.id and m.status='ACTIVE' and a.status='ACTIVE' and a.purged_at is null
         and a.last_sign_in_at is not null and not m.must_change_password and not a.must_change_password for share of m,a;
       if not found then raise exception 'appointment_member_unavailable';end if;
   end case;
   if not public.calendar_target_access(ws,link.type,link.id,not coalesce(existing,false)) then
     raise exception 'appointment_relation_invalid';
   end if;
   insert into public.appointment_relations(workspace_id,appointment_id,relation_type,relation_id)
   values(ws,event,link.type,link.id) on conflict do nothing;
   if retained_historical then
     update public.appointment_relations set historical=false where workspace_id=ws and appointment_id=event
       and relation_type=link.type and relation_id=link.id;
   end if;
 end loop;
 -- Unavailable subjects are retained as history. Explicit removals of live links are audited by the command.
 update public.appointment_relations r set historical=true where r.workspace_id=ws and r.appointment_id=event
   and not r.historical and not public.calendar_target_live(ws,r.relation_type,r.relation_id);
 delete from public.appointment_relations r where r.workspace_id=ws and r.appointment_id=event and not r.historical
   and not p_links@>jsonb_build_array(jsonb_build_object('type',r.relation_type,'id',r.relation_id));
end $$;

revoke all on function public.calendar_target_live(uuid,text,uuid),public.calendar_target_access(uuid,text,uuid,boolean),
 public.calendar_is_invited(uuid,uuid,uuid),public.calendar_appointment_visible(uuid,uuid),
 public.calendar_read_associations(uuid[]),public.calendar_customer_options(text,text),public.calendar_normalize_links(jsonb),
 public.calendar_replace_links(uuid,uuid,jsonb) from public,crm_app,crm_worker,crm_system;
grant execute on function public.calendar_appointment_visible(uuid,uuid),public.calendar_read_associations(uuid[]),
 public.calendar_customer_options(text,text) to crm_app;

drop trigger calendar_member_notice on public.appointments;
drop function public.calendar_member_notice();

create function public.calendar_members(ws uuid,event uuid) returns uuid[]
language sql stable set search_path=public as $$
 select array(select r.relation_id from public.appointment_relations r
   where r.workspace_id=ws and r.appointment_id=event and r.relation_type='USER' and not r.historical order by r.relation_id)
$$;
create function public.calendar_reminder_eligible(ws uuid,event uuid,recipient uuid) returns boolean
language sql stable set search_path=public,app_auth as $$
 select exists (
   select 1 from public.appointments a join public.workspace_memberships m on m.workspace_id=ws and m.user_id=recipient
   join app_auth.accounts u on u.id=m.user_id
   where a.workspace_id=ws and a.id=event and a.archived_at is null and a.status='SCHEDULED'
     and m.status='ACTIVE' and u.status='ACTIVE' and u.purged_at is null
     and (a.owner_id=recipient or (recipient=any(public.calendar_members(ws,event)) and public.calendar_member_active(ws,recipient)))
 )
$$;
create function public.calendar_sync_reminders(event uuid,rescheduled boolean) returns void
language plpgsql set search_path=public,app_auth,extensions as $$
declare a public.appointments; recipients uuid[];
begin
 select * into a from public.appointments where id=event;
 if not found then return;end if;
 select array(select distinct candidate from unnest(array[a.owner_id]||public.calendar_members(a.workspace_id,event)) candidate
   where public.calendar_reminder_eligible(a.workspace_id,event,candidate)) into recipients;
 update public.reminders r set status='CANCELLED' where r.workspace_id=a.workspace_id and r.source_type='APPOINTMENT'
   and r.source_id=event and r.status in ('PENDING','FAILED')
   and (rescheduled or not (r.recipient_id=any(recipients)));

 insert into public.reminders(workspace_id,recipient_id,source_type,source_id,reminder_type,scheduled_at)
 select a.workspace_id,recipient,'APPOINTMENT',event,'BEFORE_'||offset_minutes,a.starts_at-make_interval(mins=>offset_minutes)
 from unnest(recipients) recipient cross join (select distinct unnest(a.reminder_minutes) offset_minutes) offsets
 where a.starts_at-make_interval(mins=>offset_minutes)>now()
   and (rescheduled or not exists(select 1 from public.reminders r where r.workspace_id=a.workspace_id and r.source_type='APPOINTMENT'
     and r.source_id=event and r.recipient_id=recipient and r.reminder_type='BEFORE_'||offset_minutes
     and r.status in ('PENDING','FAILED','PROCESSING')))
 on conflict(recipient_id,source_type,source_id,reminder_type,scheduled_at) do update
   set status='PENDING',attempts=0,last_error=null where reminders.status='CANCELLED';
end $$;

create or replace function public.generate_appointment_reminders(target_appointment uuid) returns void
language sql security definer set search_path=public,app_auth as $$
 select public.calendar_sync_reminders(target_appointment,true)
$$;
create or replace function public.appointment_reminder_trigger() returns trigger
language plpgsql security definer set search_path=public,app_auth as $$
begin
 if tg_op='INSERT' then
   perform public.calendar_sync_reminders(new.id,false);
 else
   perform public.calendar_sync_reminders(new.id,new.starts_at is distinct from old.starts_at or new.reminder_minutes is distinct from old.reminder_minutes);
 end if;
 return new;
end $$;
drop trigger appointments_generate_reminders on public.appointments;
create trigger appointments_generate_reminders after insert or update of starts_at,reminder_minutes,status,archived_at,owner_id
 on public.appointments for each row execute function public.appointment_reminder_trigger();

create function public.calendar_send_member_notices(a public.appointments,previous uuid[],timing_changed boolean) returns void
language sql set search_path=public,app_auth as $$
 with current_members as (select public.calendar_members(a.workspace_id,a.id) as members),
 notices as (
   select member,case
     when member<>all(members) or a.status='CANCELLED' then 'cancelled'
     when a.status='COMPLETED' then 'completed'
     when member<>all(previous) then 'invited'
     when timing_changed then 'updated'
     end as notice
   from current_members cross join (select distinct unnest(previous||(select members from current_members)) member) recipients
   where member<>a.created_by and public.calendar_member_active(a.workspace_id,member)
 )
 insert into public.user_notifications(workspace_id,user_id,kind,title_key,body_key,values,source_type,source_id)
 select a.workspace_id,n.member,'CALENDAR_INVITE','calendarInvite.'||n.notice,'calendarInvite.body',
   jsonb_build_object('title',case when p.locale='en' then a.title_en else a.title_zh end,
     'eventVersion',a.event_version,'time',to_char(a.starts_at at time zone timezone.name,'YYYY-MM-DD HH24:MI')||' '||timezone.name),
   'APPOINTMENT',a.id
 from notices n left join public.user_preferences p on p.user_id=n.member
 cross join lateral (select case when p.timezone in ('Asia/Taipei','Asia/Shanghai','Asia/Singapore','Europe/London','America/New_York')
   then p.timezone else 'UTC' end as name) timezone
 where n.notice is not null
$$;

revoke all on function public.calendar_members(uuid,uuid),public.calendar_reminder_eligible(uuid,uuid,uuid),
 public.calendar_sync_reminders(uuid,boolean),public.calendar_send_member_notices(public.appointments,uuid[],boolean)
 from public,crm_app,crm_worker,crm_system;

create function public.create_calendar_appointment(
  title_zh text,
  title_en text,
  event_type text,
  relation_type text,
  relation_id uuid,
  relation_label text,
  starts timestamptz,
  ends timestamptz,
  event_channel text,
  reminders integer[],
  attendees jsonb,
  target_request_key text,
  p_relations jsonb default null
)
returns public.appointments
language plpgsql
security definer
set search_path=public,app_auth,extensions
as $$
declare
  result public.appointments;
  attendee jsonb;
  attendee_row public.appointment_attendees;
  contact public.contacts;
  links jsonb;
  normalized_attendees jsonb:=coalesce(attendees,'[]'::jsonb);
  normalized_request_key text:=trim(coalesce(target_request_key,''));
  request_fingerprint text;
begin
  if app_auth.current_user_id() is null or not public.is_workspace_member(public.current_workspace_id()) then raise exception 'appointment_forbidden';end if;
  if ends<=starts
    or event_type not in ('MEETING','CONSULTATION','FOLLOW_UP','DEADLINE')
    or nullif(trim(title_zh),'') is null
    or nullif(trim(title_en),'') is null
    or length(trim(title_zh))>160
    or length(trim(title_en))>160
    or length(coalesce(event_channel,''))>80
    or length(normalized_request_key) not between 8 and 160
    or jsonb_typeof(normalized_attendees)<>'array'
    or jsonb_array_length(normalized_attendees)>50
    or coalesce(array_length(reminders,1),0)<1
    or exists(select 1 from unnest(reminders) value where value<0 or value>43200) then
    raise exception 'appointment_invalid';
  end if;

  if (relation_type is null)<>(relation_id is null)
    or (p_relations is not null and (relation_type is not null or coalesce(relation_label,'')<>'')) then
    raise exception 'appointment_relation_invalid';
  end if;
  links:=public.calendar_normalize_links(coalesce(p_relations,case when relation_id is null then '[]'::jsonb
    else jsonb_build_array(jsonb_build_object('type',relation_type,'id',relation_id)) end));
  -- Old requests preserve the original fingerprint, including their supplied label.
  request_fingerprint:=encode(extensions.digest(convert_to((jsonb_build_object(
    'titleZh',trim(title_zh),
    'titleEn',trim(title_en),
    'eventType',event_type,
    'relationType',relation_type,
    'relationId',relation_id,
    'relationLabel',coalesce(relation_label,''),
    'starts',starts,
    'ends',ends,
    'channel',coalesce(event_channel,''),
    'reminders',reminders,
    'attendees',normalized_attendees
  )||case when p_relations is null then '{}'::jsonb else jsonb_build_object('relations',links) end)::text,'UTF8'),'sha256'),'hex');

  select appointment.* into result
  from public.appointments appointment
  where appointment.workspace_id=public.current_workspace_id()
    and appointment.created_by=app_auth.current_user_id()
    and appointment.creation_request_key=normalized_request_key;
  if found then
    if result.creation_request_fingerprint is distinct from request_fingerprint then
      raise exception 'appointment_idempotency_conflict';
    end if;
    return result;
  end if;

  insert into public.appointments(
    workspace_id,title_zh,title_en,appointment_type,related_type,related_id,related_label,
    starts_at,ends_at,channel,reminder_minutes,owner_id,created_by,event_version,
    creation_request_key,creation_request_fingerprint
  ) values(
    public.current_workspace_id(),trim(title_zh),trim(title_en),event_type,null,null,
    case when relation_id is null then coalesce(relation_label,'') else '' end,starts,ends,coalesce(event_channel,''),reminders,
    app_auth.current_user_id(),app_auth.current_user_id(),1,
    normalized_request_key,request_fingerprint
  )
  on conflict (workspace_id,created_by,creation_request_key)
    where creation_request_key is not null
  do nothing
  returning * into result;

  if not found then
    select appointment.* into result
    from public.appointments appointment
    where appointment.workspace_id=public.current_workspace_id()
      and appointment.created_by=app_auth.current_user_id()
      and appointment.creation_request_key=normalized_request_key;
    if not found then raise exception 'appointment_idempotency_conflict'; end if;
    if result.creation_request_fingerprint is distinct from request_fingerprint then
      raise exception 'appointment_idempotency_conflict';
    end if;
    return result;
  end if;

  perform public.calendar_replace_links(result.workspace_id,result.id,links);
  perform public.calendar_sync_reminders(result.id,false);
  perform public.calendar_send_member_notices(result,'{}'::uuid[],false);
  insert into public.audit_events(workspace_id,actor_id,entity_type,entity_id,action,after_data)
    values(result.workspace_id,app_auth.current_user_id(),'APPOINTMENT',result.id,'APPOINTMENT_CREATE',
      jsonb_build_object('relations',links,'event_version',result.event_version));

  for attendee in select * from jsonb_array_elements(normalized_attendees) loop
    if nullif(trim(attendee->>'email'),'') is null
      or coalesce((attendee->>'consentConfirmed')::boolean,false)=false then
      raise exception 'appointment_attendee_consent_required';
    end if;
    if nullif(attendee->>'contactId','') is not null then
      select * into contact from public.contacts
        where id=(attendee->>'contactId')::uuid and workspace_id=result.workspace_id;
      if not found
        or contact.email is null
        or lower(contact.email::text)<>lower(trim(attendee->>'email'))
        or not public.contact_channel_allowed(contact.id,'EMAIL','EVENT') then
        raise exception 'appointment_contact_event_consent_required';
      end if;
    end if;
    insert into public.appointment_attendees(
      workspace_id,appointment_id,contact_id,email,name,consent_confirmed,created_by
    ) values(
      result.workspace_id,result.id,nullif(attendee->>'contactId','')::uuid,
      lower(trim(attendee->>'email'))::citext,trim(coalesce(attendee->>'name','')),
      true,app_auth.current_user_id()
    ) returning * into attendee_row;
    insert into public.calendar_deliveries(
      workspace_id,appointment_id,attendee_id,event_version,delivery_type,idempotency_key
    ) values(
      result.workspace_id,result.id,attendee_row.id,1,'INVITE',
      result.id||':'||attendee_row.id||':1:INVITE'
    );
  end loop;
  return result;
end;
$$;

create or replace function public.create_appointment_with_delivery(
 title_zh text,title_en text,event_type text,relation_type text,relation_id uuid,relation_label text,
 starts timestamptz,ends timestamptz,event_channel text,reminders integer[],attendees jsonb,target_request_key text
) returns public.appointments language sql security definer set search_path=public,app_auth as $$
 select public.create_calendar_appointment($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,null)
$$;
revoke all on function public.create_calendar_appointment(text,text,text,text,uuid,text,timestamptz,timestamptz,text,integer[],jsonb,text,jsonb)
 from public,crm_worker,crm_system;
grant execute on function public.create_calendar_appointment(text,text,text,text,uuid,text,timestamptz,timestamptz,text,integer[],jsonb,text,jsonb) to crm_app;

drop function public.mutate_calendar_appointment(uuid,text,integer,text,timestamptz,timestamptz);
create function public.mutate_calendar_appointment(
 target_appointment uuid, action text, expected_event_version integer, p_request_key text,
 starts timestamptz default null, ends timestamptz default null, p_relations jsonb default null
) returns jsonb language plpgsql security definer set search_path=public,app_auth,extensions as $$
declare
 actor uuid:=app_auth.current_user_id(); ws uuid:=public.current_workspace_id();
 item public.appointments; prior public.appointments; receipt public.mutation_receipts;
 fingerprint text; result jsonb; links jsonb; before_links jsonb; previous_members uuid[];
begin
 if actor is null or not public.is_workspace_member(ws) then raise exception 'appointment_forbidden';end if;
 if action is null or action not in ('COMPLETE','UPDATE','CANCEL')
  or expected_event_version is null or expected_event_version<1
  or p_request_key is null or p_request_key<>trim(p_request_key) or length(p_request_key) not between 8 and 160
  or (action='UPDATE' and (starts is null or ends is null or ends<=starts))
  or (action<>'UPDATE' and (starts is not null or ends is not null or p_relations is not null)) then
  raise exception 'appointment_action_invalid';
 end if;
 perform pg_advisory_xact_lock(hashtextextended(ws::text||':calendar-action:'||p_request_key,0));
 -- Recheck current edit access before replaying even an already accepted result.
 select * into item from public.appointments a where a.id=target_appointment and a.workspace_id=ws
  and a.archived_at is null and public.can_access_owned_record(a.workspace_id,'APPOINTMENT',a.id,a.owner_id,true)
  for update;
 if not found then raise exception 'appointment_forbidden';end if;
 if p_relations is not null then links:=public.calendar_normalize_links(p_relations);end if;
 fingerprint:=encode(digest((jsonb_build_array(target_appointment,action,expected_event_version,starts,ends)
   ||case when links is null then '[]'::jsonb else jsonb_build_array(links) end)::text,'sha256'),'hex');
 select * into receipt from public.mutation_receipts r where r.workspace_id=ws and r.request_key=p_request_key;
 if found then
  if receipt.created_by is distinct from actor or receipt.operation<>'CALENDAR_ACTION'
   or receipt.result->>'request_hash' is distinct from fingerprint then raise exception 'appointment_request_conflict';end if;
  return receipt.result->'item';
 end if;
 if item.status<>'SCHEDULED' or item.event_version<>expected_event_version then raise exception 'appointment_state_changed';end if;
 prior:=item;
 previous_members:=public.calendar_members(ws,item.id);
 if links is not null then
   select coalesce(jsonb_agg(jsonb_build_object('type',r.relation_type,'id',r.relation_id) order by r.relation_type,r.relation_id),'[]')
   into before_links from public.appointment_relations r where r.workspace_id=ws and r.appointment_id=item.id and not r.historical;
   perform public.calendar_replace_links(ws,item.id,links);
 end if;
 update public.appointments a set
  starts_at=case when action='UPDATE' then starts else a.starts_at end,
  ends_at=case when action='UPDATE' then ends else a.ends_at end,
  status=case action when 'COMPLETE' then 'COMPLETED' when 'CANCEL' then 'CANCELLED' else 'SCHEDULED' end,
  completed_at=case when action='COMPLETE' then now() else a.completed_at end,
  event_version=a.event_version+1,updated_at=now()
 where a.id=item.id returning a.* into item;
 perform public.calendar_send_member_notices(item,previous_members,item.starts_at is distinct from prior.starts_at or item.ends_at is distinct from prior.ends_at);
 if action='CANCEL' or (action='UPDATE' and (links is null or item.starts_at is distinct from prior.starts_at or item.ends_at is distinct from prior.ends_at)) then
  insert into public.calendar_deliveries(workspace_id,appointment_id,attendee_id,event_version,delivery_type,idempotency_key)
   select ws,item.id,a.id,item.event_version,action,item.id||':'||a.id||':'||item.event_version||':'||action
   from public.appointment_attendees a where a.appointment_id=item.id on conflict do nothing;
 end if;
 result:=to_jsonb(item);
 insert into public.audit_events(workspace_id,actor_id,entity_type,entity_id,action,before_data,after_data)
  values(ws,actor,'APPOINTMENT',item.id,'APPOINTMENT_'||action,
    (to_jsonb(prior)-'related_label'-'related_type'-'related_id')||case when links is null then '{}'::jsonb else jsonb_build_object('relations',before_links) end,
    (result-'related_label'-'related_type'-'related_id')||case when links is null then '{}'::jsonb else jsonb_build_object('relations',links) end);
 insert into public.mutation_receipts(workspace_id,request_key,operation,result,created_by)
  values(ws,p_request_key,'CALENDAR_ACTION',jsonb_build_object('request_hash',fingerprint,'item',result),actor);
 return result;
end $$;
revoke all on function public.mutate_calendar_appointment(uuid,text,integer,text,timestamptz,timestamptz,jsonb) from public,crm_system,crm_worker;
grant execute on function public.mutate_calendar_appointment(uuid,text,integer,text,timestamptz,timestamptz,jsonb) to crm_app;

create or replace function public.process_due_reminders(batch_size integer default 50)
returns integer
language plpgsql
security definer
set search_path=public,app_auth,extensions
as $$
declare
  processed integer:=0;
  item public.reminders;
  preference public.user_preferences;
  wants_email boolean;
  wants_in_app boolean;
  local_time time;
  quiet boolean;
begin
  update public.reminders set
    status='FAILED',last_error='STALE_PROCESSING_RECOVERED'
  where status='PROCESSING' and scheduled_at<now()-interval '15 minutes';

  for item in
    select * from public.reminders
    where status in ('PENDING','FAILED') and scheduled_at<=now() and attempts<5
    order by scheduled_at for update skip locked limit greatest(1,least(batch_size,200))
  loop
    if item.source_type='APPOINTMENT' and not public.calendar_reminder_eligible(item.workspace_id,item.source_id,item.recipient_id) then
      update public.reminders set status='CANCELLED' where id=item.id;
      continue;
    end if;
    select * into preference from public.user_preferences where user_id=item.recipient_id;
    local_time:=(now() at time zone coalesce(preference.timezone,'UTC'))::time;
    quiet:=preference.quiet_hours_start is not null and preference.quiet_hours_end is not null
      and case when preference.quiet_hours_start<=preference.quiet_hours_end
        then local_time>=preference.quiet_hours_start and local_time<preference.quiet_hours_end
        else local_time>=preference.quiet_hours_start or local_time<preference.quiet_hours_end end;
    if quiet then
      update public.reminders set scheduled_at=now()+interval '30 minutes' where id=item.id;
      continue;
    end if;
    update public.reminders set status='PROCESSING',attempts=attempts+1 where id=item.id;
    wants_in_app:=coalesce((preference.notifications->'tasks'->>'inApp')::boolean,true);
    wants_email:=coalesce((preference.notifications->'tasks'->>'email')::boolean,false);
    if wants_in_app then
      insert into public.user_notifications(
        workspace_id,user_id,kind,title_key,body_key,values,source_type,source_id
      ) values(
        item.workspace_id,item.recipient_id,'REMINDER','notification.reminder.title',
        'notification.reminder.body',jsonb_build_object('type',item.reminder_type),
        item.source_type,item.source_id
      );
    end if;
    if wants_email then
      insert into public.notification_outbox(
        workspace_id,recipient_id,channel,template_key,payload
      ) values(
        item.workspace_id,item.recipient_id,'EMAIL','reminder',
        jsonb_build_object('reminderId',item.id,'locale',coalesce(preference.locale,'zh-CN'),
          'timezone',coalesce(preference.timezone,'UTC'))
      );
    end if;
    update public.reminders set
      status='DELIVERED',delivered_at=now(),last_error=null where id=item.id;
    processed:=processed+1;
  end loop;
  return processed;
end;
$$;

CREATE OR REPLACE FUNCTION public.customer_timeline(target_organization uuid, page_number integer DEFAULT 1, page_size integer DEFAULT 20, event_types text[] DEFAULT NULL::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'app_auth', 'extensions'
AS $function$
declare result jsonb; organization public.organizations; offset_rows integer:=greatest(0,(greatest(page_number,1)-1)*least(greatest(page_size,1),50)); limit_rows integer:=least(greatest(page_size,1),50);
begin
  select * into organization from public.organizations where id=target_organization and workspace_id=public.current_workspace_id();
  if not found or not public.can_access_owned_record(organization.workspace_id,'ORGANIZATION',organization.id,organization.owner_id,false) then raise exception 'timeline_not_authorized'; end if;
  with events as (
    select o.created_at occurred_at,'ORGANIZATION' event_type,o.id entity_id,o.name_zh title_zh,o.name_en title_en,o.status summary,jsonb_build_object('href','/schools/'||o.id) metadata from public.organizations o where o.id=organization.id
    union all select c.created_at,'CONTACT',c.id,c.name_zh,c.name_en,coalesce(c.email::text,c.phone,''),jsonb_build_object('href','/people/'||c.id) from public.contact_visible_records c where c.organization_id=organization.id
    union all select op.created_at,'OPPORTUNITY',op.id,op.title_zh,op.title_en,op.stage,jsonb_build_object('amount',op.amount,'currency',op.currency,'href','/opportunities') from public.opportunities op where op.organization_id=organization.id
    union all select t.created_at,'TASK',t.id,t.title_zh,t.title_en,t.status,jsonb_build_object('href','/tasks') from public.crm_tasks t where (t.related_type='ORGANIZATION' and t.related_id=organization.id) or (t.related_type='CONTACT' and t.related_id in (select id from public.contact_visible_records where organization_id=organization.id))
    union all select a.occurred_at,'ACTIVITY',a.id,a.summary_zh,a.summary_en,a.activity_type,jsonb_build_object('href','/schools/'||organization.id) from public.crm_activities a where a.organization_id=organization.id and (a.contact_id is null or public.contact_record_access(a.contact_id,false))
    union all select a.starts_at,'APPOINTMENT',a.id,a.title_zh,a.title_en,a.status,jsonb_build_object('href','/calendar?event='||a.id)
    from public.appointments a where a.workspace_id=organization.workspace_id and public.calendar_appointment_visible(a.workspace_id,a.id)
      and exists(select 1 from public.appointment_relations l where l.workspace_id=a.workspace_id and l.appointment_id=a.id and not l.historical
        and ((l.relation_type='ORGANIZATION' and l.relation_id=organization.id)
          or (l.relation_type='CONTACT' and l.relation_id in (select id from public.contact_visible_records where organization_id=organization.id))))
    union all select c.created_at,'CONTRACT',c.id,c.contract_number,c.contract_number,c.status,jsonb_build_object('amount',c.contract_value,'currency',c.currency,'href','/contracts') from public.contracts c where c.organization_id=organization.id
    union all select p.coalesce_paid,p.event_type,p.entity_id,p.title_zh,p.title_en,p.summary,p.metadata from (select coalesce(pay.paid_at,pay.created_at) coalesce_paid,'PAYMENT'::text event_type,pay.id entity_id,coalesce(pay.reference,'') title_zh,coalesce(pay.reference,'') title_en,pay.status summary,jsonb_build_object('amount',pay.amount,'currency',pay.currency,'href','/finance') metadata from public.payments pay join public.contracts c on c.id=pay.contract_id where c.organization_id=organization.id) p
    union all select r.achieved_at,'RELATIONSHIP',r.id,r.milestone_type,r.milestone_type,r.evidence_status,jsonb_build_object('note',r.evidence_note,'href','/sales/performance') from public.relationship_milestones r where r.organization_id=organization.id
    union all select ar.created_at,'APPROVAL',ar.id,ar.request_number,ar.request_number,ar.status,jsonb_build_object('requestType',ar.request_type,'href','/admin/approvals') from public.approval_requests ar where (ar.business_object_type='ORGANIZATION' and ar.business_object_id=organization.id::text) or (ar.business_object_type='CONTRACT' and ar.business_object_id in (select id::text from public.contracts where organization_id=organization.id)) or (ar.business_object_type='QUOTE' and ar.business_object_id in (select id::text from public.quotes where organization_id=organization.id))
  ), filtered as (select * from events where event_types is null or event_type=any(event_types))
  select jsonb_build_object('items',coalesce((select jsonb_agg(jsonb_build_object('occurredAt',occurred_at,'type',event_type,'entityId',entity_id,'titleZh',title_zh,'titleEn',title_en,'summary',summary,'metadata',metadata) order by occurred_at desc,entity_id) from (select * from filtered order by occurred_at desc,entity_id limit limit_rows offset offset_rows) page),'[]'::jsonb),'total',(select count(*) from filtered),'page',greatest(page_number,1),'pageSize',limit_rows) into result;
  return result;
end; $function$;

create or replace function public.privacy_scope_snapshot(target_contact uuid,target_workspace uuid)
returns jsonb
language sql stable security definer set search_path=public,app_auth,extensions
as $$
  select jsonb_build_object(
    'contactId',c.id,
    'contact',1,
    'consents',(select count(*) from public.contact_consents x where x.workspace_id=target_workspace and x.contact_id=c.id),
    'activities',(select count(*) from public.crm_activities x where x.workspace_id=target_workspace and x.contact_id=c.id),
    'opportunities',(select count(*) from public.opportunities x where x.workspace_id=target_workspace and x.primary_contact_id=c.id),
    'appointments',(select count(*) from (
      select x.appointment_id from public.appointment_attendees x where x.workspace_id=target_workspace and x.contact_id=c.id
      union select r.appointment_id from public.appointment_relations r where r.workspace_id=target_workspace and r.relation_type='CONTACT' and r.relation_id=c.id
    ) subject_appointments),
    'householdMemberships',(select count(*) from public.household_members x where x.workspace_id=target_workspace and x.contact_id=c.id),
    'guardianRelationships',(select count(*) from public.student_guardian_relationships x where x.workspace_id=target_workspace and x.guardian_contact_id=c.id),
    'studentRecords',(select count(*) from public.students x where x.workspace_id=target_workspace and x.person_id=c.id),
    'capturedAt',now()
  ) from public.contacts c where c.id=target_contact and c.workspace_id=target_workspace;
$$;

create function public.calendar_privacy_records(job_id uuid,token uuid) returns jsonb
language plpgsql stable security definer set search_path=public,app_auth as $$
declare job public.generated_jobs; subject uuid;
begin
 select * into job from public.generated_jobs where id=job_id and job_type='PRIVACY_EXPORT' and status='PROCESSING'
   and lease_token=token and lease_expires_at>=now();
 if job.id is null then raise exception 'worker_lease_lost';end if;
 select requester_contact_id into subject from public.privacy_requests
   where id=job.privacy_request_id and workspace_id=job.workspace_id and identity_status='VERIFIED';
 if subject is null or subject::text<>job.parameters->>'contactId' then raise exception 'privacy_scope_invalid';end if;
 return coalesce((
   select jsonb_agg(jsonb_build_object('id',a.id,'starts_at',a.starts_at,'ends_at',a.ends_at,'status',a.status,
     'appointment_type',a.appointment_type) order by a.starts_at,a.id)
   from public.appointment_relations r join public.appointments a on a.id=r.appointment_id and a.workspace_id=r.workspace_id
   where r.workspace_id=job.workspace_id and r.relation_type='CONTACT' and r.relation_id=subject
 ),'[]');
end $$;
revoke all on function public.calendar_privacy_records(uuid,uuid) from public,crm_app;
grant execute on function public.calendar_privacy_records(uuid,uuid) to crm_worker,crm_system;

create function public.detach_calendar_links_for_contact_privacy() returns trigger
language plpgsql security definer set search_path=public as $$
begin
 if exists(select 1 from public.privacy_requests r join public.privacy_executions e on e.request_id=r.id and e.workspace_id=r.workspace_id
   where r.workspace_id=new.workspace_id and r.requester_contact_id=new.id and r.identity_status='VERIFIED'
     and e.request_type='DELETION' and e.status='PROCESSING' and new.do_not_contact_reason='PRIVACY_DELETION:'||r.id) then
   delete from public.appointment_relations where workspace_id=new.workspace_id and relation_type='CONTACT' and relation_id=new.id;
 end if;
 return new;
end $$;
revoke all on function public.detach_calendar_links_for_contact_privacy() from public,crm_app,crm_worker,crm_system;
create trigger detach_calendar_links_for_contact_privacy after update of do_not_contact_reason on public.contacts
 for each row when (new.do_not_contact_reason like 'PRIVACY_DELETION:%' and old.do_not_contact_reason is distinct from new.do_not_contact_reason)
 execute function public.detach_calendar_links_for_contact_privacy();

create function public.calendar_reassign_target(ws uuid,kind text,source_id uuid,target_id uuid) returns void
language plpgsql set search_path=public as $$
declare moved uuid[];
begin
 with removed as (
   delete from public.appointment_relations where workspace_id=ws and relation_type=kind and relation_id=source_id
     and not historical returning appointment_id
 ), inserted as (
   insert into public.appointment_relations(workspace_id,appointment_id,relation_type,relation_id)
   select ws,r.appointment_id,kind,target_id from removed r
   on conflict(workspace_id,appointment_id,relation_type,relation_id) do update set historical=false returning appointment_id
 ) select array(select appointment_id from inserted) into moved;
 update public.appointments a set event_version=a.event_version+1,updated_at=now()
 where a.workspace_id=ws and a.id=any(moved) and a.status='SCHEDULED' and a.archived_at is null;
end $$;
revoke all on function public.calendar_reassign_target(uuid,text,uuid,uuid) from public,crm_app,crm_worker,crm_system;

create or replace function public.merge_duplicate_records(
  resource text,target_record uuid,source_record uuid,field_choices jsonb default '{}'::jsonb
)
returns uuid
language plpgsql security definer set search_path=public,app_auth,extensions
as $$
declare
  normalized text:=upper(resource);
  target_contact public.contacts;source_contact public.contacts;
  target_org public.organizations;source_org public.organizations;
  source_consent public.contact_consents;
  target_consent public.contact_consents;
begin
  if public.current_crm_role() not in ('SUPER_ADMIN','ADMIN','SALES_DIRECTOR','SALES_MANAGER')
    or target_record=source_record then
    raise exception 'duplicate_merge_not_authorized';
  end if;
  if normalized='CONTACTS' then
    if exists(select 1 from jsonb_object_keys(field_choices) as choices(key)
      where key not in ('nameZh','nameEn','email','phone','title','status')) then
      raise exception 'duplicate_field_choice_invalid';
    end if;
    select * into target_contact from public.contacts
      where id=target_record and workspace_id=public.current_workspace_id() for update;
    select * into source_contact from public.contacts
      where id=source_record and workspace_id=public.current_workspace_id() for update;
    if target_contact.id is null or source_contact.id is null
      or not public.can_access_owned_record(target_contact.workspace_id,'CONTACT',target_contact.id,target_contact.owner_id,true)
      or not public.can_access_owned_record(source_contact.workspace_id,'CONTACT',source_contact.id,source_contact.owner_id,true) then
      raise exception 'duplicate_merge_not_authorized';
    end if;
    update public.crm_activities set contact_id=target_contact.id where contact_id=source_contact.id;
    update public.opportunities set primary_contact_id=target_contact.id where primary_contact_id=source_contact.id;
    update public.appointment_attendees set contact_id=target_contact.id where contact_id=source_contact.id;
    for source_consent in select * from public.contact_consents where contact_id=source_contact.id for update loop
      select * into target_consent from public.contact_consents
        where workspace_id=source_consent.workspace_id and contact_id=target_contact.id
          and channel=source_consent.channel and purpose=source_consent.purpose for update;
      if not found then
        update public.contact_consents set contact_id=target_contact.id where id=source_consent.id;
      else
        if (case source_consent.status when 'REVOKED' then 3 when 'EXPIRED' then 2 else 1 end)
          > (case target_consent.status when 'REVOKED' then 3 when 'EXPIRED' then 2 else 1 end)
          or (
            source_consent.status=target_consent.status
            and source_consent.updated_at>target_consent.updated_at
          ) then
          update public.contact_consents set
            status=source_consent.status,source=source_consent.source,
            evidence_note=source_consent.evidence_note,obtained_at=source_consent.obtained_at,
            revoked_at=source_consent.revoked_at,retention_until=source_consent.retention_until,
            quiet_hours_start=source_consent.quiet_hours_start,
            quiet_hours_end=source_consent.quiet_hours_end,
            updated_by=app_auth.current_user_id(),updated_at=now()
          where id=target_consent.id;
        end if;
        delete from public.contact_consents where id=source_consent.id;
      end if;
    end loop;
    update public.crm_tasks set related_id=target_contact.id,related_label=target_contact.name_zh
      where related_type='CONTACT' and related_id=source_contact.id;
    perform public.calendar_reassign_target(source_contact.workspace_id,'CONTACT',source_contact.id,target_contact.id);
    delete from public.contacts where id=source_contact.id;
    update public.contacts set
      name_zh=case when field_choices->>'nameZh'='SOURCE' then source_contact.name_zh else target_contact.name_zh end,
      name_en=case when field_choices->>'nameEn'='SOURCE' then source_contact.name_en else target_contact.name_en end,
      email=case when field_choices->>'email'='SOURCE' then source_contact.email else target_contact.email end,
      phone=case when field_choices->>'phone'='SOURCE' then source_contact.phone else target_contact.phone end,
      title=case when field_choices->>'title'='SOURCE' then source_contact.title else target_contact.title end,
      status=case when field_choices->>'status'='SOURCE' then source_contact.status else target_contact.status end,
      completeness=greatest(target_contact.completeness,source_contact.completeness),updated_at=now()
    where id=target_contact.id;
  elsif normalized='ORGANIZATIONS' then
    if exists(select 1 from jsonb_object_keys(field_choices) as choices(key)
      where key not in ('nameZh','nameEn','city','curriculum','status')) then
      raise exception 'duplicate_field_choice_invalid';
    end if;
    select * into target_org from public.organizations
      where id=target_record and workspace_id=public.current_workspace_id() for update;
    select * into source_org from public.organizations
      where id=source_record and workspace_id=public.current_workspace_id() for update;
    if target_org.id is null or source_org.id is null
      or not public.can_access_owned_record(target_org.workspace_id,'ORGANIZATION',target_org.id,target_org.owner_id,true)
      or not public.can_access_owned_record(source_org.workspace_id,'ORGANIZATION',source_org.id,source_org.owner_id,true) then
      raise exception 'duplicate_merge_not_authorized';
    end if;
    update public.next_best_actions n set status='EXPIRED',updated_at=now()
    where n.organization_id=source_org.id and n.status='SUGGESTED'
      and exists(select 1 from public.next_best_actions t
        where t.organization_id=target_org.id and t.rule_key=n.rule_key and t.status='SUGGESTED');
    update public.next_best_actions set organization_id=target_org.id
      where organization_id=source_org.id;
    update public.contacts set organization_id=target_org.id where organization_id=source_org.id;
    update public.opportunities set organization_id=target_org.id where organization_id=source_org.id;
    update public.contracts set organization_id=target_org.id where organization_id=source_org.id;
    update public.crm_activities set organization_id=target_org.id where organization_id=source_org.id;
    update public.quotes set organization_id=target_org.id where organization_id=source_org.id;
    delete from public.account_plans where organization_id=source_org.id
      and exists(select 1 from public.account_plans where organization_id=target_org.id);
    update public.account_plans set organization_id=target_org.id where organization_id=source_org.id;
    insert into public.relationship_milestones(
      workspace_id,organization_id,milestone_type,achieved_at,evidence_note,evidence_status,
      achieved_by,verified_by,verified_at,created_at,updated_at
    )
    select workspace_id,target_org.id,milestone_type,achieved_at,evidence_note,evidence_status,
      achieved_by,verified_by,verified_at,created_at,updated_at
    from public.relationship_milestones where organization_id=source_org.id
    on conflict(workspace_id,organization_id,milestone_type) do update set
      achieved_at=greatest(relationship_milestones.achieved_at,excluded.achieved_at),
      evidence_note=case when excluded.evidence_note<>'' then excluded.evidence_note
        else relationship_milestones.evidence_note end,updated_at=now();
    delete from public.relationship_milestones where organization_id=source_org.id;
    update public.crm_tasks set related_id=target_org.id,related_label=target_org.name_zh
      where related_type='ORGANIZATION' and related_id=source_org.id;
    perform public.calendar_reassign_target(source_org.workspace_id,'ORGANIZATION',source_org.id,target_org.id);
    delete from public.organizations where id=source_org.id;
    update public.organizations set
      name_zh=case when field_choices->>'nameZh'='SOURCE' then source_org.name_zh else target_org.name_zh end,
      name_en=case when field_choices->>'nameEn'='SOURCE' then source_org.name_en else target_org.name_en end,
      city=case when field_choices->>'city'='SOURCE' then source_org.city else target_org.city end,
      curriculum=case when field_choices->>'curriculum'='SOURCE' then source_org.curriculum else target_org.curriculum end,
      status=case when field_choices->>'status'='SOURCE' then source_org.status else target_org.status end,
      completeness=greatest(target_org.completeness,source_org.completeness),
      key_contact_coverage=greatest(target_org.key_contact_coverage,source_org.key_contact_coverage),
      updated_at=now()
    where id=target_org.id;
  else
    raise exception 'duplicate_resource_invalid';
  end if;
  insert into public.audit_events(
    workspace_id,actor_id,entity_type,entity_id,action,after_data,request_id
  ) values(
    public.current_workspace_id(),app_auth.current_user_id(),'duplicate_merge',target_record::text,'MERGE',
    jsonb_build_object('resource',normalized,'sourceId',source_record,'fieldChoices',field_choices),
    txid_current()::text
  );
  return target_record;
end;
$$;
