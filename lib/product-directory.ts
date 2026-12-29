import { directorySql,buyersSql } from "./product-directory-query";
import { z } from "zod";
import { getCurrentSession } from "./auth";
import { withDatabaseContext } from "./db/context";
import { productRecords, type ProductRecord } from "./product-repository";

const page=z.coerce.number().int().min(1).max(100000).default(1);
export const directorySchema=z.strictObject({
  search:z.string().max(120).default(""), status:z.enum(["ALL","ACTIVE","DRAFT","PAUSED"]).default("ALL"),
  page, size:z.coerce.number().int().min(1).max(50).default(10), board:z.enum(["0","1"]).default("0"),
  ACTIVE:page, DRAFT:page, PAUSED:page, leaders:page, currency:z.string().regex(/^[A-Z]{3}$/).optional(),
  focus:z.uuid().optional()
});
export type Directory={
  items:ProductRecord[]; focus?:ProductRecord; leaders:ProductRecord[]; total:number;
  counts:Record<string,number>; filtered:Record<string,number>; customers:number; currencies:string[];
  units:string[]; unit:string; maximum:number; ranked:number;
};

export async function readDirectory(input:z.infer<typeof directorySchema>):Promise<Directory>{
  const session=await getCurrentSession();
  if(!session)throw new Error("UNAUTHORIZED");
  return withDatabaseContext({kind:"user",authorization:session.authorization},async client=>{
    const {rows:[data]}=await client.query(directorySql,
      [session.authorization.workspaceId,input.status,input.search,input.currency??null,input.board==="1",
        input.board==="1"?24:input.size,input.page,input.ACTIVE,input.DRAFT,input.PAUSED,input.leaders,input.focus??null]);
    const section=(n:number)=>productRecords((data.records??[]).filter((item:{section:number})=>item.section===n));
    return {items:section(1),leaders:section(2),focus:section(3)[0],total:data.total,counts:data.counts??{},filtered:data.filtered??{},
      customers:data.customers??0,currencies:data.currencies,units:data.units,unit:data.unit??"",maximum:Number(data.maximum),ranked:data.ranked};
  });
}

export async function readBuyers(id:string,page:number){
  const session=await getCurrentSession();
  if(!session)throw new Error("UNAUTHORIZED");
  return withDatabaseContext({kind:"user",authorization:session.authorization},async client=>{
    const {rows}=await client.query(buyersSql,[id,session.authorization.workspaceId,(page-1)*12]);
    return {items:rows,total:rows[0]?.total??0};
  });
}
