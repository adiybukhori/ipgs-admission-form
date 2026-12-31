import assert from 'node:assert/strict';
import fs from 'node:fs';
import {chromium} from 'playwright';
const pageSource=fs.readFileSync('admin.html','utf8');
const baseCss=pageSource.match(/<style>([\s\S]*?)<\/style>/)[1];
const newCss=fs.readFileSync('acc-onboarding-settings.css','utf8');
const script=fs.readFileSync('acc-onboarding-admin.js','utf8');
const initial={
 BURSARY:{name:'Synthetic Bursary',email:'bursary@innovative.edu.my'},
 STUDENT_CARD:{name:'Synthetic Staff Member With A Very Long Full Name',email:'studentcard@innovative.edu.my'},
 INSTITUTIONAL_EMAIL:{name:'Synthetic IT Officer',email:'institutionalemail@innovative.edu.my'},
 canvaUrl:'https://www.canva.com/design/synthetic/edit',moodleUrl:'https://learn.innovative.edu.my/',
 cardGuide:'Use the official physical card request form.',itGuide:'Change the temporary password on first login.'
};
const browser=await chromium.launch({headless:true,executablePath:process.env.CHROMIUM_PATH||'/usr/bin/chromium',args:['--no-sandbox']});
try{
 const page=await browser.newPage({viewport:{width:1440,height:1040}});
 await page.setContent('<style>'+baseCss+'\n'+newCss+'</style><div style="max-width:1120px;margin:20px auto"><section id="onboarding2027" class="section active"><div class="hero"><div><h2>Student Onboarding</h2><p>Fee approval, academic handover, payment schedule and student access.</p></div><button class="ghost" onclick="accOnboardSettings()">Department settings</button></div><div class="panel" id="onboardSettings" hidden></div><p id="onboardMessage"></p></section></div>');
 await page.evaluate(initial=>{
  window.password='synthetic';window.adminSessionId='synthetic';window.savedRequests=[];window.shouldFail=false;
  window.fetch=async(_url,opt)=>{const data=JSON.parse(opt.body).data;
   if(data.op==='settings')return {ok:true,json:async()=>({ok:true,result:{settings:initial}})};
   if(data.op==='saveSettings'){window.savedRequests.push(data.config);return {ok:!window.shouldFail,json:async()=>window.shouldFail?{ok:false,message:'Synthetic error'}:{ok:true,result:{settings:data.config}}}}
   throw Error('Unexpected API call');
  }
 },initial);
 await page.addScriptTag({content:script});
 await page.getByRole('button',{name:'Department settings'}).click();
 await page.locator('#obSettingsForm').waitFor();
 assert.equal(await page.locator('.ob-settings-card').count(),4);
 assert.equal(await page.locator('#obNameSTUDENT_CARD').inputValue(),initial.STUDENT_CARD.name);
 assert.equal(await page.locator('#obMailINSTITUTIONAL_EMAIL').inputValue(),initial.INSTITUTIONAL_EMAIL.email);
 assert.equal(await page.locator('.ob-settings-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),2);
 await page.screenshot({path:'/tmp/acc-settings-desktop.png',fullPage:true});
 await page.getByRole('button',{name:'Save assignments'}).click();
 await page.getByText('Department settings saved successfully.').waitFor();
 assert.deepEqual(await page.evaluate(()=>savedRequests[0]),initial);
 await page.locator('#obNameBURSARY').fill('Updated Synthetic Bursary');
 await page.getByText('Unsaved changes.').waitFor();
 await page.evaluate(()=>shouldFail=true);
 await page.getByRole('button',{name:'Save assignments'}).click();
 await page.getByText('Synthetic error',{exact:true}).first().waitFor();
 assert.equal(await page.locator('#obNameBURSARY').inputValue(),'Updated Synthetic Bursary');
 assert.equal(await page.getByRole('button',{name:'Save assignments'}).isEnabled(),true);
 await page.evaluate(()=>shouldFail=false);
 await page.getByRole('button',{name:'Save assignments'}).click();
 await page.getByText('Department settings saved successfully.').waitFor();
 assert.deepEqual(await page.evaluate(()=>savedRequests.at(-1)),{...initial,BURSARY:{...initial.BURSARY,name:'Updated Synthetic Bursary'}});
 await page.setViewportSize({width:390,height:844});
 assert.equal(await page.locator('.ob-settings-grid').evaluate(e=>getComputedStyle(e).gridTemplateColumns.split(' ').length),1);
 assert.equal(await page.locator('#onboardSettings').evaluate(e=>e.scrollWidth<=e.clientWidth+1),true);
 assert.equal(await page.locator('#obMailINSTITUTIONAL_EMAIL').evaluate(e=>e.clientWidth>250),true);
 await page.screenshot({path:'/tmp/acc-settings-mobile.png',fullPage:true});
 await page.getByRole('button',{name:'Close',exact:true}).click();
 assert.equal(await page.locator('#onboardSettings').isHidden(),true);
 console.log('PASS desktop/mobile: four cards, full-width fields, original config round-trip, input preservation on error, edited save, close, no horizontal overflow; all synthetic, no live API.');
}finally{await browser.close();}
