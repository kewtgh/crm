"use client";
import {SpecificationReference} from "./specification-reference";
import { PageHeader } from "./workspace-heading";

import {FinanceCollectionChart} from "./finance-collection-chart";
import {useReceiptMutation} from "@/hooks/use-receipt-mutation";
import {EnrollmentRelation} from "./enrollment-relation";
import {QuoteRevision} from "./quote-revision";
import {AutomaticRecordNumber} from "./automatic-record-number";
import {ReportScopeNotice} from "./report-scope-notice";
import type {ReportFilter} from "@/lib/management-trend-contract";
import Link from "next/link";
import { CurrencySelect, DateInput, MoneyInput } from "@/components/structured-inputs";
import { InstallmentsEditor } from "./installments-editor";

import { useCallback, useState } from "react";
import { BadgeDollarSign, CheckCircle2, FileClock, HandCoins, Plus, ReceiptText, RotateCcw, Scale, Send } from "lucide-react";
import type { FinanceOverview, QuoteRecord } from "@/lib/phase2-repository";
import type { OpportunityRecord } from "@/lib/sales-repository";
import { useI18n } from "./i18n-provider";
import { InlineMessage, Pagination, SearchableSelect, SearchField, StatusBadge, Toast } from "./ui";
import { apiFetch, ApiClientError } from "@/lib/api-client";
import {presentApiError} from "@/lib/api-error-presenter";
import { useUserPreferences } from "./user-preferences-context";
import { useRemoteSearch } from "@/hooks/use-remote-search";
import { useAppUser, useCapability } from "./app-user-context";

import {ProductCohortSelector} from "./product-cohort-selector";
import {FinanceEnrollmentFilters} from "./finance-enrollment-filters";
import {CommercialContextEditor} from "./commercial-context-editor";

type ActionKind = "submit" | "accept" | "convert" | "schedule" | "payment" | "refund" | "completeRefund";
type RelatedOption = { value: string; label: string; detail: string };

export function FinancePage({ initial,initialReportFilter={},initialQuoteId,initialOpportunity }: {
  initialReportFilter?:ReportFilter;
  initial:FinanceOverview;
  initialQuoteId?:string;
  initialOpportunity?:OpportunityRecord;
}) {
  const { locale, t } = useI18n();
  const { localDateTimeInput, localDateTimeToIso } = useUserPreferences();
  const user=useAppUser();
  const directAuthority=user.role==="SUPER_ADMIN";
  const canViewRevenue=useCapability("revenue.recognition.view");
  const [revisionQuote,setRevisionQuote]=useState<QuoteRecord|null>(null);
  const canManageQuotes=useCapability("finance.quote.create");
  const canRecordPayments=useCapability("finance.payment.record");
  const canCompleteRefunds=useCapability("finance.refund.complete");
  const [data, setData] = useState(initial);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [pending, setPending] = useState(false);
  const [quotePage, setQuotePage] = useState(1);
  const [pageSize,setPageSize]=useState(initial.pageSize);
  const [quoteQuery, setQuoteQuery] = useState("");
  const [financeFilters,setFinanceFilters]=useState<Record<string,string>>({});
  const [sectionPages, setSectionPages] = useState({ contracts: 1, receivables: 1, payments: 1, refunds: 1, reconciliations: 1 });
  const [createOpen, setCreateOpen] = useState(Boolean(initialOpportunity));
  const [organization, setOrganization] = useState("");
  const [buyerType,setBuyerType]=useState(initialOpportunity?.subjectType==="HOUSEHOLD"?"HOUSEHOLD":initialOpportunity?.subjectType==="CONTACT"?"CONTACT":"ORGANIZATION"),[representative,setRepresentative]=useState("");
  const quoteMutation=useReceiptMutation("/api/finance","finance.loadFailed");
  const tradeMutation=useReceiptMutation("/api/finance","finance.error.operation");
  const contextProduct = initial.products.find(product=>product.id===initialOpportunity?.productId)?.id ?? "";
  const contextCohort = contextProduct ? initialOpportunity?.cohortId ?? "" : "";
  const contextCurrency = initialOpportunity?.currency ?? "CNY";
  const [quoteProduct, setQuoteProduct] = useState(contextProduct);
  const [quoteCohort,setQuoteCohort]=useState(contextCohort);const [contextQuote,setContextQuote]=useState<QuoteRecord|null>(null);
  const [quoteBundle, setQuoteBundle] = useState("");
  const [quoteCurrency, setQuoteCurrency] = useState(contextCurrency);
  const representativeOrganization = initialOpportunity?.organizationId || (buyerType==="ORGANIZATION" && organization ? organization.split(":")[1] : "");
  const [options, setOptions] = useState<RelatedOption[]>([]);
  const [action, setAction] = useState<{ kind: ActionKind; id: string } | null>(null);
  const openAction = (next:NonNullable<typeof action>) => {
    if (!pending && !tradeMutation.pending && !tradeMutation.uncertain) setAction(next);
  };
  const runOrganizationSearch=useRemoteSearch();
  const runFinanceLoad=useRemoteSearch();
  const money = (amount: number, currency: string) => `${currency} ${new Intl.NumberFormat(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount)}`.trim();

  const reload = async (nextPage = quotePage, query = quoteQuery, nextSections = sectionPages, nextPageSize = pageSize, filters = financeFilters) => {
    const params = new URLSearchParams({...Object.fromEntries(Object.entries(initialReportFilter).filter(([,v])=>v!==undefined)),
        ...filters, page: String(nextPage),
        pageSize:String(nextPageSize),
        q: query,
        contractPage: String(nextSections.contracts),
        receivablePage: String(nextSections.receivables),
        paymentPage: String(nextSections.payments),
        refundPage: String(nextSections.refunds),
        reconciliationPage: String(nextSections.reconciliations),
      });
    if(initialQuoteId)params.set("quoteId",initialQuoteId);
    const result=await runFinanceLoad(signal=>apiFetch<FinanceOverview>(`/api/finance?${params}`,{signal}));
    if(!result.current)return;
    if("error" in result){
      const requestId = result.error instanceof ApiClientError ? result.error.requestId : undefined;
      setError(`${t("finance.loadFailed")}${requestId ? ` · ${t("common.requestId")}: ${requestId}` : ""}`);
      return;
    }
    setData(result.value);
      setError("");
  };
  const changeSectionPage = (key: keyof typeof sectionPages, nextPage: number) => {
    const next = { ...sectionPages, [key]: nextPage };
    setSectionPages(next);
    void reload(quotePage, quoteQuery, next);
  };
  const changePageSize=(value:number)=>{const reset={contracts:1,receivables:1,payments:1,refunds:1,reconciliations:1};setPageSize(value);setQuotePage(1);setSectionPages(reset);void reload(1,quoteQuery,reset,value);};
  const search = useCallback(async (query: string) => {
    const result=await runOrganizationSearch(signal=>apiFetch<{ items: Array<{ value: string; labelZh: string; labelEn: string; type: string }> }>(`/api/search/related?types=${buyerType}&q=${encodeURIComponent(query)}`,{signal}));
    if(!result.current)return;
    if("error" in result){
      setError(t("finance.searchFailed"));
      return;
    }
    setOptions(result.value.items.filter((item) => item.type===buyerType).map((item) => ({ value: item.value, label: locale === "en" ? item.labelEn : item.labelZh, detail: item.type==="CONTACT"?(locale==="en"?"Individual purchaser":"个人购买方"):t(item.type === "HOUSEHOLD" ? "buyer.household" : "buyer.organization") })));
  }, [buyerType,locale, runOrganizationSearch, t]);
  const execute = async (body: Record<string, unknown>) => {
    setPending(true); setError("");
    try {
      const result=await apiFetch<{direct?:boolean}>("/api/finance", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      await reload(); setToast(t(result.direct?"finance.executedDirect":"finance.saved")); setAction(null); return true;
    } catch (error) {
      const code = error instanceof ApiClientError ? error.code : "operation";
      setError(code.startsWith("COMMERCIAL_") ? presentApiError(error,t,"commercial.saveFailed").message : t(`finance.error.${code.toLowerCase()}`));
      return false;
    } finally {
      setPending(false);
    }
  };
  const createQuote = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const formElement = event.currentTarget; const form = new FormData(formElement);
    const organizationId = initialOpportunity?.organizationId || (organization.startsWith("ORGANIZATION:") ? organization.split(":")[1] : null);
    const householdId = initialOpportunity?.householdId || (organization.startsWith("HOUSEHOLD:") ? organization.split(":")[1] : null);
    const personId = initialOpportunity?.buyerContactId || (organization.startsWith("CONTACT:") ? organization.split(":")[1] : null);
    if (!organizationId && !householdId && !personId) { setError(locale==="en"?"Select the purchaser.":"请选择购买服务方。"); return; }
    if (!quoteProduct && !quoteBundle) { setError(t("finance.productOrBundleRequired")); return; }
    if (quoteCohort && !quoteProduct) { setError(t("commercial.productChanged")); return; }
    const ok = await quoteMutation.send({ operation: "createQuote", target_person:personId,representative_contact:organizationId?representative||null:null, quote_no: form.get("number"), target_organization:organizationId, target_household:householdId, target_opportunity:initialOpportunity?.id??null, target_product: quoteProduct || null,target_cohort:quoteCohort||null, target_bundle: quoteBundle || null, target_exchange_rate: form.get("exchangeRate") || null, quote_currency: quoteCurrency, quote_subtotal: Number(form.get("subtotal")), quote_discount: Number(form.get("discount")), valid_through: form.get("validUntil"), terms_zh: form.get("termsZh"), terms_en: form.get("termsEn") });
    if (ok) { setCreateOpen(false); setOrganization(""); setQuoteProduct(contextProduct);setQuoteCohort(contextCohort); setQuoteBundle(""); setQuoteCurrency(contextCurrency); formElement.reset();setRepresentative("");setToast(t("finance.saved"));await reload(); }
  };
  const saveTradeAction = async (body:Record<string,unknown>, kind:"payment"|"refund") => {
    if (await tradeMutation.send(body)) {
      setAction(null);
      setToast(t(kind==="refund"?"finance.refundRequested":"finance.saved"));
      await reload();
    }
  };
  const submitAction = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!action) return;
    if ((action.kind==="payment"||action.kind==="refund") && tradeMutation.uncertain) { await saveTradeAction({},action.kind); return; }
    const form = new FormData(event.currentTarget);
    if (action.kind === "submit") await execute({ operation: "submitQuote", target_quote: action.id, business_reason: form.get("reason") });
    if (action.kind === "accept") await execute({ operation: "acceptQuote", target_quote: action.id,requestKey:crypto.randomUUID() });
    if (action.kind === "convert") await execute({ operation: "convertQuote", target_quote: action.id, contract_no: form.get("contractNo"), period_start: form.get("start"), period_end: form.get("end") });
    if (action.kind === "schedule") { const installments:unknown = JSON.parse(String(form.get("installments") ?? "[]")); await execute({ operation: "saveReceivables", target_contract: action.id, installments }); }
    if (action.kind === "payment") {
      const schedule = data.receivables.find((item) => item.id === action.id);
      if (!schedule) return;
      const payerId = form.get("payerId");
      const payer = payerId ? {type:form.get("payerType"),id:payerId} : undefined;
      await saveTradeAction({operation:"recordPayment",target_contract:schedule.contractId,target_schedule:schedule.id,
        payment_amount:Number(form.get("amount")),payment_currency:schedule.currency,payment_reference:form.get("reference"),
        paid_on:localDateTimeToIso(String(form.get("paidOn"))),payer},"payment");
    }
    if (action.kind === "refund") await saveTradeAction({ operation: "requestRefund", target_payment: action.id, refund_amount: Number(form.get("amount")), refund_reason: form.get("reason") },"refund");
    if (action.kind === "completeRefund") await execute({ operation: "completeRefund", target_refund: action.id, receipt: form.get("receipt") });
  };

  const usesTradeReceipt = action?.kind==="refund" || action?.kind==="payment";
  return <div className="page-stack finance-page">
    <ReportScopeNotice filter={initialReportFilter}/>{error&&!createOpen&&!action&&<InlineMessage type="error">{error}<button className="secondary-button" type="button" onClick={()=>void reload()}>{locale==="en"?"Refresh only":"仅刷新"}</button></InlineMessage>}
    <PageHeader eyebrow={t("finance.eyebrow")} title={t("finance.title")} description={t("finance.description")}
      actions={<>{canViewRevenue&&<Link className="secondary-button" href="/finance/revenue">{t("revenue.workspace")}</Link>}<Link className="secondary-button" href="/commissions">{t("commission.workspace")}</Link>{canManageQuotes&&<button className="primary-button" type="button" onClick={() => setCreateOpen((value) => quoteMutation.uncertain?true:!value)}><Plus size={17} />{t("finance.newQuote")}</button>}</>}/>
    <section className="quick-summary finance-risk-center" aria-label={t("finance.riskCenter")}><span><FileClock size={24}/><b>{data.risk.overdueReceivables}</b><small>{t("finance.overdueReceivables")}</small></span><span><HandCoins size={24}/><b>{data.risk.openReceivables}</b><small>{t("finance.openReceivables")}</small></span><span><RotateCcw size={24}/><b>{data.risk.pendingRefunds}</b><small>{t("finance.pendingRefunds")}</small></span><span><Scale size={24}/><b>{data.risk.reconciliationExceptions}</b><small>{t("finance.reconciliationExceptions")}</small></span></section>
    {canManageQuotes&&createOpen && <form className="surface finance-create" onSubmit={createQuote}><fieldset disabled={pending||quoteMutation.pending||quoteMutation.uncertain} className="follow-up-fields"><SectionTitle eyebrow="finance.quoteEyebrow" title="finance.createQuote" icon={BadgeDollarSign} t={t} />{initialOpportunity ? <InlineMessage type="info">
      <span>{t("finance.quoteOpportunity",{
        opportunity:locale==="en" ? initialOpportunity.titleEn || initialOpportunity.titleZh : initialOpportunity.titleZh || initialOpportunity.titleEn,
        purchaser:locale==="en" ? initialOpportunity.subjectEn || initialOpportunity.subjectZh : initialOpportunity.subjectZh || initialOpportunity.subjectEn,
      })}</span> <Link href={`/opportunities?focus=${initialOpportunity.id}`}>{t("finance.openOpportunity")}</Link> <Link href="/finance">{t("discovery.clearFocus")}</Link>
    </InlineMessage> : <><label className="field"><span>{locale==="en"?"Purchaser type":"购买方类型"}</span><select value={buyerType} onChange={e=>{setBuyerType(e.target.value);setOrganization("");setOptions([]);setRepresentative("");}}><option value="ORGANIZATION">{locale==="en"?"Organization / institution":"机构／学校"}</option><option value="HOUSEHOLD">{locale==="en"?"Household":"家庭"}</option><option value="CONTACT">{locale==="en"?"Individual (including teachers)":"个人（含老师）"}</option></select></label><p className="field-help">{locale==="en"?"Choose the party purchasing the service. A teacher representing an institution is its contact, not the purchaser.":"选择实际签约购买方。老师代表机构购买时，购买方应选机构，老师填入经办联系人。"}</p><SearchableSelect key={buyerType} label={locale==="en"?"Purchaser":"购买服务方"} required value={organization} onChange={value=>{setOrganization(value);setRepresentative("");}} onSearch={search} options={options} placeholder={locale==="en"?"Search the selected purchaser type":"搜索所选类型的购买方"} /></>}{representativeOrganization&&<EnrollmentRelation key={representativeOrganization} type="CONTACT" organizationId={representativeOrganization} label={locale==="en"?"Institution representative (optional)":"机构经办联系人（可选）"} value={representative} onChange={setRepresentative}/>}<div className="form-grid three-column"><label className="field"><span>{t("finance.quoteNumber")}</span><AutomaticRecordNumber name="number"/></label><Field label={t("finance.validUntil")} name="validUntil" type="date"/><label className="field"><span>{t("finance.currency")}</span><CurrencySelect name="currency" value={quoteCurrency} onChange={(event)=>setQuoteCurrency(event.target.value.toUpperCase())} required/></label></div><div className="form-grid two-column"><label className="field"><span>{t("finance.product")}</span><select value={quoteProduct} onChange={(event)=>{setQuoteProduct(event.target.value);if(event.target.value)setQuoteBundle("");}}><option value="">{t("finance.noProduct")}</option>{data.products.map(item=><option value={item.id} key={item.id}>{locale==="zh-CN"?item.nameZh:item.nameEn} · {item.code}</option>)}</select></label><label className="field"><span>{t("finance.bundle")}</span><select value={quoteBundle} onChange={(event)=>{setQuoteBundle(event.target.value);if(event.target.value)setQuoteProduct("");}}><option value="">{t("finance.noBundle")}</option>{data.bundles.map(item=><option value={item.id} key={item.id}>{locale==="zh-CN"?item.nameZh:item.nameEn} · v{item.version}</option>)}</select></label></div><ProductCohortSelector usage="QUOTE" productId={quoteProduct} value={quoteCohort} onChange={setQuoteCohort}/><label className="field"><span>{t("finance.exchangeRate")}</span><select name="exchangeRate" defaultValue=""><option value="">{t("finance.baseCurrencyRate")}</option>{data.exchangeRates.filter(item=>item.quote===quoteCurrency).map(item=><option value={item.id} key={item.id}>{item.base}/{item.quote} · {item.rate} · {item.source}</option>)}</select></label><InlineMessage type="info"><span className="required-indicator">* </span>{t("finance.productOrBundleHelp")} ({t("input.required")})</InlineMessage><div className="form-grid two-column"><Field label={t("finance.subtotal")} name="subtotal" type="number"/><Field label={t("finance.discount")} name="discount" type="number" defaultValue="0"/></div><div className="form-grid two-column"><TextArea label={t("finance.termsZh")} name="termsZh"/><TextArea label={t("finance.termsEn")} name="termsEn"/></div>{error&&<InlineMessage type="error">{error}</InlineMessage>}<div className="drawer-actions"><button className="secondary-button" type="button" onClick={()=>setCreateOpen(false)}>{t("common.cancel")}</button><button className="primary-button" disabled={pending}>{pending?t("common.saving"):t("common.create")}</button></div></fieldset>{quoteMutation.error&&<InlineMessage type="error">{quoteMutation.error}</InlineMessage>}{quoteMutation.uncertain&&<button type="button" className="primary-button" disabled={quoteMutation.pending} onClick={async()=>{if(await quoteMutation.send({})){setCreateOpen(false);setToast(t("finance.saved"));await reload();}}}>{t("enrollments.retry")}</button>}</form>}
    <details className="surface finance-advanced"><summary>{locale==="en"?"Purchaser and service filters":"购买方与服务筛选"}{Object.values(financeFilters).some(Boolean)?" · "+(locale==="en"?"Applied":"已应用"):""}</summary><FinanceEnrollmentFilters onApply={filters=>{setFinanceFilters(filters);setQuotePage(1);const pages={contracts:1,receivables:1,payments:1,refunds:1,reconciliations:1};setSectionPages(pages);void reload(1,quoteQuery,pages,pageSize,filters);}}/></details><div className="finance-overview-grid"><section className="surface finance-section finance-quotes-panel"><SectionTitle eyebrow="finance.quoteEyebrow" title="finance.quotes" icon={FileClock} t={t}/><div className="table-toolbar"><SearchField value={quoteQuery} onChange={(value)=>{setQuoteQuery(value);setQuotePage(1);}} placeholder={t("finance.searchQuotes")}/><button className="secondary-button" type="button" onClick={()=>void reload(1,quoteQuery)}>{t("common.search")}</button></div><div className="finance-list">{data.quotes.map((quote)=><QuoteCard quote={quote} money={money} t={t} key={quote.id} canAct={canManageQuotes} onVersions={()=>setRevisionQuote(quote)} onAction={(kind)=>openAction({kind,id:quote.id})} onContext={()=>setContextQuote(quote)}/>)}</div>{!data.quotes.length&&<div className="empty-state"><span>{t("finance.noQuotes")}</span></div>}{data.quoteTotal>0&&<Pagination page={quotePage} totalPages={Math.max(1,Math.ceil(data.quoteTotal/data.pageSize))} total={data.quoteTotal} pageSize={data.pageSize} onPage={(next)=>{setQuotePage(next);void reload(next,quoteQuery);}} onPageSize={changePageSize}/>}</section>
    {!Object.keys(initialReportFilter).length&&<FinanceCollectionChart series={data.collectionSeries??[]}/>}</div><section className="surface finance-section"><SectionTitle eyebrow="finance.receivableEyebrow" title="finance.contractSchedules" icon={HandCoins} t={t}/><div className="finance-list compact">{data.contracts.map((item)=><article className="finance-row" key={item.id}><div><b>{item.number}</b><small>{money(item.value,item.currency)}</small></div><StatusBadge tone={item.hasSchedule?"green":"amber"}>{t(item.hasSchedule?"finance.scheduleReady":"finance.scheduleMissing")}</StatusBadge>{canManageQuotes&&!item.hasSchedule&&<button className="text-button" onClick={()=>openAction({kind:"schedule",id:item.id})}>{t("finance.schedule")}</button>}</article>)}</div>{!data.contracts.length&&<div className="empty-state"><span>{t("finance.noContracts")}</span></div>}{data.contractTotal>0&&<Pagination page={sectionPages.contracts} totalPages={Math.max(1,Math.ceil(data.contractTotal/data.pageSize))} total={data.contractTotal} pageSize={data.pageSize} onPage={(next)=>changeSectionPage("contracts",next)} onPageSize={changePageSize}/>}</section>
    <section className="finance-grid"><div className="surface finance-section"><SectionTitle eyebrow="finance.receivableEyebrow" title="finance.receivables" icon={HandCoins} t={t}/>{data.receivables.map((item)=><article className="finance-row" key={item.id}><div><b>{item.contractNumber} · #{item.installment}</b><small>{t("finance.due",{date:item.dueDate})}</small></div><div><b>{money(item.paidAmount,item.currency)} / {money(item.amount,item.currency)}</b><StatusBadge tone={item.status==="PAID"?"green":item.status==="OVERDUE"?"red":"amber"}>{t(`finance.status.${item.status.toLowerCase()}`)}</StatusBadge></div>{canRecordPayments&&item.status!=="PAID"&&<button className="text-button" onClick={()=>openAction({kind:"payment",id:item.id})}>{t("finance.recordPayment")}</button>}</article>)}{!data.receivables.length&&<div className="empty-state"><span>{t("finance.noReceivables")}</span></div>}{data.receivableTotal>0&&<Pagination page={sectionPages.receivables} totalPages={Math.max(1,Math.ceil(data.receivableTotal/data.pageSize))} total={data.receivableTotal} pageSize={data.pageSize} onPage={(next)=>changeSectionPage("receivables",next)} onPageSize={changePageSize}/>}</div>
      <div className="surface finance-section"><SectionTitle eyebrow="finance.refundEyebrow" title="finance.paymentsRefunds" icon={RotateCcw} t={t}/>{data.payments.map((item)=><article className="finance-row" key={item.id}><div><b>{item.reference||item.id.slice(0,8)}</b><small>{money(item.amount-item.refundedAmount,item.currency)} {t("finance.net")}</small><PaymentPayerLabel payer={item.payer}/></div><StatusBadge tone={item.refundedAmount?"amber":"green"}>{t(`finance.status.${item.status.toLowerCase()}`)}</StatusBadge>{canManageQuotes&&item.refundedAmount<item.amount&&<button className="text-button" onClick={()=>openAction({kind:"refund",id:item.id})}>{t(directAuthority?"finance.refundDirect":"finance.requestRefund")}</button>}</article>)}{!data.payments.length&&<div className="empty-state"><span>{t("finance.noPayments")}</span></div>}{data.paymentTotal>0&&<Pagination page={sectionPages.payments} totalPages={Math.max(1,Math.ceil(data.paymentTotal/data.pageSize))} total={data.paymentTotal} pageSize={data.pageSize} onPage={(next)=>changeSectionPage("payments",next)} onPageSize={changePageSize}/>}<div className="finance-subheading"><b>{t("finance.refunds")}</b></div>{data.refunds.map((item)=><article className="finance-row refund" key={item.id}><div><b>{item.number}</b><small>{item.reason}</small></div><StatusBadge tone={item.status==="PAID"?"green":item.status==="REJECTED"?"red":"amber"}>{t(`finance.status.${item.status.toLowerCase()}`)}</StatusBadge>{canCompleteRefunds&&item.status==="APPROVED"&&<button className="text-button" onClick={()=>openAction({kind:"completeRefund",id:item.id})}>{t("finance.completeRefund")}</button>}</article>)}{!data.refunds.length&&<div className="empty-state"><span>{t("finance.noRefunds")}</span></div>}{data.refundTotal>0&&<Pagination page={sectionPages.refunds} totalPages={Math.max(1,Math.ceil(data.refundTotal/data.pageSize))} total={data.refundTotal} pageSize={data.pageSize} onPage={(next)=>changeSectionPage("refunds",next)} onPageSize={changePageSize}/>}</div></section>
    <section className="surface finance-section"><SectionTitle eyebrow="finance.reconcileEyebrow" title="finance.reconciliation" icon={Scale} t={t}/>{data.reconciliations.map((item)=><article className="finance-row" key={item.id}><div><b>{item.contractId.slice(0,8)}</b><small>{item.reason||t("finance.noDifferenceReason")}</small>{item.paymentId&&<PaymentPayerLabel payer={item.payer}/>}</div><div><b>{new Intl.NumberFormat(locale,{minimumFractionDigits:2,maximumFractionDigits:2}).format(item.difference)}</b><StatusBadge tone={item.status==="MATCHED"?"green":"amber"}>{t(`finance.status.${item.status.toLowerCase()}`)}</StatusBadge></div></article>)}{!data.reconciliations.length&&<div className="empty-state"><span>{t("finance.noReconciliations")}</span></div>}{data.reconciliationTotal>0&&<Pagination page={sectionPages.reconciliations} totalPages={Math.max(1,Math.ceil(data.reconciliationTotal/data.pageSize))} total={data.reconciliationTotal} pageSize={data.pageSize} onPage={(next)=>changeSectionPage("reconciliations",next)} onPageSize={changePageSize}/>}</section>
    {revisionQuote&&<QuoteRevision quote={revisionQuote} onClose={()=>setRevisionQuote(null)} onSaved={()=>{setRevisionQuote(null);void reload();setToast(locale==="en"?"Version saved. Reconfirm the specification.":"版本已保存，请重新确认服务定义。")}}/>}
    {contextQuote&&<CommercialContextEditor quote={contextQuote} onClose={()=>setContextQuote(null)} onSaved={async()=>{setContextQuote(null);await reload();setToast(t("commercial.saved"));}}/>}{action&&<ActionForm key={action.kind+action.id} action={action} pending={pending||tradeMutation.pending} uncertain={usesTradeReceipt&&tradeMutation.uncertain} error={usesTradeReceipt?tradeMutation.error:error} paymentTime={localDateTimeInput()} directAuthority={directAuthority} t={t} onClose={()=>setAction(null)} onSubmit={submitAction}/>} {toast&&<Toast message={toast} onClose={()=>setToast("")}/>}
  </div>;
}

function QuoteCard({quote,money,t,canAct,onVersions,onAction,onContext}:{quote:QuoteRecord;money:(value:number,currency:string)=>string;t:(key:string,values?:Record<string,string|number>)=>string;canAct:boolean;onVersions:()=>void;onAction:(kind:"submit"|"accept"|"convert")=>void;onContext:()=>void}){const {locale}=useI18n();return <article id={`quote-${quote.id}`} className="quote-card"><div><span className="record-avatar"><ReceiptText size={17}/></span><div><b>{quote.number}</b><small>{quote.organizationZh} / {quote.organizationEn}</small><small className="quote-buyer-kind">{quote.buyerContactId?(locale==="en"?"Individual purchaser":"个人购买"):quote.householdId?(locale==="en"?"Household purchaser":"家庭购买"):(locale==="en"?"Institutional purchaser":"机构购买")}{quote.representativeName&&` · ${locale==="en"?"Representative":"经办人"}: ${quote.representativeName}`}</small>{quote.cohortId&&<small>{locale==="en"?quote.cohortEn||quote.cohortZh:quote.cohortZh||quote.cohortEn}</small>}{quote.bundleVersion&&<small>{t("finance.bundleVersion",{version:quote.bundleVersion})}</small>}</div></div><div><b>{money(quote.total,quote.currency)}</b><small>{t("finance.versionDiscount",{version:quote.version,discount:money(quote.discount,quote.currency)})}</small>{quote.baseCurrency&&quote.baseTotal!==null&&<small>{t("finance.baseAmount",{amount:money(quote.baseTotal,quote.baseCurrency)})}</small>}</div><div><StatusBadge tone={["APPROVED","ACCEPTED"].includes(quote.status)?"green":quote.status==="REJECTED"?"red":"amber"}>{t(`finance.status.${quote.status.toLowerCase()}`)}</StatusBadge><small>{t("finance.validUntilValue",{date:quote.validUntil})}</small></div><SpecificationReference key={quote.id+":"+quote.version+":"+quote.status+":"+quote.revision} kind="quote" subject={quote.id}/><div className="quote-actions">{canAct&&<button type="button" onClick={onVersions}>{locale==="en"?"Versions & revision":"版本与修订"}</button>}{canAct&&quote.status==="DRAFT"&&!quote.bundleId&&<button onClick={onContext}>{t("commercial.editContext")}</button>}{canAct&&quote.status==="DRAFT"&&<button onClick={()=>onAction("submit")}><Send size={15}/>{t("finance.submit")}</button>}{canAct&&quote.status==="APPROVED"&&<button onClick={()=>onAction("accept")}><CheckCircle2 size={15}/>{t("finance.accept")}</button>}{canAct&&quote.status==="ACCEPTED"&&<button onClick={()=>onAction("convert")}><FileClock size={15}/>{t("finance.convert")}</button>}</div></article>}
function PaymentPayerLabel({payer}:{payer:FinanceOverview["payments"][number]["payer"]}){
  const {locale,t}=useI18n();
  const name=payer&&(locale==="en"?payer.nameEn||payer.nameZh:payer.nameZh||payer.nameEn);
  return <small>{name?t("finance.payerName",{name}):t("finance.payerUnavailable")}</small>;
}

function ActionForm({action,pending,uncertain,error,paymentTime,directAuthority,t,onClose,onSubmit}:{
  action:{kind:ActionKind;id:string};pending:boolean;uncertain:boolean;error:string;paymentTime:string;directAuthority:boolean;
  t:(key:string)=>string;onClose:()=>void;onSubmit:(event:React.FormEvent<HTMLFormElement>)=>void;
}){
  const direct=directAuthority&&action.kind==="refund";
  const [payerType,setPayerType]=useState<"CONTACT"|"ORGANIZATION"|"">("");
  const [payerId,setPayerId]=useState("");
  return <form className="surface inline-action-panel" aria-busy={pending} onSubmit={onSubmit}>
    <div><b>{t(direct?"finance.action."+action.kind+"Direct":"finance.action."+action.kind)}</b>
      <button type="button" className="icon-button" disabled={pending||uncertain} onClick={onClose} aria-label={t("common.close")}>×</button>
    </div>
    {direct&&<InlineMessage type="info">{t("finance.directAuthorityHelp")}</InlineMessage>}
    {action.kind==="accept"&&<InlineMessage type="warning">{t("finance.acceptConfirm")}</InlineMessage>}
    {action.kind==="submit"&&<TextArea label={t("finance.reason")} name="reason"/>}
    {action.kind==="convert"&&<div className="form-grid three-column">
      <Field label={t("finance.contractNumber")} name="contractNo"/><Field label={t("finance.start")} name="start" type="date"/><Field label={t("finance.end")} name="end" type="date"/>
    </div>}
    {action.kind==="schedule"&&<InstallmentsEditor key={action.id}/>}
    {action.kind==="payment"&&<fieldset className="follow-up-fields" disabled={pending||uncertain}>
      <div className="form-grid three-column"><Field label={t("finance.amount")} name="amount" type="number"/>
        <Field label={t("finance.reference")} name="reference"/><Field label={t("finance.paidOn")} name="paidOn" type="datetime-local" defaultValue={paymentTime}/>
      </div>
      <div className="form-grid two-column">
        <label className="field"><span>{t("finance.payerType")}</span>
          <select name="payerType" value={payerType} onChange={event=>{setPayerType(event.target.value as typeof payerType);setPayerId("");}}>
            <option value="">{t("finance.payerUnrecorded")}</option><option value="CONTACT">{t("finance.payerContact")}</option><option value="ORGANIZATION">{t("buyer.organization")}</option>
          </select>
        </label>
        {payerType&&<EnrollmentRelation key={payerType} type={payerType} label={t("finance.payer")} value={payerId} onChange={setPayerId} required/>}
        <input type="hidden" name="payerId" value={payerId}/>
      </div>
    </fieldset>}
    {action.kind==="refund"&&<fieldset className="form-grid two-column follow-up-fields" disabled={pending||uncertain}>
      <Field label={t("finance.amount")} name="amount" type="number"/><Field label={t("finance.reason")} name="reason"/>
    </fieldset>}
    {action.kind==="completeRefund"&&<Field label={t("finance.receipt")} name="receipt"/>}
    {error&&<InlineMessage type="error">{error}</InlineMessage>}
    <button className="primary-button" disabled={pending||(!uncertain&&Boolean(payerType)&&!payerId)}><CheckCircle2 size={16}/>{pending?t("common.saving"):uncertain?t("enrollments.retry"):t("common.confirm")}</button>
  </form>;
}
function SectionTitle({eyebrow,title,icon:Icon,t}:{eyebrow:string;title:string;icon:React.ElementType;t:(key:string)=>string}){return <div className="surface-heading"><div><p className="eyebrow">{t(eyebrow)}</p><h2>{t(title)}</h2></div><Icon size={21}/></div>}
function Field({label,name,type="text",defaultValue}:{label:string;name:string;type?:string;defaultValue?:string}){return <label className="field"><span>{label}</span>{type==="number"?<MoneyInput name={name} defaultValue={defaultValue} min={name==="discount"?0:0.01} required/>:type==="date"||type==="datetime-local"?<DateInput name={name} type={type} defaultValue={defaultValue} required/>:<input name={name} type={type} defaultValue={defaultValue} required/>}</label>}
function TextArea({label,name,placeholder}:{label:string;name:string;placeholder?:string}){return <label className="field"><span>{label}</span><textarea name={name} rows={3} placeholder={placeholder} required/></label>}
