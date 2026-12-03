import { databaseJson } from "./db/gateway";
import { businessIdentityName } from "./ux-presentation";

export type RelatedSearchRecord = { value: string; labelZh: string; labelEn: string; type: "ORGANIZATION" | "CONTACT" | "USER" | "OPPORTUNITY" | "TASK" | "CONTRACT" | "QUOTE" | "PRODUCT" | "STUDENT" | "HOUSEHOLD" | "LEAD" };

type PersonName = {name_zh:string;name_en:string};
function personOption(type:"CONTACT"|"STUDENT", id:string, name:PersonName, grade?:string, number?:string|null): RelatedSearchRecord {
  const zh=businessIdentityName(name.name_zh), en=businessIdentityName(name.name_en), fallback=businessIdentityName(number);
  return {
    type, value:`${type}:${id}`,
    labelZh:[zh||en||fallback, grade].filter(Boolean).join(" · ") || (type==="STUDENT"?"学生档案":"联系人"),
    labelEn:[en||zh||fallback, grade].filter(Boolean).join(" · ") || (type==="STUDENT"?"Student record":"Contact"),
  };
}

export async function findRelatedPerson(type:"CONTACT"|"STUDENT", id:string, organizationId?:string): Promise<RelatedSearchRecord[]> {
  const identity=encodeURIComponent(id);
  if (type==="CONTACT") {
    const [row]=await databaseJson<PersonName[]>(`/db/table/contacts?select=name_zh,name_en&archived_at=is.null&id=eq.${identity}${organizationId?`&organization_id=eq.${encodeURIComponent(organizationId)}`:""}&limit=1`);
    return row?[personOption(type,id,row)]:[];
  }
  const [row]=await databaseJson<Array<{current_grade:string;student_number:string|null;contacts:PersonName|null}>>(
    `/db/table/students?select=current_grade,student_number,contacts:contacts!students_person_id_fkey(name_zh,name_en)&id=eq.${identity}&limit=1`);
  return row?.contacts?[personOption(type,id,row.contacts,row.current_grade,row.student_number)]:[];
}

export async function searchRelatedRecords(query: string, types?: string[], organizationId?:string, request=databaseJson): Promise<RelatedSearchRecord[]> {
  const clean = query.trim().replace(/[,*()]/g, "").slice(0, 80);
  const wants=(type:string)=>!types?.length||types.includes(type);
  const table = <T>(type:string, url:string, init?:RequestInit):Promise<T[]>=>wants(type)?request<T[]>(url,init):Promise.resolve([]);
  const pattern = encodeURIComponent(`*${clean}*`);
  const [organizations, contacts, users,opportunities,tasks,contracts,quotes,products,students,households,leads] = await Promise.all([
    table<{ id:string; name_zh:string; name_en:string;short_name:string }>("ORGANIZATION",`/db/table/organizations?select=id,name_zh,name_en,short_name&archived_at=is.null&or=(name_zh.ilike.${pattern},name_en.ilike.${pattern},short_name.ilike.${pattern})&order=updated_at.desc&limit=8`),
    table<{ id:string; name_zh:string; name_en:string }>("CONTACT",`/db/table/contacts?select=id,name_zh,name_en&archived_at=is.null${organizationId?`&organization_id=eq.${encodeURIComponent(organizationId)}`:""}&or=(name_zh.ilike.${pattern},name_en.ilike.${pattern})&order=updated_at.desc&limit=8`),
    table<{ user_id:string; display_name_zh:string; display_name_en:string }>("USER","/db/rpc/list_assignable_crm_users",{
      method:"POST",body:JSON.stringify({search_query:clean}),
    }),
    table<{id:string;title_zh:string;title_en:string}>("OPPORTUNITY",`/db/table/opportunities?select=id,title_zh,title_en&archived_at=is.null&or=(title_zh.ilike.${pattern},title_en.ilike.${pattern})&order=updated_at.desc&limit=5`),
    table<{id:string;title_zh:string;title_en:string;related_label:string}>("TASK",`/db/table/crm_tasks?select=id,title_zh,title_en,related_label&archived_at=is.null&or=(title_zh.ilike.${pattern},title_en.ilike.${pattern},related_label.ilike.${pattern})&order=updated_at.desc&limit=5`),
    table<{id:string;contract_number:string}>("CONTRACT",`/db/table/contracts?select=id,contract_number&archived_at=is.null&contract_number=ilike.${pattern}&order=updated_at.desc&limit=5`),
    table<{id:string;quote_number:string}>("QUOTE",`/db/table/quotes?select=id,quote_number&archived_at=is.null&quote_number=ilike.${pattern}&order=updated_at.desc&limit=5`),
    table<{id:string;code:string;name_zh:string;name_en:string}>("PRODUCT",`/db/table/products?select=id,code,name_zh,name_en&archived_at=is.null&lifecycle_status=eq.ACTIVE&or=(code.ilike.${pattern},name_zh.ilike.${pattern},name_en.ilike.${pattern})&order=updated_at.desc&limit=5`),
    table<{id:string;name_zh:string;name_en:string;student_number:string|null;current_grade:string}>("STUDENT","/db/rpc/list_students_page",{
      method:"POST",body:JSON.stringify({search_query:clean,page_number:1,page_size:5,status_filter:"all"}),
    }),
    table<{id:string;name_zh:string;name_en:string;address:string}>("HOUSEHOLD",`/db/table/households?select=id,name_zh,name_en,address&archived_at=is.null&status=neq.ARCHIVED&or=(name_zh.ilike.${pattern},name_en.ilike.${pattern})&order=updated_at.desc&limit=5`),
    table<{id:string;subject_name_zh:string;subject_name_en:string}>("LEAD",`/db/table/lead_pool_records?select=id,subject_name_zh,subject_name_en&or=(subject_name_zh.ilike.${pattern},subject_name_en.ilike.${pattern},name_zh.ilike.${pattern},name_en.ilike.${pattern})&order=updated_at.desc&limit=5`),
  ]);
  return [
    ...organizations.map((item) => ({ value:`ORGANIZATION:${item.id}`,labelZh:item.short_name?`${item.name_zh} · ${item.short_name}`:item.name_zh,labelEn:item.short_name?`${item.name_en} · ${item.short_name}`:item.name_en,type:"ORGANIZATION" as const })),
    ...contacts.map(item => personOption("CONTACT",item.id,item)),
    ...users.map((item) => ({ value:`USER:${item.user_id}`,labelZh:item.display_name_zh,labelEn:item.display_name_en,type:"USER" as const })),
    ...opportunities.map(item=>({value:`OPPORTUNITY:${item.id}`,labelZh:item.title_zh,labelEn:item.title_en,type:"OPPORTUNITY" as const})),
    ...tasks.map(item=>({value:`TASK:${item.id}`,labelZh:item.title_zh,labelEn:item.title_en,type:"TASK" as const})),
    ...contracts.map(item=>({value:`CONTRACT:${item.id}`,labelZh:item.contract_number,labelEn:item.contract_number,type:"CONTRACT" as const})),
    ...quotes.map(item=>({value:`QUOTE:${item.id}`,labelZh:item.quote_number,labelEn:item.quote_number,type:"QUOTE" as const})),
    ...products.map(item=>({value:`PRODUCT:${item.id}`,labelZh:`${item.name_zh} · ${item.code}`,labelEn:`${item.name_en} · ${item.code}`,type:"PRODUCT" as const})),
    ...students.map(item=>personOption("STUDENT",item.id,item,item.current_grade,item.student_number)),
    ...households.map(item=>({value:`HOUSEHOLD:${item.id}`,labelZh:item.name_zh,labelEn:item.name_en,type:"HOUSEHOLD" as const})),
    ...leads.map(item=>({value:`LEAD:${item.id}`,labelZh:item.subject_name_zh,labelEn:item.subject_name_en,type:"LEAD" as const})),
  ];
}
