"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { apiFetch, ApiClientError } from "@/lib/api-client";
import { recordFocusHref, studentUpdateInput } from "@/lib/record-workspace-presentation";
import { GRADE_OPTIONS } from "@/lib/structured-inputs";
import type { StudentDetail } from "@/lib/v200-repository";
import { EnrollmentRelation } from "./enrollment-relation";
import { useI18n } from "./i18n-provider";
import { RecordIdentity } from "./record-header";
import { AcademicYearInput, OptionInput } from "./structured-inputs";
import { AccessibleDrawer, InlineMessage } from "./ui";

function isUnavailable(error: unknown) {
  return error instanceof ApiClientError && [403, 404].includes(error.status);
}

async function readStudent(id: string, signal?: AbortSignal) {
  const {item} = await apiFetch<{item: StudentDetail}>(`/api/education?resource=studentDetail&id=${id}`, {signal});
  if (item?.id !== id) throw new Error("RECORD_RESPONSE_INVALID");
  return item;
}

/** Manual placement correction updates the existing Student. */
export function AcademicCorrection() {
  const {t} = useI18n();
  const [student, setStudent] = useState("");
  const [selectorRevision, setSelectorRevision] = useState(0);
  const [preview, setPreview] = useState<StudentDetail | null>(null);
  const [record, setRecord] = useState<StudentDetail | null>(null);
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const activeRead = useRef<AbortController | null>(null);
  useEffect(() => () => activeRead.current?.abort(), []);

  const select = (id: string) => {
    activeRead.current?.abort();
    setStudent(id);
    setPreview(null);
    setRecord(null);
    setNotice("");
    setError("");
    setLoading(Boolean(id));
    if (!id) {
      setSelectorRevision(revision => revision + 1);
      return;
    }
    const controller = new AbortController();
    activeRead.current = controller;
    void readStudent(id, controller.signal).then(item => {
      if (!controller.signal.aborted) setPreview(item);
    }).catch(caught => {
      if (controller.signal.aborted) return;
      if (isUnavailable(caught)) select("");
      setError(t(isUnavailable(caught) ? "education.studentUnavailable" : "education.loadFailed"));
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
  };

  const open = async () => {
    if (!preview || preview.id !== student || pending) return;
    setPending(true);
    setError("");
    try {
      setRecord(await readStudent(preview.id));
    } catch (caught) {
      if (isUnavailable(caught)) select("");
      setError(t(isUnavailable(caught) ? "education.studentUnavailable" : "education.loadFailed"));
    } finally {setPending(false);}
  };

  const save = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!record || record.id !== student || pending) return;
    const input = studentUpdateInput(record, new FormData(event.currentTarget), record.householdId);
    setPending(true);
    setError("");
    try {
      await apiFetch("/api/education", {method: "POST", headers: {"content-type": "application/json"}, body: JSON.stringify(input)});
      setRecord(null);
      setNotice(t("education.studentSaved"));
      try {
        setPreview(await readStudent(record.id));
      } catch (caught) {
        if (isUnavailable(caught)) select("");
        else setPreview(null);
        setNotice(t("audit.savedRefreshFailed"));
      }
    } catch (caught) {
      if (isUnavailable(caught)) select("");
      setError(t(isUnavailable(caught) ? "education.studentUnavailable"
        : caught instanceof ApiClientError && caught.status === 409 ? "crm.conflict" : "education.saveFailed"));
    } finally {setPending(false);}
  };

  return <section className="surface academic-correction">
    <div className="surface-heading"><h2>{t("repair.correctStudent")}</h2><p className="field-help">{t("progression.automationHelp")}</p></div>
    <div className="academic-correction-controls">
      <EnrollmentRelation key={selectorRevision} type="STUDENT" disabled={pending} label={t("education.academicStudent")} value={student} clearAction="external" onChange={select}
        actions={<div className="academic-correction-actions">
          <button type="button" className="secondary-button" disabled={!preview || pending} onClick={() => void open()}>{t("common.edit")}</button>
          <button type="button" className="secondary-button" disabled={!student || pending} onClick={() => select("")}>{t("education.clearStudent")}</button>
        </div>}/>
    </div>
    <p className="field-help">{t("workspace.selectStudentHelp")}</p>
    {loading && <p role="status">{t("common.loading")}</p>}
    {preview && <div className="workspace-placement-preview">
      <Link href={recordFocusHref("/students", preview.id)} prefetch={false}><RecordIdentity nameZh={preview.nameZh || preview.nameEn || preview.studentNumber} nameEn={preview.nameEn || preview.nameZh || preview.studentNumber}/></Link>
      <dl className="workspace-info-grid"><div><dt>{t("education.grade")}</dt><dd>{preview.grade}</dd></div><div><dt>{t("education.academicYear")}</dt><dd>{preview.academicYear}</dd></div></dl>
    </div>}
    {notice && <InlineMessage type="success">{notice}</InlineMessage>}
    {error && !record && <InlineMessage type="error">{error}{student && !preview && <button type="button" className="text-button" onClick={() => select(student)}>{t("common.retry")}</button>}</InlineMessage>}
    {record && <AccessibleDrawer guardChanges pending={pending} title={t("repair.correctStudent")} onClose={() => setRecord(null)}>
      <form onSubmit={save}>
        <p><RecordIdentity nameZh={record.nameZh} nameEn={record.nameEn}/> · {record.grade} · {record.academicYear}</p>
        <div className="form-grid two-column">
          <label className="field"><span>{t("education.grade")}</span><OptionInput name="grade" options={GRADE_OPTIONS} required defaultValue={record.grade}/></label>
          <label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput name="academicYear" required defaultValue={record.academicYear}/></label>
        </div>
        {error && <InlineMessage type="error">{error}</InlineMessage>}
        <div className="drawer-actions"><button type="button" className="secondary-button" disabled={pending} onClick={() => setRecord(null)}>{t("common.cancel")}</button><button className="primary-button" disabled={pending}>{t("common.save")}</button></div>
      </form>
    </AccessibleDrawer>}
  </section>;
}
