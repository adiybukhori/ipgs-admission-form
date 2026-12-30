import assert from 'node:assert/strict';
import {makeOnboardingService} from '../lib/acc-onboarding-service.js';
import {departmentActions,renderStudentEmail} from '../lib/acc-onboarding-email.js';
import {hash,TASKS} from '../lib/acc-onboarding.js';
const ref='IUC-ADM-SYNTHETIC-0001',matric='2701999';
const input={referenceNo:ref,matricNo:matric,application:{'Student Name':'Synthetic Student',Programme:'MBA - Master of Business Administration',Intake:'January 2027'},workflow:{}};
const result={emailSent:true,emailMessageId:'synthetic-gmail-id',matricNo:matric};
const config=Object.fromEntries(TASKS.slice(1).map(k=>[k,{name:'Synthetic '+k,email:k.toLowerCase()+'@innovative.edu.my'}]));
let saved, calls=0;
const db=async(path,method,data)=>{
 if(path.startsWith('acc_onboarding_cases?'))return [];
 if(path.startsWith('acc_onboarding_settings?'))return [{config}];
 if(path.startsWith('acc_programme_coordinators?'))return [{programme_code:'MBA',programme_name:'Master of Business Administration',level:'Master',coordinator_name:'Synthetic Coordinator',coordinator_email:'synthetic@innovative.edu.my',coordinator_role:'MBA Coordinator',is_active:true}];
 if(path==='rpc/acc_onboarding_queue_notifications'){saved=data;calls++;return true}
 throw Error('Unexpected '+path)
};
const svc=makeOnboardingService({db,sheets:async()=>[]});
await assert.rejects(()=>svc.autoQueue(input,{...result,emailSent:false}),/Confirmed/);
assert.equal(calls,0);
assert.equal(await svc.autoQueue(input,result),true);
assert.equal(saved.p_messages.length,4);assert.equal(saved.p_programme,'MBA');
assert.equal(new Set(saved.p_messages.map(m=>m.recipient)).size,4);
for(const m of saved.p_messages){assert.ok(m.subject.includes(ref));const url=m.body.match(/href="(https:\/\/[^"]+)"/)[1].replaceAll('&amp;','&'),token=new URLSearchParams(new URL(url).hash.slice(1)).get('token');assert.equal(hash(token),saved.p_state.tasks[m.kind].tokenHash);assert.equal(saved.p_state.tasks[m.kind].notification,'QUEUED');assert.ok(m.body.includes('Synthetic Student'));assert.ok(!m.body.includes('password'));assert.ok(m.body.includes(departmentActions[m.kind].replaceAll('&','&amp;')));assert.ok(!m.body.includes('forms.gle'));assert.equal((m.body.match(/href=/g)||[]).length,1)}
assert.match(saved.p_messages.find(x=>x.kind==='ACADEMIC').body,/Moodle/);
assert.match(saved.p_messages.find(x=>x.kind==='STUDENT_CARD').body,/passport photo/);
console.log('PASS: confirmed LOA trigger, four separate mapped recipients, individual secure links, no failed LOA or unnecessary sensitive content; synthetic only.');

for(const kind of ['STUDENT_CARD','FEE_SCHEDULE','EMAIL_CREDENTIAL']){const html=renderStudentEmail({kind,title:'Your student document',name:'<Synthetic>',guide:'<script>',url:'https://ipgs-admission-form.innovative.edu.my/onboarding-task.html#ref='+ref+'&kind='+kind+'&token='+'a'.repeat(64)});assert.ok(html.includes('&lt;Synthetic&gt;')&&html.includes('&lt;script&gt;'));assert.equal(html.includes('Request Physical Student ID Card'),kind==='STUDENT_CARD');assert.equal((html.match(/href=/g)||[]).length,kind==='STUDENT_CARD'?2:1)}
