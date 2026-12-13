import {requireCapability} from "@/lib/auth";
import {ReportWorkspace} from "@/components/report-workspace";

export default async function Page(){
 await requireCapability("education.manage");
 return <ReportWorkspace/>;
}
