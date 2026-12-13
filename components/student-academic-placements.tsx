"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { academicPlacementStatuses, placementNeedsEndDate } from "@/lib/academic-placement-contract";
import { useReceiptMutation } from "@/hooks/use-receipt-mutation";
import { CURRICULUM_OPTIONS, GRADE_OPTIONS } from "@/lib/structured-inputs";
import { businessIdentityName } from "@/lib/ux-presentation";
import type { StudentDetail } from "@/lib/v200-repository";
import { EnrollmentRelation } from "./enrollment-relation";
import { useI18n } from "./i18n-provider";
import { RecordDeleteAction } from "./record-delete-action";
import { SectionHeader } from "./responsive-detail-layout";
import { AcademicYearInput, DateInput, OptionInput } from "./structured-inputs";
import { AccessibleDrawer, InlineMessage, StatusBadge } from "./ui";
import { useUserPreferences } from "./user-preferences-context";

type Placement = StudentDetail["academicRecords"][number];

export function StudentAcademicPlacements({ student, editable, onChanged, focusId }: {
  focusId?:string|null;
  student: StudentDetail; editable: boolean; onChanged: () => Promise<boolean>;
}) {
  const { locale, t } = useI18n();
  const { formatDate } = useUserPreferences();
  const [editor, setEditor] = useState<Placement | "create" | null>(null);
  const [notice, setNotice] = useState("");
  useEffect(()=>{if(focusId&&student.academicRecords.some(row=>row.id===focusId)){
    document.getElementById("academic-"+focusId)?.focus();
  }},[focusId,student.academicRecords]);
  const schoolLabel = (record: Placement) => businessIdentityName(locale === "zh-CN" ? record.schoolZh : record.schoolEn)
    || businessIdentityName(locale === "zh-CN" ? record.schoolEn : record.schoolZh);
  const placementStatus = (status: string) => t(`education.academic.${status.toLowerCase()}`);
  const open = (record: Placement | "create") => { setNotice(""); setEditor(record); };
  const saved = async () => {
    setEditor(null);
    setNotice(await onChanged() ? "education.academicPlacementSaved" : "audit.savedRefreshFailed");
  };
  const records = [...student.academicRecords].sort((left, right) => right.validFrom.localeCompare(left.validFrom) || left.id.localeCompare(right.id));
  return <section className="detail-section" aria-label={t("education.academicTimeline")}>
    <SectionHeader title={t("education.academicTimeline")} action={editable && <button className="secondary-button" type="button" onClick={() => open("create")}>{t("education.addAcademic")}</button>}/>
    {notice && <InlineMessage type={notice === "audit.savedRefreshFailed" ? "warning" : "success"}>{t(notice)}</InlineMessage>}
    <div className="detail-record-list">
      {records.map(record => <article key={record.id} tabIndex={-1} className={record.id===focusId?"journey-focus":undefined} id={`academic-${record.id}`}>
        <div>
          <b>{schoolLabel(record) || t("student360.schoolUnrecorded")}</b>
          <small>{[record.academicYear, record.grade, record.curriculum].filter(Boolean).join(" · ")}</small>
          <small>{formatDate(record.validFrom, { dateOnly: true })}{record.validTo ? ` – ${formatDate(record.validTo, { dateOnly: true })}` : ""}</small>
        </div>
        <div className="page-actions">
          <StatusBadge tone={record.status === "CURRENT" ? "green" : "blue"}>{placementStatus(record.status)}</StatusBadge>
          {editable && <><button className="text-button" type="button" onClick={() => open(record)}>{t("common.edit")}</button>
            <RecordDeleteAction kind="ACADEMIC_RECORD" id={record.id} onDeleted={async () => { await onChanged(); }}/></>}
        </div>
      </article>)}
    </div>
    {!records.length && <p className="detail-empty">{t("education.noAcademicRecords")}</p>}
    {editor && <PlacementEditor student={student} placement={editor === "create" ? null : editor}
      schoolLabel={editor === "create" ? undefined : schoolLabel(editor)} onClose={() => setEditor(null)} onSaved={saved}/>}
  </section>;
}

function PlacementEditor({ student, placement, schoolLabel, onClose, onSaved }: {
  student: StudentDetail; placement: Placement | null; schoolLabel?: string; onClose: () => void; onSaved: () => Promise<void>;
}) {
  const { t } = useI18n();
  const [id] = useState(() => placement?.id ?? crypto.randomUUID());
  const [school, setSchool] = useState(placement?.schoolId ?? "");
  const [schoolChanged, setSchoolChanged] = useState(false);
  const [status, setStatus] = useState(placement?.status ?? "CURRENT");
  const mutation = useReceiptMutation("/api/education");
  const submitted = useRef<Record<string, unknown> | null>(null);
  const endRequired = placementNeedsEndDate(status);
  const endLabel = t(endRequired ? "education.placementEndDate" : "education.validTo");
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (mutation.uncertain && submitted.current) {
      if (await mutation.send(submitted.current)) await onSaved();
      return;
    }
    const form = new FormData(event.currentTarget);
    submitted.current = {
      operation: "saveAcademicPlacement", id, expectedRevision: placement?.revision ?? null, studentId: student.id,
      ...(schoolChanged ? { schoolId: school || null } : {}),
      curriculum: form.get("curriculum"), grade: form.get("grade"), academicYear: form.get("academicYear"),
      validFrom: form.get("validFrom"), validTo: form.get("validTo") || null, status,
      changeReference: placement ? form.get("changeReference") : null,
    };
    if (await mutation.send(submitted.current)) await onSaved();
  };
  return <AccessibleDrawer title={t(placement ? "education.editAcademicPlacement" : "education.addAcademic")}
    guardChanges dirty={schoolChanged || mutation.uncertain} pending={mutation.pending || mutation.uncertain} onClose={onClose}>
    <form onSubmit={save}>
      <fieldset className="follow-up-fields" disabled={mutation.pending || mutation.uncertain}>
        <EnrollmentRelation type="ORGANIZATION" label={t("education.schoolOptional")} value={school} initialLabel={schoolLabel}
          onChange={next => { setSchool(next); setSchoolChanged(true); }}/>
        <div className="form-grid two-column">
          <label className="field"><span>{t("education.curriculum")}</span><OptionInput name="curriculum" options={CURRICULUM_OPTIONS} defaultValue={placement?.curriculum} required/></label>
          <label className="field"><span>{t("education.grade")}</span><OptionInput name="grade" options={GRADE_OPTIONS} defaultValue={placement?.grade ?? student.grade} required/></label>
          <label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput name="academicYear" defaultValue={placement?.academicYear ?? student.academicYear} required/></label>
          <label className="field"><span>{t("common.status")}</span><select name="status" value={status} onChange={event => setStatus(event.target.value)}>
            {academicPlacementStatuses.map(value => <option key={value} value={value}>{t(`education.academic.${value.toLowerCase()}`)}</option>)}
          </select></label>
          <label className="field"><span>{t("education.validFrom")}</span><DateInput name="validFrom" aria-label={t("education.validFrom")} defaultValue={placement?.validFrom} required/></label>
          <label className="field"><span>{endLabel}</span><DateInput name="validTo" aria-label={endLabel} defaultValue={placement?.validTo} required={endRequired}/></label>
        </div>
        {status === "ON_LEAVE" && <p className="field-help">{t("education.placementResumeHelp")}</p>}
        {placement && <label className="field"><span>{t("education.placementChangeReference")}</span><input name="changeReference" required minLength={5} maxLength={300}/></label>}
      </fieldset>
      {mutation.error && <InlineMessage type="error">{mutation.error}</InlineMessage>}
      <div className="drawer-actions">
        <button className="secondary-button" type="button" disabled={mutation.pending || mutation.uncertain} data-drawer-dismiss>{t("common.cancel")}</button>
        <button className="primary-button" disabled={mutation.pending}>{t(mutation.pending ? "common.saving" : mutation.uncertain ? "enrollments.retry" : "common.save")}</button>
      </div>
    </form>
  </AccessibleDrawer>;
}
