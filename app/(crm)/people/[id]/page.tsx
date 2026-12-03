import { ContactWorkspace } from "@/components/contact-workspace";
import { DataLoadError } from "@/components/data-state";
import { loadContactPrivacy } from "@/lib/phase2-repository";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { DatabaseRequestError } from "@/lib/db/gateway";
import { notFound } from "next/navigation";
import { z } from "zod";
export const generateMetadata=()=>localizedPageMetadata("meta.people");
export default async function Page({params}:{params:Promise<{id:string}>}){
  const {id}=await params;
  if (!z.uuid().safeParse(id).success) notFound();
  const data=await loadContactPrivacy(id).catch(error=>{
    if (error instanceof DatabaseRequestError && error.code === "CONTACT_NOT_FOUND") notFound();
    return null;
  });
  return data?<ContactWorkspace initial={data}/>:<DataLoadError/>;
}
