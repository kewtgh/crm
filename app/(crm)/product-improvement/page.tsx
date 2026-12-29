import {requireCapability} from "@/lib/auth";
import {ImprovementWorkspace} from "@/components/improvement-workspace";

export default async function Page(){
 await requireCapability("education.view");
 return <ImprovementWorkspace/>;
}
