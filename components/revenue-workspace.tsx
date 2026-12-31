"use client";
import {EmptyState} from "./data-state";
import {RevenueOverview,RevenueStatus} from "./revenue-overview";
import {EconomicPolicy} from "./economic-policy";
import { PageHeader } from "./workspace-heading";

import {UiIcon} from "./ui-icon";
import Link from 'next/link';
import {useAppUser} from './app-user-context';
import {RevenueAdministration} from './revenue-administration';
import {useCallback,useEffect,useRef,useState} from 'react';
import {useSearchParams} from 'next/navigation';
import {AccessibleDrawer} from './ui';
import {useI18n} from './i18n-provider';
import {apiFetch,ApiClientError} from '@/lib/api-client';
import {isDefinitiveMutationFailure,settleMutation} from '@/lib/mutation-outcome';
import {revenueLabel} from '@/lib/revenue-workspace-labels';
import {revenueRows as rows,revenueText as text,type RevenueRow,type RevenueWorkspace} from '@/lib/revenue-workspace';
import styles from './revenue-workspace.module.css';

type Action={operation:string;command?:string;row:RevenueRow;label:string};
const candidateFields=['id','control_mode','control_revision','contract_number','description_snapshot','contract_version_id','recognition_unit_key','amount','currency','business_date','period_key','period_status','status','health','recognition_strategy','policy_version','binding_version','created_by','created_at','reviewed_by','reviewed_at','approval_reference','basis_digest'];
const serviceFields=['contract_number','description_snapshot','contract_version_id','stable_service_key','supersedes_service_id','accepted_amount','accepted_quantity','currency','source_quote_version_id','source_quote_line_reference','accepted_price_source'];
const bindingFields=['description_snapshot','contract_version_id','version','policy_key','policy_version','principal_agent_role','presentation','amount_basis_snapshot','agent_fee','allocation_decision_reference','refund_contract_version_id','scenario_reference','reference_fallback','has_variance','variance_review_reference','recognition_unit_schedule','fulfillment_requirements','status','created_by','reviewed_by','approved_by','approved_at','approval_reference'];
const evidenceFields=['source_domain','source_id','source_version','source_hash','evidence_type','recognition_unit_key','business_date','coverage_from','coverage_to','verified_units','status','health','attested_by','created_at','verified_by','verified_at','verification_reference','withdrawn_by','withdrawn_at','withdrawal_reference'];
const factFields=['id','candidate_id','fact_kind','current_amount','amount','currency','business_date','accounting_period_id','contract_version_id','specified_service_id','recognition_unit_key','binding_id','policy_version_id','original_fact_id','prior_fact_id','correction_intent_key','prior_period_flag','posted_by','posted_at','approval_reference','posting_reference','source_basis_digest','control_mode','control_revision'];
const policyFields=['policy_key','version','recognition_strategy','presentation','amount_strategy','fulfillment_rule_reference','refund_correction_reference','correction_rule','currency','effective_from','effective_to','status','test_only','created_by','created_at','approved_by','approved_at'];

export function RevenueWorkspaceView({initial,contractId}:{initial:RevenueWorkspace;contractId?:string}){
 const actor=useAppUser();const [administration,setAdministration]=useState(false);
 const {locale}=useI18n();const l=(key:string)=>revenueLabel(locale,key);const params=useSearchParams();
 const readGeneration=useRef(0);const sourceGeneration=useRef(0);
 const [data,setData]=useState(initial);const [requestedTab,setTab]=useState(params.get('tab')??(contractId?'contracts':'queue'));
 const tabs=['queue','contracts','services','evidence','history','configuration',...(data.authorities?.includes('CASH_APPLICATION_MANAGER')?['cash']:[])];
 const tab=tabs.includes(requestedTab)?requestedTab:contractId?'contracts':'queue';
 const [filter,setFilter]=useState({q:params.get('q')??'',status:params.get('status')??'',currency:params.get('currency')??'',page:params.get('page')??'1'});
 const [criteria,setCriteria]=useState(filter),[readFailed,setReadFailed]=useState(false),[loading,setLoading]=useState(false);
 const [detail,setDetail]=useState<{row:RevenueRow;fields:string[];title:string}|null>(null);
 const [action,setAction]=useState<Action|null>(null);const [pending,setPending]=useState(false);const [notice,setNotice]=useState('');const [error,setError]=useState('');const [retry,setRetry]=useState<RevenueRow|null>(null);const [refreshOnly,setRefreshOnly]=useState(false);
 const [form,setForm]=useState<Record<string,string>>({});const [schedule,setSchedule]=useState([{key:'DELIVERY',units:'1',from:'',to:''}]);const [sourceOptions,setSourceOptions]=useState<RevenueRow[]>([]);
 function postingLimit(row:RevenueRow) {
  if(row.status!=="APPROVED"||row.fact_id||row.health!=="CURRENT"||!Array.isArray(row.actions)||row.actions.includes("POST"))return null;
  const en=locale==="en";
  if(row.period_status!=="OPEN")return en?"Accounting period is not open.":"会计期间未开放。";
  if(row.created_by===data.actor)return en?"A preparer cannot post this candidate.":"准备人不能过账本人经办的候选。";
  if(row.reviewed_by===data.actor&&row.control_mode==="THREE_PERSON")return en?"An independent third person must post.":"三人控制须由独立第三人过账。";
  if(!data.authorities?.includes("POSTING_AUTHORITY"))return en?"You have no active posting assignment.":"你在此主体没有有效过账职责。";
  return en?"Check the entity and prior posting history.":"请核对主体状态和历史过账记录。";
 }
 const receiptStorage=`revenue-pending:${data.actor??''}:${data.entity??''}`;
 useEffect(()=>{try{const saved=sessionStorage.getItem(receiptStorage);if(saved){const record=JSON.parse(saved) as {payload:RevenueRow;accepted?:boolean};if(record.accepted){setRefreshOnly(true);setNotice(revenueLabel(locale,'refreshFailed'));}else{setRetry(record.payload);setError(revenueLabel(locale,'uncertain'));}}}catch{/* An unavailable browser store never authorizes a replay. */}},[receiptStorage,locale]);
 const load=useCallback(async(next=filter,entity=data.entity)=>{const generation=++readGeneration.current;const search=new URLSearchParams(Object.entries({...next,entity:entity??'',contract:contractId??''}).filter(([,v])=>v));setLoading(true);setReadFailed(false);try{const value=await apiFetch<RevenueWorkspace>(`/api/revenue?${search}`);if(generation===readGeneration.current)setData(value);return value;
 }catch(e){
  if(generation!==readGeneration.current)return;
  setReadFailed(true);
  if(e instanceof ApiClientError&&e.status===403)setData({state:"NO_DESIGNATION",entities:[]});
  throw e;
 }finally{if(generation===readGeneration.current)setLoading(false);}},[filter,data.entity,contractId]);
 useEffect(()=>{
  if(new URLSearchParams(location.search).get('expand')==='commission'){
   const panel=document.querySelector<HTMLDetailsElement>('[data-income-context] details.finance-advanced');
   if(panel){panel.open=true;panel.querySelector('summary')?.focus();}
  }
  const n=document.querySelector<HTMLElement>('[data-income-tabs] [aria-current]');
  if(n){const parent=n.parentElement!;const x=n.getBoundingClientRect(),bar=parent.getBoundingClientRect();
   if(x.left<bar.left||x.right>bar.right)parent.scrollLeft+=x.left-bar.left-8;}
 },[tab,data.state]);
 const refresh=()=>{setError('');void load().then(()=>{setRefreshOnly(false);if(!retry){try{sessionStorage.removeItem(receiptStorage);}catch{}}}).catch(()=>setError(l('failed')));};
 // URL state survives refresh and browser back/forward without changing financial state.
 useEffect(()=>{const listener=()=>{const s=new URLSearchParams(window.location.search);const next={q:s.get('q')??'',status:s.get('status')??'',currency:s.get('currency')??'',page:s.get('page')??'1'};setTab(s.get('tab')??(contractId?'contracts':'queue'));setFilter(next);setCriteria(next);setError("");void load(next).catch(()=>setError(revenueLabel(locale,'failed')));};window.addEventListener('popstate',listener);return()=>window.removeEventListener('popstate',listener);},[load,locale,contractId]);
 const navigate=(nextTab:string,next=nextTab===tab?filter:{...filter,page:'1'})=>{setTab(nextTab);setFilter(next);setCriteria(next);setError("");const s=new URLSearchParams(Object.entries({...next,tab:nextTab,entity:data.entity??'',contract:contractId??''}).filter(([,v])=>v));window.history.pushState(null,'',`${window.location.pathname}?${s}`);void load(next).catch(()=>setError(l('failed')));};
 function value(v:unknown):React.ReactNode{if(v==null||v==='')return '—';if(typeof v==='boolean')return l(v?'yes':'no');if(Array.isArray(v))return <ul>{v.map((x,i)=><li key={i}>{value(x)}</li>)}</ul>;if(typeof v==='object')return <dl className={styles.nested}>{Object.entries(v as RevenueRow).map(([k,x])=><div key={k}><dt>{l(k)}</dt><dd>{value(x)}</dd></div>)}</dl>;return l(String(v));}
 const basis=(row:RevenueRow,fields:string[])=><dl className={styles.basis}>{fields.filter(k=>row[k]!=null&&row[k]!=='').map(k=><div key={k}><dt>{l(k)}</dt><dd>{value(row[k])}</dd></div>)}</dl>;
 const peek=(row:RevenueRow,fields:string[],title:string)=>setDetail({row,fields,title});
 const open=async(a:Action)=>{if(retry||pending||refreshOnly)return;const generation=++sourceGeneration.current;setDetail(null);setAction(a);setError('');setForm({reference:'',policy_key:text(a.row,'policy_key'),currency:text(a.row,'currency')||'CNY',recognition_strategy:text(a.row,'recognition_strategy')||'POINT_IN_TIME_ON_APPROVED_EVIDENCE',amount_strategy:text(a.row,'amount_strategy')||'ACCEPTED_SERVICE_CONSIDERATION',presentation:text(a.row,'presentation')||'GROSS',principal_agent_role:'PRINCIPAL',kind:'ADJUSTMENT',method:'BLOCKED'});setSchedule([{key:'DELIVERY',units:'1',from:'',to:''}]);setSourceOptions([]);
  if(a.operation==='requirements'||(a.operation==='evidence'&&a.command==='CREATE')){try{const options=await apiFetch<RevenueRow[]>(`/api/revenue?entity=${data.entity}&service=${text(a.row,'specified_service_id')}${a.operation==='evidence'?`&binding=${text(a.row,'id')}`:''}`);if(generation===sourceGeneration.current)setSourceOptions(options);}catch{setError(l('failed'));}}
 };
 const act=(a:Action)=><button type="button" key={`${a.operation}:${a.command??a.label}:${a.row.id??'new'}`} className="secondary-button" onClick={()=>void open(a)} disabled={pending||!!retry||refreshOnly}>{l(a.label)}</button>;
 async function execute(payload:RevenueRow){setPending(true);setError('');setNotice('');try{sessionStorage.setItem(receiptStorage,JSON.stringify({payload}));}catch{}const outcome=await settleMutation(async()=>{const response=await apiFetch('/api/revenue',{method:'POST',body:JSON.stringify(payload)});try{sessionStorage.setItem(receiptStorage,JSON.stringify({accepted:true}));}catch{}return response;},()=>load());setPending(false);
  if(outcome.state==='failed'){const e=outcome.error;if(e instanceof ApiClientError&&['MFA_REQUIRED','REVENUE_AAL2_REQUIRED'].includes(e.code)){setRetry(payload);setError(l('aal'));}
   else if(isDefinitiveMutationFailure(e)){setRetry(null);try{sessionStorage.removeItem(receiptStorage);}catch{}const code=e.code.toLowerCase();const message=l(code);setError(message===code?l('failed'):message);void load().catch(()=>{if(['revenue_authority_required','cash_authority_required'].includes(code))setData({state:'NO_DESIGNATION',entities:[]});});}
   else{setRetry(payload);setError(l('uncertain'));}return;}
  setRetry(null);setAction(null);setRefreshOnly(outcome.state==='saved-refresh-failed');if(outcome.state==='saved'){try{sessionStorage.removeItem(receiptStorage);}catch{}}setNotice(l(outcome.state==='saved'?'saved':'refreshFailed'));
 }
 function submit(event:React.FormEvent){event.preventDefault();if(!action||pending||retry)return;const a=action;const r=a.row;const payload:RevenueRow={operation:a.operation,entity:data.entity,target:r.id??null,revision:r.revision??null,requestKey:crypto.randomUUID()};
  switch(a.operation){
   case 'candidate':Object.assign(payload,{command:a.command,reference:form.reference||undefined});break;
   case 'post':Object.assign(payload,{reference:form.reference});break;
   case 'evaluate':Object.assign(payload,{service:r.specified_service_id,binding:r.id,unit:form.unit});break;
   case 'correction':Object.assign(payload,{root:r.original_fact_id??r.id,revised:form.revised,kind:form.kind,intent:crypto.randomUUID(),reference:form.reference});break;
   case 'foundation':Object.assign(payload,{command:a.command,reference:form.reference||undefined});break;
   case 'approval':Object.assign(payload,{target:r.approval_reference,decision:form.decision||'APPROVED',reference:form.reference});break;
   case 'correctionRule':Object.assign(payload,{method:form.method,priorPeriod:form.priorPeriod==='true',reference:form.reference});break;
   case 'evidence':{let evidence:RevenueRow={reference:form.reference};if(a.command==='CREATE'){const selected=sourceOptions.find(x=>`${x.unit}:${x.id}`===form.source);if(!selected)return;const blankless=Object.fromEntries(Object.entries({coverage_from:form.coverage_from,coverage_to:form.coverage_to}).filter(([,v])=>v));evidence={specified_service_id:r.specified_service_id,binding_id:r.id,recognition_unit_key:selected.unit,source_id:selected.id,source_domain:selected.domain,evidence_type:selected.evidence_type,business_date:selected.business_date,verified_units:form.verified_units,...blankless};payload.target=crypto.randomUUID();payload.revision=null;}Object.assign(payload,{command:a.command,data:evidence});break;}
   case 'requirements':{const selected=sourceOptions.find(x=>text(x,'id')===form.source);if(!selected)return;const requirements={...(r.fulfillment_requirements as RevenueRow??{}),[form.unit]:{source_domain:selected.domain,source_ids:[selected.id],evidence_type:form.evidence_type||'DELIVERABLE',condition:selected.condition,date_basis:selected.domain==='CRM_ACTIVITY'?'OCCURRED_ON':'COMPLETED_ON'}};Object.assign(payload,{requirements});break;}
   case 'policy':Object.assign(payload,{target:crypto.randomUUID(),revision:null,data:Object.fromEntries(Object.entries({policy_key:form.policy_key,recognition_strategy:form.recognition_strategy,amount_strategy:form.amount_strategy,presentation:form.presentation,fulfillment_rule_reference:form.fulfillment_rule_reference,refund_correction_reference:form.refund_correction_reference,currency:form.currency,effective_from:form.effective_from,effective_to:form.effective_to}).filter(([,v])=>v))});break;
   case 'binding':{const predecessor=(data.bindings??[]).filter(x=>x.specified_service_id===form.service).sort((x,y)=>Number(y.version)-Number(x.version))[0];const policy=(data.policies??[]).find(x=>x.id===form.policy);Object.assign(payload,{target:crypto.randomUUID(),revision:null,data:{specified_service_id:form.service,policy_version_id:form.policy,predecessor_id:predecessor?.id,principal_agent_role:form.principal_agent_role,presentation:form.presentation,assessment_basis_reference:form.reference,assessment_sources:[form.reference],amount:form.amount,agent_fee:policy?.amount_strategy==='APPROVED_AGENT_FEE'?form.amount:undefined,allocation_decision_reference:form.allocation_decision_reference||undefined,has_variance:form.has_variance==='true',variance_review_reference:form.variance_review_reference||undefined,recognition_unit_schedule:schedule.map(u=>Object.fromEntries(Object.entries(u).filter(([,v])=>v)))}});break;}
   case 'cash':{const target=rows(r.targets).find(x=>`${x.service}:${x.receivable}`===form.target);Object.assign(payload,{target:r.payment,revision:null,command:a.command,data:{service_id:target?.service,receivable_id:target?.receivable,application_id:a.command==='REVERSE'?form.application:undefined,amount:form.amount,intent:crypto.randomUUID(),reference:form.reference}});break;}
  }
  void execute(payload);
 }
 const field=(name:string,type='text',required=true)=><label key={name}>{l(name)}<input name={name} type={type} required={required} value={form[name]??''} onChange={e=>setForm({...form,[name]:e.target.value})} maxLength={type==='text'?200:undefined}/></label>;
 const select=(name:string,options:{id:string;label:string}[],required=true)=><label key={name}>{l(name)}<select name={name} aria-label={l(name)} required={required} value={form[name]??''} onChange={e=>setForm({...form,[name]:e.target.value})}><option value="">{l('unknown')}</option>{options.map(o=><option key={o.id} value={o.id}>{o.label}</option>)}</select></label>;
 const enumSelect=(name:string,options:string[])=>select(name,options.map(id=>({id,label:l(id)})));
 const en=locale==="en",tr=(zh:string,english:string)=>en?english:zh;
 const profile=data.profile??{},globalSettings=!contractId&&["ADMIN","SUPER_ADMIN"].includes(actor.role);
 const authorized=data.authorities??[];
 const canSeeQueue=authorized.some(x=>['RECOGNITION_PREPARER','RECOGNITION_REVIEWER','POSTING_AUTHORITY'].includes(x));
 const active=profile.status==='ACTIVE';
 const applied=[filter.q,filter.currency,filter.status].some(Boolean);
 const reset=()=>navigate('queue',{q:'',status:'',currency:'',page:'1'});
 const page=Number(filter.page);
 const locked=pending||!!retry||refreshOnly;
 const amounts=['contracted','receivable','collected','refunded','outstanding','applied_cash','reserved','applied','available','amount','accepted_amount'];
 const blank=(title:string)=>{
  const queue=title==='candidate',noAccess=(queue||title==='history')&&!canSeeQueue;
  const nothing=queue&&applied;
  const state=!active?'INACTIVE':noAccess?'RESTRICTED':nothing?'FILTERED':queue?'CONFIGURED_NO_CANDIDATES':'EMPTY';
  const back=page>1&&(queue||title==='history');
  return <div className={styles.emptyContext} data-income-empty="" data-state={state}>
   <EmptyState icon="finance" headingLevel={3}
    message={!active?tr('报告主体尚未启用','Reporting entity is not active'):noAccess?tr("当前职责无法查看此列表","This list requires recognition duties"):
     nothing?l('noMatches'):back?tr("本页没有可见记录","No visible records on this page"):queue?tr("尚无收入确认候选","No recognition candidates yet"):l('noRows')}
    description={!active?tr('可查阅已保存的配置和授权范围内的历史记录。','You can view saved settings and authorized history.'):
     noAccess?tr('请向政策负责人核对当前主体下的收入职责。','Check your entity assignments with the policy owner.'):
     nothing?tr("请核对搜索条件、状态或币种。","Check the search, status and currency filters."):
     queue?tr('先核对已批准的服务绑定和履约证据，再评估候选。收款不会自动确认收入。','Check approved service bindings and fulfillment evidence before evaluating candidates. Receipts do not trigger recognition.'):undefined}
    action={back||nothing?<button type="button" className="secondary-button" onClick={()=>nothing?reset():navigate(tab,{...filter,page:"1"})}>
      {nothing?tr("清除筛选","Clear filters"):tr("返回首页","First page")}</button>:
      active&&queue&&canSeeQueue?<button type="button" className="secondary-button" onClick={()=>navigate("services")}>{l("services")}</button>:undefined}/>
  </div>;
 };
 const table=(items:RevenueRow[],fields:string[],title:string,renderActions?:(r:RevenueRow)=>React.ReactNode)=>
  !items.length?blank(title):<div className={styles.records}>{items.map((r,i)=>{
   const heading=['contract_number','description_snapshot','period_key','authority','policy_key','evidence_type','purpose'].find(k=>r[k]);
   const details=title==='candidate'?[...candidateFields,'amount_basis_snapshot','evidence_references','source_fact_references','revised_entitlement_snapshot']:
    title==='services'?(r.policy_version_id||r.policy_key?bindingFields:serviceFields):title==='evidence'?evidenceFields:
    title==='history'?factFields:title==='configuration'?policyFields:fields;
   const columns=fields.filter(k=>k!==heading&&r[k]!=null&&
    !['id','status','health','control_revision','posted_by','closed_by','payment','contract_id','user_id','stable_service_key',
      'contract_version_id','supersedes_service_id','source_quote_version_id','source_quote_line_reference','accepted_price_reference','accepted_price_snapshot_digest',
      'description_snapshot','recognition_unit_key'].includes(k)&&!(k==='currency'&&fields.some(f=>amounts.includes(f)&&r[f]!=null)));
   const status=text(r,"status");
   return <article className={styles.record} key={text(r,'id')||text(r,'payment')||text(r,'contract_id')+i}>
    <div className={styles.recordTitle}>
     <strong>{heading?value(r[heading]):l(title)}</strong>
     {heading!=='description_snapshot'&&!!r.description_snapshot&&<span>{text(r,'description_snapshot')}</span>}
     {status&&<RevenueStatus status={status}/>}
     {!!r.health&&r.health!=='CURRENT'&&<RevenueStatus status={text(r,'health')}/>}
    </div>
    <dl className={styles.recordFields}>{columns.map(k=><div key={k} className={amounts.includes(k)?styles.amount:undefined}>
     <dt>{l(k)}</dt><dd>{value(r[k])}{amounts.includes(k)&&r.currency!=null&&<small> {text(r,'currency')}</small>}</dd></div>)}</dl>
    <div className={styles.actions}><button type="button" className="secondary-button" onClick={()=>peek(r,
      [...new Set([...fields,...details,...Object.keys(r).filter(k=>!k.startsWith('can_')&&!['actions','source_options','workspace_id','targets'].includes(k))])],title)}>{l('details')}</button>
     {renderActions?.(r)}</div>
   </article>;
  })}</div>;
 const pages=(count:number,limit:number)=>count>0&&(page>1||count===limit)?<nav aria-label={l(tab)} className={styles.pager}>
  <button className="secondary-button" disabled={page<=1} onClick={()=>navigate(tab,{...filter,page:String(page-1)})}>{l('previous')}</button>
  <span>{tr('第 '+page+' 页','Page '+page)}</span>
  <button className="secondary-button" disabled={page>=100000||count<limit} onClick={()=>navigate(tab,{...filter,page:String(page+1)})}>{l('next')}</button>
 </nav>:null;
 const aggregates=[...(data.recognized??[]).map(r=>({...r,caption:l('recognized')})),
  ...(data.candidate_totals??[]).map(r=>({...r,caption:tr('本页候选','Candidates on this page')+' · '+l(text(r,'status'))}))] as (RevenueRow&{caption:string})[];
 const jump=(next:string,entity?:string)=>{
  setAdministration(false);
  if(entity&&(entity!==data.entity||!!contractId)){
   window.location.assign('/finance/revenue?'+new URLSearchParams(next==='commission'?{entity,expand:'commission'}:{entity,tab:next}));return;
  }
  if(next==='commission'){
   const box=document.querySelector<HTMLDetailsElement>('[data-income-context] details.finance-advanced');
   if(box){box.open=true;box.scrollIntoView({block:'start'});box.querySelector('summary')?.focus();}
  }else navigate(next);
 };
 return <section className={styles.workspace} data-revenue-workspace="">
  <PageHeader eyebrow={tr("合同与财务","Contracts & Finance")} title={contractId?l('contracts'):l('title')} description={l('subtitle')}
   actions={<div className={styles.actions}>{["ADMIN","SUPER_ADMIN"].includes(actor.role)&&
    <button className="primary-button" type="button" disabled={locked} onClick={()=>setAdministration(true)}><UiIcon name="settings" size={16}/>{tr('收入配置','Revenue configuration')}</button>}
    <button className="secondary-button" type="button" onClick={refresh}>{l('refresh')}</button></div>}/>
  {administration&&<RevenueAdministration initialEntity={data.entity} jump={jump} onClose={(id)=>{
   setAdministration(false);
   if(id&&id!==data.entity)window.location.assign('/finance/revenue?entity='+id);
   else refresh();
  }}/>}
  {error&&!action&&<div role="alert" className="inline-message error">{error}{error===l('aal')&&<Link href="/mfa-challenge" target="_blank" rel="noreferrer">{l('security')}</Link>}</div>}
  {notice&&<p role="status">{notice}</p>}
  {retry&&!action&&<div><button className="primary-button" type="button" disabled={pending} onClick={()=>void execute(retry)}>{l('retry')}</button></div>}
  {data.state!=='READY'?<section className={styles.emptyContext} data-state={data.state}>
   <EmptyState icon="finance" headingLevel={2} message={data.state==='SELECT_ENTITY'?tr("选择报告主体","Select reporting entity"):l(data.state)}
    description={data.state==='NO_CONFIGURATION'?tr("请先在收入配置中保存报告主体、指定政策负责人和独立审批人。","Save an entity and appoint a policy owner and independent approver in Revenue configuration."):
     data.state==="NO_DESIGNATION"?tr("请联系授权负责人核对你的主体职责。","Ask the policy owner to check your entity assignments."):undefined}
    action={data.state==='SELECT_ENTITY'?<div className={styles.actions}>{data.entities.map(e=><a key={text(e,'id')} className="secondary-button"
     href={"?"+new URLSearchParams({...Object.fromEntries(params),entity:text(e,'id'),page:"1"})}>{text(e,'name')}</a>)}</div>:undefined}/>
  </section>:<>
   <RevenueOverview data={data} locked={locked} configure={()=>setAdministration(true)} policies={()=>navigate("configuration")} contractId={contractId}>
    {data.entity&&globalSettings&&data.aal2&&active&&authorized.some(d=>d==='POLICY_OWNER'||d==='POLICY_APPROVER')&&
     <EconomicPolicy key={data.entity} name={text(profile,"legal_name")} actor={data.actor??""} entity={data.entity}/>}
   </RevenueOverview>
   {aggregates.length>0&&<dl className={styles.summary}>{aggregates.map(r=><div key={r.caption+text(r,"currency")}>
    <dt>{r.caption}</dt><dd>{text(r,"amount")} <small>{text(r,"currency")}</small></dd></div>)}</dl>}
   <nav className={styles.tabs} data-income-tabs="" aria-label={l('title')}>{tabs.map(key=>
    <button type="button" key={key} aria-current={tab===key?'page':undefined} onClick={()=>navigate(key)}>{l(key)}</button>)}</nav>
   {loading?<p role="status">{l('loading')}</p>:readFailed?<div className={styles.emptyContext}><EmptyState message={l('failed')}
    action={<button type="button" onClick={refresh} className="secondary-button">{l('retry')}</button>}/></div>:<>
   {tab==='queue'&&<>
    <form className={styles.filters} data-income-filters="" onSubmit={e=>{e.preventDefault();navigate(tab,{...criteria,page:'1'});}}>
     <label>{l('search')}<input type="search" maxLength={80} placeholder={tr("合同编号或服务名称","Contract number or service name")} value={criteria.q} onChange={e=>setCriteria({...criteria,q:e.target.value})}/></label>
     <label>{l('status')}<select value={criteria.status} onChange={e=>setCriteria({...criteria,status:e.target.value})}>
      <option value="">{l('all')}</option>{['DRAFT','READY_FOR_REVIEW','APPROVED','STALE','REJECTED'].map(s=><option key={s} value={s}>{l(s)}</option>)}</select></label>
     <label>{l('currency')}<select value={criteria.currency} onChange={e=>setCriteria({...criteria,currency:e.target.value})}>
      <option value="">{l('all')}</option>{[...new Set([...(profile.allowed_currencies as string[]??[]),...(data.recognized??[]).map(r=>text(r,'currency')),criteria.currency].filter(Boolean))].map(c=><option key={c}>{c}</option>)}</select></label>
     <button className="primary-button">{tr("查询","Search")}</button>
     <button type="button" className="secondary-button" onClick={reset}>{tr("重置","Reset")}</button>
    </form>
    {table(data.queue??[],['contract_number','description_snapshot','recognition_unit_key','business_date','amount','currency','status','health','control_mode','control_revision'],'candidate',r=><>{r.reason&&<span>{l(text(r,'reason'))}</span>}{r.status==='APPROVED'&&postingLimit(r)&&<span>{postingLimit(r)}</span>}{Array.isArray(r.actions)&&r.actions.map(command=>act({operation:command==='POST'?'post':'candidate',command,row:r,label:command}))}</>)}
    {pages(data.queue?.length??0,25)}</>}
   {tab==='contracts'&&<>{table(data.contracts??[],['contract_number','currency','contracted','receivable','collected','applied_cash','outstanding','refunded'],'contracts',r=><Link href={`/finance/revenue?entity=${data.entity}&contract=${r.contract_id}&tab=services`}>{l('services')}</Link>)}<h2 className={styles.section}>{l('commission')}</h2>{table(data.commissions??[],['contract_id','currency','amount'],'commission')}<h2 className={styles.section}>{l('services')}</h2>{table(data.services??[],serviceFields,'services')}</>}
   {tab==='services'&&<>{data.can_create_binding&&act({operation:'binding',row:{},label:'bindingCreate'})}{table(data.bindings??[],['description_snapshot','version','policy_key','principal_agent_role','presentation','status'],'services',r=><>{r.can_submit&&act({operation:'foundation',command:'BINDING_SUBMIT',row:r,label:'BINDING_SUBMIT'})}{r.can_review&&act({operation:'approval',row:r,label:'approval'})}{r.can_configure&&act({operation:'requirements',row:r,label:'requirements'})}{r.can_evaluate&&act({operation:'evaluate',row:r,label:'EVALUATE'})}{r.can_attest===true&&act({operation:'evidence',command:'CREATE',row:r,label:'CREATE'})}</>)}</>}
   {tab==='evidence'&&<><p>{l('noSourceDetail')}</p>{table(data.evidence??[],['source_domain','evidence_type','recognition_unit_key','business_date','verified_units','status','health'],'evidence',r=><>{typeof r.source_href==='string'&&<Link href={r.source_href}>{l('openSource')}</Link>}{r.can_submit&&act({operation:'evidence',command:'SUBMIT',row:r,label:'SUBMIT'})}{r.can_review&&<>{r.health==='CURRENT'&&act({operation:'evidence',command:'ACCEPT',row:r,label:'ACCEPT'})}{act({operation:'evidence',command:'REJECT',row:r,label:'REJECT'})}</>}{r.can_withdraw&&act({operation:'evidence',command:'WITHDRAW',row:r,label:'WITHDRAW'})}</>)}</>}
   {tab==='history'&&<><p>{l('immutable')}</p>{table(data.facts??[],['business_date','contract_number','fact_kind','amount','currency','stable_service_key','recognition_unit_key','posted_by'],'history',r=>data.can_prepare_correction&&act({operation:'correction',row:r,label:'correction'}))}{pages(data.facts?.length??0,100)}</>}
   {tab==='configuration'&&<>
    <h2 className={styles.section}>{tr('收入确认与更正规则','Recognition and correction rules')}</h2>
    {data.can_create_policy&&<div className={styles.actions}>{act({operation:'policy',row:{},label:'policyCreate'})}</div>}{table(data.policies??[],['policy_key','version','recognition_strategy','amount_strategy','status','test_only'],'configuration',r=><>{r.can_submit&&<>{act({operation:'foundation',command:'POLICY_SUBMIT',row:r,label:'POLICY_SUBMIT'})}{act({operation:'correctionRule',row:r,label:'correctionRule'})}</>}{r.can_review&&act({operation:'approval',row:r,label:'approval'})}{data.can_create_policy&&act({operation:'policy',row:r,label:'policyCreate'})}</>)}
    <h2 className={styles.section}>{tr('会计期间','Accounting periods')}</h2>
    {table(data.periods??[],['period_key','start_on','end_on','status','closed_by','closed_at'],'period_key',r=>r.can_close===true&&act({operation:'foundation',command:'PERIOD_CLOSE',row:r,label:'PERIOD_CLOSE'}))}
    <h2 className={styles.section}>{tr('职责记录','Assignment records')}</h2>
    {table(data.designations??[],['user_id','authority','status','effective_from','effective_to'],'authority')}
   </>}
   {tab==='cash'&&<><p>{l('cashBoundary')}</p>{table(data.cash??[],['payment','purpose','currency','amount','reserved','applied','available','refunded'],'cash',r=>r.can_manage===true&&<>{r.can_apply===true&&act({operation:'cash',command:'APPLY',row:r,label:'apply'})}{r.can_reverse===true&&act({operation:'cash',command:'REVERSE',row:r,label:'reverse'})}</>)}</>}
   <p className={styles.muted}>{l("pageScope")}</p></>}
  </>}
  {detail&&<AccessibleDrawer title={l(detail.title)} onClose={()=>setDetail(null)}>{basis(detail.row,detail.fields)}</AccessibleDrawer>}
  {action&&<AccessibleDrawer title={l(action.label)} onClose={()=>setAction(null)} pending={pending}><form className={styles.form} onSubmit={submit}>
   {action.operation==='post'&&<p>{l('postNotice')}</p>}
   {['candidate','post'].includes(action.operation)&&basis(action.row,[...candidateFields,'amount_basis_snapshot','evidence_references','source_fact_references','revised_entitlement_snapshot'])}
   {action.operation==='approval'&&basis(action.row,action.row.policy_key&& !action.row.specified_service_id?policyFields:bindingFields)}
   {action.operation==='foundation'&&basis(action.row,action.command==='PERIOD_CLOSE'?['period_key','start_on','end_on','status']:action.command==='POLICY_SUBMIT'?policyFields:bindingFields)}
   {action.operation==='correction'&&<>{basis(action.row,factFields)}<p>{l('revisedPrerequisite')}</p>{enumSelect('kind',['ADJUSTMENT','REVERSAL','REPLACEMENT'])}{select('revised',(data.queue??[]).filter(c=>c.candidate_kind==='ORIGINAL'&&!c.fact_id&&c.status==='APPROVED'&&c.health==='CURRENT'&&c.contract_id===action.row.contract_id&&c.stable_service_key===action.row.stable_service_key&&c.recognition_unit_key===action.row.recognition_unit_key).map(c=>({id:text(c,'id'),label:`${c.currency} ${c.amount} · ${c.business_date} · ${c.id}`})))}</>}
   {action.operation==='evaluate'&&<>{basis(action.row,bindingFields)}{select('unit',rows(action.row.recognition_unit_schedule).map(u=>({id:text(u,'key'),label:text(u,'key')})))}</>}
   {action.operation==='evidence'&&(action.command==='CREATE'?<>{select('source',sourceOptions.map(s=>({id:`${s.unit}:${s.id}`,label:`${s.unit} · ${l(text(s,'domain'))} · ${s.business_date} · ${s.id}`})))}{field('verified_units')}{field('coverage_from','date',false)}{field('coverage_to','date',false)}</>:basis(action.row,evidenceFields))}
   {action.operation==='requirements'&&<>{basis(action.row,['description_snapshot','recognition_unit_schedule'])}{select('unit',rows(action.row.recognition_unit_schedule).map(u=>({id:text(u,'key'),label:text(u,'key')})))}{select('source',sourceOptions.map(s=>({id:text(s,'id'),label:`${l(text(s,'domain'))} · ${s.date??'—'} · ${l(text(s,'condition'))} · ${s.id}`})))}{enumSelect('evidence_type',['DELIVERABLE','COVERAGE','MILESTONE','SERVICE_DELIVERY'])}</>}
   {action.operation==='policy'&&<>{field('policy_key')}{enumSelect('recognition_strategy',['POINT_IN_TIME_ON_APPROVED_EVIDENCE','OVER_TIME_BY_VERIFIED_UNITS','OVER_TIME_BY_APPROVED_MILESTONES'])}{enumSelect('amount_strategy',['ACCEPTED_SERVICE_CONSIDERATION','APPROVED_AGENT_FEE','APPROVED_ALLOCATED_CONSIDERATION'])}{enumSelect('presentation',['GROSS','NET'])}{enumSelect('currency',data.profile?.allowed_currencies as string[]??[])}{field('fulfillment_rule_reference')}{field('refund_correction_reference')}{field('effective_from','date')}{field('effective_to','date',false)}</>}
   {action.operation==='binding'&&<>{select('service',(data.services??[]).map(s=>({id:text(s,'id'),label:`${s.contract_number} · ${s.description_snapshot} · ${s.currency} ${s.accepted_amount}`})))}{select('policy',(data.policies??[]).filter(p=>p.status==='APPROVED'&&!p.test_only).map(p=>({id:text(p,'id'),label:`${p.policy_key} v${p.version} · ${l(text(p,'amount_strategy'))}`})))}{enumSelect('principal_agent_role',['PRINCIPAL','AGENT'])}{enumSelect('presentation',['GROSS','NET'])}{field('amount')}{field('allocation_decision_reference','text',false)}{select('has_variance',[{id:'false',label:l('no')},{id:'true',label:l('yes')}])}{field('variance_review_reference','text',false)}<fieldset><legend>{l('recognition_unit_schedule')}</legend>{schedule.map((u,i)=><div className={styles.unit} key={i}>{(['key','units','from','to'] as const).map(k=><label key={k}>{l(k==='key'?'unit':k)}<input required={k==='key'||k==='units'} type={k==='from'||k==='to'?'date':'text'} value={u[k]} onChange={e=>setSchedule(schedule.map((x,n)=>n===i?{...x,[k]:e.target.value}:x))}/></label>)}</div>)}{schedule.length<24&&<button type="button" onClick={()=>setSchedule([...schedule,{key:'',units:'1',from:'',to:''}])}>{l('addUnit')}</button>}</fieldset></>}
   {action.operation==='correctionRule'&&<>{enumSelect('method',['BLOCKED','REVISED_ENTITLEMENT'])}{select('priorPeriod',[{id:'false',label:l('no')},{id:'true',label:l('yes')}])}</>}
   {action.operation==='approval'&&select('decision',[{id:'APPROVED',label:l('APPROVED')},{id:'REJECTED',label:l('REJECTED')}])}
   {action.operation==='cash'&&<>{basis(action.row,['payment','purpose','currency','amount','reserved','applied','available','refunded'])}{action.command==='APPLY'?select('target',rows(action.row.targets).map(t=>({id:`${t.service}:${t.receivable}`,label:`${t.receivable} · ${t.currency} · ${l('outstanding')} ${t.outstanding}`}))):select('application',rows(action.row.reversible_applications).filter(h=>h.available_to_release!=='0.00').map(h=>({id:text(h,'id'),label:`${h.id} · ${h.currency} ${h.available_to_release}`})))}{field('amount')}<p>{l('cashBoundary')}</p></>}
   {!['evaluate','policy','requirements'].includes(action.operation)&&!(action.operation==='evidence'&&action.command==='CREATE')&&field('reference','text',!['SUBMIT','REVALIDATE','POLICY_SUBMIT','BINDING_SUBMIT'].includes(action.command??''))}
   {error&&<p role="alert">{error} {error===l('aal')&&<Link href="/mfa-challenge" target="_blank" rel="noreferrer">{l('security')}</Link>}</p>}{retry?<button type="button" className="primary-button" disabled={pending} onClick={()=>void execute(retry)}>{l('retry')}</button>:<button type="submit" className="primary-button" disabled={pending}>{pending?l('saving'):l(action.operation==='post'?'postConfirm':'confirm')}</button>}
  </form></AccessibleDrawer>}
 </section>;
}
