import {dispatchOnboardingForReference,dispatchStudentOnboarding} from '../lib/acc-onboarding-dispatch.js';
import {makeOnboardingService} from '../lib/acc-onboarding-service.js';
import {gateRequired} from '../lib/acc-onboarding.js';
import {accGatewayCall} from '../lib/loa-gateway.js';
import {prepareLoaRevision,normalizeStudyMode} from '../lib/loa-revision.js';
import {issueAccNativeLoa,accNativeLoaReadiness,accNativeLoaValidate} from '../lib/loa-native.js';
import {renderLegacyLoaEmail} from '../lib/loa-v1-email.js';
import {accResolveCoordinator,accValidateDirectoryRow} from '../lib/acc-programme-directory.js';
export const config = { maxDuration: 300 };
const V2_WEB_APP = 'https://script.google.com/macros/s/AKfycbxasT_HgtRSvTbR_bsa8p17Cm-C2PKn20Ok1kU-AyJmxiKX8kX5EGOtRLwVwNlAL7JB/exec';
const AUTH_WEB_APP = 'https://script.google.com/macros/s/AKfycbw22-UOsHkaap3dzU16aOjA6XFr7jWGr9qQPfp8F1CQrXboP7YdRZJKKJhHijC3us4/exec';

const ALLOWED_ACTIONS = new Set([
  'v2WorkflowDiagnostics','v2ListWorkflow','v2UpsertFeeStructure','v2SetFeeStructureStatus','v2UpsertAgent','v2AgentAdminStatus','v2UpdateStage','v2RunDocumentReview','v2RegeneratePgAdm01','v2CompleteManualDocumentReview','v2RunQualificationScreening','v2RunAutoAiScreening','v2CompleteManualQualificationScreening','v2RecordAiScreeningResult','v2ConfirmAiScreening','v2GenerateAiScreeningReport','v2RunComplianceDocumentQuality','v2SendDocumentReplacementRequest','v2SendMissingDocumentRequest','v2PrepareSacCoordination','v2PrepareIaCoordination','v2PreparePrerequisiteCoordination','v2PrepareOrientationForAccepted','v2RunOrientationSessionSupervisor','v2PrepareSkyActivation','v2PrepareAcademicHandover','v2PrepareStudentAccessDelivery','v2RunManagementIntelligence','v2AgenticStatus','v2GetAgentCaseState','v2AgentActionGateway','v2RecordAgentActivity','v2CreateHumanTask','v2ResolveHumanTask','v2ListOpenHumanTasks',
  'accIssueLoa','accRetryLoa','accLoaStatus','accSaveLoaRevision','accQueueLoaRevision','accLoaHistory','accSetStudyMode','accUpsertProgrammeCoordinator','v2PrepareAcceptancePack','v2ResendAcceptanceConfirmation','v2CreateSacSession','v2AssignSacCandidate','v2RemoveSacCandidate','v2PrepareSacPack','v2PrepareSacPackAsync','v2GetSacPackPrepareStatus','v2GetSacPackFile','v2SaveSacPackPdf','v2ListSacCandidates','v2RecordSacDecision','v2CreateSacSessionManual','v2UpdateSacSessionManual','v2DeleteSacSessionManual','v2SendSacCalendarInvitationManual','v2RecordSacDecisionManual','v2FinalizeSacSessionManual','v2SacManualPhase1Status','v2SacResultStatus','v2PrepareSacResultDocument','v2PreviewSacResult','v2SendSacResultEmail','v2UpdateAssessment','v2CreateOrientationSession','v2AssignOrientationBatch','v2SendOrientationInvitation','v2RemoveOrientationStudent','v2MoveOrientationStudent','v2UpdateOrientationAttendance','v2SendOrientationReminderNow','v2EndOrientationSession','v2EditOrientationSession','v2OpenOrientationAttendance','v2CloseOrientationAttendance','v2SetOrientationRecording','v2SendOrientationRecording','v2OrientationCompletionAssessment','v2CompleteOrientationAndGenerateReport','v2RegenerateOrientationReport','v2GetOrientationReportFile','v2CreateHandoverSession','v2AddHandoverStudents','v2SendHandoverSession','v2CreateAcademicHandoverBatch','v2ResendAcademicHandoverEmail','v2UpdateProvisioningTask','v2ResendProvisioningTaskEmails','v2SendStudentProvisioningAccess','v2RegistryUpsertProspect','v2RefreshFeeStructure','v2NotifyRegistryProspectReady','v2ActivateStudentInSky','v2SetApplicationAgent','v2MoveApplicationToActivated','v2ReturnApplicationFromActivated','v2ConfirmSkyActivationInAcc'
]);

async function validateDirectAdmin(password){
  if(!password)return false;
  const local=String(process.env.V2_ADMIN_API_PASSWORD||'');
  if(local&&local===String(password))return true;
  try{
    const r=await fetch(`${AUTH_WEB_APP}?action=applications&token=${encodeURIComponent(String(password))}&_=${Date.now()}`,{redirect:'follow'});
    const t=await r.text();const j=JSON.parse(t);return r.ok&&j?.ok===true;
  }catch(_){return false;}
}
async function callAppsScriptV2(action,data,password,updatedBy){
  // This bridge serves other legacy workflow actions only. LOA is ACC native.
  const token=String(process.env.V2_WORKFLOW_API_TOKEN||process.env.V2_ADMIN_API_PASSWORD||password||'').trim();
  const startedAt=Date.now();
  const r=await fetch(V2_WEB_APP,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action,token,data:data||{},updatedBy:updatedBy||'Admin Portal V2'}),redirect:'follow'});
  const text=await r.text();let parsed;try{parsed=JSON.parse(text)}catch(_){throw new Error(`Apps Script SAC backend returned HTTP ${r.status}.`)}
  if(!r.ok||!parsed||parsed.ok===false)throw new Error(parsed?.message||`Apps Script SAC backend returned HTTP ${r.status}.`);
  return {parsed,bridgeMs:Date.now()-startedAt};
}


const ACC_SPREADSHEET_ID='1O-Y-q7_q78xKM1p5e2C3EWyQfYr5rXvhO0oWbVaw5Mw';
function accParseCsv(text){
  const rows=[];let row=[],field='',quoted=false;
  for(let i=0;i<text.length;i++){
    const ch=text[i],next=text[i+1];
    if(ch==='"'){if(quoted&&next==='"'){field+='"';i++;}else quoted=!quoted;continue}
    if(ch===','&&!quoted){row.push(field);field='';continue}
    if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&next==='\n')i++;row.push(field);if(row.some(v=>String(v||'').trim()!==''))rows.push(row);row=[];field='';continue}
    field+=ch;
  }
  row.push(field);if(row.some(v=>String(v||'').trim()!==''))rows.push(row);
  if(!rows.length)return[];
  const headers=rows[0].map(x=>String(x||'').trim());
  return rows.slice(1).map(line=>Object.fromEntries(headers.map((h,i)=>[h,line[i]||''])));
}
async function accVerifiedSheetRows(sheet){
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const url='https://docs.google.com/spreadsheets/d/'+ACC_SPREADSHEET_ID+'/gviz/tq?tqx=out:csv&sheet='+encodeURIComponent(sheet)+'&_='+Date.now();
    const r=await fetch(url,{signal:controller.signal,redirect:'follow'});
    if(!r.ok)throw new Error('Could not verify '+sheet+' (HTTP '+r.status+').');
    const csv=await r.text(),rows=accParseCsv(csv);
    if(sheet==='AGENT_MASTER'?!csv.includes('Agent Code'):sheet==='FEE_GROUP_MASTER'?!csv.includes('Fee Group Code'):(!csv.includes('Reference No')&&!csv.includes('Reference')))throw new Error('Unexpected '+sheet+' data. Please refresh and retry.');
    return rows;
  }finally{clearTimeout(timer)}
}
async function accApplyAdminAction(action,data,password,updatedBy){
  if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e}
  if(!supabaseConfig())throw new Error('ACC Supabase is not configured.');
  const referenceNo=String(data?.referenceNo||'').trim();
  // Migrated V1 references are preserved verbatim in V2_APPLICATIONS.
  // Only SET_AGENT accepts those keys; all other action guards remain unchanged.
  if(action==='v2SetApplicationAgent'){
    if(!referenceNo||referenceNo.length>160||/[\x00-\x1f\x7f]/.test(referenceNo))throw new Error('Valid application reference is required.');
  }else if(!/^IUC-ADM-/i.test(referenceNo)||referenceNo.length>160)throw new Error('Valid V2 application reference is required.');
  const actor=String(updatedBy||'Registry Admin Portal V2').slice(0,160);
  if(action==='v2ConfirmSkyActivationInAcc'){
    // Registry confirms an activation already completed in external SkyVialing.
    // This action does NOT activate SkyVialing itself, complete acceptance or change SAC.
    const apps=await accVerifiedSheetRows('V2_APPLICATIONS');
    if(!apps.some(row=>String(row['Reference No']||row.Reference||'').trim()===referenceNo))
      throw new Error('Application not found. Please refresh.');
    const gateApp=apps.find(row=>String(row['Reference No']||row.Reference||'').trim()===referenceNo);
    if(gateRequired(gateApp))await onboardingService().checkGate(referenceNo);
    const skyStudentId=String(data?.skyStudentId||'').trim();
    const remarks=String(data?.remarks||'').trim();
    if(skyStudentId.length>120||remarks.length>1500)throw new Error('SKY Student ID or remarks too long.');
    const applied=await supabaseRequest('rpc/acc_confirm_sky_activation','POST',{
      p_reference_no:referenceNo,p_actor:actor,
      p_sky_student_id:skyStudentId||null,p_remarks:remarks||null
    });
    if(!applied||applied.sky_activation_status!=='ACTIVATED'||applied.reference_no!==referenceNo)
      throw new Error('Unable to persist SKY activation confirmation.');
    return {ok:true,...applied};
  }
  if(action==='v2MoveApplicationToActivated'){
    // Early activation can be verified directly by Registry in ACC even when
    // the legacy Prospect/Fee Structure workflow is incomplete.
    const localRows=await supabaseRequest('acc_application_admin?select=sky_activation_status&reference_no=eq.'+encodeURIComponent(referenceNo)+'&limit=1');
    const locallyConfirmed=Array.isArray(localRows)&&localRows.some(row=>String(row.sky_activation_status||'').toUpperCase()==='ACTIVATED');
    if(!locallyConfirmed){
      const rows=await accVerifiedSheetRows('V2_WORKFLOW');
      const w=rows.filter(row=>String(row['Reference No']||row.Reference||'').trim()===referenceNo).slice(-1)[0];
      if(!w||String(w['SKY Activation Status']||'').trim().toUpperCase()!=='ACTIVATED')
        throw new Error('Student must first be confirmed as Activated in SkyVialing.');
    }
    const applied=await supabaseRequest('rpc/acc_apply_application_admin_change','POST',{
      p_reference_no:referenceNo,p_action:'MOVE_TO_ACTIVATED',p_actor:actor,
      p_agent_code:null,p_agent_name:null
    });
    if(!applied||applied.moved_to_activated!==true)throw new Error('Could not persist move to Activated.');
    return {ok:true,...applied};
  }
  if(action==='v2ReturnApplicationFromActivated'){
    const applied=await supabaseRequest('rpc/acc_return_application','POST',{
      p_reference_no:referenceNo,p_actor:actor
    });
    if(!applied||applied.moved_to_activated!==false||applied.reference_no!==referenceNo)
      throw new Error('Could not return student to Applications.');
    return {ok:true,...applied};
  }
  if(action==='v2SetApplicationAgent'){
    const apps=await accVerifiedSheetRows('V2_APPLICATIONS');
    const matches=apps.filter(row=>String(row['Reference No']||row.Reference||'').trim()===referenceNo);
    if(matches.length!==1)throw new Error(matches.length?'Duplicate application reference. Please contact Registry.':'Application not found.');
    const code=String(data?.agentCode||'').trim();
    if(!code||code.length>80)throw new Error('Please select an agent / student category.');
    let name='Direct / Registry';
    if(code!=='DIRECT'){
      const agents=await accVerifiedSheetRows('AGENT_MASTER');
      const agent=agents.find(row=>String(row['Agent Code']||'').trim()===code);
      if(!agent)throw new Error('Agent code not found in ACC Agent Master.');
      name=String(agent['SkyVialing Student Category']||agent['Agent Name']||'').trim();
      if(!name)throw new Error('Agent name is missing in Agent Master.');
    }
    const applied=await supabaseRequest('rpc/acc_apply_application_admin_change','POST',{
      p_reference_no:referenceNo,p_action:'SET_AGENT',p_actor:actor,
      p_agent_code:code,p_agent_name:name
    });
    if(!applied||applied.reference_no!==referenceNo||applied.agent_code!==code||applied.agent_name!==name)throw new Error('Could not persist student category.');
    return {ok:true,...applied};
  }
  throw new Error('Unsupported ACC application action.');
}

async function recordInternalRemarkDirect(data,password,updatedBy){
  if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
  const ref=String(data?.referenceNo||'').trim();
  const eventType=String(data?.action||data?.activity||data?.type||'').toUpperCase();
  if(!ref)throw new Error('Reference No is required.');
  if(eventType!=='INTERNAL_REMARK')throw new Error('Direct activity write is limited to INTERNAL_REMARK.');
  const remark=String(data?.remark||data?.note||data?.message||data?.details||data?.summary||data?.data?.remark||'').trim();
  if(!remark)throw new Error('Remark is required.');
  const payload={
    remark,
    summary:String(data?.summary||remark),
    note:String(data?.note||remark),
    message:String(data?.message||remark),
    details:String(data?.details||remark),
    status:String(data?.status||'RECORDED'),
    caseTag:String(data?.['Case Tag']||data?.caseTag||data?.data?.caseTag||''),
    agentId:String(data?.agentId||'ADMIN_PORTAL'),
    executionId:String(data?.executionId||'')
  };
  const rows=await supabaseRequest('workflow_events','POST',[{
    reference_no:ref,event_type:'INTERNAL_REMARK',actor:updatedBy||'Admin Portal V2',
    source:'ADMIN_PORTAL_V2',payload
  }]);
  return {ok:true,referenceNo:ref,eventType:'INTERNAL_REMARK',remark,row:Array.isArray(rows)?rows[0]||null:null};
}
async function removeSacCandidateDirect(data,password,updatedBy){
  if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
  const legacy=String(data?.sessionId||data?.sacSessionId||'');
  const ref=String(data?.referenceNo||'');
  if(!legacy||!ref)throw new Error('SAC session and Reference No are required.');
  const session=await findSacSession(legacy);
  if(!session)throw new Error('SAC session not found in Supabase.');
  const removed=await supabaseRequest(`sac_candidates?sac_session_id=eq.${encodeURIComponent(session.id)}&reference_no=eq.${encodeURIComponent(ref)}`,'DELETE');
  await supabaseRequest('workflow_events','POST',[{reference_no:ref,event_type:'SAC_CANDIDATE_REMOVED',actor:updatedBy||'Admin Portal V2',source:'ADMIN_PORTAL_V2',payload:{sac_session_id:legacy}}]);
  return {ok:true,removed:Array.isArray(removed)?removed:[],referenceNo:ref,sessionId:legacy};
}




async function assignSacCandidateDirect(data,password,updatedBy){
  if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
  const legacy=String(data?.sessionId||data?.sacSessionId||'').trim();
  const ref=String(data?.referenceNo||'').trim();
  if(!legacy||!ref)throw new Error('SAC session and Reference No are required.');
  const session=await findSacSession(legacy);if(!session)throw new Error('SAC session not found in Supabase.');
  const existing=await supabaseRequest(`sac_candidates?select=id,sac_session_id&reference_no=eq.${encodeURIComponent(ref)}&limit=1`);
  if(Array.isArray(existing)&&existing.length){
    if(String(existing[0].sac_session_id)===String(session.id))return {ok:true,alreadyAssigned:true,referenceNo:ref,sessionId:legacy};
    throw new Error('This applicant is already assigned to another SAC session. Remove the applicant from that session first.');
  }
  const now=new Date().toISOString();
  const rows=await supabaseRequest('sac_candidates','POST',[{
    sac_session_id:session.id,reference_no:ref,
    student_name:String(data?.studentName||'').trim()||null,
    programme:String(data?.programme||'').trim()||null,
    screening_recommendation:String(data?.screeningRecommendation||'').trim()||null,
    decision:'PENDING',priority:'NORMAL',reviewer_remarks:String(data?.overrideBy||'').trim()||null,
    created_at:now,updated_at:now
  }]);
  await supabaseRequest('workflow_events','POST',[{reference_no:ref,event_type:'SAC_CANDIDATE_ASSIGNED',actor:updatedBy||'Admin Portal V2',source:'ADMIN_PORTAL_V2',payload:{sac_session_id:legacy}}]);
  return {ok:true,referenceNo:ref,sessionId:legacy,candidate:{'SAC Session ID':legacy,'Reference No':ref,'Student Name':String(data?.studentName||''),'Programme':String(data?.programme||''),'Decision':'PENDING'}};
}

async function updateSacSessionDirect(data,password,updatedBy){
  if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
  const legacy=String(data?.sessionId||data?.sacSessionId||'').trim();if(!legacy)throw new Error('SAC session is required.');
  const patch={updated_at:new Date().toISOString()};
  if(data?.name!==undefined)patch.sac_name=String(data.name||'').trim();
  if(data?.meetingDate!==undefined)patch.meeting_date=String(data.meetingDate||'').trim()||null;
  if(data?.meetingTime!==undefined)patch.meeting_time=String(data.meetingTime||'').trim()||null;
  if(data?.chairperson!==undefined)patch.chairperson=String(data.chairperson||'').trim()||null;
  if(data?.venueLink!==undefined)patch.venue=String(data.venueLink||'').trim()||null;
  if(data?.committeeEmails!==undefined)patch.committee_emails=String(data.committeeEmails||'').split(',').map(x=>x.trim()).filter(Boolean);
  const rows=await supabaseRequest(`sac_sessions?legacy_session_id=eq.${encodeURIComponent(legacy)}`,'PATCH',patch);
  if(!Array.isArray(rows)||!rows.length)throw new Error('SAC session not found in Supabase.');
  return {ok:true,sessionId:legacy};
}

async function createSacSessionDirect(data,password,updatedBy){
  if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
  const name=String(data?.name||data?.sacName||'').trim();
  const meetingDate=String(data?.meetingDate||'').trim();
  const meetingTime=String(data?.meetingTime||'10:00').trim();
  const chairperson=String(data?.chairperson||'').trim();
  const venue=String(data?.venueLink||data?.venue||'').trim();
  const committeeEmails=String(data?.committeeEmails||'').split(',').map(x=>x.trim()).filter(Boolean);
  if(!name||!meetingDate)throw new Error('SAC Name and Meeting Date are required.');
  const compact=meetingDate.replace(/-/g,'');
  const rand=Array.from(crypto.getRandomValues(new Uint8Array(3))).map(b=>b.toString(16).padStart(2,'0')).join('').toUpperCase();
  const legacy=`SAC-${compact}-${rand}`;
  const now=new Date().toISOString();
  const rows=await supabaseRequest('sac_sessions','POST',[{
    legacy_session_id:legacy,sac_name:name,meeting_date:meetingDate,meeting_time:meetingTime,
    status:'DRAFT',chairperson:chairperson||null,venue:venue||null,meeting_mode:'MANUAL',
    committee_emails:committeeEmails.length?committeeEmails:null,calendar_status:'NOT_CREATED',
    invitation_mode:'DISABLED',created_by:updatedBy||'Admin Portal V2',created_at:now,updated_at:now
  }]);
  const row=Array.isArray(rows)?rows[0]:null;
  return {ok:true,sessionId:legacy,session:{'SAC Session ID':legacy,'SAC Name':name,'Meeting Date':meetingDate,'Meeting Time':meetingTime,'Status':'DRAFT','Chairperson':chairperson,'Venue / Meeting Link':venue,'Meeting Mode':'MANUAL','Committee Emails':committeeEmails.join(', '),'Calendar Status':'NOT_CREATED','Invitation Mode':'DISABLED','Created At':now,'Created By':updatedBy||'Admin Portal V2'},invitation:{sent:false,reason:'DISABLED',mode:'DISABLED'}};
}

async function deleteSacSessionDirect(data,password,updatedBy){
  if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
  const legacy=String(data?.sessionId||data?.sacSessionId||'');
  if(!legacy)throw new Error('SAC session is required.');
  const session=await findSacSession(legacy);
  if(!session)throw new Error('SAC session not found in Supabase.');
  const members=await supabaseRequest(`sac_candidates?select=id&method=eq.ignore&sac_session_id=eq.${encodeURIComponent(session.id)}`.replace('&method=eq.ignore',''));
  if(Array.isArray(members)&&members.length)throw new Error('Remove all SAC participants before deleting this session.');
  const removed=await supabaseRequest(`sac_sessions?id=eq.${encodeURIComponent(session.id)}`,'DELETE');
  return {ok:true,sessionId:legacy,removed:Array.isArray(removed)?removed:[]};
}

async function supabaseRpc(fn,body){
 const cfg=supabaseConfig();if(!cfg)throw new Error('Supabase is not configured.');
 const r=await fetch(`${cfg.url}/rest/v1/rpc/${fn}`,{method:'POST',headers:{apikey:cfg.key,Authorization:`Bearer ${cfg.key}`,'Content-Type':'application/json'},body:JSON.stringify(body||{})});
 const t=await r.text();let j=null;try{j=t?JSON.parse(t):null}catch(_){}if(!r.ok)throw new Error(j?.message||`Supabase workflow RPC returned HTTP ${r.status}.`);return j;
}
async function verifyWorkflowState(referenceNo,expectedStage,expectedAssessment,expectedPrerequisite){
 const rows=await supabaseRequest(`workflow_state?select=current_stage,assessment_status,prerequisite_status,workflow_version&reference_no=eq.${encodeURIComponent(referenceNo)}&limit=1`);
 const row=Array.isArray(rows)?rows[0]:null;if(!row)return {ok:false,row:null};
 const ok=String(row.current_stage||'')===String(expectedStage||'')&&(!expectedAssessment||String(row.assessment_status||'')===String(expectedAssessment))&&(!expectedPrerequisite||String(row.prerequisite_status||'')===String(expectedPrerequisite));
 return {ok,row};
}
async function recordSacDecisionDirect(data,password,updatedBy){
 if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
 const legacy=String(data?.sessionId||data?.sacSessionId||'').trim(),ref=String(data?.referenceNo||'').trim(),decision=String(data?.decision||'').toUpperCase();
 if(!legacy||!ref||!decision)throw new Error('SAC session, Reference No and decision are required.');
 const expectedStage=decision==='DIRECT_ENTRY'?'ELIGIBLE_FOR_OFFER':decision==='INTERNAL_ASSESSMENT'?'INTERNAL_ASSESSMENT':decision==='REJECTED'?'REJECTED':'';
 const expectedAssessment=decision==='INTERNAL_ASSESSMENT'?'PENDING':'NOT_REQUIRED',expectedPrerequisite='NOT_REQUIRED';
 let r=null,verified=null;
 for(let attempt=1;attempt<=3;attempt++){
  r=await supabaseRpc('record_sac_decision_atomic',{p_legacy_session_id:legacy,p_reference_no:ref,p_decision:decision,p_actor:updatedBy||'Admin Portal V2',p_remarks:String(data?.remarks||'')});
  verified=await verifyWorkflowState(ref,expectedStage,expectedAssessment,expectedPrerequisite);if(verified.ok)break;
 }
 if(!verified?.ok)throw new Error('SAC decision was saved but workflow verification failed after 3 attempts. No downstream action was released.');
 return {...(r||{}),verified:true,workflowVersion:verified.row?.workflow_version||r?.workflowVersion,workflowSyncStatus:'SUPABASE_CANONICAL',canonicalWorkflowEngine:'SUPABASE',legacyWorkflowSyncStatus:r?.legacySyncStatus||'PENDING'};
}
async function recordAssessmentResultDirect(data,password,updatedBy){
 if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
 const ref=String(data?.referenceNo||'').trim(),typ=String(data?.assessmentType||'').toUpperCase(),res=String(data?.panelResult||'').toUpperCase();
 if(!ref||!typ||!res)throw new Error('Reference No, assessment type and panel result are required.');
 let expectedStage='',expectedAssessment='',expectedPrerequisite='';
 if(typ==='INTERNAL_ASSESSMENT'){
  if(res==='QUALIFIED'){expectedStage='ELIGIBLE_FOR_OFFER';expectedAssessment='QUALIFIED';expectedPrerequisite='NOT_REQUIRED';}
  else if(res==='PREREQUISITE_REQUIRED'){expectedStage='PREREQUISITE';expectedAssessment='PREREQUISITE_REQUIRED';expectedPrerequisite='PENDING';}
  else if(res==='NOT_QUALIFIED'){expectedStage='REJECTED';expectedAssessment='NOT_QUALIFIED';expectedPrerequisite='NOT_REQUIRED';}
 }else if(typ==='PREREQUISITE'){
  expectedStage=res==='QUALIFIED'?'ELIGIBLE_FOR_OFFER':res==='NOT_QUALIFIED'?'REJECTED':'';expectedPrerequisite=res;
 }
 let r=null,verified=null;
 for(let attempt=1;attempt<=3;attempt++){
  r=await supabaseRpc('record_assessment_result_atomic',{p_reference_no:ref,p_assessment_type:typ,p_panel_result:res,p_actor:updatedBy||'Admin Portal V2',p_remarks:String(data?.remarks||'')});
  verified=await verifyWorkflowState(ref,expectedStage,expectedAssessment,expectedPrerequisite);if(verified.ok)break;
 }
 if(!verified?.ok)throw new Error('Assessment result was saved but workflow verification failed after 3 attempts. No downstream action was released.');
 return {...(r||{}),verified:true,workflowVersion:verified.row?.workflow_version||r?.workflowVersion,workflowSyncStatus:'SUPABASE_CANONICAL',canonicalWorkflowEngine:'SUPABASE',legacyWorkflowSyncStatus:r?.legacySyncStatus||'PENDING'};
}

async function callV2(action, data, password, sessionId, updatedBy) {
  // One transport per command. Never replay a possibly completed write/email.
  try {
    const direct = await callAppsScriptV2(action, data, password, updatedBy);
    return {...direct, transport:'APPS_SCRIPT_DIRECT', bridgeWarning:null};
  } catch (cause) {
    const error = new Error('Workflow command failed. V2 backend: ' + String(cause?.message || 'failed'));
    error.code = /password|auth/i.test(String(cause?.message || '')) ? 'BACKEND_AUTH_FAILED' : 'V2_ACTION_FAILED';
    throw error;
  }
}

function supabaseConfig(){const url=String(process.env.SUPABASE_URL||process.env.NEXT_PUBLIC_SUPABASE_URL||'').replace(/\/$/,'');const key=String(process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_SECRET_KEY||'');return url&&key?{url,key}:null;}
async function supabaseRequest(path,method='GET',body,prefer='return=representation,resolution=merge-duplicates'){const cfg=supabaseConfig();if(!cfg)return null;const r=await fetch(`${cfg.url}/rest/v1/${path}`,{method,headers:{apikey:cfg.key,Authorization:`Bearer ${cfg.key}`,'Content-Type':'application/json',Prefer:prefer},body:body===undefined?undefined:JSON.stringify(body)});const t=await r.text();let p=null;try{p=t?JSON.parse(t):null}catch(_){}if(!r.ok)throw new Error(p?.message||`Supabase mirror HTTP ${r.status}`);return p;}
async function findSacSession(legacyId){const rows=await supabaseRequest(`sac_sessions?select=id,legacy_session_id&legacy_session_id=eq.${encodeURIComponent(String(legacyId||''))}&limit=1`);return Array.isArray(rows)?rows[0]:null;}
async function mirrorSacAction(action,data,result,updatedBy){
  if(!supabaseConfig())return;
  const payload=result?.result||result||{};
  if(action==='v2CreateSacSession'||action==='v2CreateSacSessionManual'){
    const row=payload.session||payload.sacSession||data||{};const legacy=row['SAC Session ID']||row.sessionId||row.sacSessionId||data?.sessionId||'';if(!legacy)return;
    await supabaseRequest('sac_sessions?on_conflict=legacy_session_id','POST',[{legacy_session_id:legacy,sac_name:row['SAC Name']||row.sacName||data?.sacName||`SAC ${legacy}`,meeting_date:row['Meeting Date']||row.meetingDate||data?.meetingDate||null,meeting_time:row['Meeting Time']||row.meetingTime||data?.meetingTime||null,status:row.Status||row.status||'DRAFT',chairperson:row.Chairperson||row.chairperson||data?.chairperson||null,venue:row['Venue / Meeting Link']||row.venue||data?.venue||null,meeting_mode:row['Meeting Mode']||row.meetingMode||data?.meetingMode||null,created_by:updatedBy||'Admin Portal V2',updated_at:new Date().toISOString()}]);return;
  }
  if(action==='v2AssignSacCandidate'){
    const candidate=payload.candidate||{};const legacy=candidate['SAC Session ID']||candidate.sessionId||data?.sessionId||'';const ref=candidate['Reference No']||candidate.referenceNo||data?.referenceNo||'';if(!legacy||!ref)return;const session=await findSacSession(legacy);if(!session)return;
    await supabaseRequest('sac_candidates?on_conflict=sac_session_id,reference_no','POST',[{sac_session_id:session.id,reference_no:ref,student_name:candidate['Student Name']||candidate.studentName||null,programme:candidate.Programme||candidate.programme||null,screening_recommendation:candidate['Screening Recommendation']||candidate.screeningRecommendation||null,decision:candidate.Decision||candidate.decision||'PENDING',priority:candidate.Priority||candidate.priority||'NORMAL',reviewer_remarks:candidate['Reviewer Remarks']||candidate.reviewerRemarks||null,form_01_url:candidate['Form 01 URL']||candidate.form01Url||null,transcript_url:candidate['Transcript URL']||candidate.transcriptUrl||null,certificate_url:candidate['Certificate URL']||candidate.certificateUrl||null,updated_at:new Date().toISOString()}]);return;
  }
  if(action==='v2RecordSacDecision'||action==='v2RecordSacDecisionManual'){
    const legacy=data?.sessionId||data?.sacSessionId||payload?.candidate?.['SAC Session ID']||'';const ref=data?.referenceNo||payload?.candidate?.['Reference No']||'';const decision=data?.decision||payload?.candidate?.Decision||payload?.decision||'';if(!ref||!decision)return;
    let path=`sac_candidates?reference_no=eq.${encodeURIComponent(ref)}`;if(legacy){const session=await findSacSession(legacy);if(session)path+=`&sac_session_id=eq.${encodeURIComponent(session.id)}`;}
    await supabaseRequest(path,'PATCH',{decision,reviewer_remarks:data?.remarks||data?.reviewerRemarks||null,decision_by:updatedBy||'Admin Portal V2',decision_at:new Date().toISOString(),updated_at:new Date().toISOString()});return;
  }
  if(action==='v2UpdateSacSessionManual'){
    const legacy=data?.sessionId||data?.sacSessionId||'';if(!legacy)return;await supabaseRequest(`sac_sessions?legacy_session_id=eq.${encodeURIComponent(legacy)}`,'PATCH',{sac_name:data?.sacName||undefined,meeting_date:data?.meetingDate||undefined,meeting_time:data?.meetingTime||undefined,chairperson:data?.chairperson||undefined,venue:data?.venue||undefined,meeting_mode:data?.meetingMode||undefined,updated_at:new Date().toISOString()});return;
  }
  if(action==='v2DeleteSacSessionManual'){
    const legacy=data?.sessionId||data?.sacSessionId||'';if(legacy)await supabaseRequest(`sac_sessions?legacy_session_id=eq.${encodeURIComponent(legacy)}`,'DELETE');return;
  }
  if(action==='v2FinalizeSacSessionManual'){
    const legacy=data?.sessionId||data?.sacSessionId||'';if(legacy)await supabaseRequest(`sac_sessions?legacy_session_id=eq.${encodeURIComponent(legacy)}`,'PATCH',{status:'FINALISED',finalised_at:new Date().toISOString(),updated_at:new Date().toISOString()});
  }
}

async function accLoaInput(referenceNo,requestedMatric,revisionPreflight=false){
      const [apps,workflows,adminRows]=await Promise.all([
        accVerifiedSheetRows('V2_APPLICATIONS'),
        accVerifiedSheetRows('V2_WORKFLOW'),
        supabaseRequest('acc_application_admin?select=reference_no,sky_activation_status,sky_student_id&reference_no=eq.'+encodeURIComponent(referenceNo)+'&limit=1')
      ]);
      const application=apps.find(x=>String(x['Reference No']||'').trim()===referenceNo);
      if(!application)throw new Error('Application not found.');
      const workflow=workflows.filter(x=>String(x['Reference No']||'').trim()===referenceNo).slice(-1)[0]||{};
      const admin=Array.isArray(adminRows)?adminRows[0]||{}:{};
      if(String(admin.sky_activation_status||'').toUpperCase()!=='ACTIVATED')
        throw new Error('Registry must first confirm SKY activation and matric number in ACC.');
      const matric=String(admin.sky_student_id||'').trim();
      if(!/^\d{7}$/.test(matric)||String(requestedMatric||'').trim()!==matric)
        throw new Error('SKY matric number differs from the Registry-confirmed ACC record.');
      // Fail closed: only the authoritative, active ACC Directory can select PIC.
      // No fallback to source-code mappings, email preview seeds, or generic Registry.
      const directory=await supabaseRequest('acc_programme_coordinators?select=programme_code,programme_name,level,coordinator_name,coordinator_email,coordinator_role,is_active');
      if(!Array.isArray(directory))throw new Error('Coordinator Directory cannot be verified. No LOA issued.');
      const coordinator=accResolveCoordinator(application.Programme,directory);
  const checkedWorkflow=revisionPreflight?{...workflow,'Offer Letter Status':'NOT_ISSUED','Offer Letter PDF URL':'','Offer Letter Issued At':''}:workflow;
  const prepared=accNativeLoaValidate({referenceNo,matricNo:matric,application,workflow:checkedWorkflow});
  return {referenceNo,matricNo:matric,application,workflow,coordinator,prepared};
}


function stableRevisionJson(x){return JSON.stringify(x,(_k,v)=>v&&typeof v==='object'&&!Array.isArray(v)?Object.fromEntries(Object.keys(v).sort().map(k=>[k,v[k]])):v);}
function accRevisionEnabled(){return process.env.ACC_LOA_REVISION_READY==='true'&&process.env.ACC_LOA_QUEUE_READY==='true'&&accNativeLoaReadiness().ready;}
async function accRevisionPlan(ref,data,{running=false}={}){
 if(!accRevisionEnabled()||!/^IUC-ADM-[A-Za-z0-9-]{3,160}$/.test(ref))throw Error('Revised LOA is not enabled.');
 const [ls,js]=await Promise.all([supabaseRequest('acc_loa_issuance?select=*&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1'),supabaseRequest('acc_loa_jobs?select=*&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1')]);
 if(!Array.isArray(ls)||ls.length!==1||!Array.isArray(js))throw Error('Prior LOA not verified');
 const ledger=ls[0],job=js[0]||null,input=await accLoaInput(ref,ledger.matric_no,true);
 if(!running&&normalizeStudyMode(data.expectedStudyMode)!==input.prepared.studyMode)throw Error('Current Study Mode changed; refresh first');
 if(running&&(!job||job.status!=='RUNNING'||job.kind!=='REVISE'))throw Error('No revision job claimed');
 const plan=prepareLoaRevision({referenceNo:ref,application:input.application,workflow:input.workflow,ledger,job:running?null:job,nextStudyMode:data.studyMode,reason:data.reason,registryConfirmed:data.registryConfirmed===true,revision:Number(ledger.revision||1)});
 const cc=JSON.parse(process.env.ACC_LOA_CC_ROUTING_JSON||'{}')[input.prepared.code];
 if(!Array.isArray(cc)||cc.length!==1||cc[0].toLowerCase()!==input.coordinator.email)throw Error('Coordinator routing not verified');
 return plan;
}
async function accPrepareRevisionJob(job){
 if(!accRevisionEnabled()||!process.env.V2_WORKFLOW_API_TOKEN)throw Error('Revision backend not configured');
 const ref=job.reference_no,revision=Number(job.revision);
 const drafts=await supabaseRequest('acc_loa_revision_requests?select=plan,state,revision&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1');
 const d=drafts?.[0];if(!d||d.state!=='QUEUED'||d.revision!==revision||d.plan.nextStudyMode!==job.study_mode)throw Error('Revision draft not verified');
 const p=d.plan,now=await accRevisionPlan(ref,{studyMode:p.nextStudyMode,reason:p.reason,registryConfirmed:p.registryConfirmed},{running:true});
 if(stableRevisionJson(now)!==stableRevisionJson(p))throw Error('Prior offer or acceptance changed; Registry review required');
 const health=await accGatewayCall(process.env,'health',{});
 if(health?.loaRevisionSupport!==1||health?.writeEnabled!==true)throw Error('Revision gateway not ready');
 if(await supabaseRequest('rpc/acc_loa_archive_revision','POST',{p_ref:ref,p_revision:revision})!==true)throw Error('Original LOA not archived');
 const bridge=await callAppsScriptV2('v2PrepareAccLoaRevision',p,'','Registry LOA Revision');
 if(bridge.parsed?.tokenRevoked!==true||bridge.parsed.revision!==revision||bridge.parsed.studyMode!==job.study_mode||bridge.parsed.reviewFilesRemaining!==0)throw Error('Revision reset requires manual review');
 const input=await accLoaInput(ref,job.matric_no);
 if(input.prepared.studyMode!==job.study_mode||input.workflow['Offer Letter Remarks']!=='ACC revised LOA preparing; Revision R'+String(revision).padStart(2,'0')||input.workflow['Acceptance Token Hash']||input.workflow['Acceptance Signing URL'])throw Error('Revision reset not independently verified');
 if(await supabaseRequest('rpc/acc_loa_release_revision_ledger','POST',{p_ref:ref,p_revision:revision})!==true)throw Error('Prior ledger not safely released');
 return input;
}
async function accLoaWorker(body,res){
  if(process.env.VERCEL_ENV!=='production'||process.env.ACC_LOA_QUEUE_READY!=='true')return res.status(403).json({ok:false});
  const token=String(body.dispatchToken||'');
  if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token))return res.status(401).json({ok:false});
  let job;
  try{
    const rows=await supabaseRequest('rpc/acc_loa_claim_job','POST',{p_token:token});
    if(!Array.isArray(rows)||rows.length!==1)return res.status(403).json({ok:false});
    job=rows[0];
    const revised=job.kind==='REVISE';
    const input=revised?await accPrepareRevisionJob(job):await accLoaInput(job.reference_no,job.matric_no);
    if(input.prepared.studyMode!==job.study_mode)throw new Error('Study Mode changed after queuing; review required.');
    const result=await issueAccNativeLoa({...input,actor:job.actor,emailContract:renderLegacyLoaEmail,revision:revised?Number(job.revision):1});
    if(!result.emailSent)throw new Error('Email delivery was not confirmed.');
    if(revised){if(await supabaseRequest('rpc/acc_loa_complete_revision','POST',{p_ref:job.reference_no,p_revision:Number(job.revision)})!==true)throw Error('Revision completion requires review');}
    else await supabaseRequest('acc_loa_jobs?reference_no=eq.'+encodeURIComponent(job.reference_no)+'&status=eq.RUNNING','PATCH',{status:'SENT',updated_at:new Date().toISOString()});
    // Notification preparation must never turn a successfully sent LOA into a failed LOA.
    if(!revised)try{
      const queued=await onboardingService().autoQueue(input,result);
      if(queued!==true)throw Error('Queue not committed');
    }catch(_){
      await supabaseRequest('rpc/acc_onboarding_note_queue_failure','POST',{p_ref:job.reference_no,p_loa_message:result.emailMessageId}).catch(()=>{});
      console.error('ACC department notification preparation requires review');
    }
    if(!revised)try{await dispatchOnboardingForReference({db:supabaseRequest,call:(op,payload)=>accGatewayCall(process.env,op,payload),referenceNo:job.reference_no});}catch(_){console.error('ACC immediate onboarding dispatch unavailable; queued notifications remain available to backup');}
    return res.status(200).json({ok:true});
  }catch(e){
    if(job)await supabaseRequest('acc_loa_jobs?reference_no=eq.'+encodeURIComponent(job.reference_no)+'&status=eq.RUNNING','PATCH',{status:'REVIEW_REQUIRED',failure_reason:String(e?.message||'Worker failed').slice(0,300),updated_at:new Date().toISOString()}).catch(()=>{});
    // Only the atomic, service-role-only guard may release an untouched first-issue reservation.
    // The database checks the actual ledger, retry counter, matric and revision state.
    if(job?.kind==='ISSUE'&&/^ACC LOA requires manual review\. No automatic retry: PDF_GATEWAY_TRANSIENT_HTTP_(429|5[0-9]{2})$/.test(String(e?.message||''))){
      try{if(await supabaseRequest('rpc/acc_loa_requeue_safe','POST',{p_ref:job.reference_no,p_mode:'AUTO',p_actor:'ACC LOA auto retry'})===true)return res.status(200).json({ok:true,retryQueued:true});}catch(_){}
    }
    return res.status(500).json({ok:false});
  }
}
async function accAcceptanceWorker(body,res){
 if(process.env.VERCEL_ENV!=='production'||process.env.ACC_LOA_QUEUE_READY!=='true')return res.status(403).json({ok:false});
 const token=String(body.dispatchToken||'');if(!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(token))return res.status(401).json({ok:false});
 try{const claimed=await supabaseRequest('rpc/acc_acceptance_claim_dispatch','POST',{p_token:token});if(claimed!==true)return res.status(403).json({ok:false});const out=await accGatewayCall(process.env,'acceptance_next',{});return res.status(200).json({ok:true,processed:!!out?.processed,sent:!!out?.sent,reviewRequired:!!out?.reviewRequired});}catch(e){return res.status(500).json({ok:false});}
}
function onboardingService(){return makeOnboardingService({db:supabaseRequest,sheets:accVerifiedSheetRows,secret:process.env.ACC_ONBOARDING_SECRET,credentialEnabled:/^[a-f0-9]{64}$/.test(process.env.ACC_ONBOARDING_SECRET||''),dispatchStudent:process.env.VERCEL_ENV==='production'?(referenceNo,kind)=>dispatchStudentOnboarding({db:supabaseRequest,call:(op,payload)=>accGatewayCall(process.env,op,payload),referenceNo,kind}):null});}
export default async function handler(req, res) {
  res.setHeader('Cache-Control', 'no-store, max-age=0');
  if (req.method !== 'POST') return res.status(405).json({ ok: false, message: 'Method not allowed.' });

  let body = req.body || {};
  if (typeof body === 'string') {
    try { body = JSON.parse(body); } catch (_) { body = {}; }
  }

  const action = String(body.action || '');
  if(action==='accOnboarding'||action==='accOnboardingToken'){
    if(process.env.VERCEL_ENV==='preview')return res.status(403).json({ok:false,message:'Preview is read-only.'});
    try{
      if(!supabaseConfig())throw Error('Onboarding database unavailable.');
      if(action==='accOnboarding'&&!(await validateDirectAdmin(String(body.password||''))))return res.status(401).json({ok:false,message:'Admin authentication required.'});
      const service=onboardingService();
      const result=action==='accOnboarding'?await service.admin(body.data||{}):await service.tokenAction(body.data||{});
      return res.status(200).json({ok:true,result});
    }catch(error){return res.status(400).json({ok:false,message:String(error?.message||'Onboarding action failed.').slice(0,300)});}
  }

  if(action==='accLoaWorker')return accLoaWorker(body,res);
  if(action==='accAcceptanceWorker')return accAcceptanceWorker(body,res);
  if (!ALLOWED_ACTIONS.has(action)) {
    return res.status(400).json({ ok: false, message: 'Unsupported or unapproved Admin V2 action.' });
  }

  // Preview uses read-only ACC application data. Never allow action endpoints
  // to mutate real external Sheet, Supabase, Drive or send student emails.
  if(process.env.VERCEL_ENV==='preview')return res.status(403).json({ok:false,code:'PREVIEW_READ_ONLY',message:'ACC testing preview is read-only. No student actions or LOA emails are allowed.'});

  const password = String(body.password || '');
  if (!password) return res.status(401).json({ ok: false, message: 'Admin password is required.' });

  const startedAt = Date.now();
  try {
    let result,bridgeMs,transport,bridgeWarning;
    const workflowToken=String(process.env.V2_WORKFLOW_API_TOKEN||'').trim();
    const serviceRequest=workflowToken && password===workflowToken;
    const syntheticOrientation=action==='v2CreateOrientationSession' &&
      body.data?.sessionId==='ORI-UAT-AUTH-20261016' &&
      body.data?.name==='REGISTRY SYSTEM TEST - DO NOT INVITE' && body.data?.status==='CANCELLED';
    if(serviceRequest && (action==='v2WorkflowDiagnostics'||syntheticOrientation)){
      const direct=await callAppsScriptV2(action,body.data||{},password,'Authorised Registry System Verification');
      result=direct.parsed;bridgeMs=direct.bridgeMs;transport='APPS_SCRIPT_WORKFLOW_VERIFICATION';bridgeWarning=null;
    }else if(action==='accUpsertProgrammeCoordinator'){
      if(!(await validateDirectAdmin(password)))throw new Error('Admin authentication required to update programme coordinators.');
      if(!supabaseConfig())throw new Error('ACC Coordinator Directory database is unavailable. Nothing saved.');
      const row=accValidateDirectoryRow(body.data,{allowIncomplete:true});
      const saved=await supabaseRequest('acc_programme_coordinators?on_conflict=programme_code','POST',[{
        ...row,updated_at:new Date().toISOString(),updated_by:String(body.updatedBy||'ACC Registry').slice(0,120)
      }]);
      if(!Array.isArray(saved)||saved.length!==1)throw new Error('Coordinator update not confirmed; please refresh.');
      result={saved:true,programmeCode:row.programme_code,active:row.is_active};
      transport='ACC_COORDINATOR_DIRECTORY';bridgeMs=0;
    }else if(['accSaveLoaRevision','accQueueLoaRevision','accLoaHistory'].includes(action)){
      if(!(await validateDirectAdmin(password)))throw Error('Admin authentication required');
      if(!accRevisionEnabled())throw Error('Revised LOA is not enabled');
      const ref=String(body.data?.referenceNo||'').trim();if(!/^IUC-ADM-[A-Za-z0-9-]{3,160}$/.test(ref))throw Error('Invalid application reference');
      if(action==='accSaveLoaRevision'){
        const p=await accRevisionPlan(ref,body.data);
        if(await supabaseRequest('rpc/acc_loa_save_revision','POST',{p_ref:ref,p_plan:p,p_actor:String(body.updatedBy||'Registry').slice(0,120)})!==true)throw Error('Revision draft not saved');
        result={referenceNo:ref,revision:p.revision,studyMode:p.nextStudyMode,state:'DRAFT'};
      }else if(action==='accQueueLoaRevision'){
        const ds=await supabaseRequest('acc_loa_revision_requests?select=plan,state,revision&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1');
        const d=ds?.[0];if(!d||d.state!=='DRAFT'||d.revision!==Number(body.data?.revision))throw Error('Save a fresh revision draft first');
        const p=d.plan,current=await accRevisionPlan(ref,{studyMode:p.nextStudyMode,reason:p.reason,expectedStudyMode:p.previous.studyMode,registryConfirmed:p.registryConfirmed});
        if(stableRevisionJson(current)!==stableRevisionJson(p))throw Error('Acceptance changed since draft; save again');
        if(await supabaseRequest('rpc/acc_loa_enqueue_revision','POST',{p_ref:ref,p_revision:d.revision})!==true)throw Error('Revision already queued or prior job not settled');
        try{await supabaseRequest('rpc/acc_loa_dispatch_job','POST',{});}catch(_){}
        result={referenceNo:ref,revision:d.revision,jobStatus:'QUEUED'};
      }else{
        const history=await supabaseRequest('acc_loa_revision_history?select=revision,study_mode,superseded_by,acceptance_status,offer_issued_at,accepted_at,pdf_files,signed_document_urls,reason,archived_at&reference_no=eq.'+encodeURIComponent(ref)+'&order=revision.desc');
        const l=await supabaseRequest('acc_loa_issuance?select=revision,status&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1');
        result={history:history||[],currentRevision:l?.[0]?.revision||null,currentStatus:l?.[0]?.status||null};
      }
      transport='ACC_LOA_REVISION';bridgeMs=0;
    }else if(action==='accLoaStatus'){
      if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
      const revisionEnabled=accRevisionEnabled();
      const jobs=await supabaseRequest('acc_loa_jobs?select=reference_no,status,updated_at,auto_retry_count,kind,revision&order=updated_at.desc&limit=4000');
      const ledger=await supabaseRequest('acc_loa_issuance?select=reference_no,status,updated_at,sent_at,pdf_files,failure_reason,gmail_message_id,recipient,revision&order=updated_at.desc&limit=4000');
      const drafts=revisionEnabled?await supabaseRequest('acc_loa_revision_requests?select=reference_no,revision,state,plan&state=eq.DRAFT&limit=4000'):[];
      if(!Array.isArray(jobs)||!Array.isArray(ledger))throw new Error('LOA status unavailable.');
      const byRef=new Map(jobs.map(j=>[j.reference_no,j]));
      const safePdfFailure=x=>x.failure_reason==='ACC gateway pdf failed; inspect gateway and ledger. No automatic retry.'||/^PDF_GATEWAY_TRANSIENT_HTTP_(429|5[0-9]{2})$/.test(String(x.failure_reason||''));
      result={jobs,revisionEnabled,drafts:(drafts||[]).map(d=>({reference_no:d.reference_no,revision:d.revision,studyMode:d.plan.nextStudyMode,state:d.state})),ledger:ledger.map(x=>({reference_no:x.reference_no,status:x.status,revision:x.revision||1,updated_at:x.updated_at,sent_at:x.sent_at,pdf_url:x.status==='SENT'?x.pdf_files?.[0]?.url||'':'',retryEligible:x.status==='REVIEW_REQUIRED'&&byRef.get(x.reference_no)?.status==='REVIEW_REQUIRED'&&byRef.get(x.reference_no)?.kind==='ISSUE'&&Number(x.revision)===1&&x.recipient===null&&x.gmail_message_id===null&&x.sent_at===null&&Array.isArray(x.pdf_files)&&x.pdf_files.length===0&&safePdfFailure(x),errorLabel:x.status==='REVIEW_REQUIRED'?(safePdfFailure(x)?'PDF gateway failed before email dispatch; retry is available only if the issuance checks pass.':x.gmail_message_id?'Gmail message exists. Do not resend; verify delivery and workflow status.':'Issuance could not be verified. Registry review required before any resend.') : ''}))};transport='ACC_LOA_STATUS';bridgeMs=0;
    }else if(action==='accRetryLoa'){
      if(!(await validateDirectAdmin(password)))throw Error('Admin authentication required.');
      if(process.env.VERCEL_ENV!=='production'||process.env.ACC_LOA_QUEUE_READY!=='true'||!accNativeLoaReadiness().ready)throw Error('LOA recovery is not enabled.');
      const ref=String(body.data?.referenceNo||'').trim();
      if(!/^IUC-ADM-V2-[A-Za-z0-9-]{3,150}$/.test(ref))throw Error('Invalid application reference.');
      const jobs=await supabaseRequest('acc_loa_jobs?select=reference_no,matric_no,study_mode,status,kind,revision&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1');
      const job=jobs?.[0];
      if(!job||job.status!=='REVIEW_REQUIRED'||job.kind!=='ISSUE'||Number(job.revision)!==1)throw Error('LOA is not eligible for a safe retry. Refresh the record.');
      const input=await accLoaInput(ref,job.matric_no);
      if(input.prepared.studyMode!==job.study_mode||String(input.workflow['Acceptance Status']||'').toUpperCase()==='ACCEPTED'||input.workflow['Acceptance Token Hash']||input.workflow['Acceptance Signing URL'])throw Error('Study mode or acceptance changed. Registry review required.');
      if(await supabaseRequest('rpc/acc_loa_requeue_safe','POST',{p_ref:ref,p_mode:'MANUAL',p_actor:String(body.updatedBy||'Registry').slice(0,120)})!==true)throw Error('Retry blocked: prior issuance evidence cannot be safely released.');
      try{await supabaseRequest('rpc/acc_loa_dispatch_job','POST',{});}catch(_){}
      result={referenceNo:ref,jobStatus:'QUEUED'};transport='ACC_LOA_SAFE_RETRY';bridgeMs=0;
    }else if(action==='accSetStudyMode'){
      if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
      const ref=String(body.data?.referenceNo||'').trim(),mode=String(body.data?.studyMode||''),prior=String(body.data?.expectedStudyMode||'');
      if(!/^IUC-ADM-[A-Za-z0-9-]{3,160}$/.test(ref)||!['Full-Time','Part-Time'].includes(mode)||!['','Full-Time','Part-Time'].includes(prior))throw new Error('Invalid study mode request.');
      const jobs=await supabaseRequest('acc_loa_jobs?select=status&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1');
      if(!Array.isArray(jobs)||jobs.some(x=>['QUEUED','RUNNING'].includes(x.status)))throw new Error('LOA queued or processing; wait for completion.');
      const ledger=await supabaseRequest('acc_loa_issuance?select=status,gmail_message_id&reference_no=eq.'+encodeURIComponent(ref)+'&limit=1');
      if(!Array.isArray(ledger)||ledger.some(x=>x.status!=='REVIEW_REQUIRED'||x.gmail_message_id))throw new Error('LOA is processing or issued; controlled revision required.');
      const began=Date.now();result=await accGatewayCall(process.env,'set_study_mode',{referenceNo:ref,studyMode:mode,expectedStudyMode:prior,reason:String(body.data?.reason||'Registry amendment').slice(0,300)});
      if(result.studyMode!==mode)throw new Error('Study mode update not verified.');
      bridgeMs=Date.now()-began;transport='ACC_STUDY_MODE';bridgeWarning=null;
    }else if(action==='accIssueLoa'){
      // ACC owns issuance; scoped Workspace gateway is transport only.
      if(!(await validateDirectAdmin(password))){
        const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;
      }
      const ready=accNativeLoaReadiness();
      if(!ready.ready)throw new Error('ACC-native LOA not activated: Google OAuth, sender, database ledger or Registry security approval is pending. No LOA was sent.');
      if(!supabaseConfig())throw new Error('Registry verification unavailable. LOA issuance blocked.');
      const referenceNo=String(body.data?.referenceNo||'').trim();
      if(!/^IUC-ADM-[\w-]+$/i.test(referenceNo)||referenceNo.length>160)throw new Error('Valid ACC application reference required.');
      const began=Date.now();
      if(process.env.ACC_LOA_QUEUE_READY!=='true')throw new Error('Background LOA release not enabled.');
      const existing=await supabaseRequest('acc_loa_jobs?select=reference_no,status&reference_no=eq.'+encodeURIComponent(referenceNo)+'&limit=1');
      if(existing?.length){result={referenceNo,jobStatus:existing[0].status,alreadyQueued:true};}
      else{
        const input=await accLoaInput(referenceNo,body.data?.skyStudentId);
        const ledger=await supabaseRequest('acc_loa_issuance?select=status&reference_no=eq.'+encodeURIComponent(referenceNo)+'&limit=1');
        if(!Array.isArray(ledger)||ledger.length)throw new Error('Prior LOA attempt requires Registry review.');
        const row={reference_no:referenceNo,matric_no:input.matricNo,study_mode:input.prepared.studyMode,actor:String(body.updatedBy||'Registry').slice(0,120),status:'QUEUED'};
        // A database unique key rejects concurrent insertion. Never upsert or reset an existing job.
        const cfg=supabaseConfig();
        const queued=await fetch(cfg.url+'/rest/v1/acc_loa_jobs?on_conflict=reference_no',{method:'POST',headers:{apikey:cfg.key,Authorization:'Bearer '+cfg.key,'Content-Type':'application/json',Prefer:'return=representation,resolution=ignore-duplicates'},body:JSON.stringify([row])});
        if(!queued.ok)throw new Error('LOA queue unavailable.');
        const rows=await queued.json();
        const current=rows.length?rows:await supabaseRequest('acc_loa_jobs?select=reference_no,status&reference_no=eq.'+encodeURIComponent(referenceNo)+'&limit=1');
        if(!current?.length)throw new Error('Unable to verify LOA queue.');
        result={referenceNo,jobStatus:current[0].status};
      }
      // Scheduler also runs every minute; immediate dispatch is best-effort only.
      try{await supabaseRequest('rpc/acc_loa_dispatch_job','POST',{});}catch(_){}
      bridgeMs=Date.now()-began;transport='ACC_LOA_QUEUE';bridgeWarning=null;
    }else if(action==='v2AgentActionGateway'&&String(body.data?.action||body.data?.requestedAction||'').toUpperCase()==='ISSUE_OFFER'){
      throw new Error('Automated LOA issuance retired; use ACC Applications.');
    }else if(action==='v2SetApplicationAgent'||action==='v2MoveApplicationToActivated'||action==='v2ReturnApplicationFromActivated'||action==='v2ConfirmSkyActivationInAcc'){
      const directStarted=Date.now();result=await accApplyAdminAction(action,body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_ACC_APPLICATION_ADMIN';bridgeWarning=null;
    }else if(action==='v2CreateSacSessionManual'){
      const directStarted=Date.now();result=await createSacSessionDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_SAC_ADMIN';bridgeWarning=null;
    }else if(action==='v2AssignSacCandidate'){
      const directStarted=Date.now();result=await assignSacCandidateDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_SAC_ADMIN';bridgeWarning=null;
    }else if(action==='v2RemoveSacCandidate'){
      const directStarted=Date.now();result=await removeSacCandidateDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_SAC_ADMIN';bridgeWarning=null;
    }else if(action==='v2UpdateSacSessionManual'){
      const directStarted=Date.now();result=await updateSacSessionDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_SAC_ADMIN';bridgeWarning=null;
    }else if(action==='v2DeleteSacSessionManual'){
      const directStarted=Date.now();result=await deleteSacSessionDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_SAC_ADMIN';bridgeWarning=null;
    }else if(action==='v2RecordSacDecisionManual'||action==='v2RecordSacDecision'){
      const directStarted=Date.now();result=await recordSacDecisionDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_WORKFLOW_ATOMIC';bridgeWarning=null;
    }else if(action==='v2UpdateAssessment'){
      const directStarted=Date.now();result=await recordAssessmentResultDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_WORKFLOW_ATOMIC';bridgeWarning=null;
    }else if(action==='v2RecordAgentActivity'&&String(body.data?.action||body.data?.activity||body.data?.type||'').toUpperCase()==='INTERNAL_REMARK'){
      const directStarted=Date.now();result=await recordInternalRemarkDirect(body.data||{},password,body.updatedBy);bridgeMs=Date.now()-directStarted;transport='SUPABASE_INTERNAL_REMARK';bridgeWarning=null;
    }else{
      if(!(await validateDirectAdmin(password))){const e=new Error('Invalid admin password.');e.code='ADMIN_AUTH_FAILED';throw e;}
      if(action==='v2ActivateStudentInSky')await onboardingService().checkGate(String(body.data?.referenceNo||''),body.data?.feeGroup);
      ({parsed:result,bridgeMs,transport,bridgeWarning}=await callV2(action, body.data || {}, password, body.sessionId, body.updatedBy));
    }
    let supabaseMirror='not_applicable';
    if(action.toLowerCase().includes('sac')){try{await mirrorSacAction(action,body.data||{},result,body.updatedBy);supabaseMirror='ok';}catch(mirrorError){supabaseMirror='warning:'+String(mirrorError?.message||'mirror failed');}}
    const totalMs = Date.now() - startedAt;
    res.setHeader('Server-Timing', `bridge;dur=${bridgeMs}, total;dur=${totalMs}`);
    return res.status(200).json({ ok: true, action, result, supabaseMirror, transport:transport||'UNKNOWN', bridgeWarning:bridgeWarning||null, performance: { bridgeMs, totalMs } });
  } catch (error) {
    return res.status(error?.code === 'ADMIN_AUTH_FAILED' ? 401 : 502).json({
      ok: false,
      code: error?.code || 'V2_ACTION_FAILED',
      message: error?.message || 'Unable to complete the Admin V2 action.'
    });
  }
}


