import {assignedWork} from "@/lib/assigned-work";
import {UsageDesk} from "@/components/usage-desk";
import {localizedPageMetadata} from "@/lib/page-metadata";
import {requireCapability} from "@/lib/auth";
import {OperationsWorkspace} from "@/components/operations-workspace";

export const generateMetadata=()=>localizedPageMetadata("ia.productOperations");
export default async function Page(){
 const work=await assignedWork();
 if(work==="USAGE")return <UsageDesk/>;
 if(!work)await requireCapability("catalog.manage");
 return <OperationsWorkspace/>;
}
