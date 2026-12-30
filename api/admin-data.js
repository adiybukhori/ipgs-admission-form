import { timingSafeEqual } from 'crypto';
import {PROGRAMME_COORDINATOR_SEEDS} from '../lib/acc-programme-directory.js';
import {accNativeLoaReadiness} from '../lib/loa-native.js';

const SPREADSHEET_ID = '1O-Y-q7_q78xKM1p5e2C3EWyQfYr5rXvhO0oWbVaw5Mw';
const ADMIN_BRIDGE = String(process.env.N8N_ADMIN_BRIDGE_URL||'').trim();
const LEGACY_AUTH_WEB_APP = 'https://script.google.com/macros/s/AKfycbw22-UOsHkaap3dzU16aOjA6XFr7jWGr9qQPfp8F1CQrXboP7YdRZJKKJhHijC3us4/exec';

const SHEETS = [
  'V2_APPLICATIONS','V2_WORKFLOW','V2_DOCUMENT_REVIEW','V2_AI_SCREENING','V2_QUALIFICATION_SCREENING',
  'V2_AGENT_EVENTS','V2_AGENT_EXECUTIONS','V2_HUMAN_TASKS','V2_MANAGEMENT_INTELLIGENCE','V2_SAC_SESSIONS',
  'V2_SAC_CANDIDATES','SAC_COMMITTEE_MASTER','AGENT_MASTER','FEE_GROUP_MASTER','V2_ASSESSMENT_PROGRESS',
  'V2_INTAKE_MASTER','V2_ORIENTATION_SESSIONS','V2_ORIENTATION_TRACKING','V2_ORIENTATION_WALKINS',
  'V2_HANDOVER_BATCHES','V2_HANDOVER_STUDENTS','V2_PROVISIONING','V2_ACADEMIC_PORTAL','V2_AUDIT_LOG'
];
const SAC_SHEETS=['V2_SAC_SESSIONS','V2_SAC_CANDIDATES','SAC_COMMITTEE_MASTER'];
const ADMIN_DATA_CACHE=globalThis.__IPGS_ADMIN_DATA_CACHE__||(globalThis.__IPGS_ADMIN_DATA_CACHE__={v2:null,v2At:0,sacCandidates:null,sacCandidatesAt:0});
const V2_DATA_CACHE_MS=30*1000,SAC_LIVE_CACHE_MS=5*1000;

function cloneCached(value){return JSON.parse(JSON.stringify(value));}
function parseCsv(text){const rows=[];let row=[],field='',quoted=false;for(let i=0;i<text.length;i++){const ch=text[i],next=text[i+1];if(ch==='"'){if(quoted&&next==='"'){field+='"';i++;}else quoted=!quoted;continue;}if(ch===','&&!quoted){row.push(field);field='';continue;}if((ch==='\n'||ch==='\r')&&!quoted){if(ch==='\r'&&next==='\n')i++;row.push(field);if(row.some(v=>String(v||'').trim()!==''))rows.push(row);row=[];field='';continue;}field+=ch;}row.push(field);if(row.some(v=>String(v||'').trim()!==''))rows.push(row);return rows;}
function toObjects(csv){const rows=parseCsv(csv);if(!rows.length)return[];const headers=rows[0].map(v=>String(v||'').trim());return rows.slice(1).filter(row=>row.some(v=>String(v||'').trim()!=='')).map(row=>{const obj={};headers.forEach((h,i)=>{if(h)obj[h]=row[i]??''});return obj});}
function sacSessionSortValue(row){const meetingValue=Date.parse([String(row?.['Meeting Date']||'').trim(),String(row?.['Meeting Time']||'').trim()].filter(Boolean).join(' '));if(Number.isFinite(meetingValue))return meetingValue;const createdValue=Date.parse(String(row?.['Created At']||'').trim());return Number.isFinite(createdValue)?createdValue:0;}
function sortSacSessions(data){if(Array.isArray(data.V2_SAC_SESSIONS))data.V2_SAC_SESSIONS.sort((a,b)=>{const d=sacSessionSortValue(b)-sacSessionSortValue(a);if(d!==0)return d;return(Date.parse(String(b?.['Created At']||''))||0)-(Date.parse(String(a?.['Created At']||''))||0)});}
function safeEqual(a,b){const left=Buffer.from(String(a||''));const right=Buffer.from(String(b||''));if(!left.length||left.length!==right.length)return false;return timingSafeEqual(left,right);}

async function fetchWithTimeout(url,options,timeoutMs){
  const controller=new AbortController();
  const timer=setTimeout(()=>controller.abort(),timeoutMs);
  try{return await fetch(url,{...(options||{}),signal:controller.signal});}
  finally{clearTimeout(timer);}
}

async function validateLegacyAdminPassword(password){
  if(!password)return false;
  try{
    const url=`${LEGACY_AUTH_WEB_APP}?action=applications&token=${encodeURIComponent(String(password||''))}&_=${Date.now()}`;
    const response=await fetchWithTimeout(url,{redirect:'follow'},6500);
    const text=await response.text();let parsed;try{parsed=JSON.parse(text)}catch(_){return false;}
    return response.ok&&parsed&&parsed.ok===true;
  }catch(_){return false;}
}

async function validateAdminSession(password,sessionId){
  if(!password)return false;
  const localSecret=String(process.env.V2_ADMIN_API_PASSWORD||'');
  if(localSecret&&safeEqual(password,localSecret))return true;
  if(ADMIN_BRIDGE){
    try{
      const response=await fetchWithTimeout(ADMIN_BRIDGE,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:String(password||''),sessionId:String(sessionId||''),action:'__AUTH_SESSION__',data:{},updatedBy:'ACC admin data auth'}),redirect:'follow'},4500);
      const text=await response.text();let parsed;try{parsed=JSON.parse(text)}catch(_){parsed=null;}
      if(response.ok&&parsed&&parsed.ok===true&&parsed.authenticated===true)return true;
    }catch(_){}
  }
  return validateLegacyAdminPassword(password);
}

async function fetchSheet(sheet){const url=`https://docs.google.com/spreadsheets/d/${SPREADSHEET_ID}/gviz/tq?tqx=out:csv&headers=1&sheet=${encodeURIComponent(sheet)}&_=${Date.now()}`;const response=await fetch(url,{redirect:'follow'});if(!response.ok)throw new Error(`${sheet} returned HTTP ${response.status}`);return toObjects(await response.text());}
async function fetchSheets(names,warnings){const data={};const settled=await Promise.allSettled(names.map(async sheet=>[sheet,await fetchSheet(sheet)]));settled.forEach((result,index)=>{const sheet=names[index];if(result.status==='fulfilled'){const[name,rows]=result.value;data[name]=rows}else{data[sheet]=[];warnings.push(`${sheet}: ${result.reason?.message||'Unable to load'}`)}});return data;}

function supabaseConfig(){
  const url=String(process.env.SUPABASE_URL||process.env.NEXT_PUBLIC_SUPABASE_URL||'').replace(/\/$/,'');
  const key=String(process.env.SUPABASE_SERVICE_ROLE_KEY||process.env.SUPABASE_SECRET_KEY||'');
  return url&&key?{url,key}:null;
}
async function supabaseGet(path){
  const cfg=supabaseConfig();if(!cfg)throw new Error('Supabase is not configured.');
  const response=await fetchWithTimeout(`${cfg.url}/rest/v1/${path}`,{headers:{apikey:cfg.key,Authorization:`Bearer ${cfg.key}`,'Content-Type':'application/json'}},6500);
  const text=await response.text();let parsed;try{parsed=text?JSON.parse(text):[]}catch(_){throw new Error(`Supabase returned HTTP ${response.status}.`)}
  if(!response.ok)throw new Error(parsed?.message||`Supabase returned HTTP ${response.status}.`);return parsed;
}
function mapSupabaseSession(row,candidateCount){return{
  'SAC Session ID':row.legacy_session_id||'', 'SAC Name':row.sac_name||'', 'Meeting Date':row.meeting_date||'', 'Meeting Time':row.meeting_time||'',
  'Status':row.status||'DRAFT','Chairperson':row.chairperson||'','Venue / Meeting Link':row.venue||'','Candidate Count':String(candidateCount||0),
  'Minutes URL':row.minutes_url||'','Endorsement URL':row.endorsement_url||'','Created At':row.created_at||'','Created By':row.created_by||'',
  'Finalised At':row.finalised_at||'','Meeting Mode':row.meeting_mode||'','Committee Emails':Array.isArray(row.committee_emails)?row.committee_emails.join(', '):'',
  'Calendar Status':row.calendar_status||'','Invitation Mode':row.invitation_mode||'','Invitation Sent At':row.invitation_sent_at||'',
  'SAC Folder URL':row.sac_folder_url||'','SAC Pack URL':row.sac_pack_url||'','Last Updated':row.updated_at||''
}}
function mapSupabaseCandidate(row,sessionLegacyId){return{
  'SAC Session ID':sessionLegacyId||'', 'Reference No':row.reference_no||'', 'Student Name':row.student_name||'', 'Programme':row.programme||'',
  'Form 01 URL':row.form_01_url||'','Transcript URL':row.transcript_url||'','Certificate URL':row.certificate_url||'',
  'Screening Recommendation':row.screening_recommendation||'','Decision':row.decision||'PENDING','Priority':row.priority||'NORMAL',
  'Reviewer Remarks':row.reviewer_remarks||'','Decision At':row.decision_at||'','Decision By':row.decision_by||'','Letter Action':row.letter_action||'',
  'Letter Issued At':row.letter_issued_at||'','Document Pack Status':row.document_pack_status||'','Missing Document Count':String(row.missing_document_count||0),
  'Missing Documents JSON':JSON.stringify(row.missing_documents||[]),'Pack Prepared At':row.pack_prepared_at||''
}}
async function fetchSupabaseSac(){
  const [sessions,candidates,workflow,assessments,documentBundles,documentVersions]=await Promise.all([supabaseGet('sac_sessions?select=*&order=meeting_date.desc.nullslast,created_at.desc'),supabaseGet('sac_candidates?select=*&order=created_at.asc'),supabaseGet('workflow_state?select=*'),supabaseGet('assessment_cases?select=*&order=created_at.asc'),supabaseGet('document_bundles?select=*&order=updated_at.desc'),supabaseGet('document_versions?select=*&order=reference_no.asc,document_type.asc,version_no.asc')]);
  const sessionById=new Map((sessions||[]).map(s=>[String(s.id),s]));
  const counts=new Map();for(const c of (candidates||[])){const id=String(c.sac_session_id||'');counts.set(id,(counts.get(id)||0)+1)}
  return{sessions:(sessions||[]).filter(s=>!s.is_hidden).map(s=>mapSupabaseSession(s,counts.get(String(s.id))||0)),candidates:(candidates||[]).map(c=>mapSupabaseCandidate(c,sessionById.get(String(c.sac_session_id))?.legacy_session_id||'')),workflow:workflow||[],assessments:assessments||[],documentBundles:documentBundles||[],documentVersions:documentVersions||[]};
}
function overlaySupabaseWorkflow(data,states,assessments){
  if(!Array.isArray(data.V2_WORKFLOW))data.V2_WORKFLOW=[];const byRef=new Map(data.V2_WORKFLOW.map(w=>[String(w['Reference No']||w['Reference']||''),w]));
  for(const st of (states||[])){const ref=String(st.reference_no||'');if(!ref)continue;const w=byRef.get(ref)||{'Reference No':ref};byRef.set(ref,{...w,'Application Stage':st.current_stage||w['Application Stage']||'','SAC Decision':st.sac_decision||w['SAC Decision']||'','SAC Supabase Decision':st.sac_decision||'','Assessment Status':st.assessment_status||'','Prerequisite Status':st.prerequisite_status||'','Offer Letter Status':st.offer_status||w['Offer Letter Status']||'','Acceptance Status':st.acceptance_status||w['Acceptance Status']||'','Workflow Version':String(st.workflow_version||''),'Workflow Source':'SUPABASE','Legacy Sync Status':st.legacy_sync_status||'','SAC Sync Status':st.legacy_sync_status==='SYNCED'?'SYNCED':'LEGACY_MIRROR_PENDING','Last Updated':st.updated_at||w['Last Updated']||'','Updated By':st.updated_by||w['Updated By']||''});}
  data.V2_WORKFLOW=[...byRef.values()];
  if(Array.isArray(assessments)&&assessments.length){const refs=new Set(assessments.map(a=>String(a.reference_no||''))),keep=(data.V2_ASSESSMENT_PROGRESS||[]).filter(r=>!refs.has(String(r['Reference No']||''))),mapped=assessments.map(a=>({'Reference No':a.reference_no,'Assessment Type':a.assessment_type,'Sequence':String(a.sequence||1),'Component':'OVERALL','Status':a.status,'Panel Result':a.panel_result||'','Remarks':a.remarks||'','Updated At':a.updated_at||'','Updated By':a.completed_by||a.created_by||''}));data.V2_ASSESSMENT_PROGRESS=keep.concat(mapped);}
}

async function fetchLiveSacCandidates(password,sessionId,force=false){if(!ADMIN_BRIDGE)throw new Error('n8n admin bridge is not configured.');const now=Date.now();if(!force&&ADMIN_DATA_CACHE.sacCandidates&&(now-ADMIN_DATA_CACHE.sacCandidatesAt)<SAC_LIVE_CACHE_MS)return cloneCached(ADMIN_DATA_CACHE.sacCandidates);const response=await fetch(ADMIN_BRIDGE,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({password:String(password||''),sessionId:String(sessionId||''),action:'v2ListSacCandidates',data:{},updatedBy:'Admin Data Live SAC Authoritative Read'}),redirect:'follow'});const text=await response.text();let parsed;try{parsed=JSON.parse(text)}catch(_){throw new Error('SAC live read returned HTTP '+response.status+'.')}if(!response.ok||!parsed||parsed.ok===false)throw new Error(parsed?.message||('SAC live read returned HTTP '+response.status+'.'));const payload=parsed?.result?.result||parsed?.result||parsed;const rows=Array.isArray(payload?.candidates)?payload.candidates:[];ADMIN_DATA_CACHE.sacCandidates=cloneCached(rows);ADMIN_DATA_CACHE.sacCandidatesAt=now;return rows;}

export default async function handler(req,res){
  res.setHeader('Cache-Control','no-store, max-age=0');
  if(req.method==='GET'&&String(req.query?.health||'')==='1')return res.status(200).json({ok:true,service:'IPGS Unified Admission Admin Data',build:'ADMIN_DATA_SUPABASE_WORKFLOW_20261005'});
  if(req.method!=='POST')return res.status(405).json({ok:false,message:'Method not allowed.'});
  const startedAt=Date.now();let body=req.body||{};if(typeof body==='string'){try{body=JSON.parse(body)}catch(_){body={}}}
  const authStarted=Date.now();if(!(await validateAdminSession(body.password,body.sessionId)))return res.status(401).json({ok:false,message:'Invalid admin password.'});const authMs=Date.now()-authStarted;
  const force=body.force===true,scope=String(body.scope||'full').toLowerCase(),now=Date.now();let data={},warnings=[],v2CacheHit=false;
  const sheetsStarted=Date.now();
  if(scope==='sac'){
    data=await fetchSheets(['SAC_COMMITTEE_MASTER'],warnings);
  } else if(!force&&ADMIN_DATA_CACHE.v2&&(now-ADMIN_DATA_CACHE.v2At)<V2_DATA_CACHE_MS){data=cloneCached(ADMIN_DATA_CACHE.v2);v2CacheHit=true;}
  else{data=await fetchSheets(SHEETS,warnings);ADMIN_DATA_CACHE.v2=cloneCached(data);ADMIN_DATA_CACHE.v2At=now;}
  const sheetsMs=Date.now()-sheetsStarted;
  const sacStarted=Date.now();
  try{
    const supa=await fetchSupabaseSac();
    data.V2_SAC_SESSIONS=supa.sessions;
    data.V2_SAC_CANDIDATES=supa.candidates;
    data.V2_DOCUMENT_BUNDLES=supa.documentBundles||[];
    data.V2_DOCUMENT_VERSIONS=supa.documentVersions||[];
    if(scope!=='sac')overlaySupabaseWorkflow(data,supa.workflow,supa.assessments);
    if(ADMIN_DATA_CACHE.v2){ADMIN_DATA_CACHE.v2.V2_SAC_SESSIONS=cloneCached(supa.sessions);ADMIN_DATA_CACHE.v2.V2_SAC_CANDIDATES=cloneCached(supa.candidates);}
  }catch(error){
    warnings.push('Supabase SAC read: '+(error?.message||'Unable to load')+' · falling back to Google Sheet / bridge');
    if(scope==='sac'){
      const fallback=await fetchSheets(['V2_SAC_SESSIONS','V2_SAC_CANDIDATES'],warnings);Object.assign(data,fallback);
    }
    const hasSacSessions=Array.isArray(data.V2_SAC_SESSIONS)&&data.V2_SAC_SESSIONS.length;
    if(scope==='sac'||hasSacSessions){
      const sheetSacCandidates=Array.isArray(data.V2_SAC_CANDIDATES)?cloneCached(data.V2_SAC_CANDIDATES):[];
      try{const liveSacCandidates=await fetchLiveSacCandidates(body.password,body.sessionId,scope==='sac'&&force);if(Array.isArray(liveSacCandidates)&&liveSacCandidates.length)data.V2_SAC_CANDIDATES=liveSacCandidates;}catch(_){}
      if(!Array.isArray(data.V2_SAC_CANDIDATES)||!data.V2_SAC_CANDIDATES.length)data.V2_SAC_CANDIDATES=sheetSacCandidates;
    }
  }
  // ACC move/category data is independent from SAC; failure must not corrupt the SAC read.
  if(scope!=='sac'){
    try{
      data.ACC_APPLICATION_ADMIN=await supabaseGet('acc_application_admin?select=*');
      data.ACC_APPLICATION_ADMIN_STATUS='READY';
    }catch(error){
      data.ACC_APPLICATION_ADMIN=[];
      data.ACC_APPLICATION_ADMIN_STATUS='ERROR';
      warnings.push('ACC Application metadata unavailable: '+(error?.message||'Unable to read')+'. Queue withheld until refresh.');
    }
  }
  if(scope!=='sac'){
    try{
      const cases=await supabaseGet('acc_onboarding_cases?select=reference_no,state');
      data.ACC_ONBOARDING_SUMMARY=cases.map(r=>({reference_no:r.reference_no,fee:r.state?.fee?{code:r.state.fee.code,approvedAt:r.state.fee.approvedAt}:null,tasks:Object.fromEntries(Object.entries(r.state?.tasks||{}).map(([key,t])=>[key,{status:t.status,delivery:t.delivery||'',handoverAccepted:!!t.handoverAccepted,lmsCreated:!!t.lmsCreated}]))}));
      data.ACC_ONBOARDING_STATUS='READY';
    }catch(_){data.ACC_ONBOARDING_SUMMARY=[];data.ACC_ONBOARDING_STATUS='UNAVAILABLE';}
  }
  // Coordinator Directory is authoritative for LOA. Preview seeds are UI-only.
  // If Supabase fails in production, issuance remains fail-closed.
  if(scope!=='sac'){
    try{
      data.ACC_PROGRAMME_COORDINATORS=await supabaseGet('acc_programme_coordinators?select=*&order=programme_code.asc');
      data.ACC_PROGRAMME_COORDINATORS_STATUS='READY';
    }catch(error){
      data.ACC_PROGRAMME_COORDINATORS=process.env.VERCEL_ENV==='preview'?PROGRAMME_COORDINATOR_SEEDS:[];
      data.ACC_PROGRAMME_COORDINATORS_STATUS=process.env.VERCEL_ENV==='preview'?'PREVIEW_ONLY':'ERROR';
      warnings.push('ACC Coordinator Directory unavailable: '+String(error?.message||'Unable to read')+'. LOA is blocked.');
    }
  }
  // Internal admin notes are written to Supabase workflow_events by admin-action.
  // Load them from that authoritative store rather than relying on stale Sheet agent events.
  if(scope!=='sac'){
    try{
      const notes=await supabaseGet('workflow_events?select=reference_no,event_type,actor,payload,created_at&event_type=eq.INTERNAL_REMARK&order=created_at.desc&limit=1000');
      const mapped=(Array.isArray(notes)?notes:[]).map(row=>{
        const p=row.payload&&typeof row.payload==='object'?row.payload:{};
        const remark=String(p.remark||p.note||p.message||p.details||p.summary||'');
        return {'Reference No':row.reference_no||'','Action':'INTERNAL_REMARK','Type':'INTERNAL_REMARK','Remark':remark,'Summary':remark,'Timestamp':row.created_at||'','Updated By':row.actor||'Admin Portal V2','Case Tag':p.caseTag||''};
      }).filter(row=>row['Reference No']&&row.Remark);
      data.V2_AGENT_EVENTS=[...(data.V2_AGENT_EVENTS||[]),...mapped];
    }catch(error){
      warnings.push('Supabase admin notes unavailable: '+(error?.message||'Unable to read')+'.');
    }
  }
  const sacMs=Date.now()-sacStarted;
  if(scope!=='sac'){data.V1_MASTER_DATABASE=[];data.V1_LEGACY_META=[{source:'ARCHIVED_AFTER_UNIFIED_MIGRATION',count:0,readOnly:true,cacheHit:false}];}
  sortSacSessions(data);const totalMs=Date.now()-startedAt;res.setHeader('Server-Timing',`auth;dur=${authMs}, sheets;dur=${sheetsMs}, sac;dur=${sacMs}, total;dur=${totalMs}`);
  // Reuse the existing Admin API; a standalone readiness API would exceed Vercel Hobby's 12-function limit.
  data.ACC_LOA_ISSUANCE_READY=process.env.VERCEL_ENV==='production' &&
    data.ACC_PROGRAMME_COORDINATORS_STATUS==='READY' &&
    accNativeLoaReadiness().ready && process.env.ACC_LOA_QUEUE_READY==='true';
  return res.status(200).json({ok:true,build:'ADMIN_DATA_SUPABASE_WORKFLOW_20261005',scope,loadedAt:new Date().toISOString(),warnings,cache:{unifiedHit:v2CacheHit,ttlSeconds:30,forced:force},performance:{authMs,sheetsMs,sacMs,totalMs},data});
}
