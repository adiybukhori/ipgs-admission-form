// ACC native LOA regression — no Google APIs, student data or email are touched.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';
import {URL} from 'node:url';
const native=readFileSync(new URL('../lib/loa-native.js',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'')
  .replace(/^/,'const randomUUID=()=> "synthetic-id";\n')
  .replace(/export (const|function|async function)/g,'$1');
const email=readFileSync(new URL('../lib/loa-v1-email.js',import.meta.url),'utf8')
  .replace(/export \{[^}]+\};/g,'');
const htmlTemplate=readFileSync(new URL('../lib/loa-v1-html.js',import.meta.url),'utf8')
  .replace('export function renderLegacyLoaHtml','function renderLegacyLoaHtml');
const directory=readFileSync(new URL('../lib/acc-programme-directory.js',import.meta.url),'utf8')
  .replace(/export (const|function)/g,'$1');
const premium=readFileSync(new URL('../lib/loa-premium-email.js',import.meta.url),'utf8')
  .replace(/^import .*;$/gm,'').replace(/export function /g,'function ');
const context={process:{env:{}},URL,URLSearchParams,Intl,Date,RegExp,String,Object,Array,JSON};
runInNewContext(directory+'\n'+native+'\n'+email+'\n'+htmlTemplate+'\n'+premium,context,{timeout:2000});
const app={'Student Folder URL':'https://drive.google.com/drive/folders/1SyntheticTest',
  'Student Name':'SYNTHETIC UAT','Personal Email':'uat@example.invalid',
  'ID / Passport No':'TEST-001','Programme':'MBA - Master of Business Administration',
  'Intake':'January 2027','Study Mode':'Full Time',
  'Raw Application JSON':JSON.stringify({fullAddress:'UAT Registry Street 1, Kuala Lumpur'})};
const verify=context.accNativeLoaValidate;
for(const stage of ['READY_FOR_SAC','INTERNAL_ASSESSMENT','PREREQUISITE','ELIGIBLE_FOR_OFFER']){
  assert.equal(verify({referenceNo:'IUC-ADM-UAT-0001',matricNo:'2601001',application:app,
    workflow:{'Application Stage':stage}}).code,'MBA');
}
assert.throws(()=>verify({referenceNo:'IUC-ADM-UAT-0001',matricNo:'123',
  application:app,workflow:{}}),/seven-digit/);
assert.throws(()=>verify({referenceNo:'IUC-ADM-UAT-0001',matricNo:'2601001',
  application:app,workflow:{'Offer Letter Status':'ISSUED'}}),/already issued/);
assert.equal(context.accNativeLoaReadiness({}).ready,false);
for(const missing of ['Student Name','Personal Email','Study Mode','ID / Passport No','Raw Application JSON']){
  assert.throws(()=>verify({referenceNo:'IUC-ADM-UAT-0001',matricNo:'2601001',
    application:{...app,[missing]:''},workflow:{}}),/blocked/,'Missing '+missing+' must prevent LOA');
}
const result=context.v2LoaV1MailContract_(app.Programme,'2601001','MBA',app['ID / Passport No']);
assert.equal(result.attachmentNames.length,4);
assert.ok(result.body.includes('Student Matrix No.: 2601001'));
const html=context.renderLegacyLoaHtml(app.Programme,'2601001');
assert.ok(html.includes('<ol>'),'Original numbered list missing');
assert.ok(html.includes('<b>Official Offer Letter</b>'),'Original document bold missing');
assert.ok(html.includes('href="https://innovative.vialing.com/sp/login"'),'Original portal hyperlink missing');
assert.ok(html.includes('2601001')&&!html.includes('{{'),'Template placeholders remain');
const verifiedPic=context.accResolveCoordinator(app.Programme,runInNewContext('PROGRAMME_COORDINATOR_SEEDS',context));
const previewOptions={studentName:'UAT TEST STUDENT',programme:app.Programme,
  matricNo:'2601001',intake:'January 2027',preview:true,
  acceptanceUrl:'https://ipgs-admission-form.innovative.edu.my/acceptance-demo.html'};
const premiumHtml=context.renderPremiumLoaHtml(previewOptions);
assert.ok(premiumHtml.includes('NEXT STEP')&&premiumHtml.includes('Preview Acceptance Portal'));
assert.ok(premiumHtml.includes('Access IUC Student Portal')&&premiumHtml.includes('Join the Official WhatsApp Community'));
assert.ok(!premiumHtml.includes('Open Physical Student ID Card Application'));
assert.ok(premiumHtml.includes('Access the IUC Student Portal'),'Student Portal section missing');
assert.ok(premiumHtml.includes('YOUR STUDENT ACCOUNT'),'Portal account heading missing');
assert.ok(premiumHtml.includes('Initial Password:'),'Portal login instructions missing');
assert.ok(premiumHtml.includes('2699999')===false,'Synthetic preview must use test matric 2601001');
assert.ok(premiumHtml.includes('Join the Official WhatsApp Community'),'WhatsApp action missing');
assert.ok(premiumHtml.includes('orientation updates, class information'),'Original WhatsApp explanation missing');
assert.ok(!premiumHtml.includes('Students who require a physical Student ID Card'),'Physical card instructions must not appear in LOA');
assert.ok(!premiumHtml.includes('OPTIONAL STUDENT SERVICE'),'Physical card section must be removed');
assert.ok(!premiumHtml.includes('Open Physical Student ID Card Application'),'Physical card action must not appear in LOA');
assert.ok(!premiumHtml.includes('Student essentials'),'Old button strip still present');
assert.equal((premiumHtml.match(/<h3 /g)||[]).length,2,'Must show exactly two service cards');
assert.ok(premiumHtml.includes('IPGS_Official_Email_Header.jpg'),'Official email header not used');
assert.ok(premiumHtml.includes('ADMISSION AT A GLANCE'),'New formal admission summary missing');
assert.ok(!premiumHtml.includes('YOUR ADMISSION DETAILS'),'Old admission box still present');
assert.ok(premiumHtml.includes('Muhammad Naqiyuddin Bin Mohd Jihat'),'MBA coordinator missing');
assert.ok(premiumHtml.includes('naqiyuddin.ipgs@innovative.edu.my'),'MBA coordinator email missing');
assert.ok(premiumHtml.includes('IPGS Registry &amp; Admissions')||premiumHtml.includes('IPGS Registry & Admissions'),'Registry contact missing');
assert.ok(premiumHtml.includes('ipgs.admission@innovative.edu.my'),'Registry email missing');
assert.ok(context.renderPremiumLoaHtml({...previewOptions,programme:'MBM - Master in Business Management'}).includes('abuzar@innovative.edu.my'));
assert.ok(context.renderPremiumLoaHtml({...previewOptions,programme:'PhD - Doctor of Philosophy in Management'}).includes('noorus.sarah@innovative.edu.my'));
assert.ok(context.renderPremiumLoaHtml({...previewOptions,programme:'DBA - Doctorate of Business Administration'}).includes('noorus.sarah@innovative.edu.my'));
assert.ok(context.renderPremiumLoaHtml({...previewOptions,programme:'MEDU - Master in Education'}).includes('abu.huzaifah.ipgs@innovative.edu.my'),'Approved MEDU coordinator missing');

assert.ok(!premiumHtml.includes('xvVDEnnt9Fq4jAKp7'),'Manual Acceptance Form must not be linked');
assert.throws(()=>context.renderPremiumLoaHtml({...previewOptions,coordinator:verifiedPic,preview:false,
  acceptanceUrl:'https://script.google.com/macros/s/AKfycbxasT_HgtRSvTbR_bsa8p17Cm-C2PKn20Ok1kU-AyJmxiKX8kX5EGOtRLwVwNlAL7JB/exec?page=acceptance-v2'}),/token/);
assert.throws(()=>context.renderPremiumLoaHtml({...previewOptions,preview:false,
  acceptanceUrl:'https://script.google.com/macros/s/TEST123/exec?page=acceptance-v2&token='+'x'.repeat(64)}),/coordinator/);
const liveHtml=context.renderPremiumLoaHtml({...previewOptions,coordinator:verifiedPic,preview:false,
  acceptanceUrl:'https://script.google.com/macros/s/AKfycbxasT_HgtRSvTbR_bsa8p17Cm-C2PKn20Ok1kU-AyJmxiKX8kX5EGOtRLwVwNlAL7JB/exec?page=acceptance-v2&token='+'a'.repeat(64)});
assert.ok(liveHtml.includes('Complete Online Acceptance'));
assert.ok(!liveHtml.includes('UAT DESIGN PREVIEW'));
console.log('ACC native LOA: PASS — 4 SAC/IA/PR scenarios, invalid matric, duplicate, offline-safe gate four PDFs, online Acceptance and CTA buttons.');
