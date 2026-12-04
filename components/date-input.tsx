"use client";

import {useEffect,useId,useRef,useState,type ChangeEvent,type InputHTMLAttributes} from "react";
import {CalendarDays,Clock3} from "lucide-react";
import {
 changeRangePrecision,dateValueError,normalizeDateInput,pickRangeEndpoint,precisionType,
 type DateInputType,type DatePrecision,type DateRangeValue,
} from "@/lib/date-input";
import {CivilCalendar,DatePickerPanel} from "./date-picker-panel";
import {useI18n} from "./i18n-provider";
import {useOptionalUserPreferences} from "./user-preferences-context";

type InputProps=Omit<InputHTMLAttributes<HTMLInputElement>,"type">&{type?:DateInputType};
type Endpoint="start"|"end";

function useToday(){
 const preferences=useOptionalUserPreferences();
 const now=new Date();
 return preferences?.todayKey()??[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
}

function useFormReset(input:React.RefObject<HTMLInputElement|null>,reset:()=>void,formId?:string){
 const latest=useRef(reset);
 useEffect(()=>{latest.current=reset;},[reset]);
 useEffect(()=>{
  const form=input.current?.form;
  const resetField=(event:Event)=>queueMicrotask(()=>{if(!event.defaultPrevented)latest.current();});
  form?.addEventListener("reset",resetField);
  return()=>form?.removeEventListener("reset",resetField);
 },[input,formId]);
}

function untilNextFrame(anchor:React.RefObject<HTMLButtonElement|null>){
 requestAnimationFrame(()=>anchor.current?.focus({preventScroll:true}));
}

export function DateInput({type="date",value,defaultValue,onChange,min,max,step,...props}:InputProps){
 const {t}=useI18n(),today=useToday(),year=Number(today.slice(0,4));
 const id=useId(),field=useRef<HTMLInputElement>(null),trigger=useRef<HTMLButtonElement>(null),holder=useRef<HTMLSpanElement>(null);
 const [text,setText]=useState(String(defaultValue??""));
 const [draft,setDraft]=useState<string|null>(null);
 const display=normalizeDateInput(String(value??text),type,year)??String(value??text);
 const lower=min===undefined?undefined:String(min),upper=max===undefined?undefined:String(max);
 const calendarMin=lower?normalizeDateInput(lower,type,year)||undefined:undefined;
 const calendarMax=upper?normalizeDateInput(upper,type,year)||undefined:undefined;
 const base=String(defaultValue??"");
 const error=(next:string)=>dateValueError(next,type,{min:lower,max:upper,step,base,year});
 const message=(issue:string|null)=>issue?t(issue==="format"?(type==="time"?"input.compactTimeInvalid":type==="year"?"datePicker.invalidYear":"input.compactDateInvalid"):"datePicker."+issue):"";
 const validation=message(error(display));
 useEffect(()=>{field.current?.setCustomValidity(validation);},[validation]);
 useFormReset(field,()=>{setText(String(defaultValue??""));setDraft(null);},props.form);
 const change=(event:ChangeEvent<HTMLInputElement>)=>{
  const next=normalizeDateInput(event.target.value,type,year)??event.target.value;
  event.target.value=next;event.target.setCustomValidity(message(error(next)));setText(next);onChange?.(event);
 };
 const dismiss=(focus:boolean)=>{setDraft(null);if(focus)untilNextFrame(trigger);};
 const commit=(next:string)=>{
  const input=field.current;
  if(input&&input.value!==next){
   Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,"value")?.set?.call(input,next);
   input.dispatchEvent(new Event("input",{bubbles:true}));
  }
  dismiss(true);
 };
 const precision:DatePrecision=type==="year"?"year":type==="month"?"month":"day";
 const calendarValue=type==="datetime-local"?draft?.split("T")[0]??"":draft??"";
 const clock=type==="datetime-local"?draft?.split("T")[1]??"":draft??"";
 const clockPicker=type==="time"||type==="datetime-local";
 const setDay=(key:string)=>setDraft(type==="datetime-local"?key+"T"+(clock||"00:00"):key);
 const setClock=(key:string)=>setDraft(type==="datetime-local"?(calendarValue||today)+"T"+key:key);
 const todayValue=type==="year"?today.slice(0,4):type==="month"?today.slice(0,7):today;
 const placeholder=type==="time"?"input.compactTimeHint":type==="date"?"input.compactDateHint":type==="month"?"input.monthHint":type==="year"?"datePicker.yearHint":"input.dateTimeHint";
 return <span ref={holder} className="date-picker-control">
  <input {...props} ref={field} type="text" data-date-type={type} value={display} onChange={change}
   inputMode={type==="datetime-local"?undefined:"numeric"} placeholder={props.placeholder??t(placeholder)} autoComplete={props.autoComplete??"off"}/>
  <button ref={trigger} className="date-picker-trigger" type="button" disabled={props.disabled||props.readOnly}
   aria-label={t(type==="time"?"input.chooseTime":"input.chooseDate")} aria-haspopup="dialog" aria-expanded={draft!==null} aria-controls={draft!==null?id:undefined}
   onClick={()=>draft===null?setDraft(normalizeDateInput(display,type,year)??""):dismiss(true)}>
   {type==="time"?<Clock3 size={18}/>:<CalendarDays size={18}/>}
  </button>
  {draft!==null&&!props.disabled&&!props.readOnly&&<DatePickerPanel id={id} holder={holder} anchor={trigger} onDismiss={dismiss}>
   {type!=="time"&&<CivilCalendar precision={precision} position={calendarValue} value={{start:calendarValue,end:""}} today={today}
    min={calendarMin?.slice(0,10)} max={calendarMax?.slice(0,10)} onSelect={setDay}/>}
   {clockPicker&&<label className="crm-date-clock"><span>{t("datePicker.time")}</span>
    <input data-picker-focus={type==="time"?"":undefined} aria-label={t("datePicker.time")} type="text" inputMode="numeric" value={clock}
     placeholder={t("input.compactTimeHint")} onChange={event=>setClock(event.target.value)} onKeyDown={event=>{if(event.key==="Enter")event.preventDefault();}}/>
   </label>}
   {clockPicker&&<div className="crm-date-clock">
    <select aria-label={t("datePicker.hour")} value={normalizeDateInput(clock,"time")?.slice(0,2)??""}
     onChange={event=>setClock(event.target.value+":"+(normalizeDateInput(clock,"time")?.slice(3)||"00"))}>
     <option value="" disabled>{t("datePicker.hour")}</option>
     {Array.from({length:24},(_,hour)=>String(hour).padStart(2,"0")).map(hour=><option key={hour}>{hour}</option>)}
    </select>
    <select aria-label={t("datePicker.minute")} value={normalizeDateInput(clock,"time")?.slice(3,5)??""}
     onChange={event=>setClock((normalizeDateInput(clock,"time")?.slice(0,2)||"00")+":"+event.target.value)}>
     <option value="" disabled>{t("datePicker.minute")}</option>
     {Array.from({length:60},(_,minute)=>String(minute).padStart(2,"0")).map(minute=><option key={minute}>{minute}</option>)}
    </select>
   </div>}
   {!!draft&&error(draft)&&<p className="field-error">{message(error(draft))}</p>}
   <div className="crm-date-actions">
    {!props.required&&<button type="button" onClick={()=>setDraft("")}>{t("input.clearDate")}</button>}
    {type!=="time"&&<button type="button" disabled={Boolean(error(type==="datetime-local"?today+"T"+(clock||"00:00"):todayValue))}
     onClick={()=>setDay(todayValue)}>{t("datePicker.today")}</button>}
    <button type="button" onClick={()=>dismiss(true)}>{t("common.cancel")}</button>
    <button type="button" className="primary-button" disabled={(!draft&&props.required)||Boolean(error(draft))}
     onClick={()=>commit(normalizeDateInput(draft,type,year)??"")}>{t("datePicker.apply")}</button>
   </div>
  </DatePickerPanel>}
 </span>;
}

const emptyRange:DateRangeValue={start:"",end:"",precision:"day"};

export function DateRangePicker({labels,names,value,defaultValue=emptyRange,onChange,min,max,required,disabled,readOnly,
 allowedPrecisions,allowOpenEnd=false,openEndedName,form}:{
 labels:{start:string;end:string};names?:{start:string;end:string};value?:DateRangeValue;defaultValue?:DateRangeValue;
 onChange?:(value:DateRangeValue)=>void;min?:string;max?:string;form?:string;
 required?:boolean|{start?:boolean;end?:boolean};disabled?:boolean;readOnly?:boolean;
 allowedPrecisions?:readonly DatePrecision[];allowOpenEnd?:boolean;openEndedName?:string;
}){
 const {t}=useI18n(),today=useToday(),year=Number(today.slice(0,4)),id=useId();
 const holder=useRef<HTMLDivElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const start=useRef<HTMLInputElement>(null),end=useRef<HTMLInputElement>(null);
 const [local,setLocal]=useState(defaultValue);
 const [draft,setDraft]=useState<DateRangeValue|null>(null);
 const [endpoint,setEndpoint]=useState<Endpoint>("start");
 const [jump,setJump]=useState(0);
 const supplied=value??local;
 const current=allowOpenEnd?supplied:{...supplied,openEnded:false};
 const commit=(next:DateRangeValue)=>{
  if(value===undefined)setLocal(next);
  onChange?.(next);
 };
 const startRequired=typeof required==="boolean"?required:required?.start;
 const endRequired=typeof required==="boolean"?required:required?.end;
 const error=(key:string,precision:DatePrecision)=>{
  const length=precision==="day"?10:precision==="month"?7:4;
  return dateValueError(key,precisionType[precision],{min:min?.slice(0,length),max:max?.slice(0,length),year,step:"any"});
 };
 const message=(key:string,precision:DatePrecision)=>{const issue=error(key,precision);return issue?t(issue==="format"?"input.compactDateInvalid":"datePicker."+issue):"";};
 const backwards=(range:DateRangeValue)=>Boolean(range.start&&range.end&&!error(range.start,range.precision)&&!error(range.end,range.precision)&&range.end<range.start);
 const startError=message(current.start,current.precision)||(current.openEnded&&!current.start?t("datePicker.startRequired"):"");
 const endError=message(current.end,current.precision)||(backwards(current)?t("datePicker.order"):"");
 useEffect(()=>{start.current?.setCustomValidity(startError);end.current?.setCustomValidity(endError);},[startError,endError]);
 useFormReset(start,()=>{setLocal(defaultValue);setDraft(null);},form);
 const dismiss=(focus:boolean)=>{setDraft(null);if(focus)untilNextFrame(trigger);};
 const choose=(key:string)=>{
  if(!draft)return;
  setDraft(pickRangeEndpoint(draft,endpoint,key));
  if(endpoint==="start"&&!draft.openEnded)setEndpoint("end");
 };
 const change=(part:Endpoint,event:ChangeEvent<HTMLInputElement>)=>{
  const raw=event.target.value,key=normalizeDateInput(raw,precisionType[current.precision],year)??raw;
   const next={...current,[part]:key,openEnded:part==="start"&&Boolean(key)&&current.openEnded};
  event.target.value=key;
  event.target.setCustomValidity(message(key,current.precision)||(part==="end"&&backwards(next)?t("datePicker.order"):""));
  commit(next);
 };
 const show=(part:Endpoint)=>{setEndpoint(part);setDraft(current);};
 const activeDraft=draft??current;
 const length=activeDraft.precision==="day"?10:activeDraft.precision==="month"?7:4;
 const lower=min?.slice(0,length),upper=max?.slice(0,length);
 const startKey=normalizeDateInput(activeDraft.start,precisionType[activeDraft.precision],year)||"";
 const endKey=normalizeDateInput(activeDraft.end,precisionType[activeDraft.precision],year)||"";
 const visibleToday=today.slice(0,length);
 const invalid=Boolean(error(activeDraft.start,activeDraft.precision)||error(activeDraft.end,activeDraft.precision)||backwards(activeDraft)||
  ((startRequired||activeDraft.openEnded)&&!activeDraft.start)||(endRequired&&!activeDraft.end&&!activeDraft.openEnded));
 const pickerNames=allowedPrecisions?.length?allowedPrecisions:[current.precision];
 return <div ref={holder} className="crm-date-range" onKeyDown={event=>{
  if(event.altKey&&event.key==="ArrowDown"&&!disabled&&!readOnly&&event.target instanceof HTMLInputElement){
   event.preventDefault();show(event.target===end.current?"end":"start");
  }
 }}>
  <div className="crm-date-range-fields">
   {(["start","end"] as const).map(part=><label key={part} className="field">
    <span>{labels[part]}</span>
    <input ref={part==="start"?start:end} type="text" name={names?.[part]} form={form}
     autoComplete="off" inputMode="numeric" disabled={disabled} readOnly={readOnly}
     required={part==="start"?startRequired||current.openEnded:endRequired&&!current.openEnded}
     placeholder={part==="end"&&current.openEnded?t("datePicker.ongoing"):t(current.precision==="day"?"input.compactDateHint":current.precision==="month"?"input.monthHint":"datePicker.yearHint")}
     value={normalizeDateInput(current[part],precisionType[current.precision],year)??current[part]} onChange={event=>change(part,event)}/>
   </label>)}
   <button ref={trigger} type="button" className="secondary-button crm-date-range-trigger" title={t("datePicker.rangeTitle")} aria-label={t("datePicker.rangeTitle")}
    aria-haspopup="dialog" aria-expanded={draft!==null} aria-controls={draft!==null?id:undefined} disabled={disabled||readOnly}
    onClick={()=>draft?dismiss(true):show(!current.start||current.end?"start":"end")}><CalendarDays aria-hidden="true" size={18}/></button>
  </div>
  {allowOpenEnd&&openEndedName&&<input type="hidden" name={openEndedName} form={form} disabled={disabled} value={current.openEnded?"true":"false"}/>}
  {draft&&!disabled&&!readOnly&&<DatePickerPanel id={id} holder={holder} anchor={trigger} wide={draft.precision==="day"} onDismiss={dismiss}>
   <div className="crm-date-endpoints">
    {(["start","end"] as const).map(part=><button key={part} type="button" aria-pressed={endpoint===part}
     onClick={()=>{setEndpoint(part);setJump(index=>index+1);}}>{labels[part]} · {draft[part]||(part==="end"&&draft.openEnded?t("datePicker.ongoing"):"—")}</button>)}
   </div>
   {pickerNames.length>1&&<div className="crm-date-endpoints" aria-label={t("datePicker.precision")}>
    {pickerNames.map(precision=><button key={precision} type="button" aria-pressed={draft.precision===precision}
     onClick={()=>setDraft(changeRangePrecision(draft,precision))}>{t("datePicker."+precision)}</button>)}
   </div>}
   <CivilCalendar key={draft.precision+":"+jump} precision={draft.precision} position={draft[endpoint]||draft.start||draft.end}
    today={today} min={endpoint==="end"&&startKey&&(!lower||startKey>lower)?startKey:lower}
    max={upper} value={{start:startKey,end:endKey}} onSelect={choose} dual/>
   {allowOpenEnd&&<label className="crm-date-ongoing"><input type="checkbox" checked={draft.openEnded??false}
    onChange={event=>setDraft({...draft,openEnded:event.target.checked,end:event.target.checked?"":draft.end})}/>{t("datePicker.ongoing")}</label>}
   {backwards(draft)&&<p className="field-error">{t("datePicker.order")}</p>}
   <div className="crm-date-actions">
    <button type="button" onClick={()=>setDraft(endpoint==="start"?{...draft,start:"",openEnded:false}:{...draft,end:"",openEnded:false})}>{t("datePicker.clearPart")}</button>
    <button type="button" onClick={()=>setDraft({...emptyRange,precision:draft.precision})}>{t("datePicker.clearAll")}</button>
    <button type="button" disabled={Boolean(error(visibleToday,draft.precision)||(endpoint==="end"&&startKey&&visibleToday<startKey))}
     onClick={()=>{choose(visibleToday);setJump(index=>index+1);}}>{t("datePicker.today")}</button>
    <button type="button" onClick={()=>dismiss(true)}>{t("common.cancel")}</button>
    <button type="button" className="primary-button" disabled={invalid} onClick={()=>{
     commit({...draft,start:startKey,end:endKey});
     if(startKey!==current.start||endKey!==current.end||draft.precision!==current.precision||Boolean(draft.openEnded)!==Boolean(current.openEnded)){
      start.current?.dispatchEvent(new Event("input",{bubbles:true}));
     }
     dismiss(true);
    }}>{t("datePicker.apply")}</button>
   </div>
  </DatePickerPanel>}
 </div>;
}

/** Move the two-month timeline through its existing month-change callback. */
export function CalendarMonthJump({month,disabled,onJump}:{month:string;disabled?:boolean;onJump:(month:string)=>void}){
 const {t}=useI18n(),today=useToday(),id=useId();
 const holder=useRef<HTMLSpanElement>(null),trigger=useRef<HTMLButtonElement>(null);
 const [draft,setDraft]=useState<string|null>(null);
 const dismiss=(focus:boolean)=>{setDraft(null);if(focus)untilNextFrame(trigger);};
 return <span ref={holder} className="crm-month-jump">
  <button ref={trigger} type="button" disabled={disabled} aria-haspopup="dialog" aria-expanded={draft!==null}
   aria-controls={draft!==null?id:undefined} onClick={()=>draft===null?setDraft(month):dismiss(true)}>
   <CalendarDays size={16} aria-hidden="true"/>{t("datePicker.monthJump")}
  </button>
  {draft!==null&&!disabled&&<DatePickerPanel id={id} holder={holder} anchor={trigger} onDismiss={dismiss}>
   <CivilCalendar precision="month" position={month} today={today} value={{start:draft,end:""}}
    min={String(Math.min(1900,Number(month.slice(0,4))))+"-01"} max={String(Math.max(2199,Number(month.slice(0,4))))+"-12"} onSelect={setDraft}/>
   <div className="crm-date-actions">
    <button type="button" onClick={()=>dismiss(true)}>{t("common.cancel")}</button>
    <button type="button" className="primary-button" onClick={()=>{onJump(draft);dismiss(true);}}>{t("datePicker.apply")}</button>
   </div>
  </DatePickerPanel>}
 </span>;
}
