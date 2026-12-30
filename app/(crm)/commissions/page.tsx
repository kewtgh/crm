import {requireCapability} from "@/lib/auth";
import {CommissionWorkspace} from "@/components/commission-workspace";
import {z} from "zod";
export default async function Page({searchParams}:{searchParams:Promise<{organization?:string;view?:string}>}){await requireCapability("finance.view");const {organization,view}=await searchParams;return <CommissionWorkspace key={view} agreementsOnly={view==="agreements"} openAccruals={view==="accruals"} initialOrganization={z.uuid().safeParse(organization).success?organization:""}/>;}
