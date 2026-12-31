// Run with PGLITE_MODULE pointing to a pinned local/test-only @electric-sql/pglite module.
const {PGlite}=await import(process.env.PGLITE_MODULE||'@electric-sql/pglite');
import assert from 'node:assert/strict';
import fs from 'node:fs';
const db=new PGlite();
await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
create table public.acc_loa_issuance(reference_no text primary key, status text, gmail_message_id text, matric_no text, recipient text);
create table public.acc_programme_coordinators(programme_code text primary key, coordinator_email text, is_active boolean);
grant select on public.acc_loa_issuance,public.acc_programme_coordinators to service_role;`);
const root=process.argv[2];
await db.exec(fs.readFileSync(root+'/docs/acc-onboarding-2027.sql','utf8'));
await db.exec(fs.readFileSync(root+'/docs/acc-onboarding-notifications.sql','utf8'));
await db.exec(fs.readFileSync(root+'/docs/acc-onboarding-immediate-dispatch.sql','utf8'));
const ref='IUC-ADM-LOCAL-TEST-001', kinds=['ACADEMIC','BURSARY','STUDENT_CARD','INSTITUTIONAL_EMAIL'];
const tasks=Object.fromEntries(kinds.map(k=>[k,{email:k.toLowerCase()+'@innovative.edu.my',name:k,status:'PENDING',notification:'QUEUED'}]));
const state={matric:'2701999',tasks};
const messages=kinds.map(k=>({kind:k,recipient:tasks[k].email,subject:'SYNTHETIC',body:'Synthetic message',expires_at:new Date(Date.now()+86400000).toISOString()}));
await db.query('insert into acc_loa_issuance values ($1,$2,$3,$4,$5)',[ref,'SENT','mock-LOA-id',state.matric,'student@example.invalid']);
await db.query('insert into acc_programme_coordinators values ($1,$2,true)',['MBA',tasks.ACADEMIC.email]);
await db.query('insert into acc_onboarding_settings(id,config) values ($1,$2)',['department',JSON.stringify(tasks)]);
const queue=()=>db.query('select acc_onboarding_queue_notifications($1,0,$2,$3,$4,$5) as ok',[ref,JSON.stringify(state),JSON.stringify(messages),'MBA','mock-LOA-id']);
assert.equal((await queue()).rows[0].ok,true);
assert.equal((await queue()).rows[0].ok,true);
assert.equal((await db.query('select count(*)::int as n from acc_onboarding_notification_outbox')).rows[0].n,4);
assert.equal((await db.query('select * from acc_onboarding_claim_notification_for($1)', ['IUC-ADM-WRONG'])).rows.length,0);
const immediate=(await db.query('select * from acc_onboarding_claim_notification_for($1)',[ref])).rows;
assert.equal(immediate.length,4);
assert.equal((await db.query('select * from acc_onboarding_claim_notification_for($1)',[ref])).rows.length,0);
assert.equal((await db.query("select has_function_privilege('anon','acc_onboarding_claim_notification_for(text)','execute') as b")).rows[0].b,false);
for(const [i,row] of immediate.entries()){assert.equal(row.recipient,tasks[row.kind].email);assert.equal((await db.query('select acc_onboarding_finish_notification($1,$2) as ok',[row.claim_id,'mock-gmail-'+i])).rows[0].ok,true)}
assert.equal((await db.query('select * from acc_onboarding_claim_notification()')).rows.length,0);
assert.equal((await db.query("select count(*)::int as n from acc_onboarding_notification_outbox where status='SENT' and body is null")).rows[0].n,4);
assert.equal((await db.query("select has_function_privilege('anon','acc_onboarding_claim_notification()','execute') as b")).rows[0].b,false);
console.log('PASS local actual PostgreSQL: queue, distinct recipients, duplicate protection, four claims and acknowledgments, body deletion, anonymous denial.');
await db.exec(fs.readFileSync(root+'/docs/acc-onboarding-student-delivery.sql','utf8'));
await db.exec(fs.readFileSync(root+'/docs/acc-onboarding-immediate-student-dispatch.sql','utf8'));
const types={FEE_SCHEDULE:'BURSARY',STUDENT_CARD:'STUDENT_CARD',EMAIL_CREDENTIAL:'INSTITUTIONAL_EMAIL'};
for(const [kind,task] of Object.entries(types)){
 const row=(await db.query('select version,state from acc_onboarding_cases where reference_no=$1',[ref])).rows[0];
 row.state.tasks[task].status='COMPLETED';
 const expires=new Date(Date.now()+86400000).toISOString();
 const args=[ref,row.version,JSON.stringify(row.state),kind,'TEST-PAYLOAD','a'.repeat(64),expires,'student@example.invalid','SYNTHETIC','Safe link only'];
 assert.equal((await db.query('select acc_onboarding_complete_and_queue_student($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result',args)).rows[0].result,'QUEUED');
 assert.equal((await db.query('select acc_onboarding_complete_and_queue_student($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) as result',args)).rows[0].result,'CONFLICT');
 assert.equal((await db.query('select * from acc_onboarding_claim_student_for($1,$2)',['IUC-ADM-WRONG',kind])).rows.length,0);
 const claim=(await db.query('select * from acc_onboarding_claim_student_for($1,$2)',[ref,kind])).rows[0];
 assert.equal((await db.query('select * from acc_onboarding_claim_student_for($1,$2)',[ref,kind])).rows.length,0);
 assert.equal((await db.query('select * from acc_onboarding_claim_student()')).rows.length,0);
 assert.equal(claim.kind,kind);assert.equal(claim.recipient,'student@example.invalid');assert.equal(claim.body,'Safe link only');
 assert.equal((await db.query('select acc_onboarding_finish_student($1,$2) as ok',[claim.claim_id,'mock-gmail-student'])).rows[0].ok,true);
 assert.equal((await db.query('select acc_onboarding_finish_student($1,$2) as ok',[claim.claim_id,'mock-gmail-student'])).rows[0].ok,false);
}
assert.equal((await db.query("select count(*)::int as n from acc_onboarding_student_outbox where status='SENT' and body is null")).rows[0].n,3);
assert.equal((await db.query("select has_function_privilege('anon','acc_onboarding_claim_student()','execute') as b")).rows[0].b,false);
console.log('PASS local actual PostgreSQL: atomic artifact+student queue, three claim/finish, replay rejection, body deletion, anon denial.');
// Override only the local test clock for the Friday reminder; no production schema or dates touched.
const friday='2027-01-01T07:05:00Z';
await db.exec("update acc_onboarding_notification_outbox set sent_at='2026-12-30T10:00:00Z'");
await db.exec(fs.readFileSync(root+'/docs/acc-onboarding-weekly-summary.sql','utf8').replaceAll('now()', "timestamp with time zone '"+friday+"'"));
let reminders=0;for(let i=0;i<6;i++){const rows=(await db.query('select * from acc_onboarding_claim_weekly_summary()')).rows;if(!rows.length)break;assert.equal(rows[0].recipient,tasks[rows[0].kind].email);assert.match(rows[0].body,/Pending:/);assert.ok(!rows[0].body.includes('Safe link'));assert.equal((await db.query('select acc_onboarding_finish_weekly($1,$2) as ok',[rows[0].claim_id,'mock-weekly-id'])).rows[0].ok,true);reminders++}
assert.equal(reminders,4);
assert.equal((await db.query('select * from acc_onboarding_claim_weekly_summary()')).rows.length,0);
console.log('PASS local actual PostgreSQL: Friday summary by current PIC, one per role/week, duplicate protection.');
await db.close();
