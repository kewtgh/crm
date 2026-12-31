import {requireCapability} from "@/lib/auth";
import {CommissionWorkspace} from "@/components/commission-workspace";
import {databaseJson} from "@/lib/db/gateway";
import {z} from "zod";

export default async function Page({searchParams}:{searchParams:Promise<{organization?:string;view?:string}>}){
  await requireCapability("finance.view");
  const {organization,view}=await searchParams;
  const identity=z.uuid().safeParse(organization);
  const org=identity.success?identity.data:"";
  const [organizationName]=org?await databaseJson<{name_zh:string;name_en:string}[]>(
    `/db/table/organizations?select=name_zh,name_en&archived_at=is.null&id=eq.${org}&limit=1`
  ):[];
  return <CommissionWorkspace key={view+":"+org} agreementsOnly={view==="agreements"}
    openAccruals={view==="accruals"} initialOrganization={org} organizationName={organizationName}/>;
}
