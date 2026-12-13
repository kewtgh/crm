"use client";
import {ReportEntry} from "./report-entry";
import {StudentAssist} from "./ai-assist";

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { useScopeQuery } from "@/hooks/use-scope-query";
import { studentFollowupsSchema, studentTimelineSchema, type StudentFollowups, type StudentTimeline } from "@/lib/student-lifecycle-contract";
import {studentActionHref} from "@/lib/student-actions";
import { businessIdentityName } from "@/lib/ux-presentation";
import type { StudentDetail } from "@/lib/v200-repository";
import { useI18n } from "./i18n-provider";
import { SectionHeader } from "./responsive-detail-layout";
import { AcademicHighlights } from "./academic-development";
import { StudentEnrollmentsSection } from "./student-enrollments-section";
import { InlineMessage, Pagination } from "./ui";
import { UiIcon } from "./ui-icon";
import { useUserPreferences } from "./user-preferences-context";

const timelineResponse = (value: unknown) => studentTimelineSchema.parse(value);
const followupsResponse = (value: unknown) => studentFollowupsSchema.parse(value);

function lifecycleHref(student: string, id: string, kind: StudentTimeline["items"][number]["event_kind"]) {
  if (kind === "PLACEMENT" || kind === "PLACEMENT_ENDED") return `/students?focus=${student}&view=academic#academic-${id}`;
  if (kind.startsWith("ENROLLMENT")) return `/enrollments?focus=${id}`;
  if (kind.startsWith("APPLICATION")) return `/applications?focus=${id}`;
  if (kind.startsWith("SUPPORT")) return `/student-success?focus=${id}`;
  return `/students?focus=${student}&view=tracking&trackingId=${id}`;
}

function LifecycleRows({ query, onPage, empty, children }: {
  query: { data: StudentTimeline | StudentFollowups | null; loading: boolean; failure?: string; retry: () => void };
  onPage: (page: number) => void; empty: string; children: ReactNode;
}) {
  const { t } = useI18n();
  if (query.loading) return <p role="status">{t("common.loading")}</p>;
  if (query.failure) return <InlineMessage type="error">{t(query.failure === "restricted" ? "workspace.restricted" : "modules.loadFailed")}{" "}
    <button type="button" className="text-button" onClick={query.retry}>{t("common.retry")}</button>
  </InlineMessage>;
  if (!query.data) return null;
  const { page, pageSize, total } = query.data;
  return <>{query.data.items.length ? <ol className="student-lifecycle-list">{children}</ol> : <p className="detail-empty">{empty}</p>}
    {total > pageSize && <Pagination page={page} pageSize={pageSize} total={total} totalPages={Math.ceil(total / pageSize)} onPage={onPage}/>}
  </>;
}

export function StudentLifecycleOverview({ student }: { student: StudentDetail }) {
  const { locale, t, enumLabel } = useI18n();
  const { formatDate } = useUserPreferences();
  const [workPage, setWorkPage] = useState(1);
  const [timelinePage, setTimelinePage] = useState(1);
  const work = useScopeQuery("/api/education", new URLSearchParams({ resource: "studentFollowups", id: student.id, page: String(workPage) }).toString(), followupsResponse);
  const timeline = useScopeQuery("/api/education", new URLSearchParams({ resource: "studentTimeline", id: student.id, page: String(timelinePage) }).toString(), timelineResponse);
  const academicHref = `/students?focus=${student.id}&view=academic`;
  const trackingHref = `/students?focus=${student.id}&view=tracking`;
  const placements = student.academicRecords.filter(record => record.status === "CURRENT");
  const name = (zh?: string | null, en?: string | null) => businessIdentityName(locale === "zh-CN" ? zh : en) || businessIdentityName(locale === "zh-CN" ? en : zh);
  const factStatus = (row: StudentTimeline["items"][number]) => {
    if (!row.fact_status) return null;
    if (row.event_kind === "PLACEMENT" || row.event_kind === "PLACEMENT_ENDED") return t(`education.academic.${row.fact_status.toLowerCase()}`);
    if (row.event_kind === "APPLICATION_DECIDED") return enumLabel(`applications.decision.${row.fact_status}`).label;
    if (row.event_kind === "SUPPORT_OUTCOME") return t(`successOutcome.result.${row.fact_status}`);
    return t(`tracking.status.${row.fact_status}`);
  };
  const date = (day: string) => <time dateTime={day}>{formatDate(day, { dateOnly: true })}</time>;
  return <>
    <ReportEntry student={student.id}/>
    <StudentAssist studentId={student.id} routes={["student.summary","student.pathway.plan"]}/>
    <section className="detail-section" aria-label={t("workspace.currentPlacement")}>
      <SectionHeader title={t("workspace.currentPlacement")} icon={<UiIcon name="student"/>}
        action={<Link className="text-button" href={academicHref}>{t("ux.record.academic")}</Link>}/>
      {placements.length ? <div className="detail-record-list">
        {placements.map(placement => <article key={placement.id}>
          <div><b>{name(placement.schoolZh, placement.schoolEn) || t("student360.schoolUnrecorded")}</b>
            <small>{[placement.curriculum, placement.grade, placement.academicYear].filter(Boolean).join(" · ")}</small></div>
        </article>)}
      </div> : <p className="detail-empty">{t("student360.noPlacement")}</p>}
    </section>
    <section className="detail-section" aria-label={t("student360.followups")}>
      <SectionHeader title={t("student360.followups")} icon={<UiIcon name="calendar"/>}
        action={<div className="detail-actions"><Link className="text-button" href={"/action-center?view=students&student="+student.id}>{t("actions.title")}</Link><Link className="text-button" href={trackingHref}>{t("tracking.title")}</Link></div>}/>
      <LifecycleRows query={work} onPage={setWorkPage} empty={t("student360.noFollowups")}>
        {work.data?.items.map(row => <li key={row.action_id}>
          <span className="student-lifecycle-date">{row.due_on ? date(row.due_on) : t("student360.noDueDate")}</span>
          <div><Link href={studentActionHref(row)}>{t(`actions.kind.${row.work_kind}`)}</Link>
            <small>{[name(row.name_zh, row.name_en), row.owner_missing?t("actions.unassigned"):name(row.owner_name_zh, row.owner_name_en) || t("actions.unnamed"),row.task_count?t("actions.openCount",{count:row.open_count}):null].filter(Boolean).join(" · ")}</small></div>
        </li>)}
      </LifecycleRows>
    </section>
    <AcademicHighlights compact studentId={student.id}/>
    <StudentEnrollmentsSection compact activeOnly studentId={student.id} studentLabel={name(student.nameZh, student.nameEn)}/>
    <section className="detail-section" aria-label={t("student360.timeline")}>
      <SectionHeader title={t("student360.timeline")} icon={<UiIcon name="activity"/>}/>
      <LifecycleRows query={timeline} onPage={setTimelinePage} empty={t("student360.noEvents")}>
        {timeline.data?.items.map(row => <li key={`${row.event_kind}:${row.source_id}`}>
          <span className="student-lifecycle-date">{date(row.event_on)}</span>
          <div><Link href={lifecycleHref(student.id, row.record_id, row.event_kind)}>{t(`student360.event.${row.event_kind}`)}</Link>
            <small>{[name(row.name_zh, row.name_en), factStatus(row)].filter(Boolean).join(" · ")}</small></div>
        </li>)}
      </LifecycleRows>
    </section>
  </>;
}
