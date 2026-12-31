import {renderDepartmentEmail,renderStudentEmail} from './acc-onboarding-email.js';
import {TASKS,TITLES,hash,mint,refCheck,feeApproval,describeFeeSelection,gate,gateRequired,onboardingReadiness,caseCreate,validateSettings,schedule,feePdf,validateCardPdf,seal,unseal,publicState,audit} from './acc-onboarding.js';
import {accProgrammeCode} from './acc-programme-directory.js';
import {timingSafeEqual} from 'node:crypto';
const eq=(k,v)=>k+'=eq.'+encodeURIComponent(v),now=()=>new Date().toISOString(),expiry=(days)=>new Date(Date.now()+days*86400000).toISOString();
const validToken=t=>/^[0-9a-f]{64}$/.test(String(t||''));
const tokenMatch=(t,h)=>validToken(t)&&validToken(h)&&timingSafeEqual(Buffer.from(hash(t),'hex'),Buffer.from(h,'hex'));
const taskCheck=k=>{if(!TASKS.includes(k))throw Error('Invalid department task.');return k};
const safeMail=x=>/^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(String(x||''));
const first=r=>Array.isArray(r)?r[0]:null;
const rowQuery=ref=>'acc_onboarding_cases?'+eq('reference_no',ref);
const staffActor='ACC Registry (authenticated administrator)';
const link=(ref,kind,token)=>'https://ipgs-admission-form.innovative.edu.my/onboarding-task.html#'+new URLSearchParams({ref,kind,token}).toString();
export function makeOnboardingService({db,sheets,secret,credentialEnabled=false,dispatchStudent=null}){
 async function caseRow(ref){return first(await db(rowQuery(ref)+'&limit=1'))}
 async function getSettings(){return first(await db('acc_onboarding_settings?id=eq.department&limit=1'))||{version:0,config:{}}}
 async function sources(ref){
  const [apps,wfs,admins]=await Promise.all([sheets('V2_APPLICATIONS'),sheets('V2_WORKFLOW'),db('acc_application_admin?'+eq('reference_no',ref)+'&limit=1')]);
  const app=apps.find(r=>r['Reference No']===ref);if(!app)throw Error('Application not found.');
  return {app,w:wfs.filter(r=>r['Reference No']===ref).at(-1)||{},admin:first(admins)||{}}
 }
 async function save(ref,old,state,action,actor){
  state=audit(state,action,actor);
  const data={state,version:(old?.version||0)+1,updated_at:now()};
  let r;
  if(old)r=await db(rowQuery(ref)+'&'+eq('version',old.version),'PATCH',data);
  else r=await db('acc_onboarding_cases','POST',[{reference_no:ref,...data}],'return=representation');
  if(!Array.isArray(r)||r.length!==1)throw Error('Record changed. Refresh and try again.');
  return r[0]
 }
 async function writeArtifact(ref,kind,payload,token,days=14){
  await db('acc_onboarding_artifacts?on_conflict=reference_no,kind','POST',[{reference_no:ref,kind,payload,token_hash:hash(token),expires_at:expiry(days),consumed_at:null,created_at:now()}])
 }
 async function checkGate(ref,requestedCode){
  ref=refCheck(ref);
  const {app,w,admin}=await sources(ref);
  // A recorded activation cannot be lost merely because introduction of a new control.
  if(String(admin.sky_activation_status||w['SKY Activation Status']).toUpperCase()==='ACTIVATED')return;
  if(!gateRequired(app))return;
  const r=await caseRow(ref);const selected=admin.sky_snapshot_fee_structure||w['Fee Group']||app['Fee Group'];gate(app,r?.state,selected);if(requestedCode)gate(app,r?.state,requestedCode);
  if(!selected)throw Error('Current fee structure is missing.');const master=await sheets('FEE_GROUP_MASTER');const verified=feeApproval(app,master,{feeCode:r.state.fee.code,verifiedTotal:String(r.state.fee.totalCents/100),evidence:r.state.fee.evidence,confirmed:true});if(verified.totalCents!==r.state.fee.totalCents)throw Error('Approved master fee amount changed. Reapprove fee structure.');
 }
 async function autoQueue(input,result){
  if(!result?.emailSent||!result.emailMessageId||result.matricNo!==input.matricNo)throw Error('Confirmed LOA delivery required.');
  const ref=refCheck(input.referenceNo),old=await caseRow(ref),state=old?.state||{};
  const [settings,dir]=await Promise.all([getSettings(),db('acc_programme_coordinators?select=*')]);
  const src={app:input.application,w:{...input.workflow,'Offer Letter Status':'ISSUED','Offer Email Status':'LIVE_SENT_1'},admin:{sky_activation_status:'ACTIVATED',sky_student_id:input.matricNo}};
  const next=caseCreate(src.app,src.w,src.admin,dir,settings.config,{...state,tasks:{}});
  const tasks={...state.tasks},messages=[];
  for(const kind of TASKS){
   const assigned=next.tasks[kind],prior=tasks[kind];
   if(prior?.status==='COMPLETED'||['SENT','MANUAL_SENT'].includes(prior?.notification))continue;
   const token=mint(),expires=expiry(7);
   tasks[kind]={...prior,...assigned,status:prior?.status||assigned.status,tokenHash:hash(token),tokenExpiresAt:expires,notification:'QUEUED'};delete tasks[kind].sealedDraft;
   const note={ACADEMIC:'Please acknowledge the academic handover and create the student’s Moodle account. Moodle will email the student automatically.',BURSARY:'Please verify the agreed fee arrangement and prepare the student’s payment schedule.',STUDENT_CARD:'Please use the passport photo and student details in the secure task page to prepare the e-Student Card, then upload the PDF.',INSTITUTIONAL_EMAIL:'Please create the institutional email account and submit the account details securely through the task page.'}[kind];
   messages.push({kind,recipient:assigned.email,subject:'[ACC '+ref+' '+kind+'] New Student – '+TITLES[kind],body:renderDepartmentEmail({kind,title:TITLES[kind],name:assigned.name,student:src.app['Student Name'],matric:input.matricNo,programme:src.app.Programme,intake:src.app.Intake,note,url:link(ref,kind,token)}),expires_at:expires});
  }
  const prepared=audit({...next,tasks},'AUTO_NOTIFICATION_QUEUED','ACC LOA');
  return db('rpc/acc_onboarding_queue_notifications','POST',{p_ref:ref,p_version:old?.version||0,p_state:prepared,p_messages:messages,p_programme:accProgrammeCode(src.app.Programme),p_loa_message:result.emailMessageId});
 }
 function studentMessage(ref,kind,token,src,settings){
  const subject={FEE_SCHEDULE:'Your IPGS Payment Schedule',STUDENT_CARD:'Your Electronic Student Identification Card',EMAIL_CREDENTIAL:'Your Institutional Email Account'}[kind];
  const guide=kind==='STUDENT_CARD'?([settings.cardGuide,'To request a physical student ID card, please complete the official application: https://forms.gle/rDVdXAbzenxnUEeRA'].filter(Boolean).join('\n')):kind==='EMAIL_CREDENTIAL'?(settings.itGuide||'Open your one-use link only when ready to copy the credentials and change the temporary password on first login.'):'Please review your payment commitments and contact IPGS Bursary if changes are required.';
  return {recipient:String(src.app['Personal Email']||'').trim(),subject,body:'Dear '+src.app['Student Name']+',\n\n'+subject+' is ready. Access it securely below.\n\n'+link(ref,kind,token)+'\n\n'+guide+'\n\nIPGS Registry',url:link(ref,kind,token),html:renderStudentEmail({kind,title:subject,name:src.app['Student Name'],guide:kind==='STUDENT_CARD'?settings.cardGuide:guide,url:link(ref,kind,token)})};
 }
 async function admin(data){
  const op=data.op;
  if(op==='settings')return {settings:(await getSettings()).config};
  if(op==='saveSettings'){
   const config=validateSettings(data.config||{}),prior=await getSettings();
   const saved=await db('acc_onboarding_settings?on_conflict=id','POST',[{id:'department',config,version:prior.version+1,updated_at:now()}]);if(!saved?.length)throw Error('Settings save failed.');
   return {settings:config};
  }
  const ref=refCheck(data.referenceNo),old=await caseRow(ref),state=old?.state||{},src=await sources(ref);
  if(op==='load'){
   const [master,settings,dir,events,outbox]=await Promise.all([sheets('FEE_GROUP_MASTER'),getSettings(),db('acc_programme_coordinators?select=*'),db('acc_onboarding_notification_events?'+eq('reference_no',ref)+'&select=status&limit=1'),db('acc_onboarding_notification_outbox?'+eq('reference_no',ref)+'&select=kind,status,sent_at,gmail_message_id')]);
   const readiness=onboardingReadiness(src.app,src.w,src.admin,dir,settings.config);
   const notifications=Object.fromEntries((outbox||[]).map(x=>[x.kind,{status:x.status,sentAt:x.sent_at||'',sendConfirmed:x.status==='SENT'&&!!x.gmail_message_id}]));
   return {readiness,notifications,feeSelection:describeFeeSelection(src.app,master,src.admin.sky_snapshot_fee_structure||src.w['Fee Group']||src.app['Fee Group']),notificationEvent:first(events)?.status||'',state:publicState(state),student:{name:src.app['Student Name'],programme:src.app.Programme,intake:src.app.Intake,matric:readiness.matric,registeredEmail:src.app['Personal Email']},settings:settings.config,credentialEnabled};
  }
  if(op==='approveFee'){
   const fee=feeApproval(src.app,await sheets('FEE_GROUP_MASTER'),data);
   const selected=String(src.admin.sky_snapshot_fee_structure||src.w['Fee Group']||src.app['Fee Group']||'').trim();
   if(selected!==fee.code)throw Error('Save matching Fee Structure in Prospect / Activation first.');
   if(state.tasks?.BURSARY?.status==='COMPLETED')throw Error('A payment schedule already exists. Review separately before changing the approved package.');
   const saved=await save(ref,old,{...state,fee},'FEE_APPROVED',staffActor);return {state:publicState(saved.state)}
  }
  if(op==='start'||op==='startAcademic'){
   const settings=(await getSettings()).config,dir=await db('acc_programme_coordinators?select=*');
   const next=caseCreate(src.app,src.w,src.admin,dir,settings,state,op==='startAcademic'?['ACADEMIC']:TASKS);
   const saved=await save(ref,old,next,'HANDOVER_CREATED',staffActor);return {state:publicState(saved.state)}
  }
  if(op==='taskLink'){
   const key=taskCheck(data.kind),task=state.tasks?.[key];if(!task)throw Error('Start handover first.');
   if(task.status==='COMPLETED')throw Error('Task already completed.');
   if(['QUEUED','SENDING'].includes(task.notification))throw Error('Automatic email is pending; do not regenerate its secure link.');
   if(['SENT','REVIEW_REQUIRED'].includes(task.notification)&&data.reissue!==true)throw Error('Confirm link reissue before replacing a possibly delivered notification.');
   const current=(await getSettings()).config,dir=await db('acc_programme_coordinators?select=*');
   const currentCase=caseCreate(src.app,src.w,src.admin,dir,current,{...state,tasks:{}},[key]);
   const assigned=currentCase.tasks[key];
   if(key==='ACADEMIC'&&task.sealedDraft&&task.email===assigned.email&&Date.parse(task.tokenExpiresAt)>Date.now()&&data.reissue!==true){
    if(!credentialEnabled)throw Error('Secure coordinator draft encryption is unavailable.');
    const draft=unseal(task.sealedDraft,secret);return {state:publicState(state),...draft};
   }
   if(key==='ACADEMIC'&&!credentialEnabled)throw Error('Secure coordinator draft encryption is unavailable.');
   if(key==='ACADEMIC'&&task.notification==='MANUAL_SENT'&&data.reissue!==true)throw Error('Coordinator email was marked sent. Confirm link reissue to replace it.');
   const token=mint(),next={...state,tasks:{...state.tasks,[key]:{...task,name:assigned.name,email:assigned.email,tokenHash:hash(token),tokenExpiresAt:expiry(7),notification:'LINK_PREPARED'}}};
   const draft={recipient:assigned.email,subject:'New Student – '+TITLES[key],body:'Dear '+assigned.name+',\n\nPlease complete the '+TITLES[key]+' task for '+src.app['Student Name']+' ('+state.matric+'), '+src.app.Programme+', '+src.app.Intake+'.\n\n'+({ACADEMIC:'Acknowledge student handover, then create the Moodle account. Moodle will send its own notification.',BURSARY:'Verify the agreed payment arrangement and prepare the payment schedule.',STUDENT_CARD:'Use the passport photo and Canva template in the secure action page. Upload the completed PDF.',INSTITUTIONAL_EMAIL:'Create the institutional account and submit a temporary password using the secure page.'}[key])+'\n\n'+link(ref,key,token)+'\n\nThis secure action link expires in 7 days. Do not forward it.\n\nIPGS Registry',url:link(ref,key,token)};
   if(key==='ACADEMIC')next.tasks[key].sealedDraft=seal(draft,secret);
   const r=await save(ref,old,next,'TASK_LINK_PREPARED '+key,staffActor);
   return {state:publicState(r.state),...draft};
  }
  if(op==='markAcademicSent'){
   const task=state.tasks?.ACADEMIC;
   if(!task||!task.sealedDraft||!['LINK_PREPARED','MANUAL_SENT'].includes(task.notification))throw Error('Prepare a coordinator email first.');
   if(data.confirmed!==true)throw Error('Confirm actual manual sending first.');
   if(task.notification==='MANUAL_SENT')return {state:publicState(state)};
   const next={...state,tasks:{...state.tasks,ACADEMIC:{...task,notification:'MANUAL_SENT',manualSentAt:now()}}};
   const r=await save(ref,old,next,'ACADEMIC_EMAIL_MANUALLY_REPORTED_SENT',staffActor);return {state:publicState(r.state)};
  }
  if(op==='studentLink'){
   const kind=String(data.kind||'');if(!['FEE_SCHEDULE','STUDENT_CARD','EMAIL_CREDENTIAL'].includes(kind))throw Error('Invalid delivery type.');
   const taskKind={FEE_SCHEDULE:'BURSARY',STUDENT_CARD:'STUDENT_CARD',EMAIL_CREDENTIAL:'INSTITUTIONAL_EMAIL'}[kind];
   if(['QUEUED','SENDING'].includes(state.tasks?.[taskKind]?.delivery))throw Error('Automatic student delivery is pending. Do not regenerate the link.');
   const r=first(await db('acc_onboarding_artifacts?'+eq('reference_no',ref)+'&'+eq('kind',kind)+'&select=kind,consumed_at,expires_at'));
   if(!r||r.consumed_at)throw Error('No available artifact.');if(!safeMail(src.app['Personal Email']))throw Error('Student registered email is missing or invalid.');
   const token=mint();const updated=await db('acc_onboarding_artifacts?'+eq('reference_no',ref)+'&'+eq('kind',kind)+'&consumed_at=is.null','PATCH',{token_hash:hash(token),expires_at:expiry(kind==='EMAIL_CREDENTIAL'?2:14)});
   if(!updated?.length)throw Error('Artifact changed; refresh.');
   return studentMessage(ref,kind,token,src,(await getSettings()).config);
  }
  throw Error('Unsupported onboarding action.')
 }
 async function tokenAction(data){
  const ref=refCheck(data.referenceNo),kind=String(data.kind||''),token=data.token,op=data.op;
  if(!validToken(token))throw Error('Invalid or expired link.');
  if(['FEE_SCHEDULE','STUDENT_CARD','EMAIL_CREDENTIAL'].includes(kind)&&op==='studentRead'){
   const r=first(await db('acc_onboarding_artifacts?'+eq('reference_no',ref)+'&'+eq('kind',kind)+'&limit=1'));
   if(!r||!tokenMatch(token,r.token_hash)||Date.parse(r.expires_at)<=Date.now()||r.consumed_at)throw Error('Invalid, expired or already used link.');
   if(kind==='EMAIL_CREDENTIAL'){
    const payload=unseal(r.payload,secret);
    const claim=await db('acc_onboarding_artifacts?'+eq('reference_no',ref)+'&'+eq('kind',kind)+'&'+eq('token_hash',r.token_hash)+'&consumed_at=is.null','PATCH',{consumed_at:now(),payload:'CONSUMED',token_hash:null});if(!claim?.length)throw Error('This link has already been used.');
    return {credential:payload};
   }
   return {pdf:r.payload,filename:kind==='FEE_SCHEDULE'?'Payment-Schedule.pdf':'E-Student-Card.pdf'}
  }
  taskCheck(kind);
  const old=await caseRow(ref),state=old?.state||{},task=state.tasks?.[kind];
  if(!task||!tokenMatch(token,task.tokenHash)||Date.parse(task.tokenExpiresAt)<=Date.now())throw Error('Invalid or expired task link.');
  const src=await sources(ref),settings=(await getSettings()).config;
  // Prevent former PIC from using a live link after mapping changes.
  const directory=await db('acc_programme_coordinators?select=*'),active=caseCreate(src.app,src.w,src.admin,directory,settings,{...state,tasks:{}},[kind]).tasks[kind];
  if(active.email!==task.email)throw Error('Assignment changed. Request a new secure link from Registry.');
  if(op==='taskView'){
   let photo='';try{const files=JSON.parse(src.app['Uploaded Files JSON']||'[]'),f=files.find(x=>x.field==='passportPhoto');if(f?.url&&/^https:\/\/drive\.google\.com\//.test(f.url))photo=f.url}catch{}
   // Only card PIC can view passport photo link. The existing Google Drive ACL still applies.
   return {title:TITLES[kind],student:{name:src.app['Student Name'],programme:src.app.Programme,intake:src.app.Intake,matric:state.matric,...(kind==='ACADEMIC'?{email:src.app['Personal Email']}:{}),...(kind==='STUDENT_CARD'?{photo}:{} )},status:task.status,handoverAccepted:!!task.handoverAccepted,fee:kind==='BURSARY'?state.fee:null,canvaUrl:kind==='STUDENT_CARD'?settings.canvaUrl:'',moodleUrl:kind==='ACADEMIC'?settings.moodleUrl:'',credentialEnabled};
  }
  if(op!=='taskComplete'||task.status==='COMPLETED')throw Error('Task already completed or invalid action.');
  let next={...task},artifact=null;
  if(kind==='ACADEMIC'){
   if(data.step==='ACCEPT'){next.handoverAccepted=next.handoverAccepted||now();next.status='IN_PROGRESS';next.notification='ACKNOWLEDGED'}
   else if(data.step==='LMS'&&task.handoverAccepted){next.lmsCreated=now();next.status='COMPLETED'}else throw Error('Acknowledge academic handover first.');
  }else if(kind==='BURSARY'){
   const s=schedule(state.fee,data),pdf=await feePdf(src.app,state.fee,s,state.matric);
   artifact={kind:'FEE_SCHEDULE',payload:pdf};next.schedule=s;next.status='COMPLETED';
  }else if(kind==='STUDENT_CARD'){
   artifact={kind:'STUDENT_CARD',payload:await validateCardPdf(data.pdf)};next.status='COMPLETED';
  }else if(kind==='INSTITUTIONAL_EMAIL'){
   if(!credentialEnabled)throw Error('Secure credential encryption is not configured.');
   const email=String(data.email||'').trim().toLowerCase(),password=String(data.password||'');
   if(!/^[a-z0-9._%+-]+@(?:[a-z0-9-]+\.)*innovative\.edu\.my$/.test(email)||password.length<8||password.length>200||!data.firstLoginChange)throw Error('Enter the official email, temporary password and confirm first-login change.');
   artifact={kind:'EMAIL_CREDENTIAL',payload:seal({email,password,changeOnLogin:true},secret)};next.account=email;next.status='COMPLETED';
  }
  if(artifact)next.delivery='QUEUED';
  if(next.status==='COMPLETED'){next.completedAt=now();delete next.tokenHash;delete next.tokenExpiresAt;delete next.sealedDraft}
  const nextState={...state,tasks:{...state.tasks,[kind]:next}};
  if(artifact){
   const token=mint(),final=audit(nextState,'TASK_COMPLETED '+kind,task.email),mail=studentMessage(ref,artifact.kind,token,src,settings);
   const delivery=await db('rpc/acc_onboarding_complete_and_queue_student','POST',{p_ref:ref,p_version:old.version,p_state:final,p_kind:artifact.kind,p_payload:artifact.payload,p_hash:hash(token),p_expires:expiry(artifact.kind==='EMAIL_CREDENTIAL'?2:14),p_recipient:mail.recipient,p_subject:'[ACC '+ref+' '+artifact.kind+'] '+mail.subject,p_body:mail.html});
   if(!['QUEUED','REVIEW_REQUIRED'].includes(delivery))throw Error('Record changed. Refresh and retry.');
   let deliveryStatus=delivery;
   if(delivery==='QUEUED'&&dispatchStudent)try{deliveryStatus=(await dispatchStudent(ref,artifact.kind))?.delivery||'QUEUED'}catch(_){console.error('ACC student dispatch unavailable; queued delivery remains available to backup');}
   return {status:next.status,delivery:deliveryStatus,message:deliveryStatus==='SENT'?'Task completed. Student email sent successfully.':deliveryStatus==='QUEUED'?'Task completed. Student email is being processed automatically.':'Task completed. Registry must review student email delivery.'};
  }else await save(ref,old,nextState,'TASK_'+next.status+' '+kind,task.email);
  return {status:next.status,message:next.status==='COMPLETED'?'Task completed. Registry delivery is pending where applicable.':'Academic handover acknowledged. Complete Moodle setup next.'}
 }
 return {admin,tokenAction,checkGate,autoQueue}
}

