// ACCESS has no independent export approval. Only the leased EXPORT task may resolve references.
export async function commissionPrivacyRecords(request,job,enrollmentIds){
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
 if(!enrollmentIds.length)return [];
 if(!uuid.test(job.id)||!uuid.test(job.lease_token)||!enrollmentIds.every(id=>uuid.test(id)))throw Error("Invalid commission privacy scope");
 const entries=await request("/db/rpc/commission_privacy_references",{method:"POST",body:JSON.stringify({job_id:job.id,token:job.lease_token})});
 const enrolled=new Set(enrollmentIds);
 if(!Array.isArray(entries)||entries.some(e=>!e||Object.keys(e).length!==2||!enrolled.has(e.enrollment_id)||!["EARNED","REVERSAL"].includes(e.entry_type)))
   throw Error("Commission privacy scope mismatch");
 return entries.map(e=>["commission_accrual",e.enrollment_id,"entry_type",e.entry_type]);
}
