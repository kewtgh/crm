import {useResearchText} from "./research-labels";
import {useI18n} from "./i18n-provider";
import css from "./research.module.css";

export function ResearchNavigation({active, project}:{
 active:"overview"|"projects"|"needs"; project?:string;
}){
 const {t}=useResearchText();
 const {t:translate}=useI18n();
 const entries=[
  ["overview",t("概览","Overview"),"/customer-research"],
  ["projects",t("研究项目","Research Projects"),"/customer-research?view=projects"],
  ["needs",t("客户需求","Customer Needs"),"/product-improvement"+(project?"?project="+encodeURIComponent(project):"")],
 ];
 return <nav className={`page-tabs ${css.primary}`} aria-label={translate("nav.research")}>
  {entries.map(([key,label,url])=><a key={key} href={url} aria-current={active===key?"page":undefined}>{label}</a>)}
 </nav>;
}
