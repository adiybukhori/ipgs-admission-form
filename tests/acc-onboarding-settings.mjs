import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
const initial={BURSARY:{name:'Test Bursary',email:'bursary@innovative.edu.my'},STUDENT_CARD:{name:'Test <Card>',email:'card@innovative.edu.my'},INSTITUTIONAL_EMAIL:{name:'Test IT',email:'it@innovative.edu.my'},canvaUrl:'https://canva.com/design/test',moodleUrl:'https://learn.innovative.edu.my/',cardGuide:'Instructions <script>',itGuide:'Change password'};
const nodes=new Map();
const element=id=>{if(!nodes.has(id))nodes.set(id,{innerHTML:'',textContent:'',style:{},value:'',hidden:false,disabled:false,scrollIntoView(){},reportValidity(){return true},querySelectorAll(){return []}});return nodes.get(id)};
element('onboardSettings').hidden=true;
let calls=[],fail=false;
const context={window:{},document:{getElementById:element},password:'synthetic',adminSessionId:'synthetic',confirm:()=>true,fetch:async(_url,o)=>{let d=JSON.parse(o.body).data;calls.push(d);return {ok:!fail,json:async()=>fail?{ok:false,message:'Synthetic error'}:{ok:true,result:{settings:d.config||initial}}}}};
vm.runInNewContext(fs.readFileSync('acc-onboarding-admin.js','utf8'),context);
await context.window.accOnboardSettings();
const html=element('onboardSettings').innerHTML;
assert.equal((html.match(/class="ob-settings-card"/g)||[]).length,4);
for (const id of ['obMoodle','obCanva','obCardGuide','obItGuide',...['BURSARY','STUDENT_CARD','INSTITUTIONAL_EMAIL'].flatMap(k=>['obName'+k,'obMail'+k])]){assert.match(html,new RegExp('id="'+id+'"'));assert.match(html,new RegExp('for="'+id+'"'));}
assert.match(html,/Test &lt;Card&gt;/);assert.match(html,/Instructions &lt;script&gt;/);assert.doesNotMatch(html,/Instructions <script>/);
for(const k of ['BURSARY','STUDENT_CARD','INSTITUTIONAL_EMAIL']){element('obName'+k).value=initial[k].name;element('obMail'+k).value=initial[k].email;}
for(const [id,key] of Object.entries({obMoodle:'moodleUrl',obCanva:'canvaUrl',obCardGuide:'cardGuide',obItGuide:'itGuide'}))element(id).value=initial[key];
await context.window.accOnboardSaveSettings();assert.deepEqual(calls.at(-1).config,initial);
assert.match(element('obSettingsStatus').textContent,/saved successfully/);
element('obNameBURSARY').value='Updated Bursary';
fail=true;await context.window.accOnboardSaveSettings();assert.match(element('obSettingsStatus').textContent,/Synthetic error/);assert.equal(element('obSettingsSave').disabled,false);
assert.equal(element('obNameBURSARY').value,'Updated Bursary');
fail=false;await context.window.accOnboardSaveSettings();assert.equal(calls.at(-1).config.BURSARY.name,'Updated Bursary');
element('obSettingsClose').onclick();assert.equal(element('onboardSettings').hidden,true);
const style=fs.readFileSync('acc-onboarding-settings.css','utf8');assert.match(style,/grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);assert.match(style,/grid-template-columns:1fr/);
console.log('PASS four cards, safely escaped values, all original settings preserved, save, failure recovery and close; mocked API only.');
