"use client";

import {useCallback,useEffect,useLayoutEffect,useId,useRef,useState} from "react";
import {Check,Search,X} from "lucide-react";
import type {SelectOption} from "./ui";
import {useI18n} from "./i18n-provider";

type SearchResult<T> = {items:readonly T[];more?:boolean;unavailable?:boolean};
type MultiSelectProps<T extends SelectOption> = {
 label:string;
 value:readonly T[];
 onChange:(items:T[])=>void;
 search:(query:string,signal:AbortSignal,page:number)=>Promise<SearchResult<T>>;
 max:number;
 required?:boolean;
 disabled?:boolean;
 readOnly?:boolean;
 floating?:boolean;
 errorId?:string;
};

export function SearchableMultiSelect<T extends SelectOption>({
 label,value,onChange,search,max,required=false,disabled=false,readOnly=false,floating=false,errorId,
}:MultiSelectProps<T>){
 const {t}=useI18n();
 const id=useId(),root=useRef<HTMLDivElement>(null),input=useRef<HTMLInputElement>(null),activeOption=useRef<HTMLButtonElement>(null);
 const panel=useRef<HTMLDivElement>(null);
 const outsidePointer=useRef(false);
 const [page,setPage]=useState(1);
 const [expanded,setExpanded]=useState(false),[query,setQuery]=useState(""),[index,setIndex]=useState(0);
 const [result,setResult]=useState<{query:string;items:readonly T[];more?:boolean;unavailable?:boolean;failed?:boolean}|null>(null);
 const interactive=!disabled&&!readOnly,open=interactive&&expanded;
 const current=result?.query===query?result:null;
 const items=open&&current?current.items:[];
 const active=items[index];
 const selected=new Set(value.map(item=>item.value));
 const atLimit=value.length>=max;
 const close=useCallback(()=>{setExpanded(false);setPage(1);setQuery("");setResult(null);setIndex(0);},[]);

 useEffect(()=>{
  input.current?.setCustomValidity(required&&interactive&&value.length===0?t("multiSelect.required"):"");
 },[interactive,required,t,value.length]);
 useEffect(()=>{
  if(!open)return;
  const controller=new AbortController();
  const timer=window.setTimeout(async()=>{
   try{
    const response=await search(query,controller.signal,page);
    if(controller.signal.aborted)return;
    setResult({query,more:response.more,items:[...new Map(response.items.map(item=>[item.value,item])).values()],unavailable:response.unavailable});
    setIndex(0);
   }catch{
    if(!controller.signal.aborted)setResult({query,items:[],failed:true});
   }
  },query?140:0);
  return ()=>{window.clearTimeout(timer);controller.abort();};
 },[open,query,page,search]);
 // Keep the list inside the field's focus and dismissal boundary, even in a drawer.
 useLayoutEffect(()=>{
  const box=panel.current,anchor=input.current?.parentElement;
  if(!floating||!open||!box||!anchor||!box.showPopover)return;
  const place=()=>{
   const rect=anchor.getBoundingClientRect();
   const width=Math.min(Math.max(rect.width,260),window.innerWidth-24);
   const below=window.innerHeight-rect.bottom-16,above=rect.top-16;
   const up=below<240&&above>below;
   Object.assign(box.style,{width:width+"px",left:Math.max(12,Math.min(rect.left,window.innerWidth-width-12))+"px",
     top:up?"auto":rect.bottom+4+"px",bottom:up?window.innerHeight-rect.top+4+"px":"auto",
     maxHeight:Math.max(0,up?above:below)+"px"});
  };
  place();box.showPopover();
  window.addEventListener("resize",place);
  window.addEventListener("scroll",place,true);
  return ()=>{
   window.removeEventListener("resize",place);
   window.removeEventListener("scroll",place,true);
   if(box.isConnected&&box.matches(":popover-open"))box.hidePopover();
  };
 },[floating,open]);
 useEffect(()=>{activeOption.current?.scrollIntoView({block:"nearest"});},[active]);
 useEffect(()=>{
  if(!open)return;
  const outside=(target:EventTarget|null)=>target instanceof Node&&!root.current?.contains(target);
  const onPointerDown=(event:PointerEvent)=>{outsidePointer.current=outside(event.target);};
  const onPointerEnd=()=>{outsidePointer.current=false;};
  const onClick=(event:MouseEvent)=>{if(outside(event.target))close();};
  // Keep downstream buttons in place until their pointer click has been delivered.
  document.addEventListener("pointerdown",onPointerDown,true);
  document.addEventListener("pointerup",onPointerEnd,true);
  document.addEventListener("pointercancel",onPointerEnd,true);
  document.addEventListener("click",onClick);
  return ()=>{
   outsidePointer.current=false;
   document.removeEventListener("pointerdown",onPointerDown,true);
   document.removeEventListener("pointerup",onPointerEnd,true);
   document.removeEventListener("pointercancel",onPointerEnd,true);
   document.removeEventListener("click",onClick);
  };
 },[open,close]);

 const movePage=(next:number)=>{
  if(!current||next<1||(next>page&&!current.more))return;
  input.current?.focus();setResult(null);setIndex(0);setPage(next);
 };
 const remove=(item:T)=>onChange(value.filter(candidate=>candidate.value!==item.value));
 const toggle=(item:T)=>{
  if(floating&&max===1){
   onChange(selected.has(item.value)?[]:[item]);
   close();return;
  }
  if(selected.has(item.value))remove(item);
  else if(!atLimit)onChange([...value,item]);
 };
 return <div ref={root} className="multi-select" onBlur={event=>{if(open&&!outsidePointer.current&&!event.currentTarget.contains(event.relatedTarget))close();}}>
  {readOnly?<span className="select-label">{label}</span>:<label htmlFor={id} className="select-label">{label}{required&&<span className="required-indicator" aria-hidden="true"> *</span>}</label>}
  {(!floating||max!==1)&&<div className="multi-selection-summary">
   <span id={id+"-count"} aria-live="polite">{t("multiSelect.count",{count:value.length,max})}</span>
   {interactive&&value.length>0&&<button type="button" className="text-button" onClick={()=>{onChange([]);input.current?.focus();}}>{t("multiSelect.clear")}</button>}
  </div>}
  {!!value.length&&<ul className="multi-selected">
   {value.map(item=><li key={item.value}><span>{item.label}{item.detail&&<small>{item.detail}</small>}</span>
    {interactive&&<button type="button" aria-label={t("multiSelect.remove",{label:item.label})}
     onClick={()=>{remove(item);input.current?.focus();}}><X size={15}/></button>}</li>)}
  </ul>}
  {!readOnly&&<div className="multi-search">
   <label className="search-field compact">
    <Search size={17} aria-hidden="true"/>
    <input id={id} ref={input} value={query} maxLength={80} disabled={disabled} autoComplete="off"
     placeholder={t("common.typeToSearch")} role="combobox" aria-expanded={open} aria-autocomplete="list"
     aria-controls={open?id+"-options":undefined} aria-activedescendant={open&&active?id+"-option-"+index:undefined}
     aria-required={required||undefined} aria-invalid={errorId?true:undefined}
     aria-describedby={[floating&&max===1?null:id+"-count",errorId].filter(Boolean).join(" ")||undefined}
     onFocus={()=>setExpanded(true)} onClick={()=>setExpanded(true)}
     onChange={event=>{setResult(null);setPage(1);setIndex(0);setQuery(event.target.value);setExpanded(true);}}
     onKeyDown={event=>{
      if(event.key==="Escape"&&open){event.preventDefault();event.stopPropagation();close();return;}
      if(event.key==="ArrowDown"||event.key==="ArrowUp"){
       event.preventDefault();if(!open)setExpanded(true);
       if(items.length)setIndex(value=>(value+(event.key==="ArrowDown"?1:items.length-1))%items.length);
      }
      if(event.key==="Enter"&&open&&!event.nativeEvent.isComposing){event.preventDefault();if(active)toggle(active);}
     }}/>
   </label>
   {open&&<div ref={panel} popover={floating?"manual":undefined} className="multi-select-panel">
    {!current&&<p role="status" className="select-empty">{t("common.loading")}</p>}
    {current?.failed&&<p role="status" className="select-empty">{t("multiSelect.failed")}</p>}
    {current?.unavailable&&<p role="status" className="select-empty">{t("multiSelect.partial")}</p>}
    {current&&!current.failed&&!current.unavailable&&!items.length&&<p className="select-empty">{t("common.noOptions")}</p>}
    <div id={id+"-options"} role="listbox" aria-label={label} aria-multiselectable={!(floating&&max===1)} className="select-options">
     {items.map((item,i)=><button type="button" key={item.value} id={id+"-option-"+i}
      ref={i===index?activeOption:undefined} className={i===index?"active":undefined} tabIndex={-1} role="option"
      aria-selected={selected.has(item.value)} aria-disabled={atLimit&&!(floating&&max===1)&&!selected.has(item.value)}
      onPointerDown={event=>event.preventDefault()} onClick={()=>{toggle(item);input.current?.focus();}}>
      <span><b>{item.label}</b>{item.detail&&<small>{item.detail}</small>}</span>
      {selected.has(item.value)&&<Check size={16} aria-hidden="true"/>}
     </button>)}
    </div>
    {(page>1||current?.more)&&<div className="page-actions" onKeyDown={event=>{if(event.key==="Escape"){event.preventDefault();event.stopPropagation();input.current?.focus();close();}}}>
     <button type="button" className="text-button" disabled={!current||page<=1} onClick={()=>movePage(page-1)}>{t("common.previousPage")}</button>
     <span aria-live="polite">{t("tracking.optionPage",{page})}</span>
     <button type="button" className="text-button" disabled={!current?.more} onClick={()=>movePage(page+1)}>{t("common.nextPage")}</button>
    </div>}
   </div>}
  </div>}
 </div>;
}
