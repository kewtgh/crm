"use client";
import {useRef,useState,type FormEvent} from "react";
import {apiFetch} from "@/lib/api-client";
import {isDefinitiveMutationFailure} from "@/lib/mutation-outcome";
import {bases,kinds,materials,methods,participation,researchCommand,roles,transitions,units,verdicts,
 type Choice,type DocumentRow,type ResearchResult,type ResearchQuery} from "@/lib/customer-research";
import {AccessibleDrawer,InlineMessage,type SelectOption} from "./ui";
import {SearchableMultiSelect} from "./searchable-multi-select";
import {DateInput} from "./structured-inputs";
import {endpoint,useResearchText} from "./research-labels";
import css from "./research.module.css";

export type Action={op:string;id?:string;kind?:string;note?:string;row?:DocumentRow;sample?:Choice};
type Option=SelectOption&{fingerprint?:string};

export function ResearchPicker({name,picker,title,project,sample,max=1,initial=[],required=false,change}:{
 name:string;picker:ResearchQuery["picker"];title:string;project?:string;sample?:string;max?:number;
 initial?:Choice[];required?:boolean;change?:(id:string)=>void;
}){
 const {en,label}=useResearchText();
 const convert=(x:Choice):Option=>({value:x.id,label:label((en?x.en:x.zh)||x.zh||x.en||"—"),
  detail:x.detail?.split(" · ").map(label).join(" · "),fingerprint:x.fingerprint});
 const [value,set]=useState<Option[]>(()=>initial.map(convert));
 const search=async(q:string,signal:AbortSignal,page:number)=>{
   const params=new URLSearchParams({picker:picker!,q,page:String(page),...(project?{project}:{}),...(sample?{sample}:{})});
   const result=await apiFetch<{items:Choice[];more:boolean}>(endpoint+"?"+params,{signal,cache:"no-store"});
   return {items:result.items.map(convert),more:result.more};
 };
 return <div data-picker={name}>
  <SearchableMultiSelect floating label={title} required={required} max={max} search={search} value={value}
    onChange={items=>{set(items);change?.(items[0]?.value??"");}}/>
  {value.map(o=><input key={o.value} type="hidden" name={name} value={o.value}/>)}
  {value[0]?.fingerprint&&<input type="hidden" name="fingerprint" value={value[0].fingerprint}/>}
 </div>;
}

export function ResearchEditor({action,data,close,saved}:{action:Action;data:ResearchResult;close:()=>void;saved:(project:string,view:string)=>void}){
 const {op,id,row}=action,{project:p,today}=data,{t,label}=useResearchText();
 const [kind,choose]=useState(action.kind??(op==="participant"?(p?.unit==="PERSON"?"CONTACT":p?.unit??"CONTACT"):"INTERVIEW"));
 const [sample,select]=useState(action.sample?.id??"");
 const [guardian,protect]=useState(false);
 const [stage,status]=useState(p?transitions[p.status][0]:"");
 const [error,setError]=useState(""),[retry,keep]=useState<string>(),[busy,pending]=useState(false);
 const lock=useRef(false);
 const title=op==="document"?(id?t("替代版本","New version"):t("新建","New"))+" · "+label(kind):op==="evidence"?t("登记研究证据","Record evidence"):label(op);
 const subject=op==="participant",anonymous=kind==="ANONYMOUS",linked=kind==="ACTIVITY"||kind==="FEEDBACK";
 const send=async(body:string)=>{
   if(lock.current)return;
   lock.current=true;pending(true);setError("");
   try{
    const result=await apiFetch<{project:string}>(endpoint,{method:"POST",headers:{"content-type":"application/json"},body});
    const next=({invalidate:"evidence",member:"members",participant:"participants",join:"participants",withdraw:"participants",evidence:"evidence",
      document:kind==="FINDING"?"findings":"profiles",review:action.kind==="FINDING"?"findings":"profiles",retire:"history"} as Record<string,string>)[op]??"overview";
    saved(result.project,next);
   }catch(e){
    if(isDefinitiveMutationFailure(e)){keep(undefined);setError(label(e.code));}
    else {keep(body);setError(t("未确认保存结果。请使用同一回执重试。","Save unconfirmed. Retry the same request."));}
   }finally{lock.current=false;pending(false);}
 };
 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  const form=new FormData(event.currentTarget);
  const input:Record<string,unknown>={op,requestKey:crypto.randomUUID(),...(p?{project:p.id,revision:p.revision}:{}),...(id?{id}:{})};
  for(const [k,v] of form)if(v&&typeof v==="string")input[k]=v;
  for(const key of op==="create"?["products"]:op==="document"?kind==="PERSONA"?["findings"]:["support","counter"]:[])input[key]=form.getAll(key);
  if(input.expected)input.expected=Number(input.expected);
  if(op==="document")input.kind=kind;
  if(subject)for(const k of ["adult","recontact","reuse"])input[k]=form.has(k);
  if(op==="review")input.checked=form.has("checked");
  const checked=researchCommand.safeParse(input);
  if(!checked.success){setError(label("RESEARCH_INVALID"));return;}
  void send(JSON.stringify(checked.data));
 }
 const field=(k:string,optional=false,multi=false,initial?:string)=>{
  const ref=["protocol","guardianRef","assentRef"].includes(k);
  const props={name:k,required:!optional,defaultValue:initial??"",maxLength:ref?64:k==="title"||k==="name"?90:k==="summary"||k==="narrative"?800:400,minLength:ref?3:2};
  return <label key={k} className="field"><span>{label(k)}{optional?"":" *"}</span>
   {multi?<textarea rows={3} {...props}/>:<input {...props} pattern={ref?"[a-zA-Z0-9_.\\-]+":undefined} placeholder={ref?"REV-01":undefined}/>}</label>;
 };
 const date=(k:string,initial?:string,optional=false)=><label className="field"><span>{label(k)}{optional?"":" *"}</span>
   <DateInput name={k} required={!optional} defaultValue={initial??""}/></label>;
 const list=(name:string,caption:string,items:readonly string[],onChange?:(s:string)=>void,initial?:string)=>
  <label className="field"><span>{caption} *</span><select required name={name} onChange={e=>onChange?.(e.target.value)} defaultValue={initial}>
   {items.map(v=><option key={v} value={v}>{label(v)}</option>)}</select></label>;
 const check=(k:string,caption:string,required=false)=><label className={css.check}><input type="checkbox" name={k} required={required}/>{caption}</label>;
 const relation=(name:string,picker:ResearchQuery["picker"],caption:string,initial?:Choice[],max=1,required=true)=>
  <ResearchPicker key={name+picker} name={name} picker={picker} title={caption} initial={initial} max={max} required={required} project={p?.id}/>;
 const personal=t("仅录入必要的脱敏摘要。不要写入姓名、联系方式、证件、健康资料或可识别个体的组合。","Use minimized summaries. Omit names, contacts, IDs, health details and identifying combinations.");
 return <AccessibleDrawer title={title} description={p?.name} guardChanges pending={busy} onClose={close}>
  <form className={css.editor} onSubmit={submit} autoComplete="off">
   {action.note&&<strong>{action.note}</strong>}
   <fieldset disabled={busy||!!retry}>
    {op==="create"&&<>
     {field("name")}{field("question",false,true)}{field("objective")}{field("audience")}
     <div className={css.pair}>{list("method",label("method"),methods)}{list("unit",label("unit"),units)}</div>
     <p>{t("统计单位在项目内固定。以回答者为单位可研究不同类型的对象。","The unit is fixed for this study. Choose respondent for mixed subjects.")}</p>
     <div className={css.pair}>{date("starts",today)}{date("ends")}</div>
     <label className="field"><span>{label("expected")}</span><input name="expected" type="number" min="1" max="1000000"/></label>
     {relation("products","product",t("相关产品","Related products"),[],12,false)}
    </>}
    {op==="member"&&<>
      {!id&&relation("id","staff",t("工作区成员","Workspace staff"))}
      {list("role",t("项目职责","Project role"),id?[...roles,"REMOVE"]:roles)}
      <p>{t("成员仍需独立的原始资料访问权。只读成员仅可查看授权的已审核结论。","Source access remains independent. Viewers can only see authorized reviewed work.")}</p>
    </>}
    {op==="status"&&p&&<>
     {list("status",t("下一阶段","Next stage"),transitions[p.status],status)}
     {["COMPLETED","CANCELLED"].includes(stage)&&<>
      {field("closure",false,true)}
      <p>{t("结案后停止登记和审核。允许没有结论，完成不代表假设成立。","Closing ends collection and review. Hypotheses may remain unproven.")}</p>
     </>}
    </>}
    {subject&&<>
     {list("kind",t("研究对象","Subject"),p?.unit==="PERSON"?kinds:[kind],k=>{choose(k);protect(false);})}
     {!["ANONYMOUS","CONTACT"].includes(kind)&&relation("id",kind as ResearchQuery["picker"],label(kind))}
     {!anonymous&&relation("respondent","CONTACT",t("实际回答者","Actual respondent"))}
     {list("participation",label("participation"),participation)}
     {field("recruitment")}
     {list("status",t("参与状态","Participation"),["INVITED","JOINED"])}
     <h3>{t("独立研究授权","Research-specific approval")}</h3>
     <p>{anonymous?t("仅限无法重新识别的成人样本。用同一参与记录登记多次访谈。","Only irreversibly anonymous adult samples. Reuse one entry across interviews."):t("关联样本均为化名资料。学生本人或家长代答需核对年龄、监护关系及专项授权。","Linked samples are pseudonymous. Verify age, representation and specific authority.")}</p>
     {list("basis",label("basis"),anonymous?["ANONYMOUS"]:bases.slice(0,2))}
     {field("protocol")}{field("scope")}
     {date("authorized",today)}<div className={css.pair}>{date("validUntil")}{date("retainUntil")}</div>
     {kind==="STUDENT"&&<label className={css.check}><input type="checkbox" checked={guardian} onChange={e=>protect(e.target.checked)}/>{t("未成年人、年龄未确认或监护人代答","Minor, unknown age or guardian responding")}</label>}
     {guardian?<>{relation("guardian","CONTACT",t("法定监护人","Authorized guardian"))}{field("guardianRef")}{field("assentRef")}</>:check("adult",t("已独立核验成年身份","Verified adult participation"),true)}
     {!anonymous&&<>{check("reuse",t("允许在本研究中复用指定 CRM 材料","Reuse approved CRM sources for this study"))}
      {check("recontact",t("允许研究回访，不含营销","Allow research follow-up only"))}</>}
    </>}
    {op==="evidence"&&<>
     <p>{personal}</p>
     <ResearchPicker name="participant" picker="participant" title={t("已参与样本","Joined participant")} required
       initial={action.sample?[action.sample]:[]} project={p?.id} change={select}/>
     {list("kind",t("证据类型","Evidence type"),materials,choose)}
     {list("method",label("method"),methods,undefined,p?.method)}
     {linked?<><p>{t("只列出已批准复用且当前可读的来源。源记录提供日期。","Only approved and accessible sources appear. The source supplies its date.")}</p>
      {sample&&<ResearchPicker key={sample+kind} name="id" picker={kind} project={p?.id} sample={sample} title={label(kind)} required/>}
     </>:date("observed",today)}
     {field("summary",false,true)}
    </>}
    {op==="document"&&<>
     <p>{personal} {t("无支持证据时保存为假设。替代版本将使引用旧版的结论待复核。","Without support this remains a hypothesis. Replacement flags dependent conclusions for review.")}</p>
     {field("title",false,false,row?.title)}
     {kind==="FINDING"&&field("question",false,true,row?.question??p?.question)}
     {field("narrative",false,true,row?.narrative)}{field("audience",false,false,row?.audience??p?.audience)}
     {kind!=="FINDING"&&<>{field("goals",false,false,row?.goals)}{field("decisions",false,false,row?.decisions)}</>}
     {kind==="SEGMENT"&&<>{field("stage",false,false,row?.stage)}{field("customerRole",false,false,row?.customer_role)}
       {field("needs",false,false,row?.needs)}{field("inclusion",false,false,row?.inclusion)}{field("exclusion",false,false,row?.exclusion)}</>}
     {kind==="PERSONA"?<>
       {field("jobs",false,true,row?.jobs)}{field("pain",false,false,row?.pain)}{field("barriers",false,false,row?.barriers)}{field("expectations",false,false,row?.expectations)}
       {relation("segment","segment",label("SEGMENT"),row?.sources.filter(s=>s.kind==="SEGMENT"))}
       {relation("findings","finding",label("findings"),row?.sources.filter(s=>s.kind==="FINDING"),12,false)}
      </>:<>
       {relation("support","evidence",label("support"),row?.citations.filter(c=>!c.counter),12,false)}
       {relation("counter","evidence",label("counter"),row?.citations.filter(c=>c.counter),12,false)}
      </>}
     {field("limits",false,true,row?.limits)}{field("hypothesis",true,false,row?.hypothesis)}{date("nextReview",row?.next_review,true)}
    </>}
    {op==="review"&&<>
      {list("verdict",t("人工审核决定","Review decision"),verdicts)}
      {check("checked",t("已核对本版证据、反例、局限及脱敏情况。结论不代表整个市场。","I checked evidence, conflicts, limitations and de-identification. This does not represent the entire market."),true)}
    </>}
    {op==="invalidate"&&<p>{t("保留原记录并停止引用，关联结论需复核。若为录入错误，请随后重新登记。","Retain the original, stop reuse and flag conclusions for review. Enter corrections as new material.")}</p>}
    {op==="withdraw"&&<p>{t("将立即停止使用该参与者的材料，并要求复核引用它的研究结论。","Stop processing these materials and flag dependent conclusions for review.")}</p>}
    {op==="retire"&&<p>{t("保留审核历史，引用此版本的画像需要复核。","Review history remains. Dependent personas will require review.")}</p>}
   </fieldset>
   {error&&<InlineMessage type="error">{error}</InlineMessage>}
   <div className={css.footer}>{retry?<button className="primary-button" type="button" disabled={busy} onClick={()=>void send(retry)}>{t("重试原请求","Retry request")}</button>:
    <button type="submit" className="primary-button" disabled={busy}>{busy?t("保存中…","Saving…"):t("确认保存","Confirm & save")}</button>}</div>
  </form>
 </AccessibleDrawer>;
}
