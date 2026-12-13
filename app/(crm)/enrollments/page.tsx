import {DataLoadError} from "@/components/data-state";
import {listOpportunities} from "@/lib/sales-repository";
import {readReportFilter} from "@/lib/management-trend-contract";
import { requireCapability } from "@/lib/auth";
import { z } from "zod";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { getEnrollment, listEnrollments } from "@/lib/enrollment-repository";
import { EnrollmentsWorkspace } from "@/components/enrollments-workspace";
export const generateMetadata = () => localizedPageMetadata("enrollments.title");
export default async function Page({searchParams}: {searchParams: Promise<Record<string,string|undefined>>}) {
  await requireCapability("education.view");
  const params = await searchParams, reportFilter=readReportFilter(params,"/enrollments"), student = z.uuid().safeParse(params.studentId), focus = z.uuid().safeParse(params.focus);
  const studentId = student.success ? student.data : undefined;
  const inbox=params.inbox==="1";
  if(inbox)await requireCapability("education.manage");
  if(params.opportunityId!==undefined)await requireCapability("opportunities.view");
  const scope=z.uuid().safeParse(params.opportunityId);
  const source=scope.success?(await listOpportunities({id:scope.data}).catch(()=>null))?.items[0]:undefined;
  if((params.opportunityId!==undefined&&!source)||(inbox&&(source||Object.keys(reportFilter).length)))return <DataLoadError/>;
  const opportunity=source&&{
    id:source.id,stage:source.stage,householdId:source.householdId,ownerId:source.ownerId,ownerZh:source.ownerZh,ownerEn:source.ownerEn,
    productId:source.productId,cohortId:source.cohortId,subjectEn:source.subjectEn,subjectZh:source.subjectZh,titleZh:source.titleZh,
    titleEn:source.titleEn,productZh:source.productZh,productEn:source.productEn,cohortZh:source.cohortZh,cohortEn:source.cohortEn,
  };
  const [initial, detail] = await Promise.all([listEnrollments({studentId,reportFilter,opportunityId:source?.id,inbox}).catch(() => null), focus.success ? getEnrollment(focus.data).catch(() => null) : Promise.resolve(null)]);
  if(params.focus!==undefined&&(!detail||(source&&source.id!==detail.opportunity_id)))return <DataLoadError/>;
  return <div className="page-stack"><EnrollmentsWorkspace key={JSON.stringify([source?.id,inbox,studentId,params.focus])} opportunity={opportunity} inbox={inbox} initialDetailTab={params.tab} initialReportFilter={reportFilter} initial={initial} initialDetail={detail} initialStudentId={studentId}/></div>;
}
