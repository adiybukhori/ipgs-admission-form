import assert from 'node:assert/strict';
import {describeFeeSelection,feeApproval,gateRequired,gate,schedule,feePdf,validatePdf,seal,unseal,validateSettings,caseCreate,publicState} from '../lib/acc-onboarding.js';
import {makeOnboardingService} from '../lib/acc-onboarding-service.js';
const ref='IUC-ADM-UAT-0001',app={'Reference No':ref,'Student Name':'Synthetic Student','Personal Email':'uat@example.invalid','Submitted At':'2027-01-01',Programme:'MBA - Master of Business Administration',Intake:'January 2027','Study Mode':'Full-Time','Uploaded Files JSON':'[]'};
const master=[{'Fee Group Code':'MBA-UAT','Active':'ACTIVE','Programme':app.Programme,'Study Mode':'Full-Time','Intake Scope':'January 2027','Total Fee':'12000.00'}];
const w={'Reference No':ref,'Fee Group':'MBA-UAT','SKY Activation Status':'ACTIVATED','SKY Student ID':'2701999','Offer Letter Status':'ISSUED','Offer Email Status':'LIVE_SENT_1'};
const directory=[{programme_code:'MBA',programme_name:'Master of Business Administration',level:'Master',coordinator_name:'Synthetic Coordinator',coordinator_email:'coordinator@innovative.edu.my',coordinator_role:'Programme Coordinator',is_active:true}];
const config=validateSettings({BURSARY:{name:'Synthetic Bursary',email:'bursary@innovative.edu.my'},STUDENT_CARD:{name:'Synthetic Card',email:'card@innovative.edu.my'},INSTITUTIONAL_EMAIL:{name:'Synthetic IT',email:'it@innovative.edu.my'},moodleUrl:'https://example.invalid',cardGuide:'Contact Registry'});
assert.equal(describeFeeSelection(app,master,'MBA-UAT').totalCents,1200000);assert.equal(describeFeeSelection(app,[{...master[0],'Total Fee':''}],'MBA-UAT').verificationRequired,true);assert.ok(describeFeeSelection(app,master,'').error);assert.ok(describeFeeSelection(app,master,'UNKNOWN').error);
const f=feeApproval(app,master,{feeCode:'MBA-UAT',confirmed:true});assert.equal(f.totalCents,1200000);assert.throws(()=>feeApproval(app,master,{feeCode:'X',confirmed:true}),/active/);assert.throws(()=>feeApproval(app,master,{feeCode:'MBA-UAT'}),/Confirm/);
assert.equal(gateRequired({'Submitted At':'2026-12-31T16:00:00Z'}),true);assert.equal(gateRequired({'Submitted At':'31/12/2026'}),false);assert.throws(()=>gate(app,{},'MBA-UAT'),/Approval/);assert.throws(()=>gate(app,{fee:f},'OTHER'),/changed/);gate(app,{fee:f},'MBA-UAT');
const s=schedule(f,{paid:'100',mode:'MONTHLY',count:3,firstDue:'2027-01-31'});assert.equal(s.entries[1].due,'2027-02-28');assert.equal(s.entries.reduce((n,r)=>n+r.amountCents,0),1190000);assert.throws(()=>schedule(f,{paid:'12001',mode:'LUMP_SUM',firstDue:'2027-01-01'}),/exceeds/);const pdf=await feePdf(app,f,s,'2701999');assert.equal(validatePdf(pdf),pdf);assert.throws(()=>validatePdf('abcd'),/Invalid/);
const key='a'.repeat(64),cipher=seal({password:'temporarypassword'},key);assert.ok(!cipher.includes('temporarypassword'));assert.equal(unseal(cipher,key).password,'temporarypassword');assert.throws(()=>unseal(cipher,'b'.repeat(64)));
let record=null,artifacts={},settings={id:'department',config,version:1};
const db=async(path,method='GET',data)=>{
 if(path.startsWith('acc_application_admin'))return [{}];
 if(path.startsWith('acc_onboarding_notification_events'))return [];
 if(path.startsWith('acc_programme_coordinators'))return directory;
 if(path.startsWith('acc_onboarding_settings')){if(method==='POST'){settings=data[0];return [settings]}return [settings]}
 if(path.startsWith('rpc/acc_onboarding_complete_and_queue_student')){if(record.version!==data.p_version)return false;assert.match(data.p_body,/^<!doctype html>/);assert.equal(data.p_body.includes('Request Physical Student ID Card'),data.p_kind==='STUDENT_CARD');assert.equal((data.p_body.match(/href=/g)||[]).length,data.p_kind==='STUDENT_CARD'?2:1);assert.ok(!data.p_body.includes('temporarypassword'));record={...record,version:record.version+1,state:structuredClone(data.p_state)};artifacts[data.p_kind]={reference_no:ref,kind:data.p_kind,payload:data.p_payload,token_hash:data.p_hash,expires_at:data.p_expires,consumed_at:null};return 'QUEUED'}
 if(path.startsWith('acc_onboarding_cases')){if(method==='GET')return record?[structuredClone(record)]:[];if(method==='POST'){assert.equal(record,null);record=structuredClone(data[0]);return [record]}if(method==='PATCH'){if(!path.includes('version=eq.'+record.version))return [];record={...record,...structuredClone(data)};return [record]}}
 if(path.startsWith('acc_onboarding_artifacts')){const kind=decodeURIComponent(path.match(/kind=eq\.([^&]+)/)?.[1]||''),a=artifacts[kind];if(!a)return [];if(method==='GET')return [structuredClone(a)];if(a.consumed_at)return [];Object.assign(a,data);return [a]}
 throw Error('Unexpected '+path)
};
const sheets=async k=>({'V2_APPLICATIONS':[app],'V2_WORKFLOW':[w],'FEE_GROUP_MASTER':master})[k]||[];
const service=makeOnboardingService({db,sheets,secret:key,credentialEnabled:true});
const admin=(op,data={})=>service.admin({op,referenceNo:ref,...data});
assert.equal((await admin('load')).feeSelection.code,'MBA-UAT');assert.equal((await admin('load')).feeSelection.totalCents,1200000);await admin('approveFee',{feeCode:'MBA-UAT',confirmed:true});await admin('start');assert.equal(Object.keys(record.state.tasks).length,4);
async function task(kind){const r=await admin('taskLink',{kind}),p=new URLSearchParams(new URL(r.url).hash.slice(1)),token=p.get('token');assert.equal(publicState(record.state).tasks[kind].tokenHash,undefined);
 const call=(op,data={})=>service.tokenAction({op,referenceNo:ref,kind,token,...data});await call('taskView');return call}
const acad=await task('ACADEMIC');await assert.rejects(()=>acad('taskComplete',{step:'LMS'}),/Acknowledge/);await acad('taskComplete',{step:'ACCEPT'});await acad('taskComplete',{step:'LMS'});await assert.rejects(()=>acad('taskView'),/expired/);
const bursar=await task('BURSARY');await bursar('taskComplete',{paid:'10',mode:'SEMESTER',count:3,interval:4,firstDue:'2027-01-31'});assert.equal(record.state.tasks.BURSARY.status,'COMPLETED');
const card=await task('STUDENT_CARD');await card('taskComplete',{pdf});assert.equal(record.state.tasks.STUDENT_CARD.delivery,'QUEUED');
const it=await task('INSTITUTIONAL_EMAIL');await it('taskComplete',{email:'uat@innovative.edu.my',password:'temporarypassword',firstLoginChange:true});assert.ok(!JSON.stringify(record).includes('temporarypassword'));assert.ok(!JSON.stringify(artifacts).includes('temporarypassword'));
record.state.tasks.INSTITUTIONAL_EMAIL.delivery='SENT';const mail=await admin('studentLink',{kind:'EMAIL_CREDENTIAL'}),token=new URLSearchParams(new URL(mail.url).hash.slice(1)).get('token');const data={op:'studentRead',referenceNo:ref,kind:'EMAIL_CREDENTIAL',token};assert.equal((await service.tokenAction(data)).credential.password,'temporarypassword');await assert.rejects(()=>service.tokenAction(data),/already used/);assert.equal(artifacts.EMAIL_CREDENTIAL.payload,'CONSUMED');
console.log('PASS: fee master validation, cutover gate, money/date calculations, PDF, all four department actions, LMS sequence, encrypted one-time credentials, redaction, duplicate link rejection. All synthetic, no network.');
