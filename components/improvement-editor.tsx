"use client";
import {useRef,useState,type FormEvent} from "react";
import {confirmedTaskCompletion} from "@/lib/task-completion";
import {apiFetch} from "@/lib/api-client";
import {isDefinitiveMutationFailure} from "@/lib/mutation-outcome";
import {importance,levels,outcomes,improvementCommand,type Option,type Picker,type Need,type Coverage,type Plan,
 type Category,type Linked,type ImprovementPage,type ImprovementCommand} from "@/lib/product-improvement";
import {AccessibleDrawer,InlineMessage,type SelectOption} from "./ui";
import {SearchableMultiSelect} from "./searchable-multi-select";
import {DateInput} from "./structured-inputs";
import {endpoint,href,useImprovementText} from "./improvement-labels";
import css from "./research.module.css";

export type Edit={op:ImprovementCommand["op"]|"complete";category?:Category;need?:Need;plan?:Plan;
 action?:string;product?:Option;coverage?:Coverage;task?:Linked;finding?:Option};
type Pick=SelectOption&{revision?:number};
export function PickerField({name,picker,scope={},initial=[],max=1,required=false,onChange}:{
 name:string;picker:Picker;scope?:Record<string,string>;initial?:Option[];max?:number;required?:boolean;onChange?:(id:string)=>void
}){
 const {label,en}=useImprovementText();
 const convert=(x:Option):Pick=>({value:x.id,label:(en?x.en:x.zh)||x.zh||x.en||"—",revision:x.revision,
  detail:x.detail?.split(" · ").map(label).join(" · ")});
 const [value,set]=useState<Pick[]>(()=>initial.map(convert));
 const search=async(q:string,signal:AbortSignal,page:number)=>{
  const params=new URLSearchParams({picker,q,page:String(page),...scope});
  const result=await apiFetch<{items:Option[];more:boolean}>(endpoint+"?"+params,{signal,cache:"no-store"});
  return {items:result.items.map(convert),more:result.more};
 };
 return <div data-picker={name}><SearchableMultiSelect floating label={label(name)} required={required} max={max} search={search}
  value={value} onChange={items=>{set(items);onChange?.(items[0]?.value??"");}}/>
  {value.map(x=><input key={x.value} type="hidden" name={name} value={x.value}/>)}
  {picker==="task"&&value[0]&&<input type="hidden" name="taskRevision" value={value[0].revision}/>}
 </div>;
}

export function ImprovementEditor({edit,data,close,saved}:{edit:Edit;data:ImprovementPage;close:()=>void;saved:(url?:string)=>void}){
 const {op,action,category:c,need:n,plan:p,coverage,task}=edit;
 const {label,t,en}=useImprovementText();
 const [retry,remember]=useState(""),[error,fail]=useState(""),[busy,pending]=useState(false);
 const locked=useRef(false),isCategory=op==="category"||op==="archive";
 const project=p?.project_id??n?.project_id??data.project?.id;
 const product=p?.product_id??coverage?.product_id??edit.product?.id;
 const [finding,setFinding]=useState("");
 const row=isCategory?c:op==="propose"?p:(p??n);
 const send=async(body:string)=>{
  if(locked.current)return;
  locked.current=true;pending(true);fail("");
  try{
   const value=await apiFetch<{id:string}>(op==="complete"?"/api/tasks":endpoint,
     {method:"POST",headers:{"content-type":"application/json"},body});
   if(op==="complete"?!confirmedTaskCompletion(value,JSON.parse(body)):!value?.id)throw new Error("Unconfirmed receipt");
   const view=isCategory?"categories":(op==="need"||op==="coverage")?"needs":op==="propose"?"board":undefined;
   saved(view?href(view,{project,focus:isCategory?undefined:value.id}):undefined);
  }catch(e){
   if(isDefinitiveMutationFailure(e)){remember("");fail(label(e.code));}
   else {remember(body);fail(t("保存结果尚不明确。请使用同一请求重试。","Unconfirmed save. Retry this request."));}
  }finally{pending(false);locked.current=false;}
 };
 function submit(event:FormEvent<HTMLFormElement>){
  event.preventDefault();
  if(retry)return;
  const form=new FormData(event.currentTarget);
  const requestKey=crypto.randomUUID();
  if(op==="complete"&&task){
   void send(JSON.stringify({operation:"complete",tasks:[{id:task.id,expectedRevision:task.revision}],requestKey}));return;
  }
  const v:Record<string,unknown>={op,requestKey,...(!isCategory?{project}:{}),...(row?{id:row.id,revision:row.revision}:{})};
  for(const [k,x] of form)if(x)v[k]=x;
  if(op==="move")v.action=action;
  if(op==="coverage"&&product)v.product=product;
  if(op==="propose"){v.product=product;v.independent=form.has("independent")||p?.independent===true;}
  if(op==="unlink"&&task){v.task=task.id;v.taskRevision=task.revision;}
  if(form.has("checked"))v.checked=true;
  if(op==="category")v.position=Number(v.position);
  if(op==="link")v.taskRevision=Number(v.taskRevision);
  for(const k of op==="need"?["support","counter","profiles"]:op==="propose"?["scope"]:[])v[k]=form.getAll(k);
  const checked=improvementCommand.safeParse(v);
  if(!checked.success){fail(label("IMPROVEMENT_INVALID"));return;}
  void send(JSON.stringify(checked.data));
 }
 const field=(key:string,val?:string,optional=false,multi=false)=>{
  const ref=key==="purpose";
  const props={name:key,defaultValue:val??"",minLength:ref?3:2,maxLength:ref?64:key==="title"?90:key==="name"?80:400,required:!optional};
  return <label className="field" key={key}><span>{label(key)}{!optional&&" *"}</span>
    {multi?<textarea {...props} rows={3}/>:<input {...props} placeholder={ref?"PLAN-V1":undefined}/>}</label>;
 };
 const date=(key:string,val?:string,optional=false)=><label className="field"><span>{label(key)}{!optional&&" *"}</span>
  <DateInput name={key} required={!optional} defaultValue={val??""} type={key==="due"?"datetime-local":"date"}/></label>;
 const list=(key:string,vals:readonly string[],value?:string,caption?:string)=><label className="field"><span>{caption??label(key)} *</span>
    <select required name={key} defaultValue={value}>{vals.map(v=><option value={v} key={v}>{key==="verdict"&&v==="PARTIAL"?t("部分达到","Partly met"):label(v)}</option>)}</select></label>;
 const check=(text:string)=><label className={css.check}><input required name="checked" type="checkbox"/>{text}</label>;
 const restricted=t("只填写非个人的概括，禁止复制原文、身份或联系资料。","Enter non-personal summaries only. Omit original text, identity and contact details.");
 const purpose=<>{field("purpose")}{check(t("已逐项核实所选版本、反例及产品改进用途的处理依据。","I verified the versions, counterevidence and permission for product improvement."))}</>;
 const ctx={project:project!};
 const opt=(id:string,name:string)=>({id,zh:name,en:name});
 const ref=(type:string)=>n?.sources.filter(x=>x.purpose===type);
 const title=label(action??op);
 return <AccessibleDrawer title={title} description={p?.title??n?.title??c?.name??data.project?.zh}
  guardChanges pending={busy} onClose={close}>
  <form className={css.editor} autoComplete="off" onSubmit={submit}>
   <fieldset disabled={busy||!!retry}>
    {row&&(op==="need"||op==="propose")&&<small>{t("修订须保留原版本的全部依据及其用途。","Revisions must retain the preceding sources and their roles.")}</small>}
    {op==="category"&&<>
     {field("name",c?.name)}{field("description",c?.description)}
     <PickerField name="parent" picker="root" initial={c?.parent_id?[opt(c.parent_id,c.parent!)]:[]}/>
     <label className="field"><span>{label("position")}</span><input name="position" required type="number" min="0" max="9999" defaultValue={c?.position??0}/></label>
     {check(t("这是工作区通用分类，未包含研究材料或个人信息。","This shared category contains no research or personal data."))}
    </>}
    {op==="archive"&&<p>{t("归档后停止新增引用。历史需求仍保留。","Archiving prevents new use and preserves existing needs.")}</p>}
    {op==="need"&&<>
     <p>{restricted}</p>{field("title",n?.title)}
     <PickerField name="category" picker="category" required initial={n?[opt(n.category_id,n.category)]:[]}/>
     {field("problem",n?.problem,false,true)}{field("jobs",n?.jobs)}{field("audience",n?.audience)}
     {field("workaround",n?.workaround)}{list("importance",importance,n?.importance)}
     <PickerField name="support" picker="finding" max={6} scope={ctx} initial={edit.finding?[edit.finding]:ref("SUPPORT")}/>
     <PickerField name="counter" picker="finding" max={6} scope={ctx} initial={ref("COUNTER")}/>
     <PickerField name="profiles" picker="profile" max={6} scope={ctx} initial={ref("PROFILE")}/>
     <small>{t("未引用支持发现的需求不能通过审核。替代版本会使已有覆盖与改进依据待复核。","Approval needs supporting findings. A replacement retires prior assessments and flags plans for review.")}</small>
     {field("limits",n?.limits)}{date("reviewOn",n?.review_on,true)}{purpose}
    </>}
    {op==="approveNeed"&&check(t("已核实正反证据、适用范围、用途和限制。","I checked supporting and contrary evidence, scope, purpose and limitations."))}
    {op==="withdrawNeed"&&check(t("确认撤回此需求并停止使用其覆盖结论。","Withdraw this need and stop using these coverage assessments."))}
    {op==="coverage"&&<>
     <p>{restricted}</p>{product?<strong>{coverage?.code??(en?edit.product?.en:edit.product?.zh)}</strong>:<PickerField name="product" picker="product" required/>}
     {list("level",levels,coverage?.level)}{field("basis",coverage?.basis)}{field("gap",coverage?.gap)}{field("limits",coverage?.limits)}
     <small>{t("重新评估会使依赖旧版评估的方案待复核。","Reassessment flags plans based on the earlier version.")}</small>
    </>}
    {op==="propose"&&<>
     <p>{restricted}</p><strong>{coverage?.code??p?.code}</strong>{field("title",p?.title)}
     <PickerField name="scope" picker="scope" max={6} scope={{...ctx,product:product!}} required
       initial={p?.scope??(coverage&&n?[{...opt(coverage.id,n.title),detail:"v"+n.version}]:[])}/>
     <PickerField name="cohort" picker="cohort" scope={{product:product!}} initial={p?.cohort_id?[opt(p.cohort_id,p.cohort!)]:[]}/>
     {field("problem",p?.problem)}{field("proposal",p?.proposal,false,true)}
     {field("customerValue",p?.customer_value)}{field("businessValue",p?.business_value)}{list("difficulty",importance,p?.difficulty)}
     {field("limits",p?.limits)}{field("criteria",p?.criteria)}{field("baseline",p?.baseline)}{field("comparison",p?.comparison)}
     {date("starts",p?.starts??data.today)}{date("ends",p?.ends)}
     <small>{t("批准时按此前等长完整业务日保存新增报名数。复核以记录时为准，不能据此认定因果。","Approval captures new enrollments for preceding full business days of equal length. Review uses the observed count, without causal inference.")}</small>
     <label className={css.check}><input type="checkbox" name="independent" defaultChecked={p?.independent} disabled={p?.independent}/>
      {t("要求提案人以外的人员决策和复核","Require a different decision maker and reviewer from the proposer")}</label>
     {field("reason")}
    </>}
    {op==="move"&&<>
     <p>{restricted}</p>{action==="APPROVE"&&list("priority",["LOW","MEDIUM","HIGH"],"MEDIUM")}
     {field("reason",undefined,false,true)}{field("conditions",undefined,true)}
     {date("reviewOn",undefined,!["DEFER","RESEARCH","ADJUST"].includes(action??""))}
    </>}
    {op==="task"&&<>
     <p>{t("任务仅包含固定的执行标题和产品编号，不包含研究内容。截止时间使用工作区时区。","The task carries a standard title and product code only. Due time uses the workspace timezone.")}</p>
     {list("work",["MATERIALS","PILOT","CHECK"])}<PickerField name="owner" picker="owner" required/>{date("due")}
     {list("priority",["LOW","NORMAL","HIGH","URGENT"],"NORMAL",t("任务优先级","Task priority"))}
    </>}
    {op==="link"&&<PickerField name="task" picker="task" required scope={{product:p!.product_id,focus:p!.id}}/>}
    {op==="unlink"&&<p>{t("仅解除关联，原任务保留。","Only the link will end. The original task is retained.")}</p>}
    {op==="complete"&&<p>{t("确认完成正式任务，效果仍需单独复核。","Confirm task completion. Impact still needs a separate review.")}</p>}
    {task&&<strong>{en?task.en:task.zh}</strong>}
    {op==="review"&&<>
     <p>{restricted}</p><p>{p?.criteria} · {p?.comparison}</p>
     <PickerField name="finding" picker="followup" scope={{...ctx,focus:p!.id}} onChange={setFinding}/>
     {finding&&field("purpose")}{field("actual",undefined,false,true)}{field("limits")}{field("reason")}
     {list("verdict",outcomes,"INSUFFICIENT")}
     {check(t("已核实用途和实际证据。已考虑未完成事项、样本局限及其他解释。","I checked purpose, actual evidence, open work, sampling limits and other explanations."))}
    </>}
   </fieldset>
   {error&&<InlineMessage type="error">{error}</InlineMessage>}
   <div className="drawer-actions">
    <button className="secondary-button" type="button" disabled={busy} onClick={close}>{t("关闭","Close")}</button>
    {retry?<button className="primary-button" type="button" disabled={busy} onClick={()=>void send(retry)}>{t("同一请求重试","Retry request")}</button>:
     <button className="primary-button" type="submit" disabled={busy}>{t("确认保存","Confirm and save")}</button>}
   </div>
  </form>
 </AccessibleDrawer>;
}
