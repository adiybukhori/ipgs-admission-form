import {createHash,randomBytes,createCipheriv,createDecipheriv} from 'node:crypto';
import {PDFDocument,StandardFonts,rgb} from 'pdf-lib';
import {accResolveCoordinator} from './acc-programme-directory.js';
export const TASKS=['ACADEMIC','BURSARY','STUDENT_CARD','INSTITUTIONAL_EMAIL'];
export const TITLES={ACADEMIC:'Academic Handover & LMS',BURSARY:'Fee Schedule & Payment Arrangement',STUDENT_CARD:'Student Identification Card',INSTITUTIONAL_EMAIL:'Institutional Email Account'};
const str=v=>String(v??'').trim(),norm=v=>str(v).toLowerCase().replace(/[^a-z0-9]/g,'');
export const hash=v=>createHash('sha256').update(String(v)).digest('hex');
export const mint=()=>randomBytes(32).toString('hex');
const iso=()=>new Date().toISOString();
export function refCheck(ref){if(!/^IUC-ADM-[A-Za-z0-9-]{3,150}$/.test(str(ref)))throw Error('Invalid application reference.');return str(ref)}
export function safeUrl(value){if(!str(value))return '';const u=new URL(value);if(u.protocol!=='https:'||u.username||u.password)throw Error('HTTPS URL required.');return u.href}
function cents(v){const s=str(v).replace(/,/g,'');if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(s))throw Error('Invalid amount.');return Math.round(Number(s)*100)}
function feeMasterRow(app,master,code){
 const row=master.find(x=>str(x['Fee Group Code'])===code);
 if(!row||!['','ACTIVE','YES','TRUE','1'].includes(str(row.Active).toUpperCase()))throw Error('Select an active fee structure from ACC master.');
 for(const [key,field] of [['Programme','Programme'],['Study Mode','Study Mode'],['Intake Scope','Intake']]){
  const v=str(row[key]);if(v&&v.toUpperCase()!=='ALL'&&norm(v)!==norm(app[field]))throw Error('Fee structure '+key+' does not match the application.');
 }
 return row;
}
export function describeFeeSelection(app,master,value){
 const code=str(value);
 if(!code)return {code:'',error:'No Fee Structure saved in Prospect / Activation.'};
 try{const row=feeMasterRow(app,master,code),totalCents=str(row['Total Fee'])?cents(row['Total Fee']):null;if(totalCents!==null&&totalCents<=0)throw Error('Master fee must be positive.');return {code,name:str(row['Fee Structure Name']),totalCents,verificationRequired:totalCents===null}}catch(err){return {code,error:err.message}}
}
export function feeApproval(app,master,data){
 const code=str(data.feeCode),row=feeMasterRow(app,master,code);
 const total=str(row['Total Fee'])?cents(row['Total Fee']):cents(data.verifiedTotal);
 if(total<=0)throw Error('Approved total must be positive. Verify in SkyVialing.');
 if(!str(row['Total Fee'])&&!str(data.evidence))throw Error('Record the SkyVialing fee verification reference.');
 if(!data.confirmed)throw Error('Confirm this package was agreed and verified.');
 return {code,name:str(row['Fee Structure Name']),totalCents:total,source:str(row['Total Fee'])?'ACC_FEE_MASTER':'SKY_VERIFIED',evidence:str(data.evidence).slice(0,400),approvedAt:iso()};
}
export function gateRequired(app){const s=str(app?.['Submitted At']);let m=s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);if(m)return Number(m[3])>=2027;m=s.match(/^(\d{4})-/);if(!m)return false;const d=new Date(s);return /Z$|[+-]\d{2}:?\d{2}$/.test(s)&&Number.isFinite(+d)?Number(new Intl.DateTimeFormat('en-GB',{year:'numeric',timeZone:'Asia/Kuala_Lumpur'}).format(d))>=2027:Number(m[1])>=2027}
export function gate(app,state,code){if(!gateRequired(app))return;const fee=state?.fee;if(!fee?.approvedAt||!fee.code)throw Error('Fee Structure Approval required before activation.');if(code&&str(code)!==fee.code)throw Error('Fee structure changed after approval. Reapprove the current package.')}
export function validateSettings(input){
 const result={};for(const k of ['BURSARY','STUDENT_CARD','INSTITUTIONAL_EMAIL']){const x=input[k]||{},name=str(x.name),email=str(x.email).toLowerCase();if(!name&&!email)continue;if(name.length<2||name.length>160||!/^[-a-z0-9._%+]+@innovative\.edu\.my$/.test(email))throw Error('Enter official staff name and innovative.edu.my email for '+TITLES[k]);result[k]={name,email}}
 result.canvaUrl=safeUrl(input.canvaUrl);result.moodleUrl=safeUrl(input.moodleUrl);result.cardGuide=str(input.cardGuide).slice(0,3000);result.itGuide=str(input.itGuide).slice(0,3000);return result
}
export function onboardingReadiness(app,w,admin,coordinators,settings){
 const activated=str(admin?.sky_activation_status||w?.['SKY Activation Status']).toUpperCase()==='ACTIVATED';
 const matric=str(admin?.sky_student_id||w?.['SKY Student ID']||app?.['SKY Student ID']);
 const loaIssued=['ISSUED','SENT'].includes(str(w?.['Offer Letter Status']).toUpperCase());
 const loaSent=loaIssued&&/^(?:SENT|LIVE_SENT_[1-9]\d*|EMAIL_SENT|MANUAL_SENT|AUTO_SENT)$/.test(str(w?.['Offer Email Status']).toUpperCase());
 const routing={};try{const c=accResolveCoordinator(app.Programme,coordinators);routing.ACADEMIC={name:c.name,email:c.email,configured:true}}catch(err){routing.ACADEMIC={configured:false,error:err.message}}
 for(const k of TASKS.slice(1)){const p=settings[k];routing[k]=p?.name&&/^[-a-z0-9._%+]+@innovative\.edu\.my$/i.test(p?.email||'')?{name:p.name,email:p.email,configured:true}:{configured:false,error:'Configure PIC for '+TITLES[k]}}
 return {activated,matric,loaIssued,loaSent,ready:activated&&!!matric&&loaSent,feeGateRequired:gateRequired(app),routing};
}
export function caseCreate(app,w,admin,coordinators,settings,state,requiredTasks=TASKS){
 const readiness=onboardingReadiness(app,w,admin,coordinators,settings),{activated,matric,loaSent,routing}=readiness;
 if(!activated||!matric)throw Error('Verified SKY activation and matric number are required.');
 if(!loaSent)throw Error('Official LOA delivery must be recorded before handover.');
 const assigned=routing;
 const tasks={...state.tasks};for(const k of requiredTasks){if(!TASKS.includes(k))throw Error('Invalid department task.');if(tasks[k])continue;const pic=assigned[k];if(!pic?.configured)throw Error(pic?.error||'Configure PIC for '+TITLES[k]);tasks[k]={name:pic.name,email:pic.email,status:'PENDING',assignedAt:iso(),notification:'NOT_SENT'}}
 return {...state,matric,tasks,startedAt:state.startedAt||iso()}
}
function dateAdd(date,months){
 const m=str(date).match(/^(20\d\d)-(\d\d)-(\d\d)$/);if(!m)throw Error('Valid first due date required.');
 const y=+m[1],mo=+m[2]-1,d=+m[3],original=new Date(Date.UTC(y,mo,d));if(original.getUTCMonth()!==mo||original.getUTCDate()!==d)throw Error('Invalid due date.');
 return new Date(Date.UTC(y,mo+months,Math.min(d,new Date(Date.UTC(y,mo+months+1,0)).getUTCDate()))).toISOString().slice(0,10)
}
export function schedule(fee,data){
 if(!fee?.totalCents)throw Error('Approve fee structure first.');
 const paid=cents(data.paid||'0'),balance=fee.totalCents-paid;if(balance<0)throw Error('Payment received exceeds approved fees.');
 const mode=str(data.mode);if(!['MONTHLY','SEMESTER','LUMP_SUM','KWSP'].includes(mode))throw Error('Invalid payment arrangement.');
 const count=['MONTHLY','SEMESTER'].includes(mode)?Number(data.count):1;
 if(!Number.isInteger(count)||count<1||count>60||balance<count&&balance!==0)throw Error('Invalid instalment count.');
 const interval=mode==='SEMESTER'?Number(data.interval):1;if(!Number.isInteger(interval)||interval<1||interval>12)throw Error('Semester duration must be between 1 and 12 months.');
 const first=str(data.firstDue),base=Math.floor(balance/count);
 const entries=Array.from({length:count},(_,i)=>({due:dateAdd(first,i*interval),amountCents:i===count-1?balance-base*(count-1):base}));
 return {mode,paidCents:paid,balanceCents:balance,totalCents:fee.totalCents,entries,notes:str(data.notes).slice(0,500),createdAt:iso()}
}
export async function feePdf(app,fee,s,matric){
 const doc=await PDFDocument.create(),font=await doc.embedFont(StandardFonts.Helvetica),bold=await doc.embedFont(StandardFonts.HelveticaBold);
 const clean=v=>str(v).replace(/[^\x20-\x7e]/g,'?'),money=n=>'RM '+(n/100).toFixed(2);
 let page,y;
 function text(t,size=10,heavy=false){const safe=clean(t);page.drawText(safe.slice(0,105),{x:48,y,size,font:heavy?bold:font,color:rgb(.13,.12,.18)});y-=size+8}
 function newPage(){page=doc.addPage([595,842]);y=790;text('INNOVATIVE UNIVERSITY COLLEGE',15,true);text('Institute of Postgraduate Studies | Bursary',11);text('FEE PAYMENT SCHEDULE',18,true);text('Student: '+app['Student Name']+'   Matric: '+matric);text('Programme: '+app.Programme);text('Intake: '+app.Intake+'   Approved fee: '+fee.code);text('Arrangement: '+s.mode+'   Total: '+money(s.totalCents)+'   Paid: '+money(s.paidCents));text('Outstanding: '+money(s.balanceCents),12,true);if(s.mode==='KWSP')text('Expected payment only; subject to KWSP approval and actual receipt.');text('Due date                     Amount',11,true)}
 newPage();for(const e of s.entries){if(y<100)newPage();text(e.due+'                   '+money(e.amountCents))}text('For payment queries, contact IPGS Bursary. This is a schedule, not a receipt.');if(s.notes){for(const p of s.notes.match(/.{1,85}/g)||[]){if(y<100)newPage();text(p)}}
 return Buffer.from(await doc.save()).toString('base64')
}
export function validatePdf(value){if(typeof value!=='string'||value.length>2800000||!/^[A-Za-z0-9+/]+={0,2}$/.test(value))throw Error('Upload a PDF under 2 MB.');const b=Buffer.from(value,'base64');if(b.length>2097152||b.length<20||b.subarray(0,5).toString()!=='%PDF-'||!b.subarray(-1024).includes(Buffer.from('%%EOF')))throw Error('Invalid PDF.');return b.toString('base64')}
export async function validateCardPdf(value){const clean=validatePdf(value);try{const doc=await PDFDocument.load(Buffer.from(clean,'base64'),{ignoreEncryption:false,throwOnInvalidObject:true});if(doc.getPageCount()<1)throw Error('Empty PDF');return clean}catch{throw Error('Upload a readable, unencrypted PDF with at least one page.')}}
export function seal(payload,secret){if(!/^[0-9a-f]{64}$/.test(secret||''))throw Error('Credential encryption is not configured.');const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(secret,'hex'),iv),d=Buffer.concat([cipher.update(JSON.stringify(payload),'utf8'),cipher.final()]);return [iv.toString('hex'),cipher.getAuthTag().toString('hex'),d.toString('base64')].join('.')}
export function unseal(payload,secret){const [iv,tag,d]=payload.split('.'),c=createDecipheriv('aes-256-gcm',Buffer.from(secret,'hex'),Buffer.from(iv,'hex'));c.setAuthTag(Buffer.from(tag,'hex'));return JSON.parse(Buffer.concat([c.update(Buffer.from(d,'base64')),c.final()]).toString('utf8'))}
export function publicState(state){const copy=structuredClone(state||{});for(const t of Object.values(copy.tasks||{})){delete t.tokenHash;delete t.tokenExpiresAt;delete t.sealedDraft}return copy}
export function audit(state,action,actor){return {...state,audit:[...(state.audit||[]).slice(-99),{action,actor,at:iso()}]}}

