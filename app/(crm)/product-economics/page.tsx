import {localizedPageMetadata} from "@/lib/page-metadata";
import {requireCapability} from "@/lib/auth";
import {EconomicsWorkspace} from "@/components/economics-workspace";

export const generateMetadata=()=>localizedPageMetadata("ia.productEconomics");
export default async function Page(){
 await requireCapability("revenue.configuration.view");
 return <EconomicsWorkspace/>;
}
