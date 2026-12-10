import { databaseRequest, databaseJson } from "./db/gateway";
import type { DataRow, StatusTone } from "./crm-data";

export type PersistentResource = "schools" | "people" | "tasks";
export type CrmMetrics = { total: number; needsAttention: number; averageCompleteness: number };
export type PagedRows = { items: DataRow[]; total: number; page: number; pageSize: number; metrics: CrmMetrics };
export type CrmHistoryEntry = { action: string; changedAt: string; actorId: string | null; actorName: string };
export type ContactHousehold={id:string;nameZh:string;nameEn:string;role:string;primary:boolean};
export type CrmRecordDetail = {
  id: string;
  resource: PersistentResource;
  nameZh: string;
  nameEn: string;
  status: string;
  ownerId: string | null;
  ownerName: string;
  updatedAt: string;
  archived: boolean;
  city?: string;
  organizationType?:string;
  shortName?:string;
  curriculum?: string;
  courseCategories?:string[];affiliationType?:string;parentOrganizationId?:string|null;
  organizationOverviewMarkdown?:string;structureOverviewMarkdown?:string;website?:string;address?:string;
  foundedYear?:number|null;studentCount?:number|null;facultyCount?:number|null;campusCount?:number|null;
  email?: string;
  phone?: string;
  title?: string;
  organizationId?: string | null;
  contactType?:string;
  contactStatus?:string;
  communicationLevel?:number;
  notesMarkdown?:string;
  preferredContactMethod?:string;
  preferredLanguage?:string;
  acquisitionSource?:string;
  decisionRole?:string;
  tags?:string[];
  nextFollowUpAt?:string|null;
  households?:ContactHousehold[];
  priority?: string;
  dueAt?: string | null;
  slaDueAt?: string | null;
  relatedType?: string;
  relatedId?: string | null;
  relatedLabel?: string;
  history: CrmHistoryEntry[];
};

const resourceConfig = {
  schools: { table: "organizations", search: ["name_zh", "name_en", "short_name", "city", "curriculum"], sort: { primary: "name_zh", secondary: "city", status: "status", meta: "key_contact_coverage", extra: "last_contact_at", completeness: "completeness" } },
  people: { table: "contacts", search: ["name_zh", "name_en", "email", "phone", "title", "notes_markdown"], sort: { primary: "name_zh", secondary: "title", status: "contact_status", meta: "email", extra: "last_interaction_at", completeness: "completeness" } },
  tasks: { table: "crm_tasks", search: ["title_zh", "title_en", "related_label"], sort: { primary: "title_zh", secondary: "related_label", status: "status", meta: "owner_id", extra: "due_at", completeness: "updated_at" } },
} as const;

const toneByStatus: Record<string, StatusTone> = {
  HEALTHY: "green", ACTIVE: "green", VERIFIED: "blue", DONE: "green", CONNECTED:"green",
  ATTENTION: "amber", FOLLOW_UP: "amber", TODO: "amber", WAITING_APPROVAL: "amber",
  DEVELOPING: "blue", IN_PROGRESS: "blue", PROTECTED: "purple",
  RISK: "red", OVERDUE: "red", UNVERIFIED: "gray", NEW:"gray", ATTEMPTING:"amber", DORMANT:"red",
};

const statusKeys: Record<string, string> = {
  HEALTHY: "records.status.healthy", ATTENTION: "records.status.attention", DEVELOPING: "records.status.developing", RISK: "records.status.risk", UNVERIFIED: "records.status.unverified",
  ACTIVE: "records.status.active", FOLLOW_UP: "records.status.followUp", VERIFIED: "records.status.verified", PROTECTED: "records.status.protected",
  TODO: "records.status.todo", IN_PROGRESS: "records.status.inProgress", WAITING_APPROVAL: "records.status.waitingApproval", DONE: "records.status.done", OVERDUE: "records.status.overdue",
};

function cleanSearch(value: string) { return value.replace(/[*,()]/g, " ").trim().slice(0, 100); }
function isoDate(value: unknown) { return value ? String(value) : "—"; }

function toRow(resource: PersistentResource, record: Record<string, unknown>,owner="—"): DataRow {
  const status = String(record.status ?? "UNVERIFIED");
  if (resource === "schools") return {
    id: String(record.id),href:`/schools/${record.id}`, primary: String(record.name_zh),primaryEn:String(record.name_en), secondary: `${record.city} · ${record.curriculum}`,secondaryEn:`${record.city} · ${record.curriculum}`,
    owner, status, statusKey: statusKeys[status], statusTone: toneByStatus[status] ?? "gray", meta: `${record.key_contact_coverage}%`, extra: isoDate(record.last_contact_at), completeness: Number(record.completeness),
    classificationKey:`business.option.${record.organization_type??"SCHOOL"}`,
  };
  if (resource === "people") {const contactStatus=String(record.contact_status??"NEW");const communicationLevel=Math.min(4,Math.max(1,Number(record.communication_level??1)));return {
    id: String(record.id),href:`/people/${record.id}`, primary: String(record.name_zh),primaryEn:String(record.name_en),bilingualName:true, secondary: String(record.title || record.contact_type),
    owner, status:contactStatus, statusKey:`contact.status.${contactStatus.toLowerCase()}`,statusDetailKey:`contact.communication.level${communicationLevel}`, statusTone: toneByStatus[contactStatus] ?? "gray", meta: String(record.email ?? record.phone ?? "—"), extra: isoDate(record.last_interaction_at), completeness: Number(record.completeness),
  };}
  return {
    id: String(record.id),href:`/tasks/${record.id}`, primary: String(record.title_zh),primaryEn:String(record.title_en), secondary: String(record.related_label || "—"),
    owner, status, statusKey: statusKeys[status], statusTone: toneByStatus[status] ?? "gray", meta: String(record.priority), extra: isoDate(record.due_at), completeness: status === "DONE" ? 100 : 70,
  };
}

export async function listCrmRows(resource: PersistentResource, options: { query?: string; page?: number; pageSize?: number; status?: string; sort?: string; direction?: string;commercialTier?:string;keyContact?:string;ownerId?:string;potentialMin?:number;city?:string;curriculum?:string;organizationType?:string;organizationId?:string;contactType?:string } = {}): Promise<PagedRows> {
  const config = resourceConfig[resource];
  const pageSize = Math.max(1, Math.min(Number(options.pageSize ?? 20), 100));
  const page = Math.max(1, Number(options.page ?? 1));
  const start = (page - 1) * pageSize;
  const params = new URLSearchParams({ select: "*" });
  params.set("archived_at", "is.null");
  const query = cleanSearch(options.query ?? "");
  if (query) params.set("or", `(${config.search.map((field) => `${field}.ilike.*${query}*`).join(",")})`);
  if (options.status && options.status !== "all") params.set(resource==="people"?"contact_status":"status", `eq.${options.status}`);
  if(resource==="schools"){if(options.city)params.set("city",`ilike.*${cleanSearch(options.city)}*`);if(options.curriculum)params.set("curriculum",`ilike.*${cleanSearch(options.curriculum)}*`);if(options.organizationType)params.set("organization_type",`eq.${options.organizationType}`);if(options.commercialTier)params.set("commercial_tier",options.commercialTier==="UNKNOWN"?"is.null":`eq.${options.commercialTier}`);if(options.keyContact)params.set("has_key_contact",`eq.${options.keyContact==="KEY"}`);if(options.ownerId)params.set("owner_id",`eq.${options.ownerId}`);if(options.potentialMin!==undefined)params.set("partnership_potential_score",`gte.${options.potentialMin}`);}
  if(resource==="people"){if(options.organizationId)params.set("organization_id",`eq.${options.organizationId}`);if(options.ownerId)params.set("owner_id",`eq.${options.ownerId}`);if(options.contactType)params.set("contact_type",`eq.${options.contactType}`);}
  const sortKey = options.sort && options.sort in config.sort ? options.sort as keyof typeof config.sort : "primary";
  params.set("order", `${config.sort[sortKey]}.${options.direction === "desc" ? "desc" : "asc"}`);
  const [response,metrics] = await Promise.all([
    databaseRequest(`/db/table/${resource==="schools"?"organization_commercial_records":resource==="people"?"organization_contact_directory":config.table}?${params}`, { headers: { Prefer: "count=exact", Range: `${start}-${start + pageSize - 1}` } }),
    resource==="people"?databaseJson<CrmMetrics>("/db/rpc/contact_directory_metrics",{method:"POST",body:JSON.stringify({search_query:query,status_filter:options.status??"all",org_filter:options.organizationId??null,owner_filter:options.ownerId??null,type_filter:options.contactType??null})}):resource==="schools"&&(options.commercialTier||options.keyContact||options.ownerId||options.potentialMin!==undefined||options.city||options.curriculum||options.organizationType)?databaseJson<CrmMetrics>("/db/rpc/organization_commercial_metrics",{method:"POST",body:JSON.stringify({search_query:query,status_filter:options.status??"all",tier_filter:options.commercialTier??null,key_filter:options.keyContact?options.keyContact==="KEY":null,owner_filter:options.ownerId??null,potential_min:options.potentialMin??null,city_filter:options.city??null,curriculum_filter:options.curriculum??null,type_filter:options.organizationType??null})}):databaseJson<CrmMetrics>("/db/rpc/crm_resource_metrics", { method:"POST",body:JSON.stringify({resource_key:resource,search_query:query,status_filter:options.status??"all"}) }),
  ]);
  const records = await response.json() as Record<string, unknown>[];
  const contentRange = response.headers.get("content-range") ?? "*/0";
  const ownerIds=[...new Set(records.map(record=>record.owner_id).filter(Boolean).map(String))];const owners=new Map<string,string>();if(ownerIds.length){const profiles=await databaseJson<Array<{user_id:string;display_name_zh:string;display_name_en:string}>>(`/db/table/user_profiles?select=user_id,display_name_zh,display_name_en&user_id=in.(${ownerIds.join(",")})`);profiles.forEach(profile=>owners.set(profile.user_id,`${profile.display_name_zh} / ${profile.display_name_en}`));}
  return { items: records.map((record) => toRow(resource, record,record.owner_id?owners.get(String(record.owner_id))??"—":"—")), total: Number(contentRange.split("/")[1] ?? records.length), page, pageSize,metrics };
}

export async function checkCrmDuplicate(resource: PersistentResource, input: { email?: string; phone?: string; nameZh?: string; nameEn?: string }) {
  return databaseJson<{ id: string; nameZh: string; nameEn: string; reason: string }[]>("/db/rpc/crm_duplicate_check", { method: "POST", body: JSON.stringify({ resource, candidate_email: input.email || null, candidate_phone: input.phone || null, candidate_name_zh: input.nameZh || null, candidate_name_en: input.nameEn || null }) });
}

export async function createCrmRecord(resource: PersistentResource, input: Record<string, unknown>,ownerId:string, aiDraft?:{key:string;index:number}) {
  if(resource==="people"){
    const created=await databaseJson<Record<string,unknown>>("/db/rpc/create_customer_contact",{method:"POST",body:JSON.stringify({profile:{...input,ownerId:input.ownerId||ownerId}})});
    return toRow(resource,created);
  }
  if(resource==="tasks"&&input.relatedId){
    const table=input.relatedType==="CONTACT"?"contacts":"organizations";
    const related=await databaseJson<Array<{id:string}>>(`/db/table/${table}?select=id&id=eq.${input.relatedId}&limit=1`);
    if(!related.length)throw new Error("RELATED_RECORD_NOT_FOUND");
  }
  const requestedOwner=String(input.ownerId??ownerId);
  if(resource==="tasks"){
    const created=await databaseJson<Record<string,unknown>>(aiDraft ? "/db/rpc/create_crm_task_from_ai" : "/db/rpc/create_crm_task",{
      method:"POST",
      body:JSON.stringify({
        task_title_zh:input.nameZh,
        task_title_en:input.nameEn,
        relation_type:input.relatedType,
        relation_id:input.relatedId,
        relation_label:input.contact,
        task_priority:input.priority,
        task_due_at:input.dueAt,
        task_owner:requestedOwner,
        ...(aiDraft ? { draft_key: aiDraft.key, draft_position: aiDraft.index } : {}),
      }),
    });
    return toRow(resource,created);
  }
  const created=await databaseJson<Record<string,unknown>>("/db/rpc/save_customer_record",{method:"POST",body:JSON.stringify({resource:"ORGANIZATIONS",record_id:crypto.randomUUID(),expected_updated_at:null,data:{...input,ownerId:requestedOwner}})});
  return toRow(resource,created);
}

function tableFor(resource:PersistentResource){return resourceConfig[resource].table;}
function entityName(resource:PersistentResource){return resource==="schools"?"ORGANIZATION":resource==="people"?"CONTACT":"TASK";}

export async function loadCrmRecord(resource:PersistentResource,id:string):Promise<CrmRecordDetail>{
  const table=tableFor(resource);
  const rows=await databaseJson<Record<string,unknown>[]>(`/db/table/${table}?select=*&id=eq.${encodeURIComponent(id)}&limit=1`);
  const record=rows[0];
  if(!record)throw new Error("CRM_RECORD_NOT_FOUND");
  const [profiles,history,householdRows]=await Promise.all([
    record.owner_id?databaseJson<Array<{user_id:string;display_name_zh:string;display_name_en:string}>>(`/db/table/user_profiles?select=user_id,display_name_zh,display_name_en&user_id=eq.${record.owner_id}&limit=1`):Promise.resolve([]),
    databaseJson<Array<{action:string;changed_at:string;actor_id:string|null;actor_name:string}>>("/db/rpc/crm_record_history",{
      method:"POST",body:JSON.stringify({resource_key:resource,target_id:id,page_size:30}),
    }),
    resource==="people"?databaseJson<Array<{member_role:string;primary_contact:boolean;households:{id:string;name_zh:string;name_en:string}|null}>>(`/db/table/household_members?select=member_role,primary_contact,households:households!household_members_household_id_fkey(id,name_zh,name_en)&contact_id=eq.${encodeURIComponent(id)}`):Promise.resolve([]),
  ]);
  const profile=profiles[0];
  const common={
    id:String(record.id),resource,
    nameZh:String(resource==="tasks"?record.title_zh:record.name_zh),
    nameEn:String(resource==="tasks"?record.title_en:record.name_en),shortName:String(record.short_name??""),
    status:String(record.status),
    ownerId:record.owner_id?String(record.owner_id):null,
    ownerName:profile?`${profile.display_name_zh} / ${profile.display_name_en}`:"—",
    updatedAt:String(record.updated_at),
    archived:Boolean(record.archived_at),
    ...(resource==="schools"?{organizationType:String(record.organization_type??"SCHOOL")}:{}),
    history:history.map(item=>({action:item.action,changedAt:item.changed_at,actorId:item.actor_id,actorName:item.actor_name})),
  };
  if(resource==="schools")return{...common,city:String(record.city??""),curriculum:String(record.curriculum??""),courseCategories:(record.course_categories as string[]|undefined)??[],affiliationType:String(record.affiliation_type??"INDEPENDENT"),parentOrganizationId:record.parent_organization_id?String(record.parent_organization_id):null,organizationOverviewMarkdown:String(record.organization_overview_markdown??""),structureOverviewMarkdown:String(record.structure_overview_markdown??""),website:String(record.website??""),address:String(record.address??""),foundedYear:record.founded_year===null?null:Number(record.founded_year),studentCount:record.student_count===null?null:Number(record.student_count),facultyCount:record.faculty_count===null?null:Number(record.faculty_count),campusCount:record.campus_count===null?null:Number(record.campus_count)};
  if(resource==="people")return{...common,email:String(record.email??""),phone:String(record.phone??""),title:String(record.title??""),organizationId:record.organization_id?String(record.organization_id):null,contactType:String(record.contact_type??"CONTACT"),contactStatus:String(record.contact_status??"NEW"),communicationLevel:Number(record.communication_level??1),notesMarkdown:String(record.notes_markdown??""),preferredContactMethod:String(record.preferred_contact_method??"EMAIL"),preferredLanguage:String(record.preferred_language??""),acquisitionSource:String(record.acquisition_source??""),decisionRole:String(record.decision_role??"UNKNOWN"),tags:(record.tags as string[]|undefined)??[],nextFollowUpAt:record.next_follow_up_at?String(record.next_follow_up_at):null,households:householdRows.flatMap(item=>item.households?[{id:item.households.id,nameZh:item.households.name_zh,nameEn:item.households.name_en,role:item.member_role,primary:item.primary_contact}]:[])};
  return{...common,priority:String(record.priority),dueAt:record.due_at?String(record.due_at):null,slaDueAt:record.sla_due_at?String(record.sla_due_at):null,relatedType:String(record.related_type??""),relatedId:record.related_id?String(record.related_id):null,relatedLabel:String(record.related_label??"")};
}

export async function updateCrmRecord(resource:PersistentResource,id:string,expectedUpdatedAt:string,patch:Record<string,unknown>){
  if(resource==="schools"&&!patch.archived)return databaseJson<Record<string,unknown>>("/db/rpc/update_school_customer_profile",{method:"POST",body:JSON.stringify({target_school:id,expected_updated_at:expectedUpdatedAt,profile:patch})});
  if(resource==="people"&&!patch.archived)return databaseJson<Record<string,unknown>>("/db/rpc/update_contact_profile",{method:"POST",body:JSON.stringify({
    target_contact:id,expected_updated_at:expectedUpdatedAt,next_name_zh:patch.nameZh,next_name_en:patch.nameEn,
    next_email:patch.email??"",next_phone:patch.phone??"",next_title:patch.title??"",next_record_status:patch.status,
    next_contact_type:patch.contactType??"CONTACT",next_contact_status:patch.contactStatus??"NEW",
    next_communication_level:patch.communicationLevel??1,next_notes_markdown:patch.notesMarkdown??"",next_owner_id:patch.ownerId??null,
    next_preferred_contact_method:patch.preferredContactMethod??"EMAIL",next_preferred_language:patch.preferredLanguage??"",
    next_acquisition_source:patch.acquisitionSource??"",next_decision_role:patch.decisionRole??"UNKNOWN",
    next_tags:patch.tags??[],next_follow_up_at:patch.nextFollowUpAt??null,
  })});
  return databaseJson<Record<string,unknown>>("/db/rpc/save_crm_record",{
    method:"POST",
    body:JSON.stringify({resource_key:resource,target_id:id,expected_updated_at:expectedUpdatedAt,patch}),
  });
}

export async function archiveCrmRecord(resource:PersistentResource,id:string,expectedUpdatedAt:string){
  return updateCrmRecord(resource,id,expectedUpdatedAt,{archived:true});
}

export function crmEntityType(resource:PersistentResource){return entityName(resource);}
