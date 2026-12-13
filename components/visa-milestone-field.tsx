"use client";

import { useState } from "react";
import type { MilestoneRecord } from "@/lib/admission-milestone-repository";
import { milestoneDataSchema, type VisaOrigin } from "@/lib/admission-milestone-input";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { z } from "zod";
import { AdmissionMilestoneEditor } from "./admission-milestone-editor";
import { StudentProgressPicker } from "./student-progress-picker";
import { useI18n } from "./i18n-provider";
import { useUserPreferences } from "./user-preferences-context";
import { AccessibleDrawer, InlineMessage } from "./ui";

const markerSchema=z.object({item:z.intersection(milestoneDataSchema.in.strip(),z.object({
  id:z.uuid(),revision:z.number().int().positive(),can_edit:z.boolean(),owner_name_zh:z.string().nullable(),owner_name_en:z.string().nullable(),
  workspace_id:z.uuid(),created_at:z.string(),updated_at:z.string(),overdue:z.boolean().nullable(),
}))});
const parseMarker=(result:unknown):MilestoneRecord=>markerSchema.parse(result).item;

export function VisaMilestoneField({origin,name,id,owner,context,canOpen,choose}:{
  origin:VisaOrigin;name:string;id:string;owner:string;context:string;canOpen:boolean;choose:(id:string)=>void;
}){
  const {t}=useI18n();
  const {formatDate}=useUserPreferences();
  const [editor,open]=useState<{record?:MilestoneRecord}|null>(null);
  const [pending,lock]=useState(false);
  const [generation,reload]=useState(0);
  const [expected,setExpected]=useState<number|null>(null);
  const query=useScopeQuery("/api/admission-milestones",id?"id="+id+"&generation="+generation:null,parseMarker);
  const row=query.data;
  const available=row&&!query.loading&&!query.failure&&row.id===id&&row.enrollment_id===origin.enrollmentId&&
    row.application_id===origin.applicationId&&row.milestone_type===origin.type&&(!expected||row.revision===expected)?row:null;
  const label=available?[t("milestones.type."+origin.type),available.sequence,available.external_reference].filter(Boolean).join(" · "):undefined;
  const time=available?.completed_at||available?.scheduled_at;
  const close=()=>{open(null);reload(v=>v+1);};
  return <div className="journey-node">
    <StudentProgressPicker key={generation} scope={{optionKind:origin.type,studentId:origin.studentId,enrollmentId:origin.enrollmentId,
      applicationId:origin.applicationId??undefined,attemptId:origin.attemptId}} label={t("tracking."+name)} value={id}
      initialLabel={label||t(query.loading?"common.loading":"tracking.none")}
      onPick={item=>{setExpected(item?.revision??null);choose(item?.id??"");}}/>
    <input type="hidden" name={name+"Revision"} value={available?.revision??""}/>
    {available&&<p className="field-help">{[label,t("milestones.status."+available.status),
      available.metadata.result?t("milestones.result."+available.metadata.result):null,
      time?formatDate(time,{includeTime:true}):null,"v"+available.revision].filter(Boolean).join(" · ")}</p>}
    {id&&!query.loading&&!available&&<InlineMessage type="error">{t("tracking.staleNode")} <button type="button" className="text-button"
      onClick={()=>{setExpected(null);reload(v=>v+1);choose(id);}}>{t("common.retry")}</button></InlineMessage>}
    {canOpen&&<div className="student-progress-actions">
      {available?.can_edit&&<button type="button" className="text-button" onClick={()=>open({record:available})}>{t("tracking.editNode")}</button>}
      <button type="button" className="text-button" onClick={()=>open({})}>{t("tracking.addNode")}</button>
    </div>}
    {editor&&<AccessibleDrawer title={t("milestones.type."+origin.type)} description={context} guardChanges pending={pending} onClose={close}>
      <p className="field-help">{t("tracking.attachHelp")}</p>
      <AdmissionMilestoneEditor origin={origin} studentId={origin.studentId} enrollmentId={origin.enrollmentId}
        applicationId={origin.applicationId??undefined} defaultOwner={owner} record={editor.record} onLock={lock}
        onCancel={close} onSaved={async saved=>{setExpected((editor.record?.revision??0)+1);choose(saved);close();}}/>
    </AccessibleDrawer>}
  </div>;
}
