"use client";
import { useEffect, useState } from "react";
import { apiFetch } from "@/lib/api-client";
import { businessIdentityName } from "@/lib/ux-presentation";
import { useRemoteSearch } from "@/hooks/use-remote-search";
import { useI18n } from "./i18n-provider";
import { SearchableSelect, InlineMessage } from "./ui";

export type EnrollmentRelationType = "PRODUCT" | "STUDENT" | "COHORT" | "HOUSEHOLD" | "USER" | "OPPORTUNITY" | "ORGANIZATION" | "CONTACT" | "EVENT" | "CAMPAIGN" | "REFERRAL";
type RemoteOption = {value:string;labelZh:string;labelEn:string};
export function EnrollmentRelation({type, label, value, initialLabel, required = false, disabled = false, clearAction = "inline", onChange, onSelection,organizationId, productId,openCohorts,studentPages, actions}: {
  studentPages?:boolean;productId?:string;openCohorts?:boolean;organizationId?:string;type: EnrollmentRelationType; label: string; value: string; initialLabel?: string; required?: boolean; disabled?: boolean; clearAction?: "inline" | "external"; onChange: (value: string) => void; onSelection?: (value: string, label: string) => void; actions?: React.ReactNode;
}) {
  const {t, locale} = useI18n(), latest = useRemoteSearch();
  const [options, setOptions] = useState<Array<{value: string; label: string}>>([]), [error, setError] = useState("");
  const [pending,setPending]=useState(false),[selection,setSelection]=useState<{value:string;label:string}|null>(null);
  const identityScope = `types=${type}${organizationId ? `&organizationId=${encodeURIComponent(organizationId)}` : ""}`;
  const identityPath = value && (type === "STUDENT" || type === "CONTACT") ? `/api/search/related?${identityScope}&id=${encodeURIComponent(value)}` : "";
  const [resolved,setResolved] = useState<{path:string;option?:RemoteOption;failed?:boolean}|null>(null);
  useEffect(() => {
    if (!identityPath) return;
    const controller=new AbortController();
    void apiFetch<{items:RemoteOption[]}>(identityPath,{signal:controller.signal}).then(({items})=>{
      if (!controller.signal.aborted) setResolved({path:identityPath,option:items.find(item=>item.value===`${type}:${value}`)});
    }).catch(()=>{
      if (!controller.signal.aborted) setResolved({path:identityPath,failed:true});
    });
    return ()=>controller.abort();
  },[identityPath,type,value]);
  const [cursor,setCursor]=useState({page:1,q:"",more:false});
  const search = async (q:string,page=1) => {
    setPending(true);setError("");setOptions([]);
    const scoped = !!(studentPages&&type==="STUDENT")||["COHORT", "EVENT", "CAMPAIGN", "REFERRAL"].includes(type);
    const url = scoped ? `/api/enrollments?resource=options&type=${type}&q=${encodeURIComponent(q.slice(0,80))}&page=${page}${productId?"&productId="+productId:""}${openCohorts?"&open=1":""}` : `/api/search/related?${identityScope}&q=${encodeURIComponent(q)}`;
    const outcome = await latest(signal => apiFetch<{items:RemoteOption[];more?:boolean}>(url, {signal}));
    if (!outcome.current) return;
    setPending(false);
    setCursor({q,page,more:"value" in outcome&&!!outcome.value.more});
    if ("error" in outcome) {setError(t("modules.relatedSearchFailed")); return;}
    setOptions(outcome.value.items.filter(item=>scoped||item.value.startsWith(`${type}:`)).map(item => ({value: scoped ? item.value : item.value.split(":")[1], label: locale === "en" ? item.labelEn : item.labelZh}))); setError("");
  };
  const identity = identityPath && resolved?.path === identityPath ? resolved : null;
  const unavailable = identity && !identity.option && !identity.failed;
  const currentOptions = unavailable ? options.filter(item=>item.value!==value) : options;
  const selectedLabel = identity?.option ? (locale === "en" ? identity.option.labelEn : identity.option.labelZh)
    : unavailable ? t("education.relatedUnavailable") : identity?.failed ? t("modules.relatedSearchFailed")
    : (selection?.value===value ? selection.label : "") || businessIdentityName(initialLabel) || t("flow.selectedRecord");
  const selected = value && !unavailable && !currentOptions.some(item => item.value === value) ? [{value,label:selectedLabel}] : [];
  const select = (next: string) => {
    if (unavailable && next === value) return;
    const name=currentOptions.find(item=>item.value===next)?.label??selected.find(item=>item.value===next)?.label??"";
    setSelection(next?{value:next,label:name}:null);onChange(next);onSelection?.(next,name);
  };
  return <fieldset className="follow-up-fields" disabled={disabled}><SearchableSelect label={label} required={required} value={value} valueLabel={identity ? selectedLabel : undefined} options={[...selected, ...currentOptions]} loading={pending} onSearch={search} onChange={select} actions={actions}
    resultsFooter={cursor.page>1||cursor.more?<><button type="button" className="text-button" aria-label={t("common.previousPage")} aria-disabled={pending||cursor.page===1} onClick={()=>!pending&&cursor.page>1&&void search(cursor.q,cursor.page-1)}>‹</button>
      <span aria-live="polite">{t("tracking.optionPage",{page:cursor.page})}</span>
      <button type="button" className="text-button" aria-label={t("common.nextPage")} aria-disabled={pending||!cursor.more} onClick={()=>!pending&&cursor.more&&void search(cursor.q,cursor.page+1)}>›</button></>:undefined}/>{clearAction === "inline" && !required && value && <button className="text-button" type="button" onClick={() => select("")}>{t("business.clear")}</button>}{error && <InlineMessage type="error">{error}</InlineMessage>}</fieldset>;
}
