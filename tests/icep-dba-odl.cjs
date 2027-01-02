const assert=require('node:assert/strict'),fs=require('node:fs'),vm=require('node:vm');
const form=fs.readFileSync('index.html','utf8');
const snippets=form.match(/const cleanPartnerPath = [^\n]+;\s*const AGENT_REFERRAL_CODE = [^\n]+;/)[0]+'\n'+form.match(/const ICEP_DBA_ODL = [\s\S]*?const PROGRAMME_OPTIONS = \{[\s\S]*?\n    \};/)[0];
const label='DBA ODL - Diploma in Business Administration (ODL)';
function browser(path,programme){const sandbox={window:{location:{pathname:path,search:''}},URLSearchParams,formState:{programme}};vm.runInNewContext(snippets+'\nthis.options=PROGRAMME_OPTIONS;applyIcePDbAODLAttribution()',sandbox);return sandbox}
assert.deepEqual(Array.from(browser('/icep',label).options.Diploma),[label]);
assert.equal(browser('/icep',label).formState.partnerCode,'IUC003');
assert.equal(browser('/icep','MBA - Master of Business Administration').formState.partnerCode,'ICEP');
assert.equal(browser('/',label).options.Diploma.length,0);
assert.equal(browser('/other-partner',label).options.Diploma.length,0);
assert.ok(browser('/icep',label).options.Doctorate.some(x=>x.startsWith('DBA - Doctorate')));
assert.match(form,/const payload = await buildPayload\(\);\s*\/\/ The durable-upload wrapper[\s\S]{0,500}campaign:'ICEP'/);
console.log('PASS: ICEP-only DBA ODL, Adiy attribution, existing ICEP MBA and general partner options preserved; durable submission metadata present.');
