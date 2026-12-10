"use client";

import {useRef,useState} from "react";
import {CalendarDays,MapPin,Users} from "lucide-react";
import {AccessibleDrawer,InlineMessage} from "./ui";
import {DateInput,OptionInput} from "./structured-inputs";
import {CalendarRelationPicker} from "./calendar-relations";
import {useI18n} from "./i18n-provider";
import {apiFetch} from "@/lib/api-client";
import {presentApiError} from "@/lib/api-error-presenter";
import {isDefinitiveMutationFailure} from "@/lib/mutation-outcome";
import {createReceiptAttempt} from "@/lib/receipt-attempt";
import {appointmentCreateSchema,type AppointmentCreate,type CalendarRelation} from "@/lib/calendar-actions";
import {calendarReminders,reminderKeys} from "@/lib/calendar-workspace";
import {CHANNEL_OPTIONS} from "@/lib/structured-inputs";
import type {CalendarRecord} from "@/lib/calendar-repository";
import type {AiDraft} from "@/lib/ai/contracts";
import {AiAssist} from "./ai-assist";

export function CalendarEditor({date,persistent,onClose,onSaved,onWriting,onSettled}:{date:string;persistent:boolean;onClose:()=>void;onSaved:(item:CalendarRecord)=>void;onWriting:()=>void;onSettled:()=>void}) {
 const {t,locale}=useI18n(),attempt=useRef(createReceiptAttempt()),busy=useRef(false);
 const [aiDraft,setAiDraft]=useState<Extract<AiDraft,{route:"calendar.extract"}>|null>(null);
 const [pending,setPending]=useState(false),[uncertain,setUncertain]=useState(false),[error,setError]=useState("");
 const [relations,setRelations]=useState<CalendarRelation[]>([]);
 const submit=async(event:React.FormEvent<HTMLFormElement>)=>{
  event.preventDefault();if(busy.current)return;
  const form=new FormData(event.currentTarget);
  const input={title:String(form.get("title")??""),locale,date:String(form.get("date")??""),time:String(form.get("time")??""),type:String(form.get("type")??""),channel:String(form.get("channel")??""),
   relations:relations.map(({type,id})=>({type,id})),reminder:Number(form.get("reminder")),attendees:String(form.get("attendees")??"").split(/[,;\n]/).map(value=>value.trim()).filter(Boolean).map(email=>({email,consentConfirmed:form.get("attendeeConsent")==="on"})),aiDraftKey:aiDraft?.requestKey};
  // An unresolved attempt owns its original bytes, independent of form and locale changes.
  const body=attempt.current.prepare(input),parsed=appointmentCreateSchema.safeParse(JSON.parse(body));
  if(!parsed.success){attempt.current.clear();setError(t("calendarRecovery.invalid"));return;}
  const sent:AppointmentCreate=parsed.data;
  busy.current=true;setPending(true);setError("");onWriting();
  try{
   const result=persistent?await apiFetch<{item:{id:string;event_version:number}}>("/api/calendar",{method:"POST",headers:{"content-type":"application/json"},body}):{item:{id:crypto.randomUUID(),event_version:1}};
   if(!result.item?.id||!Number.isInteger(result.item.event_version)||result.item.event_version<1)throw new Error("INVALID_CALENDAR_RESULT");
   onSaved({id:result.item.id,eventVersion:result.item.event_version,date:sent.date,time:sent.time,title:sent.title,titleEn:sent.title,related:"",relations,incoming:false,canEdit:true,type:sent.type,channel:sent.channel,reminder:reminderKeys[sent.reminder],deliveryStatus:sent.attendees.length?"QUEUED":"NONE"});
   attempt.current.clear();setUncertain(false);onSettled();
  }catch(caught){
   if(isDefinitiveMutationFailure(caught)){attempt.current.clear();setUncertain(false);onSettled();setError(presentApiError(caught,t,"calendar.saveFailed").message);}
   else {setUncertain(true);setError(t("calendarRecovery.uncertainCreate"));}
  }finally{busy.current=false;setPending(false);}
 };
 return <AccessibleDrawer pending={pending||uncertain} title={t("calendar.new")} eyebrow={t("eyebrow.newAppointment")} description={t("calendar.formHelp")} onClose={()=>{if(!busy.current&&!uncertain)onClose();}}>
  <form onSubmit={submit}>
   {persistent&&<AiAssist route="calendar.extract" disabled={pending||uncertain} onUse={draft=>{
    if(draft.route!=="calendar.extract"||!draft.output)return;
    attempt.current=createReceiptAttempt(()=>draft.requestKey);
    setAiDraft(draft);
   }}/>}
   <fieldset className="calendar-editor-fields" disabled={pending||uncertain}>
    <label className="field"><span>{t("calendar.subject")}</span><input key={aiDraft?.requestKey} name="title" required maxLength={160} placeholder={t("calendar.subjectPlaceholder")} defaultValue={aiDraft?.output?.title}/></label>
    <div className="form-grid two-column" key={aiDraft?.requestKey}><label className="field"><span>{t("calendar.date")}</span><DateInput name="date" type="date" defaultValue={aiDraft ? aiDraft.output?.date??"" : date} required/></label><label className="field"><span>{t("calendar.time")}</span><DateInput name="time" type="time" defaultValue={aiDraft ? aiDraft.output?.time??"" : "10:00"} required/></label></div>
    <div className="form-grid two-column"><label className="field"><span>{t("calendar.type")}</span><select name="type" defaultValue="meeting"><option value="meeting">{t("calendar.meeting")}</option><option value="consultation">{t("calendar.consultation")}</option><option value="followup">{t("calendar.followup")}</option><option value="deadline">{t("calendar.deadline")}</option></select></label><label className="field"><span>{t("calendar.channel")}</span><OptionInput name="channel" maxLength={80} defaultValue="Teams" options={CHANNEL_OPTIONS}/></label></div>
    <CalendarRelationPicker value={relations} onChange={setRelations} disabled={!persistent||pending||uncertain}/>
    <p className="field-help">{t("calendarInvite.help")}</p>
    <label className="field"><span>{t("calendar.attendees")}</span><textarea name="attendees" rows={3} maxLength={5000} placeholder={t("calendar.attendeesPlaceholder")}/></label>
    <label className="check-row"><input name="attendeeConsent" type="checkbox"/><span>{t("calendar.attendeeConsent")}</span></label>
    <label className="field"><span>{t("calendar.remindAt")}</span><select key={aiDraft?.requestKey} name="reminder" defaultValue={aiDraft ? String(aiDraft.output?.reminder??0) : "1440"}>{calendarReminders.map(value=><option value={value} key={value}>{t(reminderKeys[value])}</option>)}</select></label>
   </fieldset>
   <div className="appointment-hints"><span><Users size={16}/>{t("calendar.deliveryHelp")}</span><span><MapPin size={16}/>{t("calendar.locationHelp")}</span></div>
   {error&&<InlineMessage type="error">{error}</InlineMessage>}
   <div className="drawer-actions"><button className="secondary-button" type="button" disabled={pending||uncertain} onClick={onClose}>{t("common.cancel")}</button><button className="primary-button" type="submit" disabled={pending} aria-busy={pending}><CalendarDays size={17}/>{t(pending?"common.processing":uncertain?"business.retrySame":"calendar.save")}</button></div>
  </form>
 </AccessibleDrawer>;
}
