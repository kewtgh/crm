import type {PoolClient} from "pg";
import {ApiError} from "./api";
import {hasCapability} from "./capabilities";
import type {AppUser} from "./user";
import type {AppRole} from "./roles";

export function requireFinanceSession(user:AppUser) {
 if(user.aal!=="aal2")throw new ApiError("MFA_REQUIRED",403,undefined,{verification:user.mfaEnabled?"challenge":"setup"});
}

// Called only after the usual capabilities, live membership and session checks.
// Never probe a requested ID to explain its absence.
export async function missingEntity(db:PoolClient,role:AppRole,code:"COST_DENIED"|"ECON_DENIED",selected:boolean):Promise<never>{
 if(!hasCapability(role,"revenue.configuration.manage")||!["ADMIN","SUPER_ADMIN"].includes(role))throw new ApiError(code,403);
 const state=selected?"SELECTION":(await db.query("select public.revenue_configuration_state() as setup")).rows[0].setup;
 const reason=["EMPTY","DRAFT","IN_REVIEW","TIMEZONE","SELECTION"].includes(state)?state:"UNASSIGNED";
 throw new ApiError(code,403,undefined,{reason,configuration:true});
}
