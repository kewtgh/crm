import {StudentActions} from "@/components/student-actions";
import {hasCapability} from "@/lib/capabilities";
import { ActionCenterPage } from "@/components/action-center-page";
import { DataLoadError } from "@/components/data-state";
import { requireUser } from "@/lib/auth";
import { loadActionCenter } from "@/lib/action-center-repository";
import { localizedPageMetadata } from "@/lib/page-metadata";
export async function generateMetadata(){return localizedPageMetadata("meta.actionCenter");}
export default async function Page({searchParams}:{searchParams:Promise<{view?:string}>}){
  const user=await requireUser();
  if((await searchParams).view==="students"&&hasCapability(user.role,"education.view"))return <StudentActions/>;
  const snapshot=await loadActionCenter(user).catch(()=>null);return snapshot?<ActionCenterPage snapshot={snapshot}/>:<DataLoadError/>;}
