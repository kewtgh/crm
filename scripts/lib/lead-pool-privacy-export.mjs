// Customer Contact removal does not erase staff assignment or Organization history.
// Lead context follows the explicit household membership or individual purchase relationship.
export async function leadPoolPrivacyRecords(request,workspaceId,householdIds,contactId,scopedLeads){
 const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
 if(!uuid.test(workspaceId)||!householdIds.every(id=>uuid.test(id))||(contactId&&!uuid.test(contactId)))throw Error('Invalid Lead privacy scope');
 const path=`/db/table/leads?workspace_id=eq.${workspaceId}&order=created_at`;
 if(scopedLeads?.some(row=>!['HOUSEHOLD','CONTACT'].includes(row.subject_type)))throw Error('Lead privacy scope mismatch');
 const [family,individual]=scopedLeads?[scopedLeads.filter(l=>l.subject_type==='HOUSEHOLD'),scopedLeads.filter(l=>l.subject_type==='CONTACT')]:await Promise.all([
  householdIds.length?request(`${path}&subject_type=eq.HOUSEHOLD&household_id=in.(${householdIds.join(',')})`):[],
  contactId?request(`${path}&subject_type=eq.CONTACT&buyer_contact_id=eq.${contactId}`):[],
 ]);
 if(family.some(l=>l.workspace_id!==workspaceId||l.subject_type!=='HOUSEHOLD'||!householdIds.includes(l.household_id))
   ||individual.some(l=>l.workspace_id!==workspaceId||l.subject_type!=='CONTACT'||l.buyer_contact_id!==contactId))throw Error('Lead privacy scope mismatch');
 const leads=[...family,...individual];
 const ids=leads.map(l=>l.id);if(!ids.every(id=>uuid.test(id)))throw Error('Invalid Lead privacy identity');
 const assignments=ids.length?await request(`/db/table/lead_assignment_history?workspace_id=eq.${workspaceId}&lead_id=in.(${ids.join(',')})&order=changed_at`):[];
 if(assignments.some(h=>h.workspace_id!==workspaceId||!ids.includes(h.lead_id)))throw Error('Lead assignment privacy scope mismatch');
 return{leads,assignments};
}
