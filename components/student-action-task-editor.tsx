"use client";
import {useState,type FormEvent} from "react";
import {useReceiptMutation} from "@/hooks/use-receipt-mutation";
import type {AiTaskTarget,StudentSuggestion} from "@/lib/ai/student-contracts";
import {useAppUser} from "./app-user-context";
import {useI18n} from "./i18n-provider";
import {useUserPreferences} from "./user-preferences-context";
import {EnrollmentRelation} from "./enrollment-relation";
import {DateInput} from "./structured-inputs";
import {AccessibleDrawer,InlineMessage} from "./ui";

export function NewTask({row,close,saved,suggestion}:{suggestion?:StudentSuggestion;row:AiTaskTarget;close:()=>void;saved:()=>void}){
  const {t}=useI18n(),user=useAppUser(),{localDateTimeToIso}=useUserPreferences();
  const service=row.origin==="GOAL"||row.origin==="INTERVENTION";
  const mutation=useReceiptMutation(service?"/api/student-service":"/api/action-center","success.saveFailed");
  const [owner,setOwner]=useState(user.id),[invalid,setInvalid]=useState(false);
  const locked=mutation.pending||mutation.uncertain;
  const submit=async(event:FormEvent<HTMLFormElement>)=>{
    event.preventDefault();
    if(mutation.uncertain){if(await mutation.send({}))saved();return;}
    const data=new FormData(event.currentTarget);
    let dueAt:string;
    try{dueAt=localDateTimeToIso(String(data.get("dueAt")??""));}catch{setInvalid(true);return;}
    const task={ownerId:owner,title:String(data.get("title")??"").trim(),dueAt};
    if(!task.dueAt||!task.title||!owner){setInvalid(true);return;}
    setInvalid(false);
    const link=row.origin==="GOAL"?{goalId:row.source_id,goalRevision:row.revision}:{interventionId:row.source_id,interventionRevision:row.revision};
    const payload=service?{caseId:row.case_id,expectedRevision:row.case_revision,command:{kind:"TASK",...link,task}}:
      {subject:row.student_id,source:row.source_id,cycle:row.cycle,origin:row.origin,expectedRevision:row.revision,task};
    if(await mutation.send({...payload,aiDraftKey:suggestion?.key,aiStep:suggestion?.index}))saved();
  };
  return <AccessibleDrawer title={t("actions.create")} description={t("actions.kind."+row.work_kind)} guardChanges pending={locked} onClose={close}>
    <form onSubmit={submit} className="student-action-editor">
      <fieldset disabled={locked}>
        <label className="field"><span>{t("actions.label")}</span><input name="title" required maxLength={160} defaultValue={suggestion?.title??t("actions.kind."+row.work_kind)}/></label>
        <EnrollmentRelation type="USER" required label={t("actions.owner")} value={owner} initialLabel={owner===user.id?user.displayName:undefined} onChange={setOwner}/>
        <label className="field"><span>{t("actions.due")}</span><DateInput type="datetime-local" name="dueAt" required/></label>
      </fieldset>
      {(mutation.error||invalid)&&<InlineMessage type="error">{mutation.error||t("error.invalidLocalTime")}</InlineMessage>}
      <div className="drawer-actions">
        <button type="button" className="secondary-button" disabled={locked} onClick={close}>{t("common.cancel")}</button>
        <button className="primary-button" type="submit" disabled={mutation.pending}>{t(mutation.uncertain?"business.retrySame":"common.save")}</button>
      </div>
    </form>
  </AccessibleDrawer>;
}
