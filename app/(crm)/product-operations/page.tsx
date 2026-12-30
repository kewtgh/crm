import {localizedPageMetadata} from "@/lib/page-metadata";
import {requireCapability} from "@/lib/auth";
import {OperationsWorkspace} from "@/components/operations-workspace";

export const generateMetadata=()=>localizedPageMetadata("ia.productOperations");
export default async function Page(){
 await requireCapability("catalog.manage");
 return <OperationsWorkspace/>;
}
