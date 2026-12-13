"use client";
import Link from "next/link";
import {FileText} from "lucide-react";
import {reportLink,type ReportType} from "@/lib/student-reports";
import {useI18n} from "./i18n-provider";
import {useCapability} from "./app-user-context";

export function ReportEntry({student,type,enrollment,service,feedback=false}:{student?:string;type?:ReportType;enrollment?:string;service?:string;feedback?:boolean}){
 const {locale}=useI18n(),en=locale==="en";
 const edit=useCapability("education.manage"),manager=useCapability("portal.decide");
 if(!edit||feedback&&!manager)return null;
 const url=student?reportLink(student):"/student-reports";
 const label=feedback?(en?"Review family feedback":"核对家长反馈"):type?(en?"Prepare report":"准备报告"):(en?"Student reports":"学生报告");
 return <Link className="secondary-button" href={url+(feedback?"?status=FEEDBACK":type?
   "&report=new&type="+type+(enrollment?"&enrollment="+enrollment:"")+(service?"&caseId="+service:""):"")}>
   <FileText size={16} aria-hidden/>{label}</Link>;
}
