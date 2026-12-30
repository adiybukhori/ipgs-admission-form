import assert from 'node:assert/strict';
import {feeApproval,gateRequired,gate,schedule,feePdf,validatePdf,seal,unseal,validateSettings,caseCreate,publicState} from '../lib/acc-onboarding.js';
import {makeOnboardingService} from '../lib/acc-onboarding-service.js';
const ref='IUC-ADM-UAT-0001',app={'Reference No':ref,'Student Name':'Synthetic Student','Personal Email':'uat@example.invalid','Submitted At':'2027-01-01',Programme:'MBA - Master of Business Administration',Intake:'January 2027','Study Mode':'Full-Time','Uploaded Files JSON':'[]'};
const master=[{'Fee Group Code':'MBA-UAT','Active':'ACTIVE','Programme':app.Programme,'Study Mode':'Full-Time','Intake Scope':'January 2027','Total Fee':'12000.00'}];
const w={'Reference No':ref,'Fee Group':'MBA-UAT','SKY Activation Status':'ACTIVATED','SKY Student ID':'2701999','Offer Letter Status':'ISSUED','Offer Email Status':'LIVE_SENT_1'};
const directory=[{programme_code:'MBA',programme_name:'Master of Business Administration',level:'Master',coordinator_name:'Synthetic Coordinator',coordinator_email:'coordinator@innovative.edu.my',coordinator_role:'Programme Coordinator',is_active:true}];
const config=validateSettings({BURSARY:{name:'Synthetic Bursary',email:'bursary@innovative.edu.my'},STUDENT_CARD:{name:'Synthetic Card',email:'card@innovative.edu.my'},INSTITUTIONAL_EMAIL:{name:'Synthetic IT',email:'it@innovative.edu.my'},moodleUrl:'https://example.invalid',cardGuide:'Contact Registry'});
const f=feeApproval(app,master,{feeCode:'MBA-UAT',confirmed:true});assert.equal(f.totalCents,1200000);assert.throws(()=>feeApproval(app,master,{feeCode:'X',confirmed:true}),/active/);assert.throws(()=>feeApproval(app,master,{feeCode:'MBA-UAT'}),/Confirm/);
assert.equal(gateRequired({'Submitted At':'2026-12-31T16:00:00Z'}),true);assert.equal(gateRequired({'Submitted At':'31/12/2026'}),false);assert.throws(()=>gate(app,{},'MBA-UAT'),/Approval/);assert.throws(()=>gate(app,{fee:f},'OTHER'),/changed/);gate(app,{fee:f},'MBA-UAT');
const s=schedule(f,{paid:'100',mode:'MONTHLY',count:3,firstDue:'2027-01-31'});assert.equal(s.entries[1].due,'2027-02-28');assert.equal(s.entries.reduce((n,r)=>n+r.amountCents,0),1190000);assert.throws(()=>schedule(f,{paid:'12001',mode:'LUMP_SUM',firstDue:'2027-01-01'}),/exceeds/);const pdf=await feePdf(app,f,s,'2701999');assert.equal(validatePdf(pdf),pdf);assert.throws(()=>validatePdf('abcd'),/Invalid/);
const key='a'.repeat(64),cipher=seal({password:'temporarypassword'},key);assert.ok(!cipher.includes('temporarypassword'));assert.equal(unseal(cipher,key).password,'temporarypassword');assert.throws(()=>unseal(cipher,'b'.repeat(64)));
let record=null,artifacts={},settings={id:'department',config,version:1};
const db=async(path,method='GET',data)=>{
 if(path.startsWith('acc_application_admin'))return [{}];
 if(path.startsWith('acc_programme_coordinators'))return directory;
 if(path.startsWith('acc_onboarding_settings')){if(method==='POST'){settings=data[0];return [settings]}return [settings]}
 if(path.startsWith('rpc/acc_onboarding_complete_and_queue_student')){if(record.version!==data.p_version)return false;record={...record,version:record.version+1,state:structuredClone(data.p_state)};artifacts[data.p_kind]={reference_no:ref,kind:data.p_kind,payload:data.p_payload,token_hash:data.p_hash,expires_at:data.p_expires,consumed_at:null};return 'QUEUED'}
 if(path.startsWith('acc_onboarding_cases')){if(method==='GET')return record?[structuredClone(record)]:[];if(method==='POST'){assert.equal(record,null);record=structuredClone(data[0]);return [record]}if(method==='PATCH'){if(!path.includes('version=eq.'+record.version))return [];record={...record,...structuredClone(data)};return [record]}}
 if(path.startsWith('acc_onboarding_artifacts')){const kind=decodeURIComponent(path.match(/kind=eq\.([^&]+)/)?.[1]||''),a=artifacts[kind];if(!a)return [];if(method==='GET')return [structuredClone(a)];if(a.consumed_at)return [];Object.assign(a,data);return [a]}
 throw Error('Unexpected '+path)
};
const sheets=async k=>({'V2_APPLICATIONS':[app],'V2_WORKFLOW':[w],'FEE_GROUP_MASTER':master})[k]||[];
const service=makeOnboardingService({db,sheets,secret:key,credentialEnabled:true});
const admin=(op,data={})=>service.admin({op,referenceNo:ref,...data});

await admin('approveFee',{feeCode:'MBA-UAT',confirmed:true});
for(const status of ['NOT_SENT','UNSENT','FAILED','PENDING','SENDING','NOT_DELIVERED']){
 w['Offer Email Status']=status;await assert.rejects(()=>admin('startAcademic'),/LOA delivery/);
}
w['Offer Email Status']='LIVE_SENT_1';
settings.config={moodleUrl:'https://example.invalid'};
await admin('startAcademic');
assert.deepEqual(Object.keys(record.state.tasks),['ACADEMIC']);
const first=await admin('taskLink',{kind:'ACADEMIC'});
assert.equal(first.recipient,'coordinator@innovative.edu.my');
assert.ok(first.body.startsWith('Dear Synthetic Coordinator,'));
assert.ok(first.body.includes('Synthetic Student (2701999)'));
assert.equal(first.state.tasks.ACADEMIC.sealedDraft,undefined);
assert.equal(first.state.tasks.ACADEMIC.tokenHash,undefined);
assert.ok(!JSON.stringify(record).includes(first.url));
const second=await admin('taskLink',{kind:'ACADEMIC'});
assert.equal(first.url,second.url);assert.equal(first.body,second.body);
await assert.rejects(()=>admin('markAcademicSent',{}),/Confirm/);
await admin('markAcademicSent',{confirmed:true});
assert.equal(record.state.tasks.ACADEMIC.notification,'MANUAL_SENT');
const third=await admin('taskLink',{kind:'ACADEMIC'});
assert.equal(first.url,third.url);
const p=new URLSearchParams(new URL(first.url).hash.slice(1));
const token=p.get('token');
const call=(op,data={})=>service.tokenAction({op,referenceNo:ref,kind:'ACADEMIC',token,...data});
assert.equal((await call('taskView')).student.name,'Synthetic Student');
await assert.rejects(()=>call('taskComplete',{step:'LMS'}),/Acknowledge/);
await call('taskComplete',{step:'ACCEPT'});
assert.equal(record.state.tasks.ACADEMIC.notification,'ACKNOWLEDGED');
await call('taskComplete',{step:'LMS'});
assert.equal(record.state.tasks.ACADEMIC.status,'COMPLETED');
assert.equal(record.state.tasks.ACADEMIC.sealedDraft,undefined);
await assert.rejects(()=>call('taskView'),/expired/);
assert.deepEqual(Object.keys(record.state.tasks),['ACADEMIC']);
console.log('PASS: strict LOA gate, independent Coordinator, encrypted immutable draft, no duplicate regeneration, manual sent confirmation, handover and LMS sequence, token retirement; no network.');
