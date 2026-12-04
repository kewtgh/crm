import {completedSince,type CompletedPeriod} from "./calendar-history";
import type { AppointmentCreate, CalendarAction, CalendarRelation } from "./calendar-actions";
import { databaseJson, databaseRequest } from "./db/gateway";
import {
  dateTimePartsFor,
  normalizeTimezone,
  zonedLocalDateTimeToUtc,
  type SupportedTimezone,
} from "./timezone";

export type CalendarRecord = { id: string; date: string; time: string; title: string; titleEn: string; related: string; type: "meeting" | "consultation" | "followup" | "deadline"; channel: string; reminder: string; deliveryStatus:string; eventVersion:number; relationType?:"ORGANIZATION"|"CONTACT"|"USER"|null;incoming?:boolean;status?:"SCHEDULED"|"COMPLETED";completedAt?:string|null;
 relations?:CalendarRelation[];canEdit?:boolean;unavailableRelations?:number;relationEditingBlocked?:boolean };
export type CalendarResult = { items: CalendarRecord[]; total: number; truncated: boolean };
type AppointmentRow = { id: string; title_zh: string; title_en: string; appointment_type: string; starts_at: string; channel: string; reminder_minutes: number[]; status: "SCHEDULED"|"COMPLETED";completed_at?:string|null; event_version:number };
type Associations = {appointment_id:string;relations:CalendarRelation[];legacy_label:string;incoming:boolean;can_edit:boolean;unavailable:number;relations_locked:boolean};
const CALENDAR_RESULT_LIMIT = 500;
const typeMap: Record<string, CalendarRecord["type"]> = { MEETING: "meeting", CONSULTATION: "consultation", FOLLOW_UP: "followup", DEADLINE: "deadline" };
const reminderLabel = (minutes: number[]) => minutes.includes(4320) ? "calendar.reminder.3d" : minutes.includes(1440) ? "calendar.reminder.day" : minutes.includes(120) ? "calendar.reminder.2h" : minutes.includes(30) ? "calendar.reminder.30m" : "calendar.reminder.start";

function localParts(value:Date,timezone:SupportedTimezone){const parts=dateTimePartsFor(value,timezone);return{date:`${parts.year}-${parts.month}-${parts.day}`,time:`${parts.hour}:${parts.minute}`};}

async function readAssociations(ids:string[],request:typeof databaseRequest){
 if(!ids.length)return new Map<string,Associations>();
 const response=await request("/db/rpc/calendar_read_associations",{method:"POST",body:JSON.stringify({p_ids:[...new Set(ids)]})});
 const rows=await response.json() as Associations[];
 return new Map(rows.map(row=>[row.appointment_id,row]));
}
function calendarRows(rows:AppointmentRow[],timezone:SupportedTimezone,associations:Map<string,Associations>,statuses=new Map<string,string>()):CalendarRecord[]{
 return rows.map(row=>{
  const local=localParts(new Date(row.starts_at),timezone),links=associations.get(row.id);
  return {id:row.id,eventVersion:row.event_version,...local,title:row.title_zh,titleEn:row.title_en,
   related:links?.legacy_label??"",relations:links?.relations??[],type:typeMap[row.appointment_type]??"meeting",channel:row.channel,
   reminder:reminderLabel(row.reminder_minutes),deliveryStatus:statuses.get(row.id)??"NONE",status:row.status,
   completedAt:row.completed_at??null,incoming:links?.incoming??false,canEdit:links?.can_edit??false,
   unavailableRelations:links?.unavailable??0,relationEditingBlocked:links?.relations_locked??false};
 });
}
function calendarTotal(response:Response,rows:unknown[]){const total=response.headers.get("content-range")?.split("/")[1];return total&&total!=="*"?Number(total):rows.length;}
const completedSelect="id,title_zh,title_en,appointment_type,starts_at,channel,reminder_minutes,status,completed_at,event_version";
export async function listAppointments(from:string,to:string,timezone:SupportedTimezone=normalizeTimezone(undefined),options:{includeCompleted?:boolean;period?:CompletedPeriod;now?:Date;request?:typeof databaseRequest;json?:typeof databaseJson}={}):Promise<CalendarResult>{
 const request=options.request??databaseRequest,json=options.json??databaseJson;
 const response=await request('/db/table/calendar_appointment_records?select='+completedSelect+'&status=eq.SCHEDULED&starts_at=gte.'+encodeURIComponent(from)+'&starts_at=lt.'+encodeURIComponent(to)+'&order=starts_at.asc',{headers:{Prefer:"count=exact",Range:'0-'+(CALENDAR_RESULT_LIMIT-1)}});
 const rows=await response.json() as AppointmentRow[];let total=calendarTotal(response,rows);
 if(options.includeCompleted){const now=options.now??new Date(),params=new URLSearchParams({select:completedSelect,status:"eq.COMPLETED",completed_at:"gte."+completedSince(options.period??"3m",timezone,now),order:"starts_at.asc,id.asc"});params.append("completed_at","lte."+now.toISOString());params.append("starts_at","gte."+from);params.append("starts_at","lt."+to);
  const completed=await request('/db/table/calendar_appointment_records?'+params,{headers:{Prefer:"count=exact",Range:'0-'+(CALENDAR_RESULT_LIMIT-1)}}),history=await completed.json() as AppointmentRow[];total+=calendarTotal(completed,history);rows.push(...history);
 }
 const ids=rows.map(row=>row.id);
 const [associations,deliveries]=await Promise.all([readAssociations(ids,request),ids.length
  ?json<Array<{appointment_id:string;status:string}>>('/db/table/calendar_deliveries?select=appointment_id,status,created_at&appointment_id=in.('+ids.join(',')+')&order=created_at.desc'):[]]);
 const statuses=new Map<string,string>();deliveries.forEach(item=>{if(!statuses.has(item.appointment_id))statuses.set(item.appointment_id,item.status);});
 const items=calendarRows(rows,timezone,associations,statuses).sort((a,b)=>(a.date+a.time).localeCompare(b.date+b.time)||a.id.localeCompare(b.id));return{items,total,truncated:total>items.length};
}
export async function listCompletedAppointments(period:CompletedPeriod,page=1,pageSize=20,timezone:SupportedTimezone=normalizeTimezone(undefined),request=databaseRequest,now=new Date()){
 const params=new URLSearchParams({select:completedSelect,status:"eq.COMPLETED",completed_at:"gte."+completedSince(period,timezone,now),order:"completed_at.desc,id.desc"});params.append("completed_at","lte."+now.toISOString());
 const response=await request('/db/table/calendar_appointment_records?'+params,{headers:{Prefer:"count=exact",Range:String((page-1)*pageSize)+'-'+(page*pageSize-1)}}),rows=await response.json() as AppointmentRow[];
 return{items:calendarRows(rows,timezone,await readAssociations(rows.map(row=>row.id),request)),total:calendarTotal(response,rows),page,pageSize};
}

export async function createAppointment(input: AppointmentCreate,timezone:SupportedTimezone=normalizeTimezone(undefined)) {
  const types = { meeting: "MEETING", consultation: "CONSULTATION", followup: "FOLLOW_UP", deadline: "DEADLINE" } as const;
  const startsAt = zonedLocalDateTimeToUtc(`${input.date}T${input.time}`,timezone); const endsAt = new Date(startsAt.getTime() + 60 * 60 * 1000);
  return databaseJson<AppointmentRow>("/db/rpc/create_calendar_appointment",{method:"POST",body:JSON.stringify({title_zh:input.title,title_en:input.title,event_type:types[input.type],relation_type:input.relatedType??null,relation_id:input.relatedId??null,relation_label:input.related,starts:startsAt.toISOString(),ends:endsAt.toISOString(),event_channel:input.channel,reminders:[input.reminder],attendees:input.attendees,target_request_key:input.requestKey,p_relations:input.relations??null})});
}

export async function mutateAppointment(id:string,input:CalendarAction,timezone:SupportedTimezone=normalizeTimezone(undefined),request=databaseJson){
  const start=input.action==="UPDATE"?zonedLocalDateTimeToUtc(input.date+"T"+input.time,timezone):null;
  return request<AppointmentRow>("/db/rpc/mutate_calendar_appointment",{method:"POST",body:JSON.stringify({target_appointment:id,action:input.action,expected_event_version:input.expectedVersion,p_request_key:input.requestKey,starts:start?.toISOString()??null,ends:start?new Date(start.getTime()+3600000).toISOString():null,...(input.relations!==undefined?{p_relations:input.relations}:{})})});
}

export async function calendarFocus(id:string,timezone:SupportedTimezone){const rows=await databaseJson<Array<{starts_at:string;status:string}>>("/db/table/calendar_appointment_records?select=starts_at,status&id=eq."+id+"&limit=1");return rows[0]?{...localParts(new Date(rows[0].starts_at),timezone),status:rows[0].status}:null;}
