// A scoped, atomic claim prevents the backup dispatcher and the live LOA worker sending twice.
export async function dispatchOnboardingForReference({db,call,referenceNo}){
 const health=await call('health',{});
 if(health?.onboardingMailRevision!==1||health.writeEnabled!==true)return {sent:0,backup:true};
 const claims=await db('rpc/acc_onboarding_claim_notification_for','POST',{p_ref:referenceNo});
 if(!Array.isArray(claims)||claims.length>4)throw Error('Invalid notification claim response');
 if(!claims.length)return {sent:0};
 let results=[];
 try{
  if(claims.some(c=>c.reference_no!==referenceNo||!c.claim_id||!c.body))throw Error('Invalid scoped notification claim');
  const response=await call('onboarding_send',{referenceNo,messages:claims.map(c=>({claimId:c.claim_id,kind:c.kind,recipient:c.recipient,subject:c.subject,body:c.body}))});
  if(Array.isArray(response?.results))results=response.results;
 }catch(_){console.error('ACC immediate onboarding delivery requires review');}
 let sent=0;
 for(const c of claims){
  const match=results.filter(r=>r.claimId===c.claim_id);
  const id=match.length===1&&typeof match[0].messageId==='string'&&match[0].messageId.length>=8?match[0].messageId:null;
  try{if(await db('rpc/acc_onboarding_finish_notification','POST',{p_claim:c.claim_id,p_message_id:id})===true&&id)sent++;}
  catch(_){console.error('ACC onboarding confirmation requires review');}
 }
 return {sent,claimed:claims.length};
}
