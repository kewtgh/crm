import {reportLink} from "@/lib/student-reports";
import {studentActionHref,type StudentAction} from "@/lib/student-actions";
import { databaseJson } from "@/lib/db/gateway";
import { RecordHeader } from "@/components/record-header";
import { UiIcon } from "@/components/ui-icon";
import Link from "next/link";
import { DataLoadError } from "@/components/data-state";
import { CrmRecordEditor } from "@/components/crm-record-editor";
import { StatusBadge } from "@/components/ui";
import { loadCrmRecord } from "@/lib/crm-repository";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { getRequestLocale } from "@/lib/page-metadata";
import { translate } from "@/lib/i18n";

export async function generateMetadata(){return localizedPageMetadata("meta.tasks");}

export default async function Page({params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  const [record,locale]=await Promise.all([loadCrmRecord("tasks",id).catch(()=>null),getRequestLocale()]);
  if(!record)return <DataLoadError/>;
  const cases=await databaseJson<{case_id:string}[]>("/db/table/student_success_task_records?select=case_id&task_id=eq."+encodeURIComponent(id));
  const sources=await databaseJson<(Pick<StudentAction,"source_id"|"student_id"|"enrollment_id">&{origin:StudentAction["origin"]|"REPORT"})[]>(
    "/db/table/student_action_task_sources?select=origin,source_id,student_id,enrollment_id&task_id=eq."+encodeURIComponent(id)+"&limit=2");
  return <div className="page-stack">
    <RecordHeader nameZh={record.nameZh} nameEn={record.nameEn} avatar={<UiIcon name="queue" size={24}/>}
      context={translate(locale,"crm.taskDetails")}
      secondaryActions={<Link className="secondary-button" href="/tasks">{translate(locale,"crm.backToTasks")}</Link>}
      primaryAction={<CrmRecordEditor resource="tasks" id={id} initial={record}/>}/>
    {sources.map(item=><Link className="text-button" key={item.source_id} href={item.origin==="REPORT"?reportLink(item.student_id,item.source_id):studentActionHref({...item,origin:item.origin,case_id:null})}>{translate(locale,"actions.open")}</Link>)}
    {cases.map(item=><Link className="text-button" key={item.case_id} href={"/student-success?focus="+item.case_id+"&taskId="+id}>{translate(locale,"service.serviceTask")}</Link>)}
    <section className="quick-summary">
      <span><b><StatusBadge tone={record.status==="DONE"?"green":record.status==="OVERDUE"?"red":"blue"}>{translate(locale,`crm.status.${record.status}`)}</StatusBadge></b><small>{translate(locale,"common.status")}</small></span>
      <span><b>{record.ownerName}</b><small>{translate(locale,"crm.owner")}</small></span>
      <span><b>{record.relatedLabel||"—"}</b><small>{translate(locale,"crm.related")}</small></span>
      <span><b>{record.priority?translate(locale,`modules.priority.${record.priority.toLowerCase()}`):"—"}</b><small>{translate(locale,"modules.priority")}</small></span>
    </section>
  </div>;
}
