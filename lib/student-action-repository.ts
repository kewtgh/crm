import {databaseJson} from "./db/gateway";
import {actionFilters,actionPage} from "./student-actions";

export async function studentActions(values:unknown,compact=false){
  const filters=actionFilters.parse(values);
  const data=await databaseJson("/db/rpc/student_lifecycle_actions",{method:"POST",body:JSON.stringify({filters:{...filters,compact}})});
  if(data===null&&filters.student)return null;
  return actionPage.parse(data);
}
