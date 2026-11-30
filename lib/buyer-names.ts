import {databaseJson} from "./db/gateway";

export type BuyerIdentity = {
  organization_id:string|null;
  household_id:string|null;
  buyer_contact_id:string|null;
};

type BuyerName = {id:string;buyer_type:string;name_zh:string;name_en:string};

export async function loadBuyerNames(rows:BuyerIdentity[]) {
  const ids=[...new Set(rows.map(row=>row.buyer_contact_id??row.household_id??row.organization_id))].filter(Boolean);
  const names=ids.length?await databaseJson<BuyerName[]>(`/db/table/financial_customer_names?id=in.(${ids.join(",")})`):[];
  const namesByBuyer=new Map(names.map(name=>[`${name.buyer_type}:${name.id}`,name]));
  return (buyer:BuyerIdentity)=>{
    if(buyer.buyer_contact_id)return namesByBuyer.get(`CONTACT:${buyer.buyer_contact_id}`);
    if(buyer.household_id)return namesByBuyer.get(`HOUSEHOLD:${buyer.household_id}`);
    return namesByBuyer.get(`ORGANIZATION:${buyer.organization_id}`);
  };
}
