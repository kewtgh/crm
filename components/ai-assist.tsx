"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { StudentAnalysis,StudentRoute,StudentScope } from "@/lib/ai/student-contracts";
import {StudentAnalysisView,StudentAnalysisEdit} from "./student-ai-review";
import { Sparkles } from "lucide-react";
import { ApiClientError, apiFetch } from "@/lib/api-client";
import { isDefinitiveMutationFailure } from "@/lib/mutation-outcome";
import type { AiDecision, AiDraft, AiRouteKey } from "@/lib/ai/contracts";
import { aiIntegrationEn } from "@/lib/i18n/locales/ai-integration";
import { InlineMessage, StatusBadge } from "./ui";
import { SectionHeader } from "./responsive-detail-layout";
import { EmptyState } from "./data-state";
import { useCapability } from "./app-user-context";
import { useI18n } from "./i18n-provider";
import { useUserPreferences } from "./user-preferences-context";

const endpoint = "/api/ai-assist";
const pendingDraft = (draft: AiDraft | null) => draft?.state === "PENDING" || draft?.state === "RUNNING";
type T = ReturnType<typeof useI18n>["t"];
type Action = (draft: AiDraft, index?: number) => void;

export function aiErrorText(error: unknown, t: T, fallback = "aiPlatform.operationFailed") {
  const code = typeof error === "string" ? error : error instanceof ApiClientError ? error.code : "";
  const key = `aiPlatform.error.${code}`;
  return t(Object.hasOwn(aiIntegrationEn, key) ? key : fallback);
}

function request(method: "POST" | "PATCH", body: object) {
  return apiFetch<{ draft: AiDraft }>(endpoint, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
}

function notes(items: string[], label: string) {
  return items.length ? <div><strong>{label}</strong><ul>{items.map((item, index) => <li key={index}>{item}</li>)}</ul></div> : null;
}

function DraftPreview({ draft, onUse }: { draft: AiDraft; onUse?: Action }) {
  const { t } = useI18n();
  const output = draft.output;
  if (!output) return null;
  if(draft.student)return <StudentAnalysisView draft={draft} context={draft.student} output={output as StudentAnalysis}/>;
  switch (draft.route) {
    case "text.translate":
    case "text.rewrite": return <><p className="ai-preformatted">{draft.output!.text}</p>{notes(draft.output!.limitations, t("aiPlatform.limitations"))}</>;
    case "contact.summary": return <><p className="ai-preformatted">{draft.output!.summary}</p>
      {draft.contactId && <Link href={`/people/${draft.contactId}`}>{t("aiPlatform.source")} · {draft.output!.evidence.map((entry) => t(`aiPlatform.evidence.${entry}`)).join(" / ")}</Link>}
      {notes(draft.output!.missingInformation, t("aiPlatform.missing"))}{notes(draft.output!.limitations, t("aiPlatform.limitations"))}</>;
    case "communication.draft": return <><strong>{draft.output!.subject}</strong><p className="ai-preformatted">{draft.output!.body}</p>
      {notes(draft.output!.missingInformation, t("aiPlatform.missing"))}</>;
    case "task.extract": return <><ol className="ai-task-list">{draft.output!.tasks.map((task, index) => <li key={index}>
      <strong>{task.title}</strong>{task.description && <p>{task.description}</p>}
      {task.dueOn && <small>{t("modules.dueAt")} {task.dueOn}</small>}
      {draft.decision && onUse && <button type="button" className="secondary-button" onClick={() => onUse(draft, index)}>{t("aiPlatform.use")}</button>}
    </li>)}</ol>{!draft.output!.tasks.length && <p>{t("aiPlatform.noTasks")}</p>}{notes(draft.output!.missingInformation, t("aiPlatform.missing"))}</>;
    case "calendar.extract": return <><strong>{draft.output!.title}</strong><p>{draft.output!.date ?? t("aiPlatform.unset")} · {draft.output!.time ?? t("aiPlatform.unset")}</p>
      {notes(draft.output!.relatedRoles, t("aiPlatform.related"))}{notes(draft.output!.missingInformation, t("aiPlatform.missing"))}</>;
  }
}

function DraftEdit({ draft, onChange, disabled }: { draft: AiDraft; onChange: (draft: AiDraft) => void; disabled: boolean }) {
  const { t } = useI18n();
  if (!draft.output) return null;
  if(draft.student)return <StudentAnalysisEdit draft={draft} context={draft.student} output={draft.output as StudentAnalysis} onChange={onChange} disabled={disabled}/>;
  const input = (label: string, value: string, change: (next: string) => void, maxLength = 160, type = "text") =>
    <label className="field"><span>{t(label)}</span><input type={type} value={value} maxLength={maxLength} onChange={(event) => change(event.target.value)}/></label>;
  const textarea = (label: string, value: string, change: (next: string) => void, maxLength = 4000) =>
    <label className="field"><span>{t(label)}</span><textarea rows={4} value={value} maxLength={maxLength} onChange={(event) => change(event.target.value)}/></label>;
  let fields;
  switch (draft.route) {
    case "text.translate":
    case "text.rewrite": fields = textarea("aiPlatform.input", draft.output.text, (text) => onChange({ ...draft, output: { ...draft.output!, text } })); break;
    case "contact.summary": fields = textarea("aiPlatform.contact.summary", draft.output.summary, (summary) => onChange({ ...draft, output: { ...draft.output!, summary } })); break;
    case "communication.draft": fields = <>
      {input("communications.subject", draft.output.subject, (subject) => onChange({ ...draft, output: { ...draft.output!, subject } }))}
      {textarea("communications.message", draft.output.body, (body) => onChange({ ...draft, output: { ...draft.output!, body } }))}</>; break;
    case "task.extract": fields = draft.output.tasks.map((task, index) => {
      const change = (update: Partial<typeof task>) => onChange({ ...draft, output: { ...draft.output!, tasks: draft.output!.tasks.map((item, i) => i === index ? { ...item, ...update } : item) } });
      return <div key={index} className="ai-edit-task">
        {input("business.field.title", task.title, (title) => change({ title }))}
        {textarea("communications.message", task.description, (description) => change({ description }), 1000)}
        {input("modules.dueAt", task.dueOn ?? "", (dueOn) => change({ dueOn: dueOn || null }), 10, "date")}
      </div>;
    }); break;
    case "calendar.extract": fields = <>
      {input("calendar.subject", draft.output.title, (title) => onChange({ ...draft, output: { ...draft.output!, title } }))}
      <div className="form-grid two-column">
        {input("calendar.date", draft.output.date ?? "", (date) => onChange({ ...draft, output: { ...draft.output!, date: date || null } }), 10, "date")}
        {input("calendar.time", draft.output.time ?? "", (time) => onChange({ ...draft, output: { ...draft.output!, time: time || null } }), 5, "time")}
      </div></>; break;
  }
  return <fieldset className="ai-edit-fields" disabled={disabled}>{fields}</fieldset>;
}

function AiReview({ draft, onUpdate, onUse, disabled }: { draft: AiDraft; onUpdate: (draft: AiDraft) => void; onUse?: Action; disabled?: boolean }) {
  const { t } = useI18n();
  const canReview = useCapability("ai.drafts.review");
  const [editing, setEditing] = useState<AiDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [retry, setRetry] = useState<{ decision: AiDecision; decisionKey: string; output?: unknown } | null>(null);
  const current = useRef(false);
  async function decide(decision: AiDecision) {
    if (current.current) return;
    const command = retry ?? { decision, decisionKey: crypto.randomUUID(), ...(decision === "EDITED" ? { output: editing?.output } : {}) };
    current.current = true;
    setBusy(true); setError("");
    try {
      const result = await request("PATCH", { operation: "review", requestKey: draft.requestKey, ...command });
      setRetry(null); setEditing(null); onUpdate(result.draft);
    } catch (problem) {
      const definitive = isDefinitiveMutationFailure(problem);
      setRetry(definitive ? null : command);
      setError(definitive ? aiErrorText(problem, t) : t("aiPlatform.checkBeforeRetry"));
    } finally { current.current = false; setBusy(false); }
  }
  const copy = async (value: string) => {
    try { await navigator.clipboard.writeText(value); setNotice(t("aiPlatform.copied")); }
    catch { setNotice(t("aiPlatform.copyFailed")); }
  };
  const textResult = draft.route === "text.translate" || draft.route === "text.rewrite" ? draft.output?.text : undefined;
  return <div className="ai-draft-result" aria-busy={busy}>
    <p role="status">{t(`aiPlatform.status.${draft.decision ?? draft.state}`)}</p>
    {draft.failure && <InlineMessage type="warning">{aiErrorText(draft.failure, t)}</InlineMessage>}
    {draft.costUnknown && <InlineMessage type="warning">{t("aiPlatform.unknownCost")}</InlineMessage>}
    {draft.output && (editing ? <DraftEdit draft={editing} onChange={setEditing} disabled={busy || Boolean(retry)}/> : <DraftPreview draft={draft} onUse={disabled ? undefined : onUse}/>)}
    {error && <InlineMessage type="error">{error}</InlineMessage>}
    {draft.output && canReview && !draft.decision && <div className="ai-platform-actions">
      {retry ? <button type="button" disabled={busy || disabled} className="secondary-button" onClick={() => void decide(retry.decision)}>{t("business.retrySame")}</button> : editing ? <>
        <button type="button" className="primary-button" disabled={busy || disabled} onClick={() => void decide("EDITED")}>{t("aiPlatform.saveReview")}</button>
        <button type="button" className="secondary-button" disabled={busy || disabled} onClick={() => setEditing(null)}>{t("common.cancel")}</button>
      </> : <>
        <button type="button" className="primary-button" disabled={busy || disabled} onClick={() => void decide("ACCEPTED")}>{t("aiPlatform.accept")}</button>
        <button type="button" className="secondary-button" disabled={busy || disabled} onClick={() => setEditing(draft)}>{t("aiPlatform.edit")}</button>
        <button type="button" className="secondary-button" disabled={busy || disabled} onClick={() => void decide("REJECTED")}>{t("aiPlatform.reject")}</button>
      </>}
    </div>}
    {draft.output && draft.decision && draft.decision !== "REJECTED" && !disabled && <div className="ai-platform-actions">
      {textResult && <button type="button" className="secondary-button" onClick={() => void copy(textResult)}>{t("aiPlatform.copy")}</button>}
      {onUse && draft.route !== "task.extract" && <button type="button" className="secondary-button" onClick={() => onUse(draft)}>{t("aiPlatform.use")}</button>}
    </div>}
    {notice && <p role="status">{notice}</p>}
  </div>;
}

export function AiAssist({ route, contactId, available, onUse, disabled, initialDraft, student }: {
  route: AiRouteKey; student?:StudentScope; contactId?: string; available?: boolean; onUse?: Action; disabled?: boolean; initialDraft?: AiDraft | null;
}) {
  const { t, locale } = useI18n();
  const canUse = useCapability("ai.use");
  const [enabled, setEnabled] = useState(false);
  const [text, setText] = useState("");
  const [language, setLanguage] = useState(locale === "en" ? "en" : "zh");
  const [sanitized, setSanitized] = useState(false);
  const [draft, setDraft] = useState<AiDraft | null>(initialDraft ?? null);
  const [activeKey, setActiveKey] = useState("");
  const [busy, setBusy] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [checking, setChecking] = useState(false);
  const lock = useRef(false);
  useEffect(() => {
    if (available !== undefined || !canUse) return;
    const controller = new AbortController();
    void apiFetch<{ routes: AiRouteKey[] }>(`${endpoint}?view=available`, { signal: controller.signal })
      .then(({ routes }) => setEnabled(routes.includes(route))).catch(() => undefined);
    return () => controller.abort();
  }, [available, canUse, route]);
  if (!canUse || (!(available ?? enabled) && !draft)) return null;

  async function reopen(){
    if(!student||lock.current||uncertain)return;
    lock.current=true;setBusy(true);setError("");setNotice("");
    try{
      const params=new URLSearchParams({view:"latest",route,...student});
      const result=await apiFetch<{draft:AiDraft|null}>(endpoint+"?"+params);
      if(result.draft)setDraft(result.draft);
      else setNotice(t("studentAi.noRecent"));
    }catch{setError(t("aiPlatform.loadFailed"));}
    finally{lock.current=false;setBusy(false);}
  }

  async function generate() {
    if (lock.current || uncertain || draft?.costUnknown) return;
    lock.current = true;
    const requestKey = crypto.randomUUID();
    setActiveKey(requestKey); setBusy(true); setError(""); setNotice(""); setDraft(null);
    try {
      const result = await request("POST", { route, locale: language, requestKey, ...(student??(contactId ? { contactId } : { text, sanitized })) });
      setDraft((current) => current?.requestKey === requestKey && current.state === "CANCELLED" ? current : result.draft);
      setUncertain(pendingDraft(result.draft));
    } catch (problem) {
      const definitive = isDefinitiveMutationFailure(problem);
      setUncertain(!definitive);
      setError(definitive ? aiErrorText(problem, t) : t("aiPlatform.checkBeforeRetry"));
    } finally { lock.current = false; setBusy(false); }
  }

  async function status(cancel: boolean) {
    if (!activeKey || checking) return;
    setChecking(true);
    try {
      const latest = cancel ? (await request("PATCH", { operation: "cancel", requestKey: activeKey })).draft
        : (await apiFetch<{ drafts: AiDraft[] }>(`${endpoint}?requestKey=${activeKey}`)).drafts[0];
      if (!latest) { setError(t("aiPlatform.checkBeforeRetry")); return; }
      setDraft(latest); setUncertain(pendingDraft(latest)); setError("");
    } catch (problem) { setError(aiErrorText(problem, t)); }
    finally { setChecking(false); }
  }

  const canGenerate = (available ?? enabled) && (student || contactId || text.trim() && sanitized);
  return <details className="ai-assist" data-ai-route={route}>
    <summary><Sparkles size={17} aria-hidden="true"/><span>{t(`aiPlatform.${route}`)}</span></summary>
    <div className="ai-assist-content">
      {student?<><p>{t("studentAi."+route)}</p><p className="field-help">{t("studentAi.notice")}</p></>:contactId ? <p className="field-help">{t("aiPlatform.contactScope")}</p> : <>
        <label className="field"><span>{t("aiPlatform.input")}</span><textarea rows={3} maxLength={3000} value={text}
          disabled={busy || uncertain || disabled} onChange={(event) => { setText(event.target.value); setSanitized(false); }}/><small>{t("aiPlatform.privateText")}</small></label>
        <label className="check-row"><input type="checkbox" checked={sanitized} disabled={busy || uncertain || disabled} onChange={(event) => setSanitized(event.target.checked)}/><span>{t("aiPlatform.confirmSanitized")}</span></label>
      </>}
      {(route === "text.translate" || route === "text.rewrite") && <label className="field ai-output-language"><span>{t("aiPlatform.outputLanguage")}</span><select value={language} disabled={busy || uncertain || disabled} onChange={(event) => setLanguage(event.target.value)}><option value="en">English</option><option value="zh">简体中文</option></select></label>}
      <div className="ai-platform-actions">
        <button className={draft ? "secondary-button" : "primary-button"} type="button" disabled={!canGenerate || busy || uncertain || disabled || draft?.costUnknown || pendingDraft(draft)} onClick={() => void generate()}>{t(draft ? "aiPlatform.regenerate" : "aiPlatform.generate")}</button>
        {student&&!draft&&!busy&&!uncertain&&<button className="secondary-button" type="button" onClick={()=>void reopen()}>{t("studentAi.recent")}</button>}
        {activeKey && (busy || uncertain || pendingDraft(draft)) && <button className="secondary-button" type="button" disabled={checking} onClick={() => void status(true)}>{t("aiPlatform.cancel")}</button>}
        {uncertain && <button className="secondary-button" type="button" disabled={checking} onClick={() => void status(false)}>{t("aiPlatform.checkResult")}</button>}
      </div>
      {busy && <p role="status">{t("aiPlatform.inFlight")}</p>}
      {notice && <p role="status">{notice}</p>}
      {error && <InlineMessage type="error">{error}</InlineMessage>}
      {draft && <AiReview key={draft.requestKey} draft={draft} onUpdate={setDraft} disabled={disabled || busy} onUse={onUse && ((value, index) => { onUse(value, index); setNotice(t("aiPlatform.applied")); })}/>}
    </div>
  </details>;
}

export function AiWorkCenter({ available, initialDrafts }: { available: AiRouteKey[]; initialDrafts: AiDraft[] }) {
  const { t } = useI18n();
  const { formatDate } = useUserPreferences();
  const [drafts, setDrafts] = useState(initialDrafts);
  const [selected, setSelected] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const draft = drafts.find(({ requestKey }) => requestKey === selected);
  async function refresh() {
    setChecking(true);
    try { setDrafts((await apiFetch<{ drafts: AiDraft[] }>(endpoint)).drafts); setError(""); }
    catch (problem) { setError(aiErrorText(problem, t, "aiPlatform.loadFailed")); }
    finally { setChecking(false); }
  }
  const textRoutes = (["text.translate", "text.rewrite"] as const).filter((route) => available.includes(route));
  return <div className="ai-workspace">
    <section className="surface ai-work-center">
      <SectionHeader title={t("aiPlatform.assist")} icon={<Sparkles size={18}/>}/>
      {textRoutes.length ? textRoutes.map((route) => <AiAssist key={route} route={route} available/>) : <EmptyState messageKey="aiPlatform.unavailable"/>}
    </section>
    <section className="surface ai-work-center">
    <SectionHeader title={t("aiPlatform.history")} action={<button type="button" className="secondary-button" disabled={checking} onClick={() => void refresh()}>{t("calendarRecovery.refresh")}</button>}/>
    {error && <InlineMessage type="error">{error}</InlineMessage>}
    {drafts.length ? <ul className="ai-history">{drafts.map((item) => <li key={item.requestKey}>
      <button type="button" className="secondary-button" aria-pressed={selected === item.requestKey} onClick={() => setSelected(item.requestKey)}>
        <span><strong>{t(`aiPlatform.${item.route}`)}</strong><small>{formatDate(item.createdAt, { includeTime: true })}</small></span>
        <StatusBadge tone={item.decision === "ACCEPTED" || item.decision === "EDITED" ? "green" : "gray"}>{t(`aiPlatform.status.${item.decision ?? item.state}`)}</StatusBadge>
      </button>
    </li>)}</ul> : <EmptyState messageKey="aiPlatform.emptyHistory"/>}
    {draft && <AiReview key={draft.requestKey} draft={draft} onUpdate={(current) => setDrafts((items) => items.map((item) => item.requestKey === current.requestKey ? current : item))}/>}
    </section>
  </div>;
}

export function StudentAssist({studentId,sourceId,routes,lazy=false,onUse}:{studentId:string;sourceId?:string;routes:StudentRoute[];lazy?:boolean;onUse?:Action}){
  const {t}=useI18n();
  const allowed=useCapability("ai.use");
  const [visible,show]=useState(!lazy);
  const [state,update]=useState<{studentId:string;available:AiRouteKey[];error?:boolean}>();
  useEffect(()=>{
    if(!allowed||!visible)return;
    const controller=new AbortController();
    void apiFetch<{routes:AiRouteKey[]}>("/api/ai-assist?view=available&studentId="+studentId,{signal:controller.signal})
      .then(value=>{if(!controller.signal.aborted)update({studentId,available:value.routes});})
      .catch(()=>{if(!controller.signal.aborted)update({studentId,available:[],error:true});});
    return ()=>controller.abort();
  },[allowed,visible,studentId]);
  if(!allowed)return null;
  const enabled=routes.filter(key=>state?.studentId===studentId&&state.available.includes(key));
  const content=enabled.length?enabled.map(route=><AiAssist key={[studentId,sourceId,route].join(":")} route={route}
    student={{studentId,...(sourceId?{sourceId}:{})}} available onUse={onUse}/>):
    <p className="field-help">{t(!state||state.studentId!==studentId?"common.loading":state.error?"aiPlatform.loadFailed":"studentAi.off")}</p>;
  return lazy?<details className="student-ai-tools" onToggle={e=>{if(e.currentTarget.open)show(true);}}>
    <summary>{t("aiPlatform.assist")}</summary>{visible&&content}</details>:
    <div className="student-ai-tools">{content}</div>;
}
