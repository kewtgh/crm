"use client";

import {useEffect,useRef,useState,type KeyboardEvent,type ReactNode,type RefObject} from "react";
import {ChevronLeft,ChevronRight} from "lucide-react";
import {civilDay,civilKey,dateCursor,monthDays,type DatePrecision,type DateRangeValue} from "@/lib/date-input";
import {useI18n} from "./i18n-provider";

let dismissActive: (()=>void)|undefined;

export function DatePickerPanel({id,anchor,holder,wide=false,onDismiss,children}:{
 id:string;anchor:RefObject<HTMLButtonElement|null>;holder:RefObject<HTMLElement|null>;
 wide?:boolean;onDismiss:(restoreFocus:boolean)=>void;children:ReactNode;
}) {
 const {t}=useI18n();
 const panel=useRef<HTMLDivElement>(null);
 const close=useRef(onDismiss);
 useEffect(()=>{close.current=onDismiss;},[onDismiss]);
 useEffect(()=>{
  const element=panel.current,trigger=anchor.current;
  if(!element||!trigger)return;
  dismissActive?.();
  const dismiss=()=>close.current(false);
  dismissActive=dismiss;
  element.showPopover();
  const place=()=>{
   if(!trigger.isConnected||trigger.closest("[inert]")){dismiss();return;}
   const rect=trigger.getBoundingClientRect(),vw=document.documentElement.clientWidth,vh=window.innerHeight;
   const width=element.offsetWidth,height=element.offsetHeight;
   const below=vh-rect.bottom,above=rect.top;
   const top=below>=height+8||below>=above?rect.bottom+6:rect.top-height-6;
   element.style.left=Math.max(8,Math.min(rect.left, vw-width-8))+"px";
   element.style.top=Math.max(8,Math.min(top,vh-height-8))+"px";
  };
  place();
  const observer=new ResizeObserver(place);
  observer.observe(element);
  const outside=(event:Event)=>{
   if(!holder.current?.contains(event.target as Node))dismiss();
  };
  const escape=(event:globalThis.KeyboardEvent)=>{
   if(event.key!=="Escape"||trigger.closest("[inert]"))return;
   event.preventDefault();event.stopPropagation();close.current(true);
  };
  const frame=requestAnimationFrame(()=>element.querySelector<HTMLElement>("[data-picker-focus]")?.focus({preventScroll:true}));
  window.addEventListener("resize",place);
  document.addEventListener("scroll",place,true);
  document.addEventListener("pointerdown",outside,true);
  document.addEventListener("focusin",outside);
  document.addEventListener("keydown",escape,true);
  return ()=>{
   if(dismissActive===dismiss)dismissActive=undefined;
   cancelAnimationFrame(frame);observer.disconnect();
   window.removeEventListener("resize",place);
   document.removeEventListener("scroll",place,true);
   document.removeEventListener("pointerdown",outside,true);
   document.removeEventListener("focusin",outside);
   document.removeEventListener("keydown",escape,true);
   if(element.matches(":popover-open"))element.hidePopover();
  };
 },[anchor,holder]);
 return <div ref={panel} id={id} popover="manual" role="dialog" aria-label={t("datePicker.title")}
  className={"crm-date-panel"+(wide?" crm-date-panel-wide":"")}>{children}</div>;
}

const fmt=(locale:string,options:Intl.DateTimeFormatOptions)=>new Intl.DateTimeFormat(locale,{...options,timeZone:"UTC"});
const shiftMonth=(date:Date,offset:number)=>civilDay(date.getUTCFullYear(),date.getUTCMonth()+offset+1,1);
const datePrecision=(key:string,precision:DatePrecision)=>key.slice(0,precision==="day"?10:precision==="month"?7:4);

export function CivilCalendar({precision,position,today,value,min,max,onSelect,dual=false}:{
 precision:DatePrecision;position:string;today:string;value:Pick<DateRangeValue,"start"|"end">;
 min?:string;max?:string;onSelect:(key:string)=>void;dual?:boolean;
}) {
 const {t,locale}=useI18n();
 const language=locale==="en"?"en-US":"zh-CN";
 const todayKey=datePrecision(today,precision);
 const [cursor,setCursor]=useState(()=>{
  const current=dateCursor(position,today);
  const key=civilKey(current);
  return dateCursor(min&&key<min?min:max&&key.slice(0,max.length)>max?max:key,today);
 });
 const [mode,setMode]=useState<DatePrecision>(precision);
 const [focused,setFocused]=useState("");
 const calendar=useRef<HTMLDivElement>(null);
 const directYear=useRef<HTMLInputElement>(null);
 const focusRequest=useRef(false);
 const year=cursor.getUTCFullYear(),month=cursor.getUTCMonth()+1;
 const block=Math.floor((year-1)/12)*12+1;
 const minYear=min?Number(min.slice(0,4)):1,maxYear=max?Number(max.slice(0,4)):9999;
 const showPair=dual&&(year<9999||month<12);
 const monthText=(date:Date)=>fmt(language,{month:"long",year:"numeric"}).format(date);
 const allowed=(key:string)=>(!min||key>=min)&&(!max||key<=max);
 const visit=(next:Date)=>{
  if(next.getUTCFullYear()<1||next.getUTCFullYear()>9999)return;
  setCursor(next);
 };
 useEffect(()=>{
  if(!focusRequest.current)return;
  focusRequest.current=false;
  calendar.current?.querySelector<HTMLElement>('[data-pick="'+focused+'"]')?.focus();
 },[focused,cursor]);
 const choose=(key:string,cellMode:DatePrecision)=>{
  if(cellMode===precision){onSelect(key);return;}
  visit(dateCursor(key,today));setMode(cellMode==="year"&&precision==="day"?"month":precision);
 };
 const navigation=(delta:number)=>{
  if(mode==="day")visit(shiftMonth(cursor,delta));
  else visit(civilDay(year+delta*(mode==="year"?12:1),month,1));
 };
 const previousBlocked=mode==="day"?civilKey(shiftMonth(cursor,-1)).slice(0,7)<(min?.slice(0,7)??"0001-01")
  :mode==="month"?year<=minYear:block<=minYear;
 const nextBlocked=mode==="day"?civilKey(shiftMonth(cursor,1)).slice(0,7)>(max?.slice(0,7)??"9999-12")
  :mode==="month"?year>=maxYear:block+12>maxYear;
 const keyboard=(event:KeyboardEvent<HTMLButtonElement>,key:string,cellMode:DatePrecision)=>{
  const delta={ArrowLeft:-1,ArrowRight:1,ArrowUp:cellMode==="day"?-7:-4,ArrowDown:cellMode==="day"?7:4}[event.key];
  if(delta===undefined)return;
  event.preventDefault();
  const day=dateCursor(key,today);
  const next=cellMode==="day"?civilDay(day.getUTCFullYear(),day.getUTCMonth()+1,day.getUTCDate()+delta):
   cellMode==="month"?shiftMonth(day,delta):civilDay(day.getUTCFullYear()+delta,1,1);
  const nextKey=datePrecision(civilKey(next),cellMode);
  if(next.getUTCFullYear()<1||next.getUTCFullYear()>9999||!(cellMode===precision?allowed(nextKey):allowedPrefix(nextKey)))return;
  focusRequest.current=true;setFocused(nextKey);setCursor(next);
 };
 const allowedPrefix=(key:string)=>(!min||key>=min.slice(0,key.length))&&(!max||key<=max.slice(0,key.length));
 const goToYear=()=>{
  const input=directYear.current;
  if(!input)return;
  const target=Number(input.value);
  if(!/^\d{1,4}$/.test(input.value)||target<minYear||target>maxYear){
   input.setCustomValidity(t("datePicker.bounds"));input.reportValidity();return;
  }
  visit(civilDay(target,month,1));
 };
 const cell=(key:string,label:string,accessible:string,cellMode:DatePrecision,tabs=true)=>{
  const selected=key===value.start||key===value.end;
  return <button key={key} type="button" data-pick={key}
   data-range={value.start&&value.end&&key>value.start&&key<value.end?"inside":undefined}
   aria-current={key===todayKey?"date":undefined} aria-pressed={selected}
   aria-label={accessible} tabIndex={tabs?undefined:-1} disabled={!(cellMode===precision?allowed(key):allowedPrefix(key))}
   onKeyDown={event=>keyboard(event,key,cellMode)} onClick={()=>choose(key,cellMode)}>{label}</button>;
 };
 const panelMonth=(date:Date,secondary=false)=>{
  const days=monthDays(date);
  const keys=days.filter(day=>day.getUTCMonth()===date.getUTCMonth()).map(civilKey);
  const tabbed=[focused,value.start,value.end,todayKey,...keys].find(key=>keys.includes(key)&&allowed(key));
  return <section className={secondary?"crm-date-second":undefined} aria-label={monthText(date)}>
   {showPair&&<div className="crm-date-month-title">{monthText(date)}</div>}
   <div className="crm-date-week" aria-hidden="true">{Array.from({length:7},(_,index)=>
    <span key={index}>{fmt(language,{weekday:"short"}).format(civilDay(2024,1,7+index))}</span>)}</div>
   <div className="crm-date-grid crm-date-days">
    {days.map(day=>day.getUTCMonth()!==date.getUTCMonth()?<span key={civilKey(day)}/>:
     cell(civilKey(day),String(day.getUTCDate()),fmt(language,{dateStyle:"full"}).format(day),"day",civilKey(day)===tabbed))}
   </div>
  </section>;
 };
 return <div ref={calendar}>
  <div className="crm-date-nav">
   <button type="button" disabled={previousBlocked} aria-label={t("datePicker.previous")} onClick={()=>navigation(-1)}><ChevronLeft size={16}/></button>
   <div className="crm-date-jump">
    {precision==="day"&&mode!=="year"&&<button type="button" aria-label={t("datePicker.jumpMonth")} data-picker-focus={precision==="day"?"":undefined}
     aria-pressed={mode==="month"} onClick={()=>setMode(mode==="month"?"day":"month")}>{fmt(language,{month:"long"}).format(cursor)}</button>}
    <button type="button" aria-label={t("datePicker.jumpYear")} data-picker-focus={precision!=="day"?"":undefined}
     aria-pressed={mode==="year"} onClick={()=>setMode(mode==="year"?(precision==="year"?"year":precision):"year")}>{mode==="year"?block+"–"+Math.min(block+11,9999):year}</button>
   </div>
   <button type="button" disabled={nextBlocked} aria-label={t("datePicker.next")} onClick={()=>navigation(1)}><ChevronRight size={16}/></button>
  </div>
  {mode==="year"&&<div className="crm-date-year-direct">
   <input ref={directYear} key={block} aria-label={t("datePicker.jumpToYear")} type="text" inputMode="numeric"
    maxLength={4} defaultValue={String(year)} onChange={event=>event.currentTarget.setCustomValidity("")}
    onKeyDown={event=>{if(event.key==="Enter"){event.preventDefault();goToYear();}}}/>
   <button type="button" onClick={goToYear}>{t("datePicker.go")}</button>
  </div>}
  {mode==="day"?<div className={"crm-date-months"+(showPair?" crm-date-dual":"")}>
   {panelMonth(cursor)}{showPair&&panelMonth(shiftMonth(cursor,1),true)}</div>:
   <div className="crm-date-grid crm-date-periods">
    {mode==="month"?Array.from({length:12},(_,index)=>{
     const next=civilDay(year,index+1,1),key=civilKey(next).slice(0,7);
     return cell(key,fmt(language,{month:"short"}).format(next),monthText(next),"month");
    }):Array.from({length:Math.min(12,10000-block)},(_,index)=>{
     const key=String(block+index).padStart(4,"0");return cell(key,String(block+index),String(block+index),"year");
    })}
   </div>}
 </div>;
}
