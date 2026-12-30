import {localizedPageMetadata} from "@/lib/page-metadata";
import {requireCapability} from "@/lib/auth";
import {CostWorkspace} from "@/components/cost-workspace";

export const generateMetadata=()=>localizedPageMetadata("ia.productCosts");
export default async function Page(){
 await requireCapability("revenue.configuration.view");
 return <CostWorkspace/>;
}
