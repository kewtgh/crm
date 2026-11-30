import {readReportFilter} from "@/lib/management-trend-contract";
import { DataLoadError } from "@/components/data-state";
import { FinancePage } from "@/components/finance-page";
import { loadFinanceOverview } from "@/lib/phase2-repository";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { requireCapability } from "@/lib/auth";
import { hasCapability } from "@/lib/capabilities";
import { listOpportunities } from "@/lib/sales-repository";
import {FocusedRecordNotice} from "@/components/focused-record-notice";
import {z} from "zod";
export async function generateMetadata(){return localizedPageMetadata("meta.finance");}
export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}){
 const user = await requireCapability("finance.view");
 const params=await searchParams,reportFilter=readReportFilter(params,"/finance"),parsed=z.uuid().safeParse(params.quote),quoteId=parsed.success?parsed.data:undefined;
 const opportunityId = params.quote ? undefined : z.uuid().safeParse(params.opportunity).data;
 const canStartQuote = hasCapability(user.role,"finance.quote.create") && hasCapability(user.role,"opportunities.view");
 const result = await Promise.all([
   loadFinanceOverview({reportFilter,quoteId}),
   opportunityId && canStartQuote ? listOpportunities({id:opportunityId,pageSize:1}) : null,
 ]).catch(()=>null);
 if (!result) return <DataLoadError/>;
 const [data, opportunities] = result;
 const item = opportunities?.items[0];
 const opportunity = item && item.stage !== "LOST" && (item.organizationId || item.householdId || item.buyerContactId) ? item : undefined;
 return <div className="page-stack">
   {params.quote && <FocusedRecordNotice found={Boolean(quoteId&&data.quotes.some(item=>item.id===quoteId))} href="/finance"/>}
   {!params.quote && params.opportunity && !opportunity && <FocusedRecordNotice found={false} href="/finance"/>}
   <FinancePage key={quoteId??opportunityId??"directory"} initialReportFilter={reportFilter} initialQuoteId={quoteId} initialOpportunity={opportunity} initial={data}/>
 </div>;
}
