import {cache} from "react";
import {getCurrentSession} from "./auth";
import {withAiActor} from "./ai/repository";

export const assignedWork=cache(async()=>{
 const a=await getCurrentSession();
 if(!a||a.authorization.aal!=="aal2"||!["OPERATIONS_MANAGER","OPERATIONS_SPECIALIST"].includes(a.authorization.role))return null;
 return withAiActor(a,async db=>(await db.query<{kind:"PLAN"|"USAGE"}>("select kind from public.assigned_product_work() limit 1")).rows[0]?.kind??null);
});
