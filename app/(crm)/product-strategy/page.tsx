import {localizedPageMetadata} from "@/lib/page-metadata";
import {requireCapability} from "@/lib/auth";
import {PlanningWorkspace} from "@/components/planning-workspace";

export const generateMetadata=()=>localizedPageMetadata("ia.strategy");
export default async function Page(){
 await requireCapability("catalog.manage");
 return <PlanningWorkspace/>;
}
