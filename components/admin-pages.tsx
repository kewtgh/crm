"use client";
import { PageHeader } from "./workspace-heading";


import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, ChevronRight, FileCheck2, KeyRound, ShieldAlert, ShieldCheck, Users } from "lucide-react";
import { EmptyState } from "@/components/data-state";
import { AuditEventRow } from "@/components/audit-event-row";
import { useI18n } from "@/components/i18n-provider";
import { InlineMessage, Pagination, ProgressBar, SearchField, StatusBadge } from "@/components/ui";
import { CaptchaPolicySection } from "./captcha-policy-section";
import type { AdminAuditPage, AdminDashboardData } from "@/lib/admin-dashboard-repository";
import { apiFetch } from "@/lib/api-client";
import { useRemoteSearch } from "@/hooks/use-remote-search";

function Metric({icon:Icon,tone,value,label,note,href}:{icon:React.ElementType;tone:string;value:string;label:string;note:string;href:string}){return <Link className="admin-metric" href={href}><span className={tone}><Icon size={20}/></span><div><b>{value}</b><span>{label}</span><small>{note}</small></div><ChevronRight size={16}/></Link>;}

export function AdminPortalPage({data}:{data:AdminDashboardData}){const {t}=useI18n();const items=[{count:data.pendingApprovals,href:"/admin/approvals",title:"admin.realTask.approvals",meta:"admin.realTask.approvalsHelp"},{count:data.mfaMissing,href:"/admin/users",title:"admin.realTask.mfa",meta:"admin.realTask.mfaHelp"},{count:data.failedJobs,href:"/admin/operations",title:"admin.realTask.jobs",meta:"admin.realTask.jobsHelp"},{count:data.unreadNotifications,href:"/notifications",title:"admin.realTask.messages",meta:"admin.realTask.messagesHelp"}];return <div className="page-stack admin-portal"><PageHeader eyebrow={t("eyebrow.operationsCenter")} title={t("admin.portal.title")} description={t("admin.portal.description")} actions={<Link className="primary-button" href="/admin/users">{t("admin.inviteUser")}</Link>}/>{data.mfaMissing>0&&<section className="admin-alert"><span><ShieldAlert size={21}/></span><div><b>{t("admin.securityAlert",{count:data.mfaMissing})}</b><p>{t("admin.mfaMissingHelp",{count:data.mfaMissing})}</p></div><Link href="/admin/security">{t("admin.handleNow")}</Link></section>}
    <section className="admin-metric-grid"><Metric icon={CheckCircle2} tone="purple" value={String(data.pendingApprovals)} label={t("admin.metric.approvals")} note={t("admin.metric.pendingReal")} href="/admin/approvals"/><Metric icon={Users} tone="blue" value={String(data.staffTotal)} label={t("admin.metric.members")} note={t("admin.activeCount",{count:data.activeStaff})} href="/admin/users"/><Metric icon={KeyRound} tone="amber" value={String(data.mfaMissing)} label={t("admin.metric.mfa")} note={t("admin.metric.mfaReal")} href="/admin/security"/><Metric icon={FileCheck2} tone="green" value={String(data.failedJobs)} label={t("admin.failedJobs")} note={t("admin.failedJobsHelp")} href="/admin/operations"/></section>
    <section className="admin-grid"><article className="surface admin-work"><div className="surface-heading"><div><p className="eyebrow">{t("eyebrow.priorityQueue")}</p><h2>{t("admin.todo")}</h2></div></div>{items.map(item=><div className="admin-task" key={item.title}><span className={item.count?"amber":"green"}>{item.count? <ShieldAlert size={18}/>:<CheckCircle2 size={18}/>}</span><div><b>{t(item.title,{count:item.count})}</b><small>{t(item.meta)}</small></div><Link href={item.href}>{t("admin.view")}</Link></div>)}</article><article className="surface launch-progress"><div className="surface-heading"><div><p className="eyebrow">{t("eyebrow.readiness")}</p><h2>{t("admin.securityCoverage")}</h2></div></div><ProgressBar value={data.privilegedTotal?data.privilegedMfa/data.privilegedTotal*100:100} label={t("admin.mfaCoverage",{enabled:data.privilegedMfa,total:data.privilegedTotal})}/><p>{t("admin.securityCoverageHelp")}</p><Link className="card-link" href="/admin/security">{t("admin.fullChecklist")}<ChevronRight size={15}/></Link></article></section>
    <section className="surface audit-stream"><div className="surface-heading"><div><p className="eyebrow">{t("eyebrow.auditTrail")}</p><h2>{t("admin.auditTrail")}</h2></div><Link href="/admin/security">{t("admin.all")}</Link></div>{data.audits.slice(0,8).map(event=><AuditEventRow event={event} key={event.id}/>)}</section></div>;}

export function SecurityAdminPage({
  data, initialAudits, turnstileEnabled,
}: {
  data: AdminDashboardData | null;
  initialAudits: AdminAuditPage | null;
  turnstileEnabled: boolean | null;
}) {
  const { t } = useI18n();
  const coverage = data?.privilegedTotal ? Math.round(data.privilegedMfa / data.privilegedTotal * 100) : 100;
  return (
    <div className="page-stack">
      <PageHeader
        eyebrow={t("eyebrow.securityAudit")}
        title={t("admin.security.title")}
        description={t("admin.security.description")}
        status={data && (
          <StatusBadge tone={data.mfaMissing ? "amber" : "green"}>
            <ShieldCheck size={14} />
            {t(data.mfaMissing ? "admin.actionRequired" : "admin.protectionRunning")}
          </StatusBadge>
        )}
      />
      {data ? (
        <section className="security-grid">
          <article className="surface">
            <span className={`security-hero ${data.mfaMissing ? "amber" : "green"}`}><ShieldCheck size={28} /></span>
            <h2>{t(data.mfaMissing ? "admin.securityNeedsAction" : "admin.overallGood")}</h2>
            <p>{t("admin.securityMeasuredHelp")}</p>
          </article>
          <article className="surface">
            <div className="surface-heading"><h2>{t("admin.privilegedAccounts")}</h2><b>{coverage}%</b></div>
            <ProgressBar value={coverage} label={t("admin.mfaCoverage", { enabled: data.privilegedMfa, total: data.privilegedTotal })} />
          </article>
          <article className="surface">
            <div className="surface-heading"><h2>{t("admin.securityQueue")}</h2></div>
            <p>{t("admin.mfaMissingHelp", { count: data.mfaMissing })}</p>
            <p>{t("admin.failedJobsCount", { count: data.failedJobs })}</p>
          </article>
        </section>
      ) : <InlineMessage type="error">{t("admin.dashboardLoadFailed")}</InlineMessage>}
      <CaptchaPolicySection initialEnabled={turnstileEnabled} />
      {initialAudits ? <SecurityAuditList initialPage={initialAudits} />
        : <InlineMessage type="error">{t("admin.auditLoadFailed")}</InlineMessage>}
    </div>
  );
}

function SecurityAuditList({initialPage}:{initialPage:AdminAuditPage}){const {t}=useI18n();const [items,setItems]=useState(initialPage.items);const [total,setTotal]=useState(initialPage.total);const [page,setPage]=useState(1);const [pageSize,setPageSize]=useState(20);const [query,setQuery]=useState("");const [error,setError]=useState("");const runLatest=useRemoteSearch();const load=useCallback(async(nextPage:number)=>{const params=new URLSearchParams({q:query,page:String(nextPage),pageSize:String(pageSize)});const request=await runLatest(signal=>apiFetch<AdminAuditPage>(`/api/admin/audit?${params}`,{signal}));if(!request.current)return;if("error" in request){setError(t("admin.auditLoadFailed"));return;}setItems(request.value.items);setTotal(request.value.total);setError("");},[pageSize,query,runLatest,t]);useEffect(()=>{const timer=window.setTimeout(()=>void load(page),query?250:0);return()=>window.clearTimeout(timer);},[load,page,query]);const pages=Math.max(1,Math.ceil(total/pageSize));return <section className="surface audit-stream"><div className="surface-heading"><div><p className="eyebrow">{t("eyebrow.auditTrail")}</p><h2>{t("admin.auditTrail")}</h2></div></div><SearchField value={query} onChange={value=>{setQuery(value);setPage(1);}} placeholder={t("admin.auditSearch")}/>{error&&<InlineMessage type="error">{error}</InlineMessage>}{items.length?items.map(event=><AuditEventRow event={event} key={event.id}/>):<EmptyState messageKey="admin.noAuditEvents"/>}{total>0&&<Pagination page={Math.min(page,pages)} totalPages={pages} pageSize={pageSize} total={total} onPage={setPage} onPageSize={(value)=>{setPageSize(value);setPage(1);}}/>}</section>;}
