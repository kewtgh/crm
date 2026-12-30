import {NextResponse} from "next/server";
import {apiRoute,parseUuid,requireApiCapability,ApiError} from "@/lib/api";
import {hasCapability} from "@/lib/capabilities";
import {databaseJson} from "@/lib/db/gateway";
import {loadCommunicationThread} from "@/lib/v220-repository";

type Family={id:string;name_zh:string;name_en:string};

async function get(request:Request){
  const user=await requireApiCapability("messages.view");
  const threadId=parseUuid(new URL(request.url).searchParams.get("threadId")??"","threadId");
  // Resolve the contact through the authorized thread, never a caller-supplied contact.
  const thread=await loadCommunicationThread(threadId,1,10).catch(()=>null);
  if(!thread?.contactId) throw new ApiError("COMMUNICATION_THREAD_NOT_FOUND",404);
  const id=parseUuid(thread.contactId);
  const [contact]=await databaseJson<Array<{owner_id:string|null;title:string;do_not_contact:boolean}>>(
    `/db/table/contacts?select=owner_id,title,do_not_contact&id=eq.${id}&archived_at=is.null&limit=1`);
  if(!contact) throw new ApiError("COMMUNICATION_THREAD_NOT_FOUND",404);
  const [consents,owners,members]=await Promise.all([
    databaseJson<Array<{status:string}>>(`/db/table/contact_consents?select=status&contact_id=eq.${id}&channel=eq.${encodeURIComponent(thread.channel)}&purpose=eq.${encodeURIComponent(thread.purpose)}&limit=1`),
    contact.owner_id?databaseJson<Array<{display_name_zh:string;display_name_en:string}>>(
      `/db/table/user_profiles?select=display_name_zh,display_name_en&user_id=eq.${contact.owner_id}&limit=1`):[],
    hasCapability(user.role,"education.view")?databaseJson<Array<{households:Family|null}>>(
      `/db/table/household_members?select=households:households!household_members_household_id_fkey(id,name_zh,name_en)&contact_id=eq.${id}&limit=5`):[]
  ]);
  return NextResponse.json({contactId:id,title:contact.title,owner:owners[0]??null,dnc:contact.do_not_contact,
    consent:consents[0]?.status??null,families:members.flatMap(row=>row.households?[row.households]:[])},
    {headers:{"Cache-Control":"private, no-store"}});
}
export const GET=apiRoute(get,"COMMUNICATION_LOAD_FAILED");
