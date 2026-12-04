import {NextResponse} from "next/server";
import {z} from "zod";
import {apiRoute,requireApiCapability} from "@/lib/api";
import {databaseJson} from "@/lib/db/gateway";
import type {CalendarRelation} from "@/lib/calendar-actions";
async function get(request:Request){
 await requireApiCapability("calendar.manage");const query=z.string().trim().max(80).safeParse(new URL(request.url).searchParams.get('q')??'');if(!query.success)return NextResponse.json({code:'INVALID_SEARCH'},{status:400});
 const customers=async(type:"CONTACT"|"ORGANIZATION"):Promise<CalendarRelation[]>=>{
  const rows=await databaseJson<Array<{id:string;label_zh:string;label_en:string}>>('/db/rpc/calendar_customer_options',
   {method:'POST',body:JSON.stringify({p_query:query.data,p_kind:type})});
  return rows.map(row=>({id:row.id,type,labelZh:row.label_zh,labelEn:row.label_en}));
 };
 const members=async():Promise<CalendarRelation[]>=>{
  const rows=await databaseJson<Array<{user_id:string;display_name_zh:string;display_name_en:string}>>('/db/rpc/list_calendar_members',
   {method:'POST',body:JSON.stringify({p_query:query.data})});
  return rows.map(row=>({id:row.user_id,type:'USER',labelZh:row.display_name_zh,labelEn:row.display_name_en}));
 };
 const results=await Promise.allSettled([customers('ORGANIZATION'),customers('CONTACT'),members()]);
 const items=results.flatMap(result=>result.status==='fulfilled'?result.value:[])
  .map(item=>({...item,value:item.type+':'+item.id}));
 if(results.every(result=>result.status==='rejected'))return NextResponse.json({code:'CALENDAR_RELATIONS_FAILED'},{status:503});
 return NextResponse.json({items,unavailable:results.some(result=>result.status==='rejected')},{headers:{'cache-control':'private, no-store'}});
}
export const GET=apiRoute(get,'CALENDAR_RELATIONS_FAILED');
