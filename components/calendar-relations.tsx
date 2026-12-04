"use client";

import Link from "next/link";
import {useCallback} from "react";
import {apiFetch} from "@/lib/api-client";
import {calendarRelationTypes,maxCalendarRelations,type CalendarRelation} from "@/lib/calendar-actions";
import type {CalendarRecord} from "@/lib/calendar-repository";
import {businessIdentityName} from "@/lib/ux-presentation";
import {useI18n} from "./i18n-provider";
import {SearchableMultiSelect} from "./searchable-multi-select";

const kind={CONTACT:"contact",ORGANIZATION:"organization",USER:"member"} as const;
const key=(item:CalendarRelation)=>item.type+":"+item.id;
const name=(item:CalendarRelation,locale:string)=>businessIdentityName(locale==="en"?item.labelEn:item.labelZh)
 ||businessIdentityName(locale==="en"?item.labelZh:item.labelEn);

export function CalendarRelationPicker({value,onChange,disabled,readOnly}:{
 value:readonly CalendarRelation[];onChange:(value:CalendarRelation[])=>void;disabled?:boolean;readOnly?:boolean;
}){
 const {locale,t}=useI18n();
 const option=useCallback((item:CalendarRelation)=>{
  const detail=t("calendarHistory.relation."+kind[item.type]);
  return {...item,value:key(item),label:name(item,locale)||detail,detail};
 },[locale,t]);
 const search=useCallback(async(query:string,signal:AbortSignal)=>{
  const result=await apiFetch<{items:CalendarRelation[];unavailable?:boolean}>(`/api/calendar/relations?q=${encodeURIComponent(query)}`,{signal});
  return {items:result.items.filter(item=>calendarRelationTypes.includes(item.type)&&item.id).map(option),unavailable:result.unavailable};
 },[option]);
 return <SearchableMultiSelect label={t("calendar.relations")} value={value.map(option)}
  onChange={items=>onChange(items.map(({type,id,labelZh,labelEn})=>({type,id,labelZh,labelEn})))}
  search={search} max={maxCalendarRelations} disabled={disabled} readOnly={readOnly}/>;
}

export function CalendarRelationSummary({item}:{item:Pick<CalendarRecord,"relations"|"related"|"unavailableRelations">}){
 const {t,locale}=useI18n(),relations=item.relations??[];
 const chip=(relation:CalendarRelation)=>{
  const label=name(relation,locale)||t("calendarHistory.relation."+kind[relation.type]);
  const style="calendar-relation relation-"+kind[relation.type];
  return <li key={key(relation)}>{relation.type==="USER"?<span className={style}>{label}</span>:
   <Link className={style} href={(relation.type==="CONTACT"?"/people/":"/schools/")+relation.id}>{label}</Link>}</li>;
 };
 return <>
  {relations.length>0&&<ul className="calendar-relation-chips">{relations.slice(0,3).map(chip)}</ul>}
  {relations.length>3&&<details className="calendar-more-relations"><summary>{t("calendar.relationsMore",{count:relations.length-3})}</summary>
   <ul className="calendar-relation-chips">{relations.slice(3).map(chip)}</ul></details>}
  {item.related&&<small>{item.related}</small>}
  {!!item.unavailableRelations&&<small>{t("calendar.relationsUnavailable",{count:item.unavailableRelations})}</small>}
 </>;
}
