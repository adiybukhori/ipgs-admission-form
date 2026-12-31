import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import {dispatchStudentOnboarding} from '../lib/acc-onboarding-dispatch.js';
import {renderStudentEmail} from '../lib/acc-onboarding-email.js';
const referenceNo='IUC-ADM-SYNTHETIC-STUDENT',recipient='student@example.invalid';
const titles={FEE_SCHEDULE:'Your IPGS Payment Schedule',STUDENT_CARD:'Your Electronic Student Identification Card',EMAIL_CREDENTIAL:'Your Institutional Email Account'};
let sends=[],calls=[],claim;
const sandbox={Gmail:{Users:{Messages:{send:x=>{sends.push(x);return {id:'mock-gmail-'+sends.length}}}}},console};
vm.createContext(sandbox);vm.runInContext(fs.readFileSync(new URL('../gateway/acc-loa/Code.gs',import.meta.url),'utf8'),sandbox);
sandbox.gwRow_=(table)=>({record:table==='V2_WORKFLOW'?{'Offer Letter Status':'ISSUED','Offer Email Status':'LIVE_SENT_1'}:{'Personal Email':recipient}});
sandbox.gwMime_=p=>p;
const db=async(path,method,body)=>{calls.push({path,body});return path.endsWith('_for')?[claim]:true};
const call=async(op,p)=>op==='health'?{onboardingStudentMailRevision:1,writeEnabled:true}:sandbox.gwOnboardingStudentSend_(p);
for(const [kind,title] of Object.entries(titles)){
 claim={reference_no:referenceNo,kind,claim_id:'00000000-0000-4000-8000-000000000001',recipient,subject:'[ACC '+referenceNo+' '+kind+'] '+title,body:renderStudentEmail({kind,title,name:'Synthetic',guide:'Demo',url:'https://ipgs-admission-form.innovative.edu.my/onboarding-task.html#ref='+referenceNo+'&kind='+kind+'&token='+'a'.repeat(64)})};
 const out=await dispatchStudentOnboarding({db,call,referenceNo,kind});assert.equal(out.delivery,'SENT');assert.equal(calls.at(-2).body.p_kind,kind);assert.equal(calls.at(-1).body.p_message_id,'mock-gmail-'+sends.length);
}
assert.equal(sends.length,3);assert.ok(sends.every(x=>x.raw.recipient===recipient&&x.raw.cc.length===0));
assert.equal((await dispatchStudentOnboarding({db,call:async()=>({}),referenceNo,kind:claim.kind})).delivery,'QUEUED');
assert.equal((await dispatchStudentOnboarding({db,call:async(op)=>{if(op==='health')return {onboardingStudentMailRevision:1,writeEnabled:true};throw Error('Ambiguous')},referenceNo,kind:claim.kind})).delivery,'REVIEW_REQUIRED');
assert.equal(calls.at(-1).body.p_message_id,null);
assert.throws(()=>sandbox.gwOnboardingStudentSend_({referenceNo,message:{claimId:claim.claim_id,kind:claim.kind,recipient:'wrong@example.invalid',subject:claim.subject,body:claim.body}}));
assert.equal(sends.length,3);
assert.equal((await dispatchStudentOnboarding({db:async()=>[],call,referenceNo,kind:claim.kind})).delivery,'QUEUED');
console.log('PASS immediate 3 scoped student sends, verified recipient, no duplicate claim, fallback, ambiguous review; no real email.');
