import { DataLoadError } from "@/components/data-state";
import { StudentsWorkspace } from "@/components/v200-workspaces";
import { StudentProgressWorkspace } from "@/components/student-progress";
import { requireCapability } from "@/lib/auth";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { getStudentDetail, listStudents } from "@/lib/v200-repository";
import { notFound } from "next/navigation";
import { z } from "zod";

export const generateMetadata = () => localizedPageMetadata("meta.students");
export default async function Page({searchParams}:{searchParams:Promise<{focus?:string;view?:string}>}) {
  await requireCapability("education.view");
  const {focus,view}=await searchParams;
  if (!focus && view==="tracking") return <StudentProgressWorkspace/>;
  let initialDetail=null;
  if (focus) {
    if (!z.uuid().safeParse(focus).success) notFound();
    try { initialDetail=await getStudentDetail(focus); }
    catch { return <DataLoadError/>; }
    if (!initialDetail) notFound();
  }
  const data = await listStudents().catch(() => null);
  return <div className="page-stack">{data ? <StudentsWorkspace key={focus??"directory"} initial={data} initialDetail={initialDetail}/> : <DataLoadError/>}</div>;
}
