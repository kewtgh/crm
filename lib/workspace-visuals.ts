import type {UiIconName} from "../components/ui-icon";
import {navigationDestinations} from "./navigation-destinations";
/** Presentation only. Never used to decide visibility, capability or financial state. */
export const destinationIconNames:Record<string,UiIconName>={
 dashboard:"dashboard","action-center":"action",tasks:"queue",calendar:"calendar",approvals:"governance","personal-recycle":"archive",messages:"message",
 organizations:"organization",contacts:"person",students:"student",families:"family",enrollments:"program",applications:"application",support:"support",progression:"outcome",
 leads:"potential",opportunities:"opportunity","product-economics":"metric","product-costs":"finance","product-operations":"product",strategy:"target",products:"product","product-pricing":"finance","product-performance":"metric",agreements:"partnership",research:"people",contracts:"application",finance:"finance",revenue:"finance",commissions:"partnership",growth:"target",
 executive:"metric",channels:"channel",performance:"target",reports:"metric",consumption:"finance",exports:"export",
 imports:"import",quality:"governance",duplicates:"copy","record-cleanup":"archive",workflows:"workflow","education-business":"program",privacy:"governance",assistance:"automation",
 admin:"settings","admin-approvals":"governance","admin-operations":"activity","admin-ai":"automation","admin-workspace":"organization","admin-users":"people","admin-recycle":"archive","admin-security":"governance",settings:"settings",
};
export function destinationIcon(id?:string):UiIconName{return destinationIconNames[id??""]??"section";}
export function workspaceLinkIcon(href:string):UiIconName{
 const route=href.split("?")[0];
 if(route==="/messages")return "message";
 const destination=navigationDestinations.find(d=>d.href===href)??navigationDestinations.find(d=>d.href===route)??navigationDestinations.filter(d=>route.startsWith(d.href+"/")).sort((a,b)=>b.href.length-a.href.length)[0];
 return destinationIcon(destination?.id);
}
