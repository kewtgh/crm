import {localizedPageMetadata} from "@/lib/page-metadata";
import {requireCapability} from "@/lib/auth";
import {ImprovementWorkspace} from "@/components/improvement-workspace";

export const generateMetadata = () => localizedPageMetadata("nav.research");

export default async function Page(){
 await requireCapability("education.view");
 return <ImprovementWorkspace/>;
}
