"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { ArrowRight, CircleAlert, Filter, ShieldCheck } from "lucide-react";
import { useRemoteSearch } from "@/hooks/use-remote-search";
import { apiFetch } from "@/lib/api-client";
import { presentApiError } from "@/lib/api-error-presenter";
import type { ActionCenterSnapshot } from "@/lib/action-center-repository";
import { actionCategories, actionPriorities, filterActionItems, readActionFilters, writeActionFilters, type ActionFilters } from "@/lib/action-center-filters";
import { roleMessageKey } from "@/lib/roles";
import { useUserPreferences } from "./user-preferences-context";
import { useI18n } from "./i18n-provider";
import { StatusBadge, InlineMessage } from "./ui";
import {hasCapability} from "@/lib/capabilities";
import { PageHeader } from "./workspace-heading";
import { EmptyState } from "./data-state";
import { FilterToolbar } from "./search-filter-bar";

export function ActionCenterPage({ snapshot: initial }: { snapshot: ActionCenterSnapshot }) {
  const { t } = useI18n(), { formatDate } = useUserPreferences(), latest = useRemoteSearch();
  const params = useSearchParams(), router = useRouter(), pathname = usePathname();
  const filters = readActionFilters(params);
  const [snapshot, setSnapshot] = useState(initial), [pending, setPending] = useState(false), [error, setError] = useState("");
  const unavailable = snapshot.unavailableSources ?? (snapshot.growthUnavailable ? ["growth"] : []);
  const incomplete = unavailable.length > 0 || Boolean(error);
  const visible = filterActionItems(snapshot.items, filters);
  const filtered = filters.category !== "all" || filters.priority !== "all";
  const select = (next: ActionFilters) => {
    const query = writeActionFilters(new URLSearchParams(params.toString()), next).toString();
    router.push(query ? `${pathname}?${query}` : pathname, { scroll: false });
  };
  const refresh = async () => {
    setPending(true);
    const result = await latest(signal => apiFetch<ActionCenterSnapshot>("/api/action-center", { signal }));
    if (!result.current) return;
    setPending(false);
    if ("error" in result) setError(presentApiError(result.error, t, "common.dataLoadError").message);
    else { setSnapshot(result.value); setError(""); }
  };

  const students=hasCapability(snapshot.role,"education.view");
  return <div className="page-stack action-center-page" aria-busy={pending}>
    <PageHeader eyebrow={t("actionCenter.eyebrow")} title={t("actionCenter.title")}
      actions={students&&<Link className="primary-button" href="/action-center?view=students&scope=mine">{t("actions.title")} <ArrowRight size={16}/></Link>}
      description={t("actionCenter.description", { role: t(roleMessageKey[snapshot.role]) })}
      status={<StatusBadge tone={incomplete ? "amber" : snapshot.urgent ? "red" : "green"}>{t(incomplete ? "actionReview.incomplete" : snapshot.urgent ? "actionCenter.urgentCount" : "actionCenter.clear", { count: snapshot.urgent })}</StatusBadge>}/>
    {unavailable.length > 0 && <InlineMessage type="warning">{t("actionReview.unavailable", { sources: unavailable.map(source => t(`actionReview.source.${source}`)).join(" · ") })}</InlineMessage>}
    <div className="action-freshness"><span>{t("flow.asOf", { time: formatDate(snapshot.generatedAt, { includeTime: true }) })}</span><button type="button" className="secondary-button" disabled={pending} onClick={() => void refresh()}>{t(pending ? "common.loading" : "flow.refresh")}</button></div>
    {error && <InlineMessage type="error">{error} {t("actionReview.stale")}</InlineMessage>}
    <p className="field-help">{t("flow.overlapHelp")}{incomplete && <> {t("actionReview.confirmedOnly")}</>}</p>
    <section className="quick-summary action-center-summary" aria-label={t("actionCenter.summary")}><span><b>{snapshot.total}</b><small>{t("actionCenter.total")}</small></span><span><b>{snapshot.urgent}</b><small>{t("actionCenter.urgent")}</small></span><span><b>{snapshot.items.length}</b><small>{t("actionCenter.workstreams")}</small></span></section>
    <section className="surface action-review-filter-panel">
      <nav className="action-center-filters" aria-label={t("actionCenter.filters")}><Filter size={17} aria-hidden="true" />{actionCategories.map(category => <button key={category} className={filters.category === category ? "active" : ""} type="button" aria-pressed={filters.category === category} onClick={() => select({ ...filters, category })}>{t(`actionCenter.category.${category}`)}</button>)}</nav>
      <FilterToolbar className="action-review-controls"
        summary={<p role="status">{t("actionReview.visible", { count: visible.length, total: snapshot.items.length })}</p>}
        actions={filtered && <button type="button" className="secondary-button" onClick={() => select({ category: "all", priority: "all" })}>{t("actionReview.reset")}</button>}>
        <label className="field"><span>{t("actionReview.priority")}</span><select value={filters.priority} onChange={event => select({ ...filters, priority: event.target.value as ActionFilters["priority"] })}>{actionPriorities.map(priority => <option value={priority} key={priority}>{t(`actionReview.priority.${priority}`)}</option>)}</select></label>
      </FilterToolbar>
    </section>
    {visible.length>0 && <section className="action-center-grid">{visible.map(item => <Link className={`surface action-center-card ${item.priority}`} href={item.href} key={item.id}><span className="action-center-icon">{item.priority === "urgent" ? <CircleAlert size={21} /> : <ShieldCheck size={21} />}</span><div><span>{t(`actionCenter.category.${item.category}`)}</span><h2>{t(item.titleKey, { count: item.count })}</h2><p>{t(item.detailKey)}</p><small>{t("actionCenter.source")}</small></div><strong>{item.count}</strong><ArrowRight size={18} /></Link>)}</section>}
    {!visible.length && <section className="surface action-center-empty"><EmptyState headingLevel={2}
      messageKey={incomplete ? "actionReview.emptyUnknown" : filtered ? "actionReview.emptyFiltered" : "actionCenter.empty"}
      description={t(incomplete ? "actionReview.emptyUnknownHelp" : filtered ? "actionReview.emptyFilteredHelp" : "actionReview.emptyHelp")}
      icon={incomplete ? "caution" : filtered ? undefined : "confirmed"} tone={incomplete ? "warning" : filtered ? "neutral" : "success"}/></section>}
  </div>;
}
