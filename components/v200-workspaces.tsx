"use client";
import { PageHeader } from "./workspace-heading";
import { EmptyState } from "./data-state";

import {HouseholdPersonEditor} from "./household-person-editor";
import {HouseholdCreateEditor} from "./household-create-editor";
import {useReceiptMutation} from "@/hooks/use-receipt-mutation";
import {AutomaticRecordNumber} from "./automatic-record-number";
import {useRemoteSearch} from "@/hooks/use-remote-search";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import {DetailTabs} from "./detail-tabs";
import {CrmRecordEditor} from "./crm-record-editor";
import { CustomerOperationsPanel } from "./customer-operations-panel";
import { MoreActions } from "./more-actions";
import { RecordHeader, RecordIdentity } from "./record-header";
import { UiIcon } from "./ui-icon";
import { ResponsiveDetailLayout, SectionHeader } from "./responsive-detail-layout";
import { StudentFamilySummary, StudentJourney, StudentActivitySummary, type StudentJourneyFacts } from "./student-record-context";
import { StudentProgress } from "./student-progress";
import { EducationBusinessWorkspace } from "./education-business-workspace";
import { HouseholdContext } from "./household-record-context";
import { MarkdownContent } from "./markdown-content";
import { AcademicCorrection } from "./academic-correction";
import { RecordDeleteAction } from "./record-delete-action";
import { FilterBar } from "./filter-bar";
import { studentWorkspaceTabs, studentUpdateInput, recordFocusHref, safeRecordReturn } from "@/lib/record-workspace-presentation";
import { SOURCE_OPTIONS } from "@/lib/structured-inputs";
import { BilingualNameHint } from "@/components/structured-inputs";
import { DateInput, OptionInput, AcademicYearInput, TagsInput, MoneyInput, CurrencySelect } from "@/components/structured-inputs";
import { GRADE_OPTIONS, CURRICULUM_OPTIONS, LANGUAGE_OPTIONS } from "@/lib/structured-inputs";

import { useCallback, useEffect, useMemo, useState } from "react";
import { BrainCircuit, CheckCircle2, GraduationCap, History, Home, Pencil, Plus, RefreshCw, Save, Settings2, Sparkles, Target, Trash2, XCircle } from "lucide-react";
import { useCapability } from "./app-user-context";
import { useI18n } from "./i18n-provider";
import { AccessibleDrawer, ConfirmDialog, InlineMessage, Pagination, SearchableSelect, SearchField, StatusBadge, Toast } from "./ui";
import { ApiClientError, apiFetch } from "@/lib/api-client";
import { businessIdentityName } from "@/lib/ux-presentation";
import { presentApiError } from "@/lib/api-error-presenter";
import type {
  HouseholdRecord,
  HouseholdDetail,
  LeadRecord,
  PageResult,
  ProgressionBatchRecord,
  ProgressionItemRecord,
  ProgressionRuleRecord,
  StudentDetail,
  StudentRecord,
  SuggestionRecord,
} from "@/lib/v200-repository";

const statusTone = (status: string) => status === "ACTIVE" || status === "APPLIED" || status === "ACCEPTED" || status === "FULFILLED" || status === "QUALIFIED"
  ? "green" : status === "REJECTED" || status.includes("FAILED") || status === "DISQUALIFIED" ? "red" : "amber";

function MarkdownField({name,label,defaultValue=""}:{name:string;label:string;defaultValue?:string}){
  const{t}=useI18n();return <label className="field"><span>{label}</span><textarea name={name} rows={4} defaultValue={defaultValue} data-markdown="true"/><small>{t("common.markdownSupported")}</small></label>;
}

export function StudentsWorkspace({ initial, initialDetail = null }: { initial: PageResult<StudentRecord>; initialDetail?: StudentDetail | null }) {
  const [journeyFacts,setJourneyFacts]=useState<StudentJourneyFacts|null>(null);
  const { locale, t, enumLabel } = useI18n();
  const canManage = useCapability("education.manage");
  const [data, setData] = useState(initial);
  const [directoryLoading, setDirectoryLoading] = useState(false);
  const [directoryFiltered, setDirectoryFiltered] = useState(false);
  const latestStudents=useRemoteSearch();
  const [studentStatus,setStudentStatus]=useState("all");
  const [studentGrade,setStudentGrade]=useState(""),[studentYear,setStudentYear]=useState("");
  const recordParams=useSearchParams(),recordFocus=recordParams.get("focus");
  const recordReturn=safeRecordReturn(recordParams.get("returnTo"));
  const [detailTab,setDetailTab]=useState(recordParams.get("view")==="tracking"?"tracking":"profile");
  const [editing,setEditing]=useState(false);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [person, setPerson] = useState("");
  const [household, setHousehold] = useState(initialDetail?.householdId ?? "");
  const [people, setPeople] = useState<Array<{ value: string; label: string; detail?: string }>>([]);
  const [households, setHouseholds] = useState<Array<{ value: string; label: string; detail?: string }>>(initialDetail?.householdId?[{value:initialDetail.householdId,label:locale==="zh-CN"?initialDetail.householdZh:initialDetail.householdEn}]:[]);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [pending, setPending] = useState(false);
  const [detail, setDetail] = useState<StudentDetail | null>(initialDetail);
  const [guardianContact,setGuardianContact]=useState("");
  const [school, setSchool] = useState("");
  const [schools, setSchools] = useState<Array<{ value: string; label: string; detail?: string }>>([]);
  const [confirmation,setConfirmation]=useState<{kind:"archive"}|{kind:"guardian";id:string}|null>(null);
  const returnToDirectory=()=>{const url=new URL(window.location.href);url.searchParams.delete("focus");window.history.pushState({},"",url.pathname+url.search);setDetail(null);setEditing(false);};
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  const load = async (page = data.page, pageSize = data.pageSize, q = query, status = studentStatus, grade = studentGrade, academicYear = studentYear) => {
    setDirectoryLoading(true);
    const result=await latestStudents(signal=>apiFetch<PageResult<StudentRecord>>('/api/education?'+new URLSearchParams({resource:'students',page:String(page),pageSize:String(pageSize),status,q,grade,academicYear}),{signal}));
    if(!result.current)return false;
    setDirectoryLoading(false);
    if('error' in result){setError(presentApiError(result.error,t,'education.loadFailed').message);return false;}
    setData(result.value);setDirectoryFiltered(Boolean(q.trim() || status!=="all" || grade || academicYear));setError('');return true;
  };
  const searchPeople = useCallback(async (q: string) => {
    const result = await apiFetch<{ items: Array<{ value: string; labelZh: string; labelEn: string; type: string }> }>(`/api/search/related?types=CONTACT&q=${encodeURIComponent(q)}`).catch(() => ({ items: [] }));
    setPeople(result.items.filter((item) => item.type === "CONTACT").map((item) => ({ value: item.value.split(":")[1] ?? "", label: locale === "zh-CN" ? item.labelZh : item.labelEn, detail: t("nav.people") })));
  }, [locale, t]);
  const searchHouseholds = useCallback(async (q: string) => {
    const result = await apiFetch<PageResult<HouseholdRecord>>(`/api/education?resource=households&page=1&pageSize=20&q=${encodeURIComponent(q)}`).catch(() => ({ items: [], total: 0, page: 1, pageSize: 20 }));
    setHouseholds(result.items.map((item) => ({ value: item.id, label: locale === "zh-CN" ? item.nameZh : item.nameEn, detail: t("nav.households") })));
  }, [locale, t]);
  const searchSchools = useCallback(async (q: string) => {
    const result = await apiFetch<{ items: Array<{ value: string; labelZh: string; labelEn: string; type: string }> }>(`/api/search/related?types=ORGANIZATION&q=${encodeURIComponent(q)}`).catch(() => ({ items: [] }));
    setSchools(result.items.filter((item) => item.type === "ORGANIZATION").map((item) => ({ value: item.value.split(":")[1] ?? "", label: locale === "zh-CN" ? item.labelZh : item.labelEn, detail: t("nav.schools") })));
  }, [locale, t]);
  const openDetail = useCallback(async (item: StudentRecord, navigate = true) => {
    setPending(true); setError("");
    try {
      const result = await apiFetch<{ item: StudentDetail }>(`/api/education?resource=studentDetail&id=${item.id}`);
      setDetail(result.item); setHousehold(result.item.householdId);
      if(navigate){window.history.pushState({},"",recordFocusHref(window.location.pathname,item.id,window.location.search));}
      if (result.item.householdId) setHouseholds([{ value: result.item.householdId, label: locale === "zh-CN" ? result.item.householdZh : result.item.householdEn }]);
    return true;
    } catch (caught) {
      if(caught instanceof ApiClientError && caught.status===404){
        setDetail(null);setEditing(false);setError(t("education.studentUnavailable"));
      } else setError(presentApiError(caught,t,"education.loadFailed").message);
      return false;
    } finally {setPending(false);}
  },[locale,t]);
  useEffect(()=>{const timer=window.setTimeout(()=>{if(!recordFocus){setDetail(null);setEditing(false);}else if(recordFocus!==detail?.id)void openDetail({id:recordFocus} as StudentRecord,false);},0);return()=>window.clearTimeout(timer);},[recordFocus,detail?.id,openDetail]);
  const studentMutation=useReceiptMutation("/api/education");
  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const form = new FormData(event.currentTarget);
    setPending(true); setError("");
    try {
      const accepted=await studentMutation.send({
        operation: "createStudent",...(person?{personId:person}:{nameZh:form.get("nameZh"),nameEn:form.get("nameEn")}), householdId: household || null,
        studentNumber: (form.get("studentNumber")??""),birthDate:form.get("birthDate")||null, grade: form.get("grade"),currentClass:(form.get("currentClass")??""), academicYear: form.get("academicYear"),
        personalityMarkdown:(form.get("personalityMarkdown")??""),learningExpectationsMarkdown:(form.get("learningExpectationsMarkdown")??""),
        strengthsMarkdown:(form.get("strengthsMarkdown")??""),supportNeedsMarkdown:(form.get("supportNeedsMarkdown")??""),
        interests:String(form.get("interests")??"").split(/[,，]/).map(value=>value.trim()).filter(Boolean),preferredLearningStyle:(form.get("preferredLearningStyle")??"UNSPECIFIED"),
      });
      if(!accepted)return;
      setOpen(false); setPerson(""); setHousehold(""); const refreshed=await load(1); setToast(t(refreshed?"education.studentCreated":"audit.savedRefreshFailed"));
    } catch (caught) { setError(presentApiError(caught, t, "education.saveFailed").message); } finally { setPending(false); setConfirmation(null); }
  };
  const saveStudent = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!detail) return;
    const form = new FormData(event.currentTarget); setPending(true); setError("");
    try {
      await apiFetch("/api/education", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        ...studentUpdateInput(detail,form,household),
      }) });
      setEditing(false);const refreshed=await openDetail(detail,false);setToast(t(refreshed?"education.studentUpdated":"audit.savedRefreshFailed"));
    } catch (caught) { setError(presentApiError(caught, t, "education.saveFailed").message); } finally { setPending(false); }
  };
  const archiveStudent = async () => {
    if (!detail) return; setPending(true); setError("");
    try {
      await apiFetch("/api/education", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        operation: "updateStudent", id: detail.id, expectedUpdatedAt: detail.updatedAt,
        studentNumber:detail.studentNumber,birthDate:detail.birthDate||null,grade: detail.grade,currentClass:detail.currentClass, academicYear: detail.academicYear, householdId: detail.householdId || null, status: "ARCHIVED",personalityMarkdown:detail.personalityMarkdown,learningExpectationsMarkdown:detail.learningExpectationsMarkdown,strengthsMarkdown:detail.strengthsMarkdown,supportNeedsMarkdown:detail.supportNeedsMarkdown,interests:detail.interests,preferredLearningStyle:detail.preferredLearningStyle,
      }) });
      returnToDirectory();const refreshed=await load(1);setToast(t(refreshed?"education.studentArchived":"audit.savedRefreshFailed"));
    } catch (caught) { setError(presentApiError(caught, t, "education.saveFailed").message); } finally { setPending(false); setConfirmation(null); }
  };
  const addAcademic = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!detail) return;
    const formElement = event.currentTarget; const form = new FormData(formElement); setPending(true); setError("");
    try {
      await apiFetch("/api/education", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        operation: "addAcademic", studentId: detail.id, schoolId: school || null,
        curriculum: form.get("curriculum"), grade: form.get("grade"), academicYear: form.get("academicYear"),
        validFrom: form.get("validFrom"), validTo: form.get("validTo") || null, status: form.get("status"),
      }) });
      formElement.reset(); setSchool(""); const refreshed=await openDetail(detail,false);setToast(t(refreshed?"education.academicAdded":"audit.savedRefreshFailed"));
    } catch (caught) { setError(presentApiError(caught, t, "education.saveFailed").message); } finally { setPending(false); }
  };
  const saveGuardian = async (event:React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();if(!detail||!guardianContact){setError(t("education.guardianRequired"));return;}
    const form=new FormData(event.currentTarget);setPending(true);setError("");
    try{
      await apiFetch("/api/education",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({
        operation:"saveStudentGuardian",studentId:detail.id,contactId:guardianContact,
        relationship:form.get("relationship"),primary:form.get("primary")==="on",
        emergency:form.get("emergency")==="on",legalAuthority:form.get("legalAuthority")==="on",
      })});
      setGuardianContact("");const refreshed=await openDetail(detail,false);setToast(t(refreshed?"education.guardianSaved":"audit.savedRefreshFailed"));
    }catch(caught){setError(presentApiError(caught,t,"education.saveFailed").message);}finally{setPending(false);}
  };
  const removeGuardian=async(id:string)=>{
    if(!detail)return;
    setPending(true);setError("");
    try{
      await apiFetch("/api/education",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operation:"removeStudentGuardian",id})});
      const refreshed=await openDetail(detail,false);setToast(t(refreshed?"education.guardianRemoved":"audit.savedRefreshFailed"));
    }catch(caught){setError(presentApiError(caught,t,"education.saveFailed").message);}finally{setPending(false);setConfirmation(null);}
  };
  return <div className="page-stack v200-workspace">
    {!detail&&<><PageHeader title={t("ux.nav.students")} description={t("education.studentsHelp")} actions={<>
      <Link className="secondary-button" href="/students?view=tracking">{t("tracking.title")}</Link>
      {canManage&&<button className="primary-button" onClick={()=>setOpen(true)}><Plus size={17}/>{t("education.newStudent")}</button>}
    </>}/>
    {/* Directory controls retain their owning query implementation. */}

    {error && <InlineMessage type="error">{error}</InlineMessage>}
    <section className="surface" aria-busy={directoryLoading}><FilterBar search={query} onSearchChange={setQuery} onSearch={()=>void load(1)} placeholder={t("repair.studentSearch")} applied={{grade:studentGrade}} defaults={{grade:""}} onApply={next=>{setStudentGrade(next.grade);void load(1,data.pageSize,query,studentStatus,next.grade);}} advancedCount={Number(Boolean(studentGrade))} activeCount={Number(Boolean(query))+Number(studentStatus!=="all")+Number(Boolean(studentGrade))+Number(Boolean(studentYear))} onReset={()=>{setQuery("");setStudentStatus("all");setStudentGrade("");setStudentYear("");void load(1,data.pageSize,"","all","","");}} primaryFilters={<><label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput value={studentYear} onChange={e=>{setStudentYear(e.target.value);void load(1,data.pageSize,query,studentStatus,studentGrade,e.target.value);}}/></label><label className="field"><span>{t("common.status")}</span><select value={studentStatus} onChange={e=>{setStudentStatus(e.target.value);void load(1,data.pageSize,query,e.target.value);}}><option value="all">{t("common.all")}</option>{["ACTIVE","ON_LEAVE","ALUMNI","WITHDRAWN"].map(value=><option key={value} value={value}>{enumLabel(`education.status.${value.toLowerCase()}`).label}</option>)}</select></label></>} renderAdvanced={(draft,onChange)=><label className="field"><span>{t("education.grade")}</span><OptionInput value={draft.grade} onChange={e=>onChange({grade:e.target.value})} options={GRADE_OPTIONS}/></label>}/>
      <div className="v200-list">{data.items.map((item) => <article key={item.id}><span className="product-icon"><GraduationCap size={18}/></span><div><RecordIdentity nameZh={item.nameZh} nameEn={item.nameEn}/>{item.familyMembers?.map(member=><small key={member.contactId}>{t(`${["FATHER","MOTHER","RELATIVE"].includes(member.relationship)?"education.guardian":"education.memberRole"}.${member.relationship.toLowerCase()}`)} · {locale==="en"?member.nameEn:member.nameZh}</small>)}<small>{item.studentNumber || t("common.noData")} · {item.grade} · {item.academicYear}{item.householdZh ? ` · ${locale === "zh-CN" ? item.householdZh : item.householdEn}` : ""}</small></div><StatusBadge tone={statusTone(item.status)}>{t(`education.status.${item.status.toLowerCase()}`)}</StatusBadge><button className="secondary-button" disabled={pending} onClick={() => void openDetail(item)}>{t("common.details")}</button></article>)}</div>
      {!data.items.length && (directoryLoading ? <EmptyState messageKey="common.loading"/> : !error && <EmptyState
        messageKey={directoryFiltered ? "education.studentsNoMatches" : "education.studentsEmpty"} icon="student"
        description={!directoryFiltered && canManage ? t("education.studentsEmptyHelp") : undefined}/>)}
      <Pagination page={data.page} totalPages={pages} total={data.total} pageSize={data.pageSize} onPage={(page) => void load(page)} onPageSize={(pageSize) => void load(1, pageSize)}/>
    </section>
    </>}
    {open && <AccessibleDrawer guardChanges pending={pending||studentMutation.pending||studentMutation.uncertain} title={t("education.newStudent")} onClose={() => setOpen(false)}><form onSubmit={create}><fieldset className="follow-up-fields" disabled={pending||studentMutation.pending||studentMutation.uncertain}>
      {!person&&<div className="form-grid two-column"><label className="field"><span>{t("education.nameZh")}</span><input name="nameZh" maxLength={120}/></label><label className="field"><span>{t("education.nameEn")}</span><input name="nameEn" maxLength={160}/></label><BilingualNameHint/></div>}<details><summary>{locale==="en"?"Link an existing person (optional)":"关联已有人员（可选）"}</summary><SearchableSelect label={t("education.person")} value={person} options={people} onChange={setPerson} onSearch={searchPeople}/></details><SearchableSelect label={t("education.householdOptional")} value={household} options={households} onChange={setHousehold} onSearch={searchHouseholds}/>
      <div className="form-grid two-column"><label className="field"><span>{t("education.grade")}</span><OptionInput name="grade" required maxLength={40} options={GRADE_OPTIONS}/></label><label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput name="academicYear" placeholder="2026-2027" required/></label></div><details className="ux-enrichment"><summary>{t("ux.record.enrich")}</summary><div className="form-grid two-column"><label className="field"><span>{t("education.studentNumber")}</span><AutomaticRecordNumber name="studentNumber"/></label><label className="field"><span>{t("education.birthDate")}</span><DateInput name="birthDate" type="date"/></label></div>
      <div className="form-grid two-column"><label className="field"><span>{t("education.currentClass")}</span><input name="currentClass" maxLength={80}/></label></div>
      <div className="form-grid two-column"><label className="field"><span>{t("education.learningStyle")}</span><select name="preferredLearningStyle" defaultValue="UNSPECIFIED" required>{["UNSPECIFIED","VISUAL","AUDITORY","READ_WRITE","KINESTHETIC","MIXED"].map(value=><option value={value} key={value}>{t(`education.learningStyle.${value.toLowerCase()}`)}</option>)}</select></label></div>
      <label className="field"><span>{t("education.interests")}</span><TagsInput name="interests" placeholder={t("education.interestsHelp")}/></label>
      <MarkdownField name="personalityMarkdown" label={t("education.personality")}/><MarkdownField name="learningExpectationsMarkdown" label={t("education.learningExpectations")}/><MarkdownField name="strengthsMarkdown" label={t("education.strengths")}/><MarkdownField name="supportNeedsMarkdown" label={t("education.supportNeeds")}/>
</details>
      </fieldset>{studentMutation.error&&<InlineMessage type="error">{studentMutation.error}</InlineMessage>}{error && <InlineMessage type="error">{error}</InlineMessage>}<div className="drawer-actions"><button className="secondary-button" type="button" disabled={pending||studentMutation.uncertain} data-drawer-dismiss onClick={() => setOpen(false)}>{t("common.cancel")}</button><button className="primary-button" disabled={pending}>{pending ? t("common.saving") : t(studentMutation.uncertain?"enrollments.retry":"common.create")}</button></div>
    </form></AccessibleDrawer>}
    {detail&&<section className="ux-record-workspace" data-testid="student-workspace"><RecordHeader nameZh={detail.nameZh} nameEn={detail.nameEn} avatar={<GraduationCap size={28}/>} breadcrumb={<><button className="text-button" onClick={returnToDirectory}>{t("ux.record.backStudents")}</button><span>›</span><span>{t("workspace.studentOverview")}</span>{recordReturn&&<Link href={recordReturn}>{t("ux.record.openFamily")}</Link>}</>}
      context={<><span className="ux-icon-label"><UiIcon name="student" size={16}/>{t("education.grade")}: {detail.grade}</span><span className="ux-icon-label"><UiIcon name="calendar" size={16}/>{t("education.academicYear")}: {detail.academicYear}</span></>} status={<StatusBadge tone={statusTone(detail.status)}>{enumLabel(`education.status.${detail.status.toLowerCase()}`).label}</StatusBadge>}
      primaryAction={<button className="primary-button" onClick={()=>setDetailTab("journey")}>{t("workspace.studentJourney")}</button>}
      secondaryActions={canManage&&<button className="secondary-button" onClick={()=>setEditing(true)}>{t("crm.edit")}</button>}
      moreActions={<MoreActions label={t("ui.moreActionsFor",{name:detail.nameZh||detail.nameEn})}>{canManage&&<button role="menuitem" className="ux-mobile-actions" onClick={()=>setEditing(true)}><Pencil size={16}/>{t("crm.edit")}</button>}<Link role="menuitem" href={`/education-business?subject=STUDENT&subjectId=${detail.id}`}><Settings2 size={16}/>{t("ux.record.moreOperations")}</Link>{canManage&&<RecordDeleteAction menuItem kind="STUDENT" id={detail.id} label={detail.nameZh||detail.nameEn} onDeleted={returnToDirectory}/>}</MoreActions>}/>
      {error&&<InlineMessage type="error">{error}<button className="text-button" onClick={()=>void openDetail(detail,false)}>{t("common.retry")}</button></InlineMessage>}
      <DetailTabs items={studentWorkspaceTabs} active={detailTab} onChange={setDetailTab} disabled={pending} label={t("education.students")}>
        <ResponsiveDetailLayout context={detailTab==="profile"?<div className="workspace-rail"><StudentFamilySummary student={detail}/><section className="detail-section"><SectionHeader icon={<UiIcon name="metric"/>} title={t("workspace.keyFacts")} help={t("workspace.visibleRecords")}/><dl className="workspace-facts">{([["enrollments.title","enrollments","program"],["ux.nav.applications","applications","application"],["workspace.supportCases","support","support"]] as const).map(([label,key,icon])=><div key={key}><dt className="ux-icon-label"><UiIcon name={icon} size={16}/>{t(label)}</dt><dd>{journeyFacts?.studentId===detail.id?typeof journeyFacts[key]==="number"?journeyFacts[key]:t(`workspace.${journeyFacts[key]}`):t("workspace.loading")}</dd></div>)}</dl></section><section className="detail-section" data-surface-tone="context"><SectionHeader title={t("workspace.attention")}/><MarkdownContent value={detail.supportNeedsMarkdown} empty={t("ux.record.notRecorded")}/></section><section className="detail-section"><SectionHeader title={t("workspace.quickActions")}/><div className="workspace-quick-links"><button className="text-button" onClick={()=>setDetailTab("family")}>{t("workspace.familyContacts")} →</button><button className="text-button" onClick={()=>setDetailTab("support")}>{t("success.title")} →</button><button className="text-button" onClick={()=>setDetailTab("academic")}>{t("ux.record.academic")} →</button></div></section></div>:undefined}>
        <div data-testid="student-current-panel">
        {detailTab==="profile"&&<div className="workspace-main-stack"><StudentJourney student={detail} mode="overview" onFacts={setJourneyFacts}/><StudentActivitySummary student={detail}/><details className="workspace-secondary-disclosure"><summary>{t("workspace.profileDetails")}</summary><section className="detail-section"><SectionHeader title={t("ux.record.profile")}/><dl className="customer-profile">{[["education.studentNumber",detail.studentNumber],["education.birthDate",detail.birthDate],["education.currentClass",detail.currentClass],["education.interests",detail.interests.join(" · ")]].map(([label,value])=><div key={label}><dt>{t(label)}</dt><dd>{value||t("ux.record.notRecorded")}</dd></div>)}</dl>{[["education.personality",detail.personalityMarkdown],["education.learningExpectations",detail.learningExpectationsMarkdown],["education.strengths",detail.strengthsMarkdown],["education.supportNeeds",detail.supportNeedsMarkdown]].map(([label,value])=><section key={label}><h3>{t(label)}</h3><MarkdownContent value={value} empty={t("ux.record.notRecorded")}/></section>)}</section></details></div>}
        {detailTab==="family"&&<div className="page-stack"><StudentFamilySummary student={detail}/><section className="settings-subform"><h3>{t("education.guardians")}</h3><div className="v200-list">{detail.guardians.map((item) => <article key={item.id}><div><Link href={`/people/${item.contactId}`}>{locale === "zh-CN" ? item.nameZh : item.nameEn}</Link><CrmRecordEditor resource="people" id={item.contactId}/><small>{t(`education.guardian.${item.relationship.toLowerCase()}`)}{item.primary ? ` · ${t("education.primaryGuardian")}` : ""}{item.emergency?` · ${t("education.emergencyContact")}`:""}{item.legalAuthority?` · ${t("education.legalAuthority")}`:""}</small></div>{canManage&&<button className="icon-button danger" type="button" disabled={pending} aria-label={t("education.removeGuardian")} onClick={()=>setConfirmation({kind:"guardian",id:item.id})}><Trash2 size={16}/></button>}</article>)}</div>{!detail.guardians.length && <p className="select-empty">{t("education.noGuardians")}</p>}{canManage&&<form onSubmit={saveGuardian} className="relationship-form"><SearchableSelect label={t("education.guardianContact")} required value={guardianContact} options={people} onChange={setGuardianContact} onSearch={searchPeople}/><label className="field"><span>{t("education.guardianRelationship")}</span><select name="relationship" required>{["MOTHER","FATHER","GUARDIAN","RELATIVE","OTHER"].map(value=><option key={value} value={value}>{t(`education.guardian.${value.toLowerCase()}`)}</option>)}</select></label><div className="relationship-checks"><label className="checkbox-row"><input name="primary" type="checkbox"/><span>{t("education.primaryGuardian")}</span></label><label className="checkbox-row"><input name="emergency" type="checkbox"/><span>{t("education.emergencyContact")}</span></label><label className="checkbox-row"><input name="legalAuthority" type="checkbox"/><span>{t("education.legalAuthority")}</span></label></div><button className="secondary-button" disabled={pending||!guardianContact}><Plus size={16}/>{t("education.saveGuardian")}</button></form>}</section>
      </div>}
        {detailTab==="journey"&&<StudentJourney student={detail}/>}
        {detailTab==="tracking"&&<StudentProgress key={detail.id} student={detail} recordId={recordParams.get("trackingId")??undefined} reviewEnrollmentId={recordParams.get("reviewEnrollment")??undefined}/>}
        {detailTab==="support"&&<StudentJourney student={detail} mode="support"/>}
        {detailTab==="activity"&&<CustomerOperationsPanel subject="CONTACT" id={detail.personId} contentTab="followUp"/>}
        {detailTab==="academic"&&<section className="settings-subform"><h3>{t("education.academicTimeline")}</h3><div className="v200-list">{detail.academicRecords.map((item) => <article key={item.id}><div><b>{item.academicYear} · {item.grade}</b><small>{item.curriculum}{item.schoolZh ? ` · ${locale === "zh-CN" ? item.schoolZh : item.schoolEn}` : ""} · {item.validFrom}{item.validTo ? ` → ${item.validTo}` : ""}</small></div><StatusBadge tone={item.status === "CURRENT" ? "green" : "amber"}>{t(`education.academic.${item.status.toLowerCase()}`)}</StatusBadge>{canManage&&<RecordDeleteAction kind="ACADEMIC_RECORD" id={item.id} onDeleted={async()=>{await openDetail(detail);}}/>}</article>)}</div>{!detail.academicRecords.length && <p className="select-empty">{t("education.noAcademicRecords")}</p>}{canManage && <form onSubmit={addAcademic}><SearchableSelect label={t("education.schoolOptional")} value={school} options={schools} onChange={setSchool} onSearch={searchSchools}/><div className="form-grid two-column"><label className="field"><span>{t("education.curriculum")}</span><OptionInput name="curriculum" required options={CURRICULUM_OPTIONS}/></label><label className="field"><span>{t("education.grade")}</span><OptionInput name="grade" required options={GRADE_OPTIONS}/></label></div><div className="form-grid two-column"><label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput name="academicYear" required/></label><label className="field"><span>{t("common.status")}</span><select name="status" required><option value="CURRENT">{t("education.academic.current")}</option><option value="COMPLETED">{t("education.academic.completed")}</option><option value="PLANNED">{t("education.academic.planned")}</option></select></label></div><div className="form-grid two-column"><label className="field"><span>{t("education.validFrom")}</span><DateInput name="validFrom" type="date" required/></label><label className="field"><span>{t("education.validTo")}</span><DateInput name="validTo" type="date"/></label></div><button className="secondary-button" disabled={pending}>{t("education.addAcademic")}</button></form>}</section>}
        </div></ResponsiveDetailLayout>
      </DetailTabs>
      {editing&&<AccessibleDrawer guardChanges pending={pending} title={t("crm.edit")} onClose={()=>setEditing(false)}><form onSubmit={saveStudent}>
        <div className="form-grid two-column"><label className="field"><span>{t("education.studentNumber")}</span><input name="studentNumber" defaultValue={detail.studentNumber}/></label><label className="field"><span>{t("education.birthDate")}</span><DateInput name="birthDate" type="date" defaultValue={detail.birthDate}/></label></div>
        <div className="form-grid two-column"><label className="field"><span>{t("education.grade")}</span><OptionInput name="grade" defaultValue={detail.grade} required options={GRADE_OPTIONS}/></label><label className="field"><span>{t("education.currentClass")}</span><input name="currentClass" defaultValue={detail.currentClass}/></label></div>
        <div className="form-grid two-column"><label className="field"><span>{t("education.academicYear")}</span><AcademicYearInput name="academicYear" defaultValue={detail.academicYear} required/></label><label className="field"><span>{t("education.learningStyle")}</span><select name="preferredLearningStyle" defaultValue={detail.preferredLearningStyle} required>{["UNSPECIFIED","VISUAL","AUDITORY","READ_WRITE","KINESTHETIC","MIXED"].map(value=><option value={value} key={value}>{t(`education.learningStyle.${value.toLowerCase()}`)}</option>)}</select></label></div>
        <SearchableSelect label={t("education.householdOptional")} value={household} options={households} onChange={setHousehold} onSearch={searchHouseholds}/><label className="field"><span>{t("education.interests")}</span><TagsInput name="interests" defaultValue={detail.interests.join(", ")}/></label>
        <MarkdownField name="personalityMarkdown" label={t("education.personality")} defaultValue={detail.personalityMarkdown}/><MarkdownField name="learningExpectationsMarkdown" label={t("education.learningExpectations")} defaultValue={detail.learningExpectationsMarkdown}/><MarkdownField name="strengthsMarkdown" label={t("education.strengths")} defaultValue={detail.strengthsMarkdown}/><MarkdownField name="supportNeedsMarkdown" label={t("education.supportNeeds")} defaultValue={detail.supportNeedsMarkdown}/>
        <label className="field"><span>{t("common.status")}</span><select name="status" defaultValue={detail.status} required>{["ACTIVE","ON_LEAVE","ALUMNI","WITHDRAWN"].map((status) => <option value={status} key={status}>{t(`education.status.${status.toLowerCase()}`)}</option>)}</select></label>{error && <InlineMessage type="error">{error}</InlineMessage>}{canManage && <div className="drawer-actions"><button className="danger-button" type="button" disabled={pending} onClick={() => setConfirmation({kind:"archive"})}>{t("education.archiveStudent")}</button><button className="primary-button" disabled={pending}>{pending ? t("common.saving") : t("common.save")}</button></div>}
      </form></AccessibleDrawer>}
    </section>}
    {confirmation&&<ConfirmDialog title={t("common.confirmAction")} description={confirmation.kind==="guardian"?t("education.removeRelationshipConfirm"):t("education.recycleConfirm")} confirmLabel={confirmation.kind==="guardian"?t("education.removeGuardian"):t("education.archiveStudent")} pending={pending} onClose={()=>setConfirmation(null)} onConfirm={()=>{if(confirmation.kind==="guardian")void removeGuardian(confirmation.id);else void archiveStudent();}}/>}
    {toast && <Toast message={toast} onClose={() => setToast("")}/>}
  </div>;
}

export function HouseholdsWorkspace({ initial, initialDetail = null }: { initial: PageResult<HouseholdRecord>; initialDetail?: HouseholdDetail | null }) {
  const { locale, t } = useI18n();
  const canManage = useCapability("education.manage");
  const [data, setData] = useState(initial);
  const [query, setQuery] = useState("");
  const [familyStatus,setFamilyStatus]=useState("all");
  const [open, setOpen] = useState(false);
  const [editing,setEditing]=useState(false),[recordTab,setRecordTab]=useState("overview");
  const recordParams=useSearchParams(),recordFocus=recordParams.get("focus");
  const recordReturn=safeRecordReturn(recordParams.get("returnTo"));

  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [pending, setPending] = useState(false);
  const [detail, setDetail] = useState<HouseholdDetail | null>(initialDetail);
  const householdContext=useMemo(()=>detail?({type:"HOUSEHOLD" as const,id:detail.id}):undefined,[detail]);
  const [personEditor,setPersonEditor]=useState<HouseholdDetail["members"][number]|null>(null);
  const [memberContact,setMemberContact]=useState("");
  const [memberOptions,setMemberOptions]=useState<Array<{value:string;label:string;detail?:string}>>([]);
  const [confirmation,setConfirmation]=useState<{kind:"archive"}|{kind:"member";id:string}|null>(null);
  const load = async (page = data.page, pageSize = data.pageSize, status = familyStatus, search = query) => {
    try { setData(await apiFetch<PageResult<HouseholdRecord>>(`/api/education?resource=households&page=${page}&pageSize=${pageSize}&q=${encodeURIComponent(search)}&status=${encodeURIComponent(status)}`)); setError("");return true; }
    catch (caught) { setError(presentApiError(caught, t, "education.loadFailed").message);return false; }
  };
  const openDetail = useCallback(async (item: HouseholdRecord,navigate=true) => {
    setPending(true); setError("");
    try { setDetail((await apiFetch<{ item: HouseholdDetail }>(`/api/education?resource=householdDetail&id=${item.id}`)).item);if(navigate)window.history.pushState({},"",recordFocusHref("/households",item.id,"tab=families"));return true; }
    catch (caught) { setError(presentApiError(caught, t, "education.loadFailed").message); } finally { setPending(false); }
  },[t]);
  useEffect(()=>{const timer=window.setTimeout(()=>{if(!recordFocus){setDetail(null);setEditing(false);}else if(recordFocus!==detail?.id)void openDetail({id:recordFocus} as HouseholdRecord,false);},0);return()=>window.clearTimeout(timer);},[recordFocus,detail?.id,openDetail]);
  const saveHousehold = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!detail) return; const form = new FormData(event.currentTarget); setPending(true); setError("");
    try {
      await apiFetch("/api/education", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        operation: "updateHousehold", id: detail.id, expectedUpdatedAt: detail.updatedAt,
        nameZh: form.get("nameZh"), nameEn: form.get("nameEn"), address: form.get("address"), status: form.get("status"),primaryParentOccupation:detail.primaryParentOccupation,secondaryParentOccupation:detail.secondaryParentOccupation,annualIncomeAmount:form.get("annualIncomeAmount")?Number(form.get("annualIncomeAmount")):null,incomeCurrency:String(form.get("incomeCurrency")).toUpperCase(),preferredContactMethod:form.get("preferredContactMethod"),preferredLanguage:form.get("preferredLanguage"),educationExpectationsMarkdown:form.get("educationExpectationsMarkdown"),familyBackgroundMarkdown:form.get("familyBackgroundMarkdown"),
      }) });
      setEditing(false);const refreshed=await openDetail(detail,false);setToast(t(refreshed?"education.householdUpdated":"audit.savedRefreshFailed"));
    } catch (caught) { setError(presentApiError(caught, t, "education.saveFailed").message); } finally { setPending(false); }
  };
  const archiveHousehold = async () => {
    if (!detail) return; setPending(true); setError("");
    try {
      await apiFetch("/api/education", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({
        operation: "updateHousehold", id: detail.id, expectedUpdatedAt: detail.updatedAt,
        nameZh: detail.nameZh, nameEn: detail.nameEn, address: detail.address, status: "ARCHIVED",primaryParentOccupation:detail.primaryParentOccupation,secondaryParentOccupation:detail.secondaryParentOccupation,annualIncomeAmount:detail.annualIncomeAmount,incomeCurrency:detail.incomeCurrency,preferredContactMethod:detail.preferredContactMethod,preferredLanguage:detail.preferredLanguage,educationExpectationsMarkdown:detail.educationExpectationsMarkdown,familyBackgroundMarkdown:detail.familyBackgroundMarkdown,
      }) });
      const url=new URL(window.location.href);url.searchParams.delete("focus");window.history.pushState({},"",url.pathname+url.search);setDetail(null);setEditing(false);const refreshed=await load(1);setToast(t(refreshed?"education.householdArchived":"audit.savedRefreshFailed"));
    } catch (caught) { setError(presentApiError(caught, t, "education.saveFailed").message); } finally { setPending(false); setConfirmation(null); }
  };
  const searchMembers=useCallback(async(q:string)=>{
    const result=await apiFetch<{items:Array<{value:string;labelZh:string;labelEn:string;type:string}>}>(`/api/search/related?q=${encodeURIComponent(q)}`).catch(()=>({items:[]}));
    setMemberOptions(result.items.filter(item=>item.type==="CONTACT").map(item=>({value:item.value.split(":")[1]??"",label:locale==="zh-CN"?item.labelZh:item.labelEn,detail:t("nav.people")})));
  },[locale,t]);
  const memberMutation=useReceiptMutation("/api/education");
  const saveMember=async(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();if(!detail){setError(t("education.memberRequired"));return;}
    const formElement=event.currentTarget;const form=new FormData(formElement);setPending(true);setError("");
    try{
      const accepted=await memberMutation.send({
        operation:"saveHouseholdMember",householdId:detail.id,...(memberContact?{contactId:memberContact}:{nameZh:form.get("nameZh"),nameEn:form.get("nameEn"),email:form.get("email"),phone:form.get("phone")}),
        role:form.get("role"),primary:form.get("primary")==="on",
      });
      if(!accepted)return;
      formElement.reset();setMemberContact("");const refreshed=await openDetail(detail,false);setToast(t(refreshed?"education.memberSaved":"audit.savedRefreshFailed"));
    }catch(caught){setError(presentApiError(caught,t,"education.saveFailed").message);}finally{setPending(false);}
  };
  const removeMember=async(id:string)=>{
    if(!detail)return;
    setPending(true);setError("");
    try{
      await apiFetch("/api/education",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operation:"removeHouseholdMember",id})});
      const refreshed=await openDetail(detail,false);setToast(t(refreshed?"education.memberRemoved":"audit.savedRefreshFailed"));
    }catch(caught){setError(presentApiError(caught,t,"education.saveFailed").message);}finally{setPending(false);setConfirmation(null);}
  };
  return <div className="page-stack v200-workspace">{!detail&&<><PageHeader eyebrow={t("education.eyebrow")} title={t("education.households")} description={t("education.householdsHelp")} actions={canManage && <button className="primary-button" onClick={() => setOpen(true)}><Plus size={17}/>{t("education.newHousehold")}</button>}/>
    {error && !detail && <InlineMessage type="error">{error}</InlineMessage>}<section className="surface"><FilterBar search={query} onSearchChange={setQuery} onSearch={()=>void load(1)} placeholder={t("education.searchHouseholds")} applied={{}} defaults={{}} onApply={()=>{}} advancedCount={0} activeCount={Number(Boolean(query))+Number(familyStatus!=="all")} onReset={()=>{setQuery("");setFamilyStatus("all");void load(1,data.pageSize,"all","");}} primaryFilters={<label className="field"><span>{t("common.status")}</span><select value={familyStatus} onChange={e=>{setFamilyStatus(e.target.value);void load(1,data.pageSize,e.target.value);}}><option value="all">{t("common.all")}</option>{["ACTIVE","INACTIVE"].map(value=><option key={value} value={value}>{t(`education.status.${value.toLowerCase()}`)}</option>)}</select></label>}/><div className="v200-list">{data.items.map((item) => <article key={item.id}><span className="product-icon"><Home size={18}/></span><div><RecordIdentity nameZh={item.nameZh} nameEn={item.nameEn}/><small>{item.address || t("common.noData")} · {t("education.memberCount", { count: item.memberCount })}</small></div><StatusBadge tone={statusTone(item.status)}>{t(`education.status.${item.status.toLowerCase()}`)}</StatusBadge><button className="secondary-button" disabled={pending} onClick={() => void openDetail(item)}>{t("common.details")}</button></article>)}</div>{!data.items.length && <div className="empty-state"><span>{t("education.householdsEmpty")}</span></div>}<Pagination page={data.page} totalPages={Math.max(1, Math.ceil(data.total / data.pageSize))} total={data.total} pageSize={data.pageSize} onPage={(page) => void load(page)} onPageSize={(size) => void load(1, size)}/></section>
    </>}
    {personEditor&&detail&&<HouseholdPersonEditor person={personEditor} onClose={()=>setPersonEditor(null)} onSaved={async()=>{if(!await openDetail(detail,false))throw new Error("REFRESH_FAILED");setPersonEditor(null);}}/>}
    {open&&<HouseholdCreateEditor onClose={()=>setOpen(false)} onSaved={async()=>{if(!await load(1))throw new Error("REFRESH_FAILED");setOpen(false);setToast(t("education.householdCreated"));}}/>}
    {detail&&<section className="ux-record-workspace" data-testid="household-workspace"><RecordHeader nameZh={detail.nameZh} nameEn={detail.nameEn} avatar={<UiIcon name="family" size={30}/>} context={<span>{t("education.memberCount",{count:detail.memberCount})}</span>} status={<StatusBadge tone={statusTone(detail.status)}>{t(`education.status.${detail.status.toLowerCase()}`)}</StatusBadge>} primaryAction={canManage&&<button className="primary-button" onClick={()=>setEditing(true)}>{t("crm.edit")}</button>} secondaryActions={<><button className="secondary-button" onClick={()=>{window.history.pushState({},"","/households?tab=families");setDetail(null);}}>{t("ux.record.backFamilies")}</button>{recordReturn&&<Link className="secondary-button" href={recordReturn!}>{t("ux.record.returnStudent")}</Link>}</>}/>
      {error&&<InlineMessage type="error">{error}</InlineMessage>}
      <DetailTabs items={[{key:"overview",label:"ux.record.overview"},{key:"members",label:"detail.familyMembers"},{key:"students",label:"ux.record.students"},{key:"needs",label:"ux.record.needs"},{key:"activity",label:"ux.record.activity"}]} active={recordTab} onChange={setRecordTab} label={t("education.households")} disabled={pending}><ResponsiveDetailLayout><div data-testid="household-current-panel">
      {recordTab==="overview"&&<section className="detail-section"><SectionHeader title={t("customerOps.tab.overview")}/><dl className="customer-profile">{[["education.address",detail.address],["education.primaryParentOccupation",detail.primaryParentOccupation],["education.secondaryParentOccupation",detail.secondaryParentOccupation],["education.preferredLanguage",detail.preferredLanguage],["education.annualIncome",detail.annualIncomeAmount===null?t("ux.record.notRecorded"):`${detail.annualIncomeAmount} ${detail.incomeCurrency}`]].map(([label,value])=><div key={label}><dt>{t(label)}</dt><dd>{value||t("ux.record.notRecorded")}</dd></div>)}</dl><h3>{t("education.familyExpectations")}</h3><MarkdownContent value={detail.educationExpectationsMarkdown} empty={t("ux.record.notRecorded")}/><h3>{t("education.familyBackground")}</h3><MarkdownContent value={detail.familyBackgroundMarkdown} empty={t("ux.record.notRecorded")}/></section>}
      {recordTab==="members"&&<section className="settings-subform"><h3>{t("education.householdMembers")}</h3><div className="v200-list">{detail.members.map((item) => <article key={item.id}><div><RecordIdentity nameZh={item.nameZh} nameEn={item.nameEn}/><small>{item.relationship&&item.relationship!=="UNSPECIFIED"?t(`education.guardian.${item.relationship.toLowerCase()}`):t(`education.memberRole.${item.role.toLowerCase()}`)}{item.primary ? ` · ${t("education.primaryContact")}` : ""}</small></div>{canManage&&item.canEdit&&<button className="secondary-button" onClick={()=>setPersonEditor(item)}>{t("common.edit")}</button>}{canManage&&<button className="icon-button danger" type="button" disabled={pending} aria-label={t("education.removeMember")} onClick={()=>setConfirmation({kind:"member",id:item.id})}><Trash2 size={16}/></button>}</article>)}</div>{!detail.members.length && <p className="select-empty">{t("education.noHouseholdMembers")}</p>}{canManage&&<form className="relationship-form" onSubmit={saveMember}><fieldset className="follow-up-fields" disabled={pending||memberMutation.pending||memberMutation.uncertain}>{!memberContact&&<><div className="form-grid two-column"><label className="field"><span>{t("education.nameZh")}</span><input name="nameZh" maxLength={120}/></label><label className="field"><span>{t("education.nameEn")}</span><input name="nameEn" maxLength={160}/></label><BilingualNameHint/></div><div className="form-grid two-column"><label className="field"><span>{t("modules.email")}</span><input name="email" type="email" maxLength={320}/></label><label className="field"><span>{t("modules.phone")}</span><input name="phone" maxLength={40}/></label></div></>}<SearchableSelect label={locale==="en"?"Existing person (optional)":"关联已有人员（可选）"} value={memberContact} options={memberOptions} onChange={setMemberContact} onSearch={searchMembers}/><label className="field"><span>{t("education.memberRole")}</span><select name="role" required>{["PARENT","GUARDIAN","STUDENT","PAYER","OTHER"].map(value=><option key={value} value={value}>{t(`education.memberRole.${value.toLowerCase()}`)}</option>)}</select></label><label className="checkbox-row"><input name="primary" type="checkbox"/><span>{t("education.primaryContact")}</span></label></fieldset>{memberMutation.error&&<InlineMessage type="error">{memberMutation.error}</InlineMessage>}<button className="secondary-button" disabled={pending||memberMutation.pending}><Plus size={16}/>{t(memberMutation.uncertain?"enrollments.retry":"education.saveMember")}</button></form>}</section>
    }
      {recordTab==="students"&&<HouseholdContext id={detail.id}/>}
      {recordTab==="needs"&&<EducationBusinessWorkspace embedded context={householdContext} initialResource="needs"/>}
      {recordTab==="activity"&&<CustomerOperationsPanel subject="HOUSEHOLD" id={detail.id} contentTab="followUp"/>}
      </div></ResponsiveDetailLayout></DetailTabs>
      {editing&&<AccessibleDrawer guardChanges pending={pending} title={t("crm.edit")} onClose={()=>setEditing(false)}><form onSubmit={saveHousehold}>
        <div className="form-grid two-column"><label className="field"><span>{t("education.nameZh")}</span><input name="nameZh" defaultValue={detail.nameZh}/></label><label className="field"><span>{t("education.nameEn")}</span><input name="nameEn" defaultValue={detail.nameEn}/></label><BilingualNameHint/></div>
        <label className="field"><span>{t("education.address")}</span><textarea name="address" rows={3} defaultValue={detail.address} data-markdown="true"/><small>{t("common.markdownSupported")}</small></label>
        <p className="field-help">{locale==="en"?"Edit each parent’s occupation in Members. Legacy household occupation labels are preserved until reviewed.":"请在成员中分别编辑家长职业。旧家庭职业标签保留，待核实归属。"}</p>
        <div className="form-grid two-column"><label className="field"><span>{t("education.annualIncome")}</span><MoneyInput name="annualIncomeAmount" min="0" defaultValue={detail.annualIncomeAmount??""}/></label><label className="field"><span>{t("education.incomeCurrency")}</span><CurrencySelect name="incomeCurrency" defaultValue={detail.incomeCurrency} required/></label></div>
        <div className="form-grid two-column"><label className="field"><span>{t("education.preferredContactMethod")}</span><select name="preferredContactMethod" defaultValue={detail.preferredContactMethod} required>{["EMAIL","PHONE","SMS","WECHAT","WHATSAPP","IN_PERSON"].map(value=><option key={value} value={value}>{t(`education.contactMethod.${value.toLowerCase()}`)}</option>)}</select></label><label className="field"><span>{t("education.preferredLanguage")}</span><OptionInput name="preferredLanguage" defaultValue={detail.preferredLanguage} options={LANGUAGE_OPTIONS}/></label></div>
        <MarkdownField name="educationExpectationsMarkdown" label={t("education.familyExpectations")} defaultValue={detail.educationExpectationsMarkdown}/><MarkdownField name="familyBackgroundMarkdown" label={t("education.familyBackground")} defaultValue={detail.familyBackgroundMarkdown}/>
        <label className="field"><span>{t("common.status")}</span><select name="status" defaultValue={detail.status} required><option value="ACTIVE">{t("education.status.active")}</option><option value="INACTIVE">{t("education.status.inactive")}</option></select></label>{error && <InlineMessage type="error">{error}</InlineMessage>}{canManage && <div className="drawer-actions"><button className="danger-button" type="button" disabled={pending} onClick={() => setConfirmation({kind:"archive"})}>{t("education.archiveHousehold")}</button><button className="primary-button" disabled={pending}>{pending ? t("common.saving") : t("common.save")}</button></div>}
      </form></AccessibleDrawer>}
    </section>}
    {confirmation&&<ConfirmDialog title={t("common.confirmAction")} description={confirmation.kind==="member"?t("education.removeRelationshipConfirm"):t("education.recycleConfirm")} confirmLabel={confirmation.kind==="member"?t("education.removeMember"):t("education.archiveHousehold")} pending={pending} onClose={()=>setConfirmation(null)} onConfirm={()=>{if(confirmation.kind==="member")void removeMember(confirmation.id);else void archiveHousehold();}}/>}
    {toast && <Toast message={toast} onClose={() => setToast("")}/>}
  </div>;
}

const progressionAvailability = {
  DELETED: "education.deletedStudent",
  REVOKED: "education.revokedStudent",
  RESTRICTED: "education.restrictedStudent",
  UNAVAILABLE: "education.unavailableStudent",
} as const;

function ProgressionItem({item, editable, pending, onSave}: {
  item: ProgressionItemRecord;
  editable: boolean;
  pending: boolean;
  onSave: (event: React.FormEvent<HTMLFormElement>,item: ProgressionItemRecord) => Promise<void>;
}) {
  const {t} = useI18n();
  const nameZh=businessIdentityName(item.nameZh), nameEn=businessIdentityName(item.nameEn);
  const unavailable=item.availability==="LIVE"?null:t(progressionAvailability[item.availability]);
  const heading=<div className="progression-item-heading">
    <div>
      {item.availability==="LIVE" && item.studentId
        ? <Link href={recordFocusHref("/students",item.studentId)} prefetch={false}><RecordIdentity nameZh={nameZh} nameEn={nameEn}/></Link>
        : (nameZh||nameEn) ? <><RecordIdentity nameZh={nameZh} nameEn={nameEn}/><small>{unavailable}</small></> : <b>{unavailable}</b>}
      <small>{item.fromGrade} → {item.toGrade}</small>
    </div>
    <StatusBadge tone={statusTone(item.status)}>{t(`progression.itemStatus.${item.status.toLowerCase()}`)}</StatusBadge>
  </div>;
  const message=item.errorCode==="STUDENT_UNAVAILABLE"?unavailable||t("education.studentUnavailable")
    : item.errorCode==="STUDENT_VERSION_CONFLICT"?t("progression.placementChanged"):item.errorCode;
  if (!editable) return <article className="progression-item">
    {heading}
    <p>{t(`progression.action.${item.action.toLowerCase()}`)}{item.reason ? ` · ${item.reason}` : ""}</p>
    {message && message!==unavailable && <InlineMessage type="warning">{message}</InlineMessage>}
  </article>;
  return <form className="progression-item" onSubmit={event=>void onSave(event,item)}>
    {heading}
    <fieldset disabled={pending}>
      <div className="form-grid two-column">
        <label className="field"><span>{t("progression.toGrade")}</span><OptionInput name="toGrade" defaultValue={item.toGrade} required options={GRADE_OPTIONS}/></label>
        <label className="field"><span>{t("progression.action")}</span><select name="action" defaultValue={item.action} required>{["ADVANCE","GRADUATE","HOLD"].map(action=><option key={action} value={action}>{t(`progression.action.${action.toLowerCase()}`)}</option>)}</select></label>
      </div>
      <label className="field"><span>{t("progression.reason")}</span><input name="reason" defaultValue={item.reason}/></label>
      <label className="checkbox-row"><input name="selected" type="checkbox" defaultChecked={item.selected}/><span>{t("progression.includeStudent")}</span></label>
      {message&&<InlineMessage type="warning">{message}</InlineMessage>}
      <button className="secondary-button"><Save size={15}/>{t("progression.saveItem")}</button>
    </fieldset>
  </form>;
}

export function ProgressionWorkspace({ initial }: { initial: PageResult<ProgressionBatchRecord> }) {
  const { t } = useI18n();
  const [data, setData] = useState(initial);
  const [batchSearch,setBatchSearch]=useState("");
  const [fromYear, setFromYear] = useState("");
  const [toYear, setToYear] = useState("");
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [pending, setPending] = useState(false);
  const [detail,setDetail]=useState<{batch:ProgressionBatchRecord;items:ProgressionItemRecord[]}|null>(null);
  const [rules,setRules]=useState<ProgressionRuleRecord[]|null>(null);
  const [ruleDraft,setRuleDraft]=useState<ProgressionRuleRecord|null>(null);
  const [cancelConfirmation,setCancelConfirmation]=useState<ProgressionBatchRecord|null>(null);
  const reload = async (page = data.page, pageSize = data.pageSize) => {
    try{setData(await apiFetch<PageResult<ProgressionBatchRecord>>(`/api/education?resource=progression&page=${page}&pageSize=${pageSize}`));setError("");}
    catch(caught){setError(presentApiError(caught,t,"progression.failed").message);}
  };
  const openBatch=async(item:ProgressionBatchRecord)=>{
    setPending(true);setError("");
    try{setDetail(await apiFetch<{batch:ProgressionBatchRecord;items:ProgressionItemRecord[]}>(`/api/education?resource=progressionDetail&id=${item.id}`));}
    catch(caught){setError(presentApiError(caught,t,"progression.failed").message);}finally{setPending(false);}
  };
  const preview = async (event: React.FormEvent) => {
    event.preventDefault(); setPending(true); setError("");
    try { await apiFetch("/api/education", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "previewProgression", fromYear, toYear, requestKey: crypto.randomUUID() }) }); await reload(); setToast(t("progression.previewReady")); }
    catch (caught) { setError(presentApiError(caught, t, "progression.failed").message); } finally { setPending(false); }
  };
  const apply = async (item: ProgressionBatchRecord) => {
    setPending(true); setError("");
    try { const result=await apiFetch<{item:{status:string}}>("/api/education", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "applyProgression", id: item.id, requestKey: crypto.randomUUID() }) }); setDetail(null);await reload(); setToast(t(result.item.status==="PARTIAL_FAILED"?"progression.partialApplied":"progression.applied")); }
    catch (caught) { setError(presentApiError(caught, t, "progression.failed").message); } finally { setPending(false); }
  };
  const saveItem=async(event:React.FormEvent<HTMLFormElement>,item:ProgressionItemRecord)=>{
    event.preventDefault();if(!detail||detail.batch.status!=="PREVIEWED"||!item.eligible||pending)return;const form=new FormData(event.currentTarget);setPending(true);setError("");
    try{
      await apiFetch("/api/education",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operation:"updateProgressionItem",id:item.id,selected:form.get("selected")==="on",toGrade:form.get("toGrade"),action:form.get("action"),reason:form.get("reason")})});
      await openBatch(detail.batch);setToast(t("progression.itemSaved"));
    }catch(caught){
      if(caught instanceof ApiClientError && ["STUDENT_NOT_FOUND","STUDENT_VERSION_CONFLICT"].includes(caught.code)) {
        await openBatch(detail.batch);
        setError(t(caught.code==="STUDENT_NOT_FOUND"?"education.studentUnavailable":"progression.placementChanged"));
      } else setError(presentApiError(caught,t,"progression.failed").message);
    }finally{setPending(false);}
  };
  const cancel=async(item:ProgressionBatchRecord)=>{
    setPending(true);setError("");
    try{await apiFetch("/api/education",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operation:"cancelProgression",id:item.id})});setDetail(null);await reload();setToast(t("progression.cancelled"));}
    catch(caught){setError(presentApiError(caught,t,"progression.failed").message);}finally{setPending(false);setCancelConfirmation(null);}
  };
  const loadRules=async()=>{
    setPending(true);setError("");
    try{setRules((await apiFetch<{items:ProgressionRuleRecord[]}>("/api/education?resource=progressionRules")).items);}
    catch(caught){setError(presentApiError(caught,t,"progression.failed").message);}finally{setPending(false);}
  };
  const saveRule=async(event:React.FormEvent<HTMLFormElement>)=>{
    event.preventDefault();const form=new FormData(event.currentTarget);setPending(true);setError("");
    try{
      await apiFetch("/api/education",{method:"POST",headers:{"content-type":"application/json"},body:JSON.stringify({operation:"saveProgressionRule",id:ruleDraft?.id||null,fromGrade:form.get("fromGrade"),toGrade:form.get("toGrade"),action:form.get("action"),active:form.get("active")==="on"})});
      setRuleDraft(null);await loadRules();setToast(t("progression.ruleSaved"));
    }catch(caught){setError(presentApiError(caught,t,"progression.failed").message);}finally{setPending(false);}
  };
  return <div className="page-stack v200-workspace"><PageHeader eyebrow={t("progression.eyebrow")} title={t("progression.title")} description={t("experience.progressionHelp")} actions={<button className="secondary-button" disabled={pending} onClick={()=>void loadRules()}><Save size={16}/>{t("progression.rules")}</button>}/>{error && <InlineMessage type="error">{error}</InlineMessage>}<details className="surface"><summary>{t("experience.manualProgression")}</summary><form className="v200-action-form" onSubmit={preview}><div className="form-grid two-column"><label className="field"><span>{t("progression.fromYear")}</span><AcademicYearInput value={fromYear} onChange={(event) => setFromYear(event.target.value)} placeholder="2025-2026" required/></label><label className="field"><span>{t("progression.toYear")}</span><AcademicYearInput value={toYear} onChange={(event) => setToYear(event.target.value)} placeholder="2026-2027" required/></label></div><InlineMessage type="warning">{t("progression.confirmHelp")}</InlineMessage><button className="primary-button" disabled={pending}><RefreshCw size={16}/>{t("progression.preview")}</button></form></details>
  {rules&&<section className="surface progression-rules"><div className="surface-heading"><div><p className="eyebrow">{t("progression.rulesEyebrow")}</p><h2>{t("progression.rules")}</h2><p>{t("progression.rulesHelp")}</p></div><button className="primary-button" type="button" onClick={()=>setRuleDraft({id:"",fromGrade:"",toGrade:"",action:"ADVANCE",active:true,updatedAt:""})}><Plus size={16}/>{t("progression.newRule")}</button></div>{ruleDraft&&<form className="form-grid progression-rule-form" onSubmit={saveRule}><label className="field"><span>{t("progression.fromGrade")}</span><OptionInput name="fromGrade" defaultValue={ruleDraft.fromGrade} required options={GRADE_OPTIONS}/></label><label className="field"><span>{t("progression.toGrade")}</span><OptionInput name="toGrade" defaultValue={ruleDraft.toGrade} required options={GRADE_OPTIONS}/></label><label className="field"><span>{t("progression.action")}</span><select name="action" defaultValue={ruleDraft.action} required><option value="ADVANCE">{t("progression.action.advance")}</option><option value="GRADUATE">{t("progression.action.graduate")}</option></select></label><label className="checkbox-row"><input name="active" type="checkbox" defaultChecked={ruleDraft.active}/><span>{t("progression.ruleActive")}</span></label><div className="drawer-actions"><button type="button" className="secondary-button" onClick={()=>setRuleDraft(null)}>{t("common.cancel")}</button><button className="primary-button" disabled={pending}><Save size={16}/>{t("common.save")}</button></div></form>}<div className="v200-list">{rules.map(rule=><article key={rule.id}><div><b>{rule.fromGrade} → {rule.toGrade}</b><small>{t(`progression.action.${rule.action.toLowerCase()}`)}</small></div><StatusBadge tone={rule.active?"green":"gray"}>{t(rule.active?"progression.ruleActive":"progression.ruleInactive")}</StatusBadge><button className="secondary-button" type="button" onClick={()=>setRuleDraft(rule)}>{t("common.edit")}</button></article>)}</div></section>}
  <AcademicCorrection/><section className="surface"><div className="v200-list">{data.items.map((item) => <article key={item.id}><span className="product-icon"><GraduationCap size={18}/></span><div><b>{item.fromYear} → {item.toYear}</b><small>{t("progression.selected", { count: item.selected })} · {t("progression.appliedCount", { count: item.applied })}{item.invalid>0&&` · ${t("progression.invalidCount",{count:item.invalid})}`}{item.failed>0&&` · ${t("progression.failedCount",{count:item.failed})}`}</small></div><StatusBadge tone={statusTone(item.status)}>{t(`progression.status.${item.status.toLowerCase()}`)}</StatusBadge><button className="secondary-button" disabled={pending} onClick={() => void openBatch(item)}>{t("progression.review")}</button></article>)}</div>{!data.items.length && <div className="empty-state"><span>{t("progression.empty")}</span></div>}<Pagination page={data.page} totalPages={Math.max(1,Math.ceil(data.total/data.pageSize))} total={data.total} pageSize={data.pageSize} onPage={(page)=>void reload(page)} onPageSize={(pageSize)=>void reload(1,pageSize)}/></section>
  {detail&&<AccessibleDrawer pending={pending} title={`${detail.batch.fromYear} → ${detail.batch.toYear}`} description={t("progression.reviewHelp")} onClose={()=>setDetail(null)}>
    <SearchField value={batchSearch} onChange={setBatchSearch} placeholder={t("repair.batchSearch")}/>
    {error&&<InlineMessage type="error">{error}</InlineMessage>}
    <p className="field-help">{t("progression.selected",{count:detail.batch.selected})} · {t("progression.appliedCount",{count:detail.batch.applied})} · {t("progression.invalidCount",{count:detail.batch.invalid})} · {t("progression.failedCount",{count:detail.batch.failed})}</p>
    <div className="progression-items">
      {detail.items.filter(item=>!batchSearch.trim()||`${item.nameZh} ${item.nameEn}`.toLowerCase().includes(batchSearch.trim().toLowerCase())).map(item=><ProgressionItem
        key={item.id} item={item} editable={detail.batch.status==="PREVIEWED"&&item.eligible} pending={pending} onSave={saveItem}/>)}
    </div>
    {!detail.items.length&&<p className="select-empty">{t("progression.noItems")}</p>}
    {detail.batch.status==="PREVIEWED"&&<div className="drawer-actions">
      <button className="danger-button" type="button" disabled={pending} onClick={()=>setCancelConfirmation(detail.batch)}><XCircle size={16}/>{t("progression.cancelBatch")}</button>
      <button className="primary-button" type="button" disabled={pending||!detail.items.some(item=>item.selected&&item.eligible&&item.action!=="HOLD")} onClick={()=>void apply(detail.batch)}><CheckCircle2 size={16}/>{t("progression.apply")}</button>
    </div>}
  </AccessibleDrawer>}{cancelConfirmation&&<ConfirmDialog title={t("common.confirmAction")} description={t("progression.cancelConfirm")} confirmLabel={t("progression.cancelBatch")} pending={pending} onClose={()=>setCancelConfirmation(null)} onConfirm={()=>void cancel(cancelConfirmation)}/>} {toast && <Toast message={toast} onClose={() => setToast("")}/>}</div>;
}

export function LeadsWorkspace({ initial, focusedLead = null }: { initial: PageResult<LeadRecord>; focusedLead?: LeadRecord | null }) {
  const { locale, t } = useI18n();
  const canManage = useCapability("leads.manage");
  const [data, setData] = useState(initial);
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [type, setType] = useState<"SCHOOL" | "HOUSEHOLD">("SCHOOL");
  const [subject, setSubject] = useState("");
  const [subjectOptions, setSubjectOptions] = useState<Array<{ value: string; label: string; detail?: string }>>([]);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [pending,setPending]=useState(false);
  const [converting,setConverting]=useState<LeadRecord|null>(focusedLead);
  const load = async (page = data.page, pageSize = data.pageSize) => {
    try{setData(await apiFetch<PageResult<LeadRecord>>(`/api/leads?q=${encodeURIComponent(query)}&page=${page}&pageSize=${pageSize}`));setError("");}
    catch(caught){setError(presentApiError(caught,t,"leads.loadFailed").message);}
  };
  const searchSubject = useCallback(async (q: string) => {
    if (type === "SCHOOL") {
      const result = await apiFetch<{ items: Array<{ value: string; labelZh: string; labelEn: string; type: string }> }>(`/api/search/related?q=${encodeURIComponent(q)}`).catch(() => ({ items: [] }));
      setSubjectOptions(result.items.filter((item) => item.type === "ORGANIZATION").map((item) => ({ value: item.value.split(":")[1] ?? "", label: locale === "zh-CN" ? item.labelZh : item.labelEn, detail: t("nav.schools") })));
    } else {
      const result = await apiFetch<PageResult<HouseholdRecord>>(`/api/education?resource=households&q=${encodeURIComponent(q)}`).catch(() => ({ items: [], total: 0, page: 1, pageSize: 20 }));
      setSubjectOptions(result.items.map((item) => ({ value: item.id, label: locale === "zh-CN" ? item.nameZh : item.nameEn, detail: t("nav.households") })));
    }
  }, [locale, t, type]);
  const create = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); const form = new FormData(event.currentTarget); setError("");
    if(!subject){setError(t("leads.subjectRequired"));return;}setPending(true);
    try { await apiFetch("/api/leads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "create", type, organizationId: type === "SCHOOL" ? subject : null, householdId: type === "HOUSEHOLD" ? subject : null, nameZh: form.get("nameZh"), nameEn: form.get("nameEn"), source: form.get("source"), score: Number(form.get("score")), note: form.get("note") }) }); setOpen(false);setSubject(""); await load(1); setToast(t("leads.created")); }
    catch (caught) { setError(presentApiError(caught, t, "leads.saveFailed").message); }finally{setPending(false);}
  };
  const convert = async (event:React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();if(!converting)return;const form=new FormData(event.currentTarget);setPending(true);setError("");
    try { await apiFetch("/api/leads", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "convert", id: converting.id, titleZh: form.get("titleZh"), titleEn: form.get("titleEn"), amount: Number(form.get("amount")), currency: form.get("currency"), requestKey: crypto.randomUUID() }) });setConverting(null);await load(); setToast(t("leads.converted")); }
    catch (caught) { setError(presentApiError(caught, t, "leads.convertFailed").message); }finally{setPending(false);}
  };
  return <div className="page-stack v200-workspace"><PageHeader eyebrow={t("leads.eyebrow")} title={t("leads.title")} description={t("leads.help")} actions={canManage && <button className="primary-button" onClick={() => setOpen(true)}><Plus size={17}/>{t("leads.new")}</button>}/>{error&&!open&&!converting&&<InlineMessage type="error">{error}</InlineMessage>}<section className="surface"><div className="table-toolbar"><SearchField value={query} onChange={setQuery} placeholder={t("leads.search")}/><button className="secondary-button" onClick={() => void load(1)}>{t("common.search")}</button></div><div className="v200-list">{data.items.map((item) => <article key={item.id}><span className="product-icon"><Target size={18}/></span><div><b>{locale === "zh-CN" ? item.nameZh : item.nameEn}</b><small>{t(`leads.type.${item.type.toLowerCase()}`)} · {item.source} · {t("leads.score", { score: item.score })}</small></div><StatusBadge tone={statusTone(item.status)}>{t(`leads.status.${item.status.toLowerCase()}`)}</StatusBadge><button className="secondary-button" onClick={()=>{setConverting(item);setError("");}}>{item.status==="QUALIFIED"&&canManage?t("leads.convert"):t("common.details")}</button></article>)}</div>{!data.items.length && <div className="empty-state"><span>{t("leads.empty")}</span></div>}<Pagination page={data.page} totalPages={Math.max(1,Math.ceil(data.total/data.pageSize))} total={data.total} pageSize={data.pageSize} onPage={(page)=>void load(page)} onPageSize={(pageSize)=>void load(1,pageSize)}/></section>
    {open && <AccessibleDrawer pending={pending} title={t("leads.new")} onClose={() => setOpen(false)}><form onSubmit={create}><label className="field"><span>{t("leads.type")}</span><select value={type} onChange={(event) => { setType(event.target.value as typeof type); setSubject(""); setSubjectOptions([]); }}><option value="SCHOOL">{t("leads.type.school")}</option><option value="HOUSEHOLD">{t("leads.type.household")}</option></select></label><SearchableSelect label={t("leads.subject")} required value={subject} options={subjectOptions} onChange={setSubject} onSearch={searchSubject}/><div className="form-grid two-column"><label className="field"><span>{t("education.nameZh")}</span><input name="nameZh"/></label><label className="field"><span>{t("education.nameEn")}</span><input name="nameEn"/></label><BilingualNameHint/></div><div className="form-grid two-column"><label className="field"><span>{t("leads.source")}</span><OptionInput name="source" required options={SOURCE_OPTIONS}/></label><label className="field"><span>{t("leads.scoreLabel")}</span><input name="score" type="number" min="0" max="100" defaultValue="50" required/></label></div><label className="field"><span>{t("leads.note")}</span><textarea name="note" rows={3}/></label>{error && <InlineMessage type="error">{error}</InlineMessage>}<div className="drawer-actions"><button type="button" className="secondary-button" disabled={pending} onClick={()=>setOpen(false)}>{t("common.cancel")}</button><button className="primary-button" disabled={pending}>{pending?t("common.saving"):t("common.create")}</button></div></form></AccessibleDrawer>}
    {converting&&<AccessibleDrawer pending={pending} title={`${converting.nameZh} / ${converting.nameEn}`} description={t("leads.detailHelp")} onClose={()=>setConverting(null)}><div className="lead-facts"><p><b>{t("leads.type")}</b><span>{t(`leads.type.${converting.type.toLowerCase()}`)}</span></p><p><b>{t("leads.source")}</b><span>{converting.source}</span></p><p><b>{t("leads.scoreLabel")}</b><span>{converting.score}</span></p><p><b>{t("common.status")}</b><span>{t(`leads.status.${converting.status.toLowerCase()}`)}</span></p></div>{converting.status==="QUALIFIED"&&canManage?<form onSubmit={convert}><InlineMessage type="info">{t("leads.convertHelp")}</InlineMessage><div className="form-grid two-column"><label className="field"><span>{t("leads.titleZh")}</span><input name="titleZh" defaultValue={`${converting.nameZh} 商机`}/></label><label className="field"><span>{t("leads.titleEn")}</span><input name="titleEn" defaultValue={`${converting.nameEn} opportunity`}/></label><BilingualNameHint/></div><div className="form-grid two-column"><label className="field"><span>{t("leads.amount")}</span><MoneyInput name="amount" min="0" defaultValue="0" required/></label><label className="field"><span>{t("leads.currency")}</span><CurrencySelect name="currency" defaultValue="CNY" required/></label></div>{error&&<InlineMessage type="error">{error}</InlineMessage>}<div className="drawer-actions"><button type="button" className="secondary-button" disabled={pending} onClick={()=>setConverting(null)}>{t("common.cancel")}</button><button className="primary-button" disabled={pending}><Target size={16}/>{pending?t("common.processing"):t("leads.convert")}</button></div></form>:<InlineMessage type="info">{t(converting.status==="CONVERTED"?"leads.alreadyConverted":"leads.notQualified")}</InlineMessage>}</AccessibleDrawer>}
    {toast && <Toast message={toast} onClose={() => setToast("")}/>}</div>;
}

export { PrivacyRequestsWorkspace } from "./privacy-requests-workspace";
export function SuggestionsWorkspace({ initial }: { initial: PageResult<SuggestionRecord> }) {
  const { locale, t } = useI18n();
  const [data, setData] = useState(initial);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");
  const [pending, setPending] = useState(false);
  const [reviewing, setReviewing] = useState<SuggestionRecord | null>(null);
  const [view,setView]=useState<"OPEN"|"history">("OPEN");
  const [asOf] = useState(Date.now);
  const openItems = useMemo(() => data.items.filter((item) => item.status === "OPEN" && new Date(item.expiresAt).getTime() > asOf), [asOf, data.items]);
  const expiredItems = useMemo(() => data.items.filter((item) => item.status === "OPEN" && new Date(item.expiresAt).getTime() <= asOf), [asOf, data.items]);
  const reload = async (page = data.page, pageSize = data.pageSize, status = view) => {
    try{setData(await apiFetch<PageResult<SuggestionRecord>>(`/api/ai-suggestions?page=${page}&pageSize=${pageSize}&status=${status}`));setError("");}
    catch(caught){setError(presentApiError(caught,t,"ai.failed").message);}
  };
  const changeView=async(next:"OPEN"|"history")=>{setView(next);setReviewing(null);await reload(1,data.pageSize,next);};
  const generate = async () => {
    setPending(true); setError("");
    try { await apiFetch("/api/ai-suggestions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "generate" }) }); await reload(); setToast(t("ai.generated")); }
    catch (caught) { setError(presentApiError(caught, t, "ai.failed").message); } finally { setPending(false); }
  };
  const decide = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault(); if (!reviewing) return; const form = new FormData(event.currentTarget);
    const decision = String(form.get("decision")) as "ACCEPTED" | "EDITED" | "REJECTED";
    setPending(true); setError("");
    try { await apiFetch("/api/ai-suggestions", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ operation: "decide", id: reviewing.id, decision, finalZh: form.get("finalZh"), finalEn: form.get("finalEn"), reason: form.get("reason"), createTask: form.get("createTask") === "on" && decision !== "REJECTED", requestKey: crypto.randomUUID() }) }); setReviewing(null); await reload(); setToast(t("ai.decisionSaved")); }
    catch (caught) { setError(presentApiError(caught, t, "ai.failed").message); } finally { setPending(false); }
  };
  const visibleItems=view==="OPEN"?openItems:data.items;
  return <div className="page-stack v200-workspace"><SectionHeader title={t("ai.title")} help={t("ai.help")} icon={<UiIcon name="automation"/>} action={<button className="primary-button" disabled={pending} onClick={() => void generate()}><Sparkles size={17}/>{t("ai.generate")}</button>}/><InlineMessage type="warning">{t("ai.humanReview")}</InlineMessage>{view==="OPEN"&&expiredItems.length > 0 && <InlineMessage type="info">{t("ai.expiredCount",{count:expiredItems.length})}</InlineMessage>}{error && !reviewing && <InlineMessage type="error">{error}</InlineMessage>}<section className="surface"><div className="segmented-control suggestion-tabs" aria-label={t("ai.view")}><button type="button" className={view==="OPEN"?"active":""} onClick={()=>void changeView("OPEN")}><Sparkles size={15}/>{t("ai.open")}</button><button type="button" className={view==="history"?"active":""} onClick={()=>void changeView("history")}><History size={15}/>{t("ai.history")}</button></div><div className="v200-list suggestions">{visibleItems.map((item) => <article key={item.id}><span className="product-icon"><BrainCircuit size={18}/></span><div><b>{locale === "zh-CN" ? item.recommendationZh : item.recommendationEn}</b><small>{t("ai.confidence", { value: Math.round(item.confidence * 100) })} · {view==="OPEN"?t("ai.expires",{date:item.expiresAt.slice(0,10)}):t("ai.created",{date:item.createdAt.slice(0,10)})}</small><small>{item.evidence.map((entry) => `${t(`ai.evidence.${String(entry.type??"unknown").toLowerCase()}`)}${entry.value?`: ${String(entry.value)}`:""}`).join(" · ")}</small></div>{view==="OPEN"?<button className="primary-button" disabled={pending} onClick={() => setReviewing(item)}>{t("ai.review")}</button>:<StatusBadge tone={statusTone(item.status)}>{t(`ai.status.${item.status.toLowerCase()}`)}</StatusBadge>}</article>)}</div>{!visibleItems.length && <div className="empty-state"><span>{t(view==="OPEN"?"ai.empty":"ai.historyEmpty")}</span></div>}<Pagination page={data.page} totalPages={Math.max(1,Math.ceil(data.total/data.pageSize))} total={data.total} pageSize={data.pageSize} onPage={(page)=>void reload(page)} onPageSize={(pageSize)=>void reload(1,pageSize)}/></section>{reviewing&&<AccessibleDrawer pending={pending} title={t("ai.reviewTitle")} description={t("ai.reviewHelp")} onClose={()=>setReviewing(null)}><form onSubmit={decide}><label className="field"><span>{t("ai.decision")}</span><select name="decision" defaultValue="ACCEPTED" required><option value="ACCEPTED">{t("ai.accept")}</option><option value="EDITED">{t("ai.editAccept")}</option><option value="REJECTED">{t("ai.reject")}</option></select></label><label className="field"><span>{t("ai.finalZh")}</span><textarea name="finalZh" rows={3} defaultValue={reviewing.recommendationZh}/></label><label className="field"><span>{t("ai.finalEn")}</span><textarea name="finalEn" rows={3} defaultValue={reviewing.recommendationEn}/></label><label className="field"><span>{t("ai.reason")}</span><textarea name="reason" rows={3} minLength={3} required defaultValue={t("ai.acceptReason")}/></label><label className="checkbox-row"><input type="checkbox" name="createTask" defaultChecked/><span>{t("ai.createTask")}</span></label><InlineMessage type="info">{t("ai.evidenceHelp")}: {reviewing.evidence.map((entry)=>`${t(`ai.evidence.${String(entry.type??"unknown").toLowerCase()}`)}${entry.value?`: ${String(entry.value)}`:""}`).join(" · ")}</InlineMessage>{error&&<InlineMessage type="error">{error}</InlineMessage>}<div className="drawer-actions"><button type="button" className="secondary-button" disabled={pending} onClick={()=>setReviewing(null)}>{t("common.cancel")}</button><button className="primary-button" disabled={pending}>{pending?t("common.processing"):t("common.confirm")}</button></div></form></AccessibleDrawer>}{toast && <Toast message={toast} onClose={() => setToast("")}/>}</div>;
}
