import {requireCapability} from "@/lib/auth";
import {ResearchWorkspace} from "@/components/research-workspace";

export default async function Page(){
  await requireCapability("education.view");
  return <ResearchWorkspace/>;
}
