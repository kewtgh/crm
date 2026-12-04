/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{build}=require('esbuild');
module.exports=async({browser,base,output,report})=>{
 const context=await browser.newContext({locale:'zh-CN',bypassCSP:true});
 try{
  require('tsx/cjs');const {en}=require('../lib/i18n/locales/en.ts'),{zhCN}=require('../lib/i18n/locales/zh-CN.ts'),{personalSettings,personalDevice,personalId}=require('../tests/fixtures/personal-settings-data.ts');
  const page=await context.newPage();page.setDefaultTimeout(3000);page.on('pageerror',error=>report.errors.push({kind:'pageerror',message:error.message.slice(0,250)}));
  assert.equal((await(await page.goto(base+'/api/health')).json()).version,report.evidence.appVersion);
  let lang='zh-CN',settingsMode='ok',devicesMode='ok',mfaMode='ok',deviceItems=[personalDevice],pausePatch=false,heldPatch=null,holdDevices=false,heldDevices=null;
  let sessionResult={ok:false,sessionsRevoked:true,trustedDevicesRevoked:false},sessionFailure=false;
  const calls=[],writes=[];
  await page.route('**/api/**',async route=>{
   const request=route.request(),url=new URL(request.url()),method=request.method();calls.push({path:url.pathname,method});
   if(url.pathname==='/api/settings'){
    if(method==='GET')return settingsMode==='fail'?route.fulfill({status:503,json:{code:'SETTINGS_UNAVAILABLE'}}):route.fulfill({json:settingsMode==='invalid'?{settings:{}}:{settings:{...personalSettings,locale:lang},email:'reviewer@example.test'}});
    writes.push({path:url.pathname,body:request.postDataJSON()});if(pausePatch){pausePatch=false;heldPatch=route;return;}return route.fulfill({json:request.postDataJSON().section==='account'?{ok:true,preferencesSaved:true,emailVerification:'UNCONFIRMED'}:{ok:true}});
   }
   if(url.pathname==='/api/settings/trusted-devices'){
    if(method==='DELETE'){writes.push({path:url.pathname,body:request.postDataJSON()});return route.fulfill({json:{ok:true}});}
    if(holdDevices){holdDevices=false;heldDevices=route;return;}
    return devicesMode==='fail'?route.fulfill({status:503,json:{code:'TRUSTED_DEVICES_LOAD_FAILED'}}):route.fulfill({json:devicesMode==='invalid'?{}:{devices:deviceItems}});
   }
   if(url.pathname==='/api/settings/sessions'){writes.push({path:url.pathname});return sessionFailure?route.fulfill({status:503,json:{code:'SESSION_REVOKE_FAILED'}}):route.fulfill({json:sessionResult});}
   if(url.pathname==='/api/settings/mfa')return mfaMode==='fail'?route.fulfill({status:503,json:{code:'MFA_UNAVAILABLE'}}):route.fulfill({json:mfaMode==='invalid'?{}:{factors:[{id:personalId(3),status:'verified'}],recoveryCodesRemaining:mfaMode==='unknown'?null:8}});
   assert.equal(method,'GET','unexpected business mutation');return route.fulfill({json:{items:[],total:0,unread:0}});
  });
  const bundle=await build({entryPoints:['tests/fixtures/personal-settings-qa.tsx'],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',target:'chrome156',alias:{'next/link':path.resolve('tests/fixtures/qa-link.tsx'),'next/image':path.resolve('tests/fixtures/ux-foundation-image.tsx'),'next/navigation':path.resolve('tests/fixtures/ux-foundation-navigation.ts')},define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
  await page.setContent('<html lang="zh-CN"><head><title>Fictional personal settings QA</title></head><body><div id="root"></div></body></html>');
  for(const file of fs.readdirSync('dist/client/_next/static',{recursive:true}).filter(file=>file.endsWith('.css')))await page.addStyleTag({url:base+'/_next/static/'+file.replaceAll('\\','/')});
  await page.addScriptTag({content:bundle.outputFiles[0].text});await page.waitForFunction(()=>Boolean(window.personalView));
  const view=section=>page.evaluate(section=>window.personalView(section),section),text=()=>lang==='en'?en:zhCN;
  const content=page.locator('.settings-content'),button=key=>content.getByRole('button',{name:text()[key],exact:true});
  const wait=async predicate=>{for(let n=0;n<60;n++){if(predicate())return;await page.waitForTimeout(20);}assert.fail('fixture response not observed');};
  async function shot(label,checks){await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,label+' horizontal overflow');await page.screenshot({path:path.join(output,label+'.png')});report.pages.push({label,viewport:page.viewportSize(),checks,boundary:'Actual AppShell/settings components and final production CSS, fictional intercepted APIs; no real email, authentication mutation or database operation.'});process.stdout.write('[QA settings] '+label+' passed\n');}
  for(const [language,width] of [['zh-CN',1440],['en',1440],['zh-CN',375],['en',375]]){
   lang=language;await page.setViewportSize({width,height:1000});await page.evaluate(value=>window.personalLocale(value),lang);await view('notifications');await content.locator('select[name=quietMode]').waitFor();
   assert.equal(await content.locator('select[name=quietMode]').inputValue(),'custom');assert.equal(await content.locator('input[name=quietHoursStart]').inputValue(),'23:15');
   await content.locator('input[name=quietHoursStart]').fill('2215');await content.locator('input[name=quietHoursEnd]').fill('2215');let count=writes.length;await content.locator('button[type=submit]').click();await content.getByText(text()['personalSettings.quietInvalid'],{exact:true}).waitFor();assert.equal(writes.length,count);
   await content.locator('input[name=quietHoursEnd]').fill('0803');pausePatch=true;heldPatch=null;
   await content.locator('form').evaluate(form=>{for(let n=0;n<2;n++)form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});await wait(()=>heldPatch);assert.equal(writes.length,count+1);await page.waitForFunction(()=>document.querySelector('.settings-edit-fields')?.disabled);assert.equal(await content.locator('input[name=quietHoursStart]').isDisabled(),true,'saving freezes quiet-hour input');assert.equal(writes.at(-1).body.quietHoursStart,'22:15:00');assert.equal(writes.at(-1).body.quietHoursEnd,'08:03:00');await heldPatch.fulfill({json:{ok:true}});await button('settings.saveChanges').waitFor();await page.waitForFunction(()=>!document.querySelector('.settings-edit-fields')?.disabled);
   const security=content.locator('.notification-setting-row').last();await security.locator('input[type=checkbox]').first().uncheck();await page.waitForFunction(()=>document.querySelectorAll('.notification-setting-row')[3]?.querySelectorAll('input')[1]?.disabled);assert.equal(await security.locator('input[type=checkbox]').last().isDisabled(),true);
   assert.equal(await content.locator('.date-picker-trigger').count(),2);await shot('quiet-'+lang+'-'+width,['custom interval retained','compact time','equal endpoints rejected','one submission','frozen payload','security channel retained']);
   await view('account');
   const email=content.locator('input[name=email]');
   await email.scrollIntoViewIfNeeded();
   assert.ok(await email.evaluate(input=>{
    const bounds=input.getBoundingClientRect(),x=bounds.left+input.clientLeft+parseFloat(getComputedStyle(input).paddingLeft)+2;
    return document.elementFromPoint(x,(bounds.top+bounds.bottom)/2)===input;
   }),'the email icon must not cover the editable text');
   const emailStatus=content.getByText(text()['nav.emailVerified'],{exact:true});
   assert.ok(await emailStatus.isVisible(),'email verification status is visible on desktop and mobile');
   const statusId=await emailStatus.getAttribute('id');
   assert.ok(statusId);
   assert.equal(await email.getAttribute('aria-describedby'),statusId);
   const [inputBox,statusBox]=await Promise.all([email.boundingBox(),emailStatus.boundingBox()]);
   assert.ok(statusBox.y>=inputBox.y+inputBox.height,'verification status stays below the email field');
   await content.locator('select[name=dateFormat]').selectOption('MM/dd/yyyy');await button('settings.timezone').click();await page.getByRole('option',{name:'America/New_York',exact:true}).click();assert.ok((await content.locator('[data-preference-preview]').textContent()).includes('America/New_York'));
   await email.fill('new-reviewer@example.test');
   assert.ok(await content.getByText(text()['settings.pendingVerification'],{exact:true}).isVisible());
   pausePatch=true;heldPatch=null;count=writes.length;await content.locator('form').evaluate(form=>{for(let n=0;n<2;n++)form.dispatchEvent(new Event('submit',{bubbles:true,cancelable:true}));});await wait(()=>heldPatch);assert.equal(writes.length,count+1);assert.equal(await email.isDisabled(),true);assert.equal(writes.at(-1).body.email,'new-reviewer@example.test');await heldPatch.fulfill({json:{ok:true,preferencesSaved:true,emailVerification:'UNCONFIRMED'}});await content.getByText(text()['personalSettings.emailUnconfirmed'],{exact:true}).waitFor();await page.waitForTimeout(80);assert.equal(writes.length,count+1);
   await shot('account-'+lang+'-'+width,['timezone/date preview','unobstructed email and visible verification status','saved preferences independent of delivery','no automatic resend','frozen account payload']);
  }
  lang='en';await page.setViewportSize({width:375,height:1000});await page.evaluate(()=>window.personalLocale('en'));settingsMode='fail';devicesMode='fail';let settingsReads=calls.filter(call=>call.path==='/api/settings').length;
  await view('privacy');await content.getByText(en['personalSettings.devicesFailed'],{exact:true}).waitFor();assert.equal(calls.filter(call=>call.path==='/api/settings').length,settingsReads);assert.equal(await content.locator('.device-row').count(),0);assert.equal(await content.getByText(en['personalSettings.devicesEmpty'],{exact:true}).count(),0);
  devicesMode='invalid';await button('personalSettings.refresh').click();await page.waitForTimeout(80);assert.equal(await content.locator('.device-row').count(),0);
  devicesMode='ok';await button('personalSettings.refresh').click();await content.locator('.device-row').waitFor();
  holdDevices=true;heldDevices=null;await button('personalSettings.refresh').click();await wait(()=>heldDevices);let count=writes.length;await button('settings.signOutOthers').evaluate(button=>{button.click();button.click();});deviceItems=[];await content.getByText(/Only part of the action is confirmed/).waitFor();await page.waitForFunction(()=>document.querySelector('.device-list')?.getAttribute('aria-busy')==='false');await heldDevices.fulfill({json:{devices:[personalDevice]}}).catch(()=>{});await page.waitForTimeout(80);assert.equal(writes.length,count+1);assert.equal(await content.locator('.device-row').count(),0);await shot('devices-partial-en-375',['independent security access','failure is not empty','partial revocation','single writer','late read cannot restore device']);
  deviceItems=[personalDevice];await button('personalSettings.refresh').click();await content.locator('.device-row').waitFor();devicesMode='fail';count=writes.length;await content.locator('.device-row button').click();await content.getByText(en['personalSettings.refreshFailed'],{exact:true}).waitFor();assert.equal(await content.locator('.device-row button').isDisabled(),true);devicesMode='ok';deviceItems=[];await button('personalSettings.refresh').click();await content.getByText(en['personalSettings.devicesEmpty'],{exact:true}).waitFor();assert.equal(writes.length,count+1);
  sessionFailure=true;count=writes.length;await button('settings.signOutOthers').click();await content.getByText(en['personalSettings.revokeUnknown'],{exact:true}).waitFor();await page.waitForTimeout(80);assert.equal(writes.length,count+1);await shot('devices-recovery-en-375',['accepted revoke separated from failed refresh','display-only recovery','unknown outcome remains unknown','no automatic mutation retry']);
  for(const [language,width] of [['zh-CN',1440],['en',375]]){
   lang=language;await page.setViewportSize({width,height:1000});await page.evaluate(value=>window.personalLocale(value),lang);mfaMode='invalid';settingsReads=calls.filter(call=>call.path==='/api/settings').length;await view('security');await content.getByText(text()['settings.mfaFailed'],{exact:true}).waitFor();assert.equal(await button('settings.manageMfa').count(),0);assert.equal(calls.filter(call=>call.path==='/api/settings').length,settingsReads);assert.equal(await content.locator('form input[name=currentPassword]').count(),1);
   mfaMode='unknown';await button('personalSettings.mfaRetry').click();await content.getByText(text()['personalSettings.recoveryUnknown'],{exact:true}).waitFor();assert.equal(await content.getByText(text()['settings.recoveryStatus'].replace('{count}','0'),{exact:true}).count(),0);await shot('mfa-'+lang+'-'+width,['independent MFA access','malformed read cannot enable enrollment','explicit retry','unknown recovery count is not zero','password controls independent']);
  }
  lang='en';await page.evaluate(()=>window.personalLocale('en'));await page.evaluate(()=>window.personalUnavailable(true));await page.waitForFunction(()=>window.personalGuard?.()===false);await page.getByText(en['personalSettings.preferencesUnavailable'],{exact:false}).waitFor();await shot('preferences-unavailable-en-375',['shell remains accessible','fallback explicitly labeled','unconfirmed timezone conversion blocked']);
  settingsMode='invalid';await view('account');await content.getByText(en['settings.loadFailed'],{exact:true}).waitFor();assert.equal(await content.locator('input[name=email]').count(),0);settingsMode='ok';await button('common.retry').click();await content.locator('input[name=email]').waitFor();await page.waitForFunction(()=>window.personalGuard?.()===true);assert.equal(await page.getByText(en['personalSettings.preferencesUnavailable'],{exact:false}).count(),0);
  assert.equal(report.errors.length,0,JSON.stringify(report.errors));
 }finally{await context.close();}
};
