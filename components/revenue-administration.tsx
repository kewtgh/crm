"use client";
import {useCallback,useEffect,useId,useRef,useState,type FormEvent} from 'react';
import {RevenueControls,type Controls} from './revenue-controls';
import {SearchableMultiSelect} from './searchable-multi-select';
import {DateInput} from './date-input';
import {VerificationLink} from './finance-guidance';
import {currencyCodes} from '@/lib/revenue-configuration-input';
import {apiFetch,ApiClientError} from '@/lib/api-client';
import {useReceiptMutation} from '@/hooks/use-receipt-mutation';
import {useI18n} from './i18n-provider';
import {AccessibleDrawer,InlineMessage} from './ui';
const frameworks=[
 {value:'CAS',zh:'中国企业会计准则',en:'China Accounting Standards for Business Enterprises'},
 {value:'CASSBE',zh:'中国小企业会计准则',en:'China Accounting Standards for Small Business Enterprises'},
 {value:'IFRS',zh:'国际财务报告准则（IFRS）',en:'International Financial Reporting Standards (IFRS)'},
 {value:'US_GAAP',zh:'美国公认会计原则（US GAAP）',en:'US Generally Accepted Accounting Principles (US GAAP)'},
 {value:'OTHER',zh:'其他已确定的会计准则',en:'Other established accounting framework'},
] as const;
const referenceFields=[
 {key:'cutoff_reference',zh:'收入归属与关账依据',en:'Revenue cutoff & closing reference',helpZh:'填写确定收入归属业务日期、会计期间及关账流程的制度名称、版本和章节。业务时区采用工作区设置。',helpEn:'Identify the policy, version and section defining revenue business dates, accounting periods and closing procedures. The workspace timezone applies.',exampleZh:'例：《收入截止与关账制度》v1.0，第 3 节',exampleEn:'Example: Revenue cutoff and closing policy v1.0, section 3'},
 {key:'correction_reference',zh:'收入更正处理依据',en:'Revenue correction reference',helpZh:'填写规定差错、退费或合同变更后如何审核收入更正的制度或审批记录，注明版本／编号。退费本身不会自动冲减收入。',helpEn:'Identify the policy or approval record for reviewing revenue corrections after errors, refunds or contract changes, including version/reference. Refunds do not automatically reverse revenue.',exampleZh:'例：《收入差错与更正流程》v1.0，第 2 节',exampleEn:'Example: Revenue correction procedure v1.0, section 2'},
 {key:'retention_reference',zh:'记录保留制度依据',en:'Record retention reference',helpZh:'填写规定收入证据、审批与过账记录保留期限及处置责任的制度名称、版本和章节。这里填写制度引用，不是直接输入保留天数。',helpEn:'Identify the policy, version and section specifying retention periods and responsibilities for evidence, approvals and posting records. Enter a policy reference, not a number of days.',exampleZh:'例：《财务记录保留制度》v1.0，第 4 节',exampleEn:'Example: Financial record retention policy v1.0, section 4'},
 {key:'authority_reference',zh:'负责人及审批人授权依据',en:'Owner and approver appointment reference',helpZh:'填写任命下方政策负责人和独立审批人的授权记录编号、决议或审批单引用。管理员身份不替代这项业务授权。',helpEn:'Identify the appointment record, resolution or approval assigning the policy owner and independent approver below. An administrator role does not replace this business authorization.',exampleZh:'例：财务授权审批单 AUTH-001，政策负责人及审批人任命',exampleEn:'Example: Authorization AUTH-001, policy owner and approver appointment'},
] as const;
type Profile=Record<typeof referenceFields[number]['key'],string>&{
 reporting_entity_id:string;legal_name:string;status:'DRAFT'|'IN_REVIEW'|'ACTIVE'|'RETIRED';revision:number;
 can_submit:boolean;can_approve:boolean;accounting_framework:string;business_timezone:string;allowed_currencies:string[];
 controls:Controls;
 duties:{role:'POLICY_OWNER'|'POLICY_APPROVER';name:string;reference:string}[];
};
type Configuration={
 timezone:string;aal:'aal2';setup:string;profiles:Profile[];
 periods:{id:string;reporting_entity_id:string;period_key:string;start_on:string;end_on:string;status:string}[];
 administrators:{id:string;name:string}[];
};
const endpoint='/api/revenue/configuration';
const searchCurrencies=async(query:string,_signal:AbortSignal,page:number)=>{
 const options=currencyCodes.filter(code=>code.includes(query.trim().toUpperCase()));
 return {items:options.slice((page-1)*10,page*10).map(value=>({value,label:value})),more:options.length>page*10};
};

function extractIssues(failure?:ApiClientError){
 const issues=new Map<string,string>();
 if(Array.isArray(failure?.details?.issues))for(const issue of failure.details.issues){
  if(typeof issue?.path==='string'&&typeof issue.reason==='string')issues.set(issue.path.split('.').at(-1),issue.reason);
 }
 return issues;
}

export function RevenueAdministration({onClose}:{onClose:()=>void}){
 const {locale,t}=useI18n(),en=locale==='en',tr=(zh:string,english:string)=>en?english:zh;
 const [snapshot,setSnapshot]=useState<Configuration>(),[loadError,setLoadError]=useState<ApiClientError>();
 const [accepted,setAccepted]=useState(false),[loading,setLoading]=useState(true),[saved,setSaved]=useState('');
 const [entity]=useState(()=>crypto.randomUUID()),[selected,select]=useState(''),[framework,setFramework]=useState('');
 const [owner,setOwner]=useState(''),[approver,setApprover]=useState('');
 const [currencies,setCurrencies]=useState<{value:string;label:string}[]>([]);
 const [edited,setEdited]=useState<string[]>([]);
 const mutation=useReceiptMutation(endpoint,'education.saveFailed');
 const [panel,openPanel]=useState(false);
 const controlMutation=useReceiptMutation(endpoint);
 const form=useRef<HTMLFormElement>(null),prefix=useId();
 const load=useCallback((signal?:AbortSignal)=>apiFetch<Configuration>(endpoint,{cache:'no-store',signal})
  .then(next=>{
   if(signal?.aborted)return;
   setSnapshot(next);setAccepted(false);setLoadError(undefined);
  },error=>{
   if(!signal?.aborted)setLoadError(error instanceof ApiClientError?error:new ApiClientError('REVENUE_LOAD_FAILED',500));
  }).finally(()=>{if(!signal?.aborted)setLoading(false);}),[]);
 useEffect(()=>{const c=new AbortController();void load(c.signal);return ()=>c.abort();},[load]);
 useEffect(()=>{
  if(!mutation.failure&&!loadError&&!saved)return;
  const box=form.current;
  const target=box?.querySelector<HTMLElement>('[aria-invalid=true]')??box?.querySelector<HTMLElement>('[data-feedback]');
  target?.focus({preventScroll:true});target?.scrollIntoView({block:'center'});
 },[mutation.failure,loadError,saved,accepted]);

 const profile=snapshot?.profiles.find(p=>p.reporting_entity_id===selected)??(snapshot?.profiles.length===1?snapshot.profiles[0]:undefined);
 const initial=snapshot?.setup==='EMPTY';
 const review=profile?.can_submit||profile?.can_approve;
 const command=initial?'PROFILE_CREATE':profile?.can_submit?'PROFILE_SUBMIT':profile?.can_approve?'PROFILE_APPROVE':profile?.status==='ACTIVE'?'PERIOD_CREATE':null;
 const submitLabel=initial?tr('保存主体草稿','Save entity draft'):profile?.can_submit?tr('提交配置审核','Submit configuration for review'):
  profile?.can_approve?tr('批准并启用配置','Approve and activate configuration'):tr('添加会计期间','Add accounting period');
 const locked=mutation.pending||mutation.uncertain||loading||accepted;
 const submit=async(e:FormEvent<HTMLFormElement>)=>{
  e.preventDefault();
  if(!command||mutation.pending||accepted||loading||loadError)return;
  const f=new FormData(e.currentTarget),value=(key:string)=>String(f.get(key)??'');
  const data=initial?{owner,approver,profile:{
   legal_name:value('legal_name'),accounting_framework:framework==='OTHER'?'OTHER: '+value('accounting_framework_other').trim():framework,
   business_timezone:snapshot?.timezone,allowed_currencies:currencies.map(c=>c.value),
   ...Object.fromEntries(referenceFields.map(({key})=>[key,value(key)]))
  }}:review?{revision:profile?.revision,reference:value('reference')}:
   {period_key:value('period_key'),start_on:value('start_on'),end_on:value('end_on')};
  setSaved('');setEdited([]);
  if(await mutation.send({command,entity:profile?.reporting_entity_id??entity,data})){
   setAccepted(true);setSaved(submitLabel);
   if(command==='PERIOD_CREATE')form.current?.reset();
   await load();
  }
 };
 const issues=extractIssues(mutation.failure);
 const reason=(key:string)=>edited.includes(key)?undefined:issues.get(key);
 const errorId=(key:string)=>reason(key)?prefix+'-'+key:undefined;
 const attrs=(key:string,help?:string)=>({
  'aria-invalid':reason(key)?true:undefined,
  'aria-describedby':[help,errorId(key)].filter(Boolean).join(' ')||undefined
 });
 function feedback(key:string){
  const messages:Record<string,string>={
   membership:tr('指派已不可用。请重新核实两位管理员的有效身份。','Check both administrators’ current membership.'),
   distinct:tr('审批人必须与政策负责人不同。','Select a different approver.'),
   length:tr('最多 '+(key==='period_key'?80:200)+' 字。','Maximum '+(key==='period_key'?80:200)+' characters.'),
   currency:tr('请选择 1 至 10 种不同的标准币种。','Select 1 to 10 distinct standard currencies.'),
   order:tr('结束日期不能早于开始日期。','The end date cannot precede the start date.'),
   date:tr('请选择有效日期。','Select a valid date.'),
   overlap:tr('与本主体已有会计期间重叠，起止日期均计入。','This overlaps an existing period for this entity. Both dates are inclusive.'),
   duplicate:tr('此主体已使用该期间名称。','This period key is already in use.'),
   timezone:tr('工作区时区已更改。请重新加载。','Workspace timezone changed. Reload the configuration.'),
   framework:tr('请选择会计准则，选择其他时请填写全称和版本。','Select a framework. For Other, enter its name and edition.'),
   required:tr('请填写此项，不能只填空格。','Complete this field. Spaces alone are invalid.')
  };
  const issue=reason(key);
  return issue?<small className="field-error" id={errorId(key)}>{messages[issue]??messages.required}</small>:null;
 }
 const field=(key:string,label:string,type='text')=><label className="field">
  <span>{label}</span>{type==='date'?<DateInput name={key} placeholder="YYYY-MM-DD" required {...attrs(key)}/>:<input name={key} type={type} maxLength={key==='period_key'?80:200} required {...attrs(key)}/>}{feedback(key)}
 </label>;
 const editedField=(key:string)=>{setEdited(previous=>previous.includes(key)?previous:[...previous,key]);setSaved('');};
 const failure=mutation.failure;
 const message=mutation.uncertain?t('enrollments.uncertain'):
  failure?.code==='MFA_REQUIRED'?t('permission.mfaRequired'):
  failure?.status===403?tr('当前职责无法执行这项操作，请核对授权。','Check your authority for this action.'):
  issues.size?tr('请修正标注的字段后再提交。','Correct the highlighted fields before submitting.'):
  failure?.status===409?tr('记录状态或版本已变化，请重新加载后核对。','The record or revision changed. Reload and review.'):
  tr('无法提交收入配置。请核对当前配置和请求编号。','Could not submit the configuration. Check your settings and request ID.');
 const status={DRAFT:tr('草稿','Draft'),IN_REVIEW:tr('审核中','In review'),ACTIVE:tr('已启用','Active'),RETIRED:tr('已停用','Retired')};
 const owners=(role:string)=>profile?.duties.filter(d=>d.role===role).map(d=>d.name).join('、')||tr('无有效指派','No current assignment');
 const periodList=snapshot?.periods.filter(p=>p.reporting_entity_id===profile?.reporting_entity_id)??[];
 return <AccessibleDrawer title={tr('收入配置','Revenue configuration')} pending={mutation.pending||mutation.uncertain||controlMutation.pending||controlMutation.uncertain} onClose={onClose}>
  {panel&&profile&&!loadError&&<RevenueControls key={profile.reporting_entity_id} controls={profile.controls}
   entity={profile.reporting_entity_id} active={profile.status==='ACTIVE'} name={profile.legal_name}
   close={()=>openPanel(false)} mutation={controlMutation} reload={()=>{setAccepted(true);return load();}}/>}
  <div hidden={panel&&!!profile&&!loadError}>
  <form ref={form} className="revenue-setup" noValidate onSubmit={submit}
   onChange={event=>editedField(event.target.getAttribute("name")??"")}>
   {loadError?<div data-feedback tabIndex={-1}><InlineMessage type="error">
    {loadError.code==='MFA_REQUIRED'?tr('需要完成当前会话验证。','Verify this session first.'):accepted?t('audit.savedRefreshFailed'):tr('收入配置加载失败。','Unable to load configuration.')}
    {loadError.requestId&&<> · {t('common.requestId')} {loadError.requestId}</>} <VerificationLink error={loadError}/><button type="button" className="secondary-button" disabled={loading} onClick={()=>{setLoading(true);void load();}}>{t('common.retry')}</button>
   </InlineMessage></div>:!snapshot?<p role="status">{t('common.loading')}</p>:<>
    <div className="revenue-intro">
     <strong>{tr('报告主体是独立确认收入和管理成本的核算单位。','A reporting entity defines whose revenue and management costs are recorded.')}</strong>
     <p>{tr('保存草稿 → 政策负责人提交 → 独立审批人批准启用 → 建立会计期间和收入政策','Save draft → Policy owner submits → Independent approval and activation → Set up periods and revenue policies')}</p>
     <span>{failure?.code!=='MFA_REQUIRED'&&<>{tr('当前会话已完成双因素验证','Session verified')} · {snapshot.aal.toUpperCase()}　</>}{tr('业务时区','Business timezone')} · {snapshot.timezone}</span>
    </div>
    {saved&&!accepted&&<div data-feedback tabIndex={-1}><InlineMessage type="success">{saved} · {tr('已保存并刷新','Saved and refreshed')}</InlineMessage></div>}
    {(failure||mutation.uncertain)&&<div data-feedback tabIndex={-1}><InlineMessage type="error">{message}
     {failure?.requestId&&<> · {t('common.requestId')} {failure.requestId}</>} <VerificationLink error={failure}/>
    </InlineMessage></div>}
    {snapshot.profiles.length>1&&<label className="field"><span>{tr('报告主体','Reporting entity')}</span>
     <select disabled={locked} value={selected} onChange={e=>select(e.target.value)}>
      <option value="">{tr('选择主体','Select entity')}</option>
      {snapshot.profiles.map(p=><option key={p.reporting_entity_id} value={p.reporting_entity_id}>{p.legal_name}</option>)}
     </select></label>}
    {snapshot.setup==='UNASSIGNED'&&<InlineMessage type="info">{tr('当前没有有效的政策职责。请联系获授权的负责人核对指派。','No active policy authority. Ask the authorized owner to check the assignment.')}</InlineMessage>}
    <fieldset disabled={locked} key={profile?.reporting_entity_id??entity} className="follow-up-fields">
     {initial&&<div className="form-grid two-column">
      {field('legal_name',tr('报告主体名称','Reporting entity name'))}
      <label className="field"><span>{tr('会计准则','Accounting framework')}</span>
       <select name="accounting_framework" required value={framework} onChange={e=>setFramework(e.target.value)} {...attrs('accounting_framework',prefix+'-framework')}>
        <option value="">{tr('选择主体采用的准则','Select the adopted framework')}</option>
        {frameworks.map(f=><option key={f.value} value={f.value}>{en?f.en:f.zh}</option>)}
       </select>
       <small id={prefix+'-framework'} className="field-help">{tr('准则说明报告基础。具体收入确认政策需另行制定与审批。','The framework sets the reporting basis. Recognition policies require separate approval.')}</small>
       {feedback('accounting_framework')}
      </label>
      {framework==='OTHER'&&<label className="field"><span>{tr('准则全称及版本','Framework name and edition')}</span>
       <input name="accounting_framework_other" required maxLength={190} {...attrs('accounting_framework')}/></label>}
      <div className="revenue-currency">
       <SearchableMultiSelect label={tr('允许币种','Allowed currencies')} value={currencies} max={10} required disabled={locked}
        search={searchCurrencies} onChange={items=>{setCurrencies(items);editedField('allowed_currencies');}} errorId={errorId('allowed_currencies')}/>
       {feedback('allowed_currencies')}
      </div>
      <div className="revenue-reference-guidance">
       <h4>{tr('制度与授权依据','Policy and authorization references')}</h4>
       <p>{tr('每项最多 200 字。仅填正式制度名称、版本和章节，或授权记录编号。示例仅供参考，不会使制度生效。','Up to 200 characters each. Cite the document, version and section or appointment ID. Examples do not establish policy.')}</p>
      </div>
      {referenceFields.map(f=><label className="field revenue-reference-field" key={f.key}>
       <span>{en?f.en:f.zh}</span>
       <textarea name={f.key} required rows={2} maxLength={200} placeholder={en?f.exampleEn:f.exampleZh} {...attrs(f.key,prefix+'-help-'+f.key)}/>
       {feedback(f.key)}<small id={prefix+'-help-'+f.key} className="field-help">{en?f.helpEn:f.helpZh}</small>
      </label>)}
      {(['owner','approver'] as const).map(key=><label className="field" key={key}>
       <span>{key==='owner'?tr('政策负责人','Policy owner'):tr('独立政策审批人','Independent policy approver')}</span>
       <select name={key} required value={key==='owner'?owner:approver} {...attrs(key)} onChange={e=>{
        const value=e.target.value;
        if(key==='owner'){setOwner(value);if(approver===value)setApprover('');}else setApprover(value);
       }}>
        <option value="">{tr('选择管理员','Select administrator')}</option>
        {snapshot.administrators.map(a=><option key={a.id} value={a.id} disabled={key==='approver'&&owner===a.id}>{a.name}</option>)}
       </select>{feedback(key)}
      </label>)}
     </div>}
     {profile&&<div className="revenue-current" data-profile-status={profile.status}>
      <h3>{profile.legal_name} · {status[profile.status]}</h3>
      <p>{frameworks.find(f=>f.value===profile.accounting_framework)?.[en?'en':'zh']??profile.accounting_framework} · {profile.business_timezone} · {profile.allowed_currencies.join(', ')}</p>
      <p>{tr('政策负责人','Policy owner')} · {owners('POLICY_OWNER')}　{tr('独立审批人','Independent approver')} · {owners('POLICY_APPROVER')}</p>
      {profile.status!=='RETIRED'&&<div className="revenue-intro">
       <strong>{tr('财务内部控制','Financial controls')} · {profile.controls.mode==='TWO_PERSON'?tr('双人控制','Two-person'):tr('三人控制','Three-person')} · V{profile.controls.version}</strong>
       <p>{profile.controls.history[0]?.decision===null?tr('有待审核的方案，当前模式保持不变。','Pending decision. The current mode is unchanged.'):
        profile.controls.staffed?tr('收入职责已具备。','Posting roles are staffed.'):tr('请核对收入职责和独立人员。','Check assignments and independent signers.')}</p>
       <button type="button" data-control-panel className="secondary-button" onClick={()=>openPanel(true)}>{tr('内控与职责','Controls and assignments')}</button>
      </div>}
      <details open={!!review}><summary>{tr('查看制度与授权依据','Policy and appointment references')}</summary>
       {referenceFields.map(f=><p key={f.key}><b>{en?f.en:f.zh}</b>　{f.key==='authority_reference'?
        [...new Set(profile.duties.map(d=>d.reference))].join(' / ')||'—':profile[f.key]}</p>)}
      </details>
      {review?field('reference',tr('审核依据（最多 200 字）','Review reference (up to 200 characters)')):
       profile.status==='DRAFT'?<p>{tr('等待政策负责人提交。','Waiting for the policy owner to submit.')}</p>:
       profile.status==='IN_REVIEW'?<p>{tr('等待独立审批人核对并启用。','Waiting for independent approval and activation.')}</p>:null}
      {profile.status==='ACTIVE'&&<>
       <h3>{tr('会计期间','Accounting periods')}</h3>
       {periodList.map(p=><p key={p.id}>{p.period_key} · {p.start_on} — {p.end_on} · {p.status==='OPEN'?tr('开放','Open'):tr('已关闭','Closed')}</p>)}
       <div className="form-grid two-column">
        {field('period_key',tr('期间名称','Period key'))}
        <div className="revenue-period-dates">{field('start_on',tr('开始日期','Start date'),'date')}{field('end_on',tr('结束日期','End date'),'date')}</div>
       </div>
      </>}
     </div>}
     <aside className="revenue-responsibilities">
      <strong>{tr('职责与下一步','Responsibilities and next steps')}</strong>
      <p>{tr('如由 ADMIN 登记成本、Owner 独立审核，请分别指定为政策负责人和独立审批人。需有正式授权依据，无需 PLAN 或 USAGE 指派。','For ADMIN cost entry and Owner review, appoint them as policy owner and independent approver respectively. Document their mandate. No PLAN or USAGE assignment is required.')}</p>
      <p>{tr('默认三人控制。如需复核人兼任过账人，保存草稿后进入「内控与职责」，独立批准双人控制并另行指派职责。','Three-person control is the default. After saving the draft, open Controls and assignments to request two-person control and appoint signers separately.')}</p>
     </aside>
    </fieldset>
    {command&&<div className="drawer-actions"><button className="primary-button" type="submit" disabled={mutation.pending||loading||accepted}>
     {mutation.uncertain?tr('用原请求重试','Retry original request'):submitLabel}
    </button></div>}
   </>}
  </form>
  </div>
 </AccessibleDrawer>;
}
