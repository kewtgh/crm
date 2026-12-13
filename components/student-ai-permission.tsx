"use client";
import {useEffect,useState} from "react";
import {apiFetch} from "@/lib/api-client";
import type {AiProvider} from "@/lib/ai/contracts";
import {studentRoutes,type StudentPermission} from "@/lib/ai/student-contracts";
import {EnrollmentRelation} from "./enrollment-relation";
import {useI18n} from "./i18n-provider";
import {DateInput} from "./structured-inputs";
import {InlineMessage} from "./ui";

type RecordValue={version:number;provider_version:number;settings:StudentPermission};
type Props={providers:AiProvider[];save:(input:unknown)=>Promise<boolean>;pending:boolean};
export function StudentPermissionEditor({providers,save,pending}:Props){
  const {t}=useI18n();
  const [student,choose]=useState(""),[processor,select]=useState("");
  const [reload,refresh]=useState(0);
  const provider=providers.find(p=>p.id===processor);
  const tag=student&&provider?student+":"+provider.id+":"+provider.version+":"+reload:"";
  const [state,receive]=useState<{tag:string;permission?:RecordValue|null;error?:boolean}>();
  useEffect(()=>{
    if(!tag)return;
    const controller=new AbortController();
    void apiFetch<{permission:RecordValue|null}>("/api/admin/ai?student="+student+"&provider="+processor,{signal:controller.signal})
      .then(({permission})=>{if(!controller.signal.aborted)receive({tag,permission});})
      .catch(()=>{if(!controller.signal.aborted)receive({tag,error:true});});
    return ()=>controller.abort();
  },[tag,student,processor]);
  const entry=state?.tag===tag?state.permission:undefined;
  const prior=entry?.settings;
  const valid=!!prior?.enabled&&entry?.provider_version===provider?.version&&prior.through>=new Date().toISOString().slice(0,10);
  return <section className="surface ai-config-section">
    <h2>{t("studentAi.permission")}</h2><p className="field-help">{t("studentAi.policy")}</p>
    <div className="form-grid two-column ai-config-fields">
      <EnrollmentRelation type="STUDENT" value={student} onChange={choose} label={t("studentAi.student")} disabled={pending}/>
      <label className="field"><span>{t("aiPlatform.providers")}</span>
        <select name="studentProcessor" value={processor} disabled={pending} onChange={e=>select(e.target.value)}>
          <option value="">{t("common.none")}</option>
          {providers.map(p=><option key={p.id} value={p.id}>{p.settings.name} · v{p.version}</option>)}
        </select>
      </label>
    </div>
    {tag&&entry===undefined&&(state?.tag===tag&&state.error?<InlineMessage type="error">{t("aiPlatform.loadFailed")}
      <button className="text-button" onClick={()=>refresh(n=>n+1)}>{t("common.retry")}</button></InlineMessage>:<p role="status">{t("common.loading")}</p>)}
    {provider&&tag&&entry!==undefined&&<form key={tag} onSubmit={async e=>{
      e.preventDefault();
      const f=new FormData(e.currentTarget);
      if(!f.getAll("routes").includes("student.report.draft"))f.delete("reportApproval");
      const settings={...Object.fromEntries(f),fields:"education-v1",enabled:f.has("enabled"),fallback:f.has("fallback"),
        routes:f.getAll("routes"),retentionDays:Number(f.get("retentionDays"))};
      if(await save({kind:"permission",studentId:student,providerId:provider.id,providerVersion:provider.version,version:entry?.version??0,settings}))refresh(n=>n+1);
    }}>
      <p role="status">{t(valid?"aiPlatform.enabled":"aiPlatform.disabled")} · v{entry?.version??0} · education-v1</p>
      <fieldset className="form-grid two-column ai-config-fields" disabled={pending}>
        <label className="field"><span>{t("studentAi.basis")}</span><select name="basis" required defaultValue={prior?.basis??""}>
          <option value="">{t("common.none")}</option>{["SERVICE","CONSENT","OTHER"].map(k=><option key={k} value={k}>{t("studentAi."+k)}</option>)}
        </select></label>
        {["approval","safeguards","region","deletion"].map(k=><label className="field" key={k}><span>{t("studentAi."+k)}</span>
          <input name={k} required minLength={k==="region"?2:3} maxLength={k==="region"?40:80} defaultValue={prior?.[k as "region"|"approval"|"safeguards"|"deletion"]}/></label>)}
        <label className="field"><span>{t("studentAi.retention")}</span><input required type="number" min="0" max="30" name="retentionDays" defaultValue={prior?.retentionDays}/></label>
        <label className="field"><span>{t("studentAi.through")}</span><DateInput required name="through" defaultValue={prior?.through??""}/></label>
        <label className="field"><span>{t("studentAi.reportApproval")}</span><input name="reportApproval" maxLength={80} defaultValue={prior?.reportApproval}/></label>
        {studentRoutes.map(route=><label className="check-row" key={route}>
          <input type="checkbox" name="routes" value={route} defaultChecked={prior?.routes.includes(route)}/><span>{t("aiPlatform."+route)} · {t("studentAi."+route)}</span>
        </label>)}
        <label className="check-row"><input type="checkbox" name="fallback" defaultChecked={prior?.fallback}/>{t("studentAi.fallback")}</label>
        <label className="check-row"><input type="checkbox" name="enabled" defaultChecked={valid}/>{t("studentAi.enable")}</label>
      </fieldset>
      <button className="primary-button" type="submit" disabled={pending}>{t("common.save")}</button>
    </form>}
  </section>;
}
