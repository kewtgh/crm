import { z } from "zod";
import { databaseJson, databaseRequest } from "./db/gateway";
import {
  type academicQuery, type academicCommand, assessmentPage, casePage, feedbackPage, goalPage,
  optionPage, summarySchema, trendPage,
} from "./academic-development";

const assessmentOrder = "assessed_on.desc,recorded_at.desc,id.asc";
const tablePath = (name: string, params: URLSearchParams) => "/db/table/"+name+"?"+params;

async function readPage(table: string, filters: URLSearchParams, page: number, pageSize=10) {
  const response=await databaseRequest(tablePath(table,filters),{
    dateOnly:true,headers:{Prefer:"count=exact",Range:`${(page-1)*pageSize}-${page*pageSize-1}`},
  });
  return {items:await response.json() as unknown[],page,pageSize,total:Number(response.headers.get("content-range")?.split("/")[1])};
}

async function academicSummary(student_id: string) {
  const latest = async (filters: Record<string,string>) => {
    const params=new URLSearchParams({student_id,order:assessmentOrder,state:"eq.CONFIRMED",limit:"1",...filters});
    return (await databaseJson<unknown[]>(tablePath("student_assessments",params),{dateOnly:true}))[0]??null;
  };
  const [recent,language,planned,goals,cases]=await Promise.all([
    latest({kind:"neq.LANGUAGE"}),latest({kind:"eq.LANGUAGE"}),latest({state:"eq.PLANNED",order:"assessed_on.asc,id.asc"}),
    readPage("student_academic_goals",new URLSearchParams({student_id,status:"eq.ACTIVE",case_status:"in.(ACTIVE,PLANNING)",order:"id.asc"}),1,1),
    databaseJson<Array<{next_review_on:string}>>(tablePath("student_success_records",new URLSearchParams({
      student_id,status:"in.(ACTIVE,PLANNING)",next_review_on:"not.is.null",order:"next_review_on.asc,id.asc",limit:"1",
    })),{dateOnly:true}),
  ]);
  return summarySchema.parse({recent,language,planned,active:goals.total,review:cases[0]?.next_review_on??null});
}

export async function readAcademicDevelopment(query:z.infer<typeof academicQuery>) {
  const {studentId,resource,page}=query;
  const visible=await databaseJson<unknown[]>("/db/table/students?select=id&id=eq."+studentId+"&limit=1");
  if(!visible.length)return null;
  const student_id="eq."+studentId;
  const params=new URLSearchParams({student_id});
  const search=(keys:string[])=>{
    const term=query.q?.replace(/[\\*,()%_]/g," ").trim();
    if(term)params.append("or","("+keys.map(key=>key+".ilike.*"+term+"*").join(",")+")");
  };
  switch(resource){
    case "summary": return academicSummary(student_id);
    case "cases":
      params.set("order","updated_at.desc,id.asc");
      params.set("status","in.(PLANNING,ACTIVE,PAUSED)");
      search(["cohort_name_zh","cohort_name_en","product_name_zh","product_name_en"]);
      return casePage.parse(await readPage("student_success_records",params,page,5));
    case "goals":
      params.set("order","target_on.asc.nullslast,id.asc");
      search(["title","cohort_name_en","cohort_name_zh"]);
      return goalPage.parse(await readPage("student_academic_goals",params,page));
    case "feedback":
      if(query.recordId)params.set("id","eq."+query.recordId);
      params.set("order","occurred_at.desc,id.asc");
      return feedbackPage.parse(await readPage("student_academic_feedback",params,page));
    case "history":
      params.set("order","revision.desc");params.set("id","eq."+query.recordId);
      return assessmentPage.parse(await readPage("student_assessment_history",params,page));
    case "trends":
      params.set("comparison_key","eq."+query.series);params.set("order","assessed_on.desc");
      return trendPage.parse(await readPage("student_academic_trends",params,page));
    case "options":
      params.set("order",assessmentOrder);params.set("state","neq.VOID");
      params.append("or","(enrollment_id.is.null,enrollment_id.eq."+query.enrollment+")");
      search(["name","dimension","edition","scale","term"]);
      return optionPage.parse(await readPage("student_assessments",params,page));
    case "assessments":
      if(query.recordId)params.set("id","eq."+query.recordId);
      params.set("order",assessmentOrder);
      search(["name","dimension","edition","scale","term"]);
      if(query.kind)params.set("kind","eq."+query.kind);
      if(query.placement)params.set("placement_id","eq."+query.placement);
      if(query.year)params.set("academic_year","eq."+query.year);
      if(query.from)params.append("assessed_on","gte."+query.from);
      if(query.to)params.append("assessed_on","lte."+query.to);
      return assessmentPage.parse(await readPage("student_assessments",params,page));
  }
}

export async function saveAcademicDevelopment(command:z.infer<typeof academicCommand>){
  const assessment=command.operation==="assessment";
  const result=await databaseJson<unknown>(assessment?"/db/rpc/save_student_assessment":"/db/rpc/save_academic_review",{
    method:"POST",body:JSON.stringify({target_student:command.studentId,record_id:command.id,data:command.data,
      p_request_key:command.requestKey,...(assessment?{expected_revision:command.expectedRevision}:{})}),
  });
  const receipt=z.object({id:z.literal(command.id),revision:z.number().int().positive()}).safeParse(result);
  if(!receipt.success)throw new Error("ACADEMIC_RECEIPT_UNCONFIRMED");
  return receipt.data;
}
