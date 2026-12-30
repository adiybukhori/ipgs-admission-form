/* Isolated interactive UAT only; no network, no live records, no actual credentials or PDFs persisted. */
(function(){
'use strict';
if(location.pathname!=='/onboarding-uat.html')return;
const key='acc-onboarding-uat-v3',titles={ACADEMIC:'Academic Handover & LMS',BURSARY:'Fee Schedule & Payment Arrangement',STUDENT_CARD:'Student Identification Card',INSTITUTIONAL_EMAIL:'Institutional Email Account'};
const student={name:'Adiy — DUMMY STUDENT',programme:'MBA - Master of Business Administration',intake:'January 2027',matric:'2799999'};
const fee={code:'MBA-UAT-DEMO',totalCents:1200000};
const $=id=>document.getElementById(id);
const read=()=>{try{return JSON.parse(localStorage.getItem(key)||'{}')}catch{return {}}};
const save=s=>localStorage.setItem(key,JSON.stringify(s));
const href=kind=>'/onboarding-uat.html?kind='+kind;
const banner=document.createElement('div');banner.className='info';banner.style.cssText='background:#fff4d4;border:1px solid #e4c87e;margin:16px 0;color:#664508;font-size:13px';banner.textContent='UAT ONLY — Same PIC screen as ACC, with isolated dummy data. Do not enter real passwords or student documents. All actions stay in this browser; no live ACC updates or emails.';
document.querySelector('header').after(banner);
function renderProgress(){
 const s=read(),p=$('uat-progress');p.replaceChildren();
 const h=document.createElement('h2');h.textContent='Dummy onboarding progress';h.style.fontSize='18px';p.append(h);
 for(const k of Object.keys(titles)){const row=document.createElement('p'),a=document.createElement('a');a.href=href(k);a.textContent=titles[k];row.append(a,' — '+(s[k]?.status||'PENDING'));p.append(row)}
 const guide=document.createElement('p');guide.textContent='Use the same dummy student across all four tasks. Completion status is stored only in this browser.';p.append(guide);
 const download=document.createElement('a');download.href='/assets/uat/acc-sample-card.pdf';download.textContent='Download dummy e-card PDF for upload test';download.download='';p.append(download);
 const btn=document.createElement('button');btn.textContent='Reset all dummy tasks';btn.style.display='block';btn.onclick=()=>{localStorage.removeItem(key);location.reload()};p.append(btn);
 if(s.BURSARY?.summary){const box=document.createElement('div');box.className='info';box.style.marginTop='16px';const title=document.createElement('b');title.textContent='Simulated schedule generated';box.append(title);for(const t of s.BURSARY.summary){const line=document.createElement('p');line.textContent=t;box.append(line)}p.append(box)}
}
const cents=v=>{if(!/^\d{1,8}(?:\.\d{1,2})?$/.test(String(v)))throw Error('Invalid amount.');return Math.round(Number(v)*100)};
function dateAdd(d,months){if(!/^20\d\d-\d\d-\d\d$/.test(d))throw Error('Valid first due date required.');const [y,m,day]=d.split('-').map(Number),dt=new Date(Date.UTC(y,m-1,day));if(dt.toISOString().slice(0,10)!==d)throw Error('Invalid date.');return new Date(Date.UTC(y,m-1+months,Math.min(day,new Date(Date.UTC(y,m+months,0)).getUTCDate()))).toISOString().slice(0,10)}
async function call(kind,op,data){
 if(!Object.hasOwn(titles,kind))throw Error('Invalid UAT task.');
 const state=read(),task=state[kind]||{status:'PENDING'};
 if(op==='taskView')return {title:titles[kind],student:{...student,...(kind==='ACADEMIC'?{email:'student.uat@example.invalid'}:kind==='STUDENT_CARD'?{photo:'/assets/uat/acc-sample-photo.html'}:{})},status:task.status,handoverAccepted:!!task.handoverAccepted,fee:kind==='BURSARY'?fee:null,credentialEnabled:true,moodleUrl:'',canvaUrl:''};
 if(op!=='taskComplete'||task.status==='COMPLETED')throw Error('Dummy task already completed or invalid action.');
 if(kind==='ACADEMIC'){
  if(data.step==='ACCEPT'&&!task.handoverAccepted){state[kind]={status:'IN_PROGRESS',handoverAccepted:true};save(state);return {status:'IN_PROGRESS',message:'UAT: Handover accepted. Confirm the simulated Moodle account next.'}}
  if(data.step!=='LMS'||!task.handoverAccepted)throw Error('Acknowledge academic handover first.');
 }else if(kind==='BURSARY'){
  const paid=cents(data.paid||'0'),balance=fee.totalCents-paid;if(balance<0)throw Error('Payment received exceeds approved fees.');
  const mode=data.mode;if(!['MONTHLY','SEMESTER','LUMP_SUM','KWSP'].includes(mode))throw Error('Invalid payment arrangement.');
  const count=['MONTHLY','SEMESTER'].includes(mode)?Number(data.count):1,interval=mode==='SEMESTER'?Number(data.interval):1;
  if(!Number.isInteger(count)||count<1||count>60||(balance!==0&&balance<count))throw Error('Invalid instalment count.');
  if(!Number.isInteger(interval)||interval<1||interval>12)throw Error('Invalid semester interval.');
  const base=Math.floor(balance/count),summary=[mode+' · Outstanding RM '+(balance/100).toFixed(2)];
  for(let i=0;i<count;i++)summary.push(dateAdd(data.firstDue,i*interval)+' — RM '+((i===count-1?balance-base*(count-1):base)/100).toFixed(2));
  state[kind]={status:'COMPLETED',summary};save(state);return {status:'COMPLETED',message:'UAT: Payment schedule generated locally. No email sent.'};
 }else if(kind==='STUDENT_CARD'){
  const raw=atob(data.pdf||'');if(raw.length<20||raw.length>2097152||!raw.startsWith('%PDF-')||!raw.slice(-1024).includes('%%EOF'))throw Error('Select a valid PDF under 2 MB.'); 
 }else if(kind==='INSTITUTIONAL_EMAIL'){
  if(!/^uat[._-][a-z0-9._-]+@innovative\.edu\.my$/i.test(data.email||'')||data.password!=='UAT-demo-2027'||!data.firstLoginChange)throw Error('For UAT only use uat.adiy@innovative.edu.my, password UAT-demo-2027, and tick first-login change. No real credentials.');
 }
 state[kind]={status:'COMPLETED',...(kind==='ACADEMIC'?{handoverAccepted:true}:{})};save(state);
 return {status:'COMPLETED',message:'UAT: Task completed. Dummy progress updated; no live record or email changed.'};
}
window.accOnboardingUat={call,renderProgress};
})();
