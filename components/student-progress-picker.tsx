"use client";

import { useState } from "react";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { progressOptionPageSchema, type ProgressOption, type ProgressOptionInput } from "@/lib/student-progress-contract";
import { businessIdentityName } from "@/lib/ux-presentation";
import { useI18n } from "./i18n-provider";
import { InlineMessage, SearchableSelect } from "./ui";
import { useUserPreferences } from "./user-preferences-context";

const parseOptions = (value: unknown) => progressOptionPageSchema.parse(value);

export function StudentProgressPicker({ scope, label, value, onPick, initialLabel, required = false }: {
  scope: Omit<ProgressOptionInput, "page" | "query">; label: string; value: string; onPick: (selection: ProgressOption | null) => void;
  initialLabel?: string; required?: boolean;
}) {
  const { t, locale } = useI18n();
  const { formatDate } = useUserPreferences();
  const [page, setPage] = useState(1);
  const [pageCount, setPageCount] = useState(1);
  const [term, setTerm] = useState("");
  const [selection, setSelection] = useState<ProgressOption | null>(null);
  const query = new URLSearchParams({ resource: "options", optionKind: scope.optionKind, studentId: scope.studentId, page: String(page), query: term });
  for (const key of ["enrollmentId", "applicationId", "sourceId", "attemptId"] as const) if (scope[key]) query.set(key, scope[key]);
  const result = useScopeQuery("/api/student-progress", query.toString(), parseOptions);
  const records = result.failure ? [] : result.data?.items ?? [];
  const labelFor = (zh: string | null, en: string | null) => businessIdentityName(locale === "en" ? en : zh) || businessIdentityName(locale === "en" ? zh : en);
  const present = (item: ProgressOption) => {
    const title = item.sequence !== null ? `${t(`milestones.type.${scope.optionKind}`)} · ${item.sequence}`
      : labelFor(item.nameZh, item.nameEn) || item.context || t("ux.record.notRecorded");
    const status = item.status ? t(`${scope.optionKind === "APPLICATION" ? "applications" : "milestones"}.status.${item.status}`) : "";
    const detail = [item.context !== title ? item.context : null, labelFor(item.contextZh, item.contextEn), status,
      item.date ? formatDate(item.date, { dateOnly: true }) : null].filter(Boolean).join(" · ");
    return { value: item.id, label: title, detail };
  };
  const selected = records.find(item => item.id === value) ?? (selection?.id === value ? selection : null);
  const select = (id: string) => {
    const record = records.find(item => item.id === id);
    if (record) { setSelection(record); onPick(record); }
  };
  const availablePages = result.data ? Math.ceil(result.data.total / result.data.pageSize) : pageCount;
  const changePage = (next: number) => {
    if (result.loading || next < 1 || next > availablePages) return;
    setPageCount(availablePages);
    setPage(next);
  };
  return <div className="student-progress-picker">
    <SearchableSelect label={label} required={required} value={value}
      valueLabel={selected ? [present(selected).label, present(selected).detail].filter(Boolean).join(" · ") : initialLabel}
      options={records.map(present)} loading={result.loading} onChange={select}
      onSearch={query => { setPage(1); setPageCount(1); setTerm(query.slice(0, 80)); }}
      actions={!required && value ? <button type="button" className="text-button" onClick={() => { setSelection(null); onPick(null); }}>{t("business.clear")}</button> : undefined}
      resultsFooter={(page > 1 || availablePages > 1) ? <>
        <button type="button" className="text-button" aria-label={t("common.previousPage")} aria-disabled={page === 1 || result.loading} onClick={() => changePage(page - 1)}>‹</button>
        <span aria-live="polite">{t("tracking.optionPage", { page })}</span>
        <button type="button" className="text-button" aria-label={t("common.nextPage")} aria-disabled={page >= availablePages || result.loading} onClick={() => changePage(page + 1)}>›</button>
      </> : undefined}/>
    {result.failure && <InlineMessage type="error">{t(result.failure === "restricted" ? "tracking.restricted" : "modules.loadFailed")}{" "}
      <button type="button" className="text-button" onClick={result.retry}>{t("common.retry")}</button>
    </InlineMessage>}
  </div>;
}
