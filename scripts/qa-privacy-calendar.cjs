/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{build}=require('esbuild');
module.exports=async({browser,base,output,report})=>{
 const context=await browser.newContext({locale:'zh-CN',bypassCSP:true});try{
  require('tsx/cjs');const {privacyFixture,calendarHistoryFixture}=require('../tests/fixtures/privacy-calendar-data.ts'),{en}=require('../lib/i18n/locales/en.ts');const today=new Intl.DateTimeFormat('en-CA',{timeZone:'Asia/Taipei',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date()),events=calendarHistoryFixture(today);
  const page=await context.newPage();page.setDefaultTimeout(3000);page.on('pageerror',error=>report.errors.push({kind:'pageerror',message:error.message.slice(0,200)}));assert.equal((await(await page.goto(base+'/api/health')).json()).version,report.evidence.appVersion);
  let readFail=false,conflict=false,lose=false;const writes=[],historyReads=[];let nextReadFail=false,created=null,staleSearch=null,rejectLink=false;
  const relation=(n,type,labelZh,labelEn)=>({id:`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`,type,labelZh,labelEn});
  const known=[relation(98,'USER','示例内部成员','Fictional Internal Member'),relation(97,'CONTACT','示例联系甲','Fictional Contact A'),
   relation(96,'CONTACT','示例联系乙','Fictional Contact B'),relation(95,'ORGANIZATION','示例机构','Fictional School')];
  const identify=links=>links.map(link=>known.find(item=>item.type===link.type&&item.id===link.id));
  await page.route('**/api/**',async route=>{const request=route.request(),url=new URL(request.url());
   if(url.pathname==='/api/privacy-requests'){
    if(request.method()==='POST'){writes.push(request.postData());if(conflict)return route.fulfill({status:409,json:{code:'PRIVACY_SNAPSHOT_CONFLICT'}});if(lose){lose=false;return route.abort('failed');}if(nextReadFail){readFail=true;nextReadFail=false;}return route.fulfill({status:201,json:{item:{id:privacyFixture.items[0].id,status:'RECEIVED',identityStatus:'PENDING',accepted:true}}});}
    if(readFail)return route.fulfill({status:503,json:{code:'PRIVACY_REQUEST_LOAD_FAILED'}});const filtered=url.searchParams.get('due')==='overdue';return route.fulfill({json:{...privacyFixture,items:filtered?[]:privacyFixture.items,page:Number(url.searchParams.get('page')||1),total:filtered?0:1}});
   }
   if(url.pathname==='/api/search/related')return route.fulfill({json:{items:[{value:'CONTACT:'+privacyFixture.items[0].contactId,type:'CONTACT',labelZh:'示例联系人',labelEn:'Fictional Contact'}]}});
   if(url.pathname==='/api/calendar/relations'){
    const q=url.searchParams.get('q')??'';
    if(q==='slow'){staleSearch=route;return;}
    if(q==='partial')return route.fulfill({json:{items:[known[3]],unavailable:true}});
    if(q==='Batch')return route.fulfill({json:{items:Array.from({length:31},(_,i)=>relation(500+i,'ORGANIZATION',
     '示例机构'+i+'长名称'.repeat(15),'Batch '+i+' '+ 'FictionalLongName'.repeat(12)))}});
    return route.fulfill({json:{items:known.filter(item=>(item.labelZh+' '+item.labelEn).toLowerCase().includes(q.toLowerCase()))}});
   }
   if(created&&url.pathname==='/api/calendar/'+created.id&&request.method()==='PATCH'){
    const body=request.postDataJSON();writes.push(request.postData());
    created={...created,eventVersion:created.eventVersion+1,date:body.date,time:body.time,relations:identify(body.relations)};
    return route.fulfill({json:{eventVersion:created.eventVersion}});
   }
   if(url.pathname==='/api/calendar'){
    if(request.method()==='POST'){
     writes.push(request.postData());if(rejectLink){rejectLink=false;return route.fulfill({status:422,json:{code:'APPOINTMENT_RELATION_INVALID'}});}
     const body=request.postDataJSON();
     created={...events[0],id:'00000000-0000-4000-8000-000000000080',title:body.title,titleEn:body.title,date:body.date,time:body.time,
      eventVersion:1,relations:identify(body.relations),related:'',status:'SCHEDULED',canEdit:true};
     return route.fulfill({status:201,json:{item:{id:created.id,event_version:1}}});
    }
    if(url.searchParams.get('view')==='completed'){historyReads.push(Object.fromEntries(url.searchParams));return route.fulfill({json:{items:[{...events[4],status:'COMPLETED',completedAt:new Date().toISOString()}],total:21,page:Number(url.searchParams.get('page')),pageSize:20}});}
    const items=created?[...events,created]:events;
    return route.fulfill({json:{items,total:items.length,truncated:false}});
   }
   return route.fulfill({json:{items:[],total:0}});
  });
  const bundle=await build({entryPoints:['tests/fixtures/privacy-calendar-qa.tsx'],bundle:true,write:false,platform:'browser',format:'iife',jsx:'automatic',target:'chrome156',alias:{'next/link':path.resolve('tests/fixtures/qa-link.tsx'),'next/navigation':path.resolve('tests/fixtures/ux-foundation-navigation.ts')},define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
  await page.setContent('<html lang="zh-CN"><head><title>Fictional privacy calendar QA</title></head><body><div id="root"></div></body></html>');for(const file of fs.readdirSync('dist/client/_next/static',{recursive:true}).filter(file=>file.endsWith('.css')))await page.addStyleTag({url:base+'/_next/static/'+file.replaceAll('\\','/')});await page.addScriptTag({content:bundle.outputFiles[0].text});await page.waitForFunction(()=>Boolean(window.privacyCalendarView));
  const view=name=>page.evaluate(name=>window.privacyCalendarView(name),name),locale=value=>page.evaluate(value=>window.privacyCalendarLocale(value),value),ready=()=>page.waitForFunction(()=>document.querySelector('.privacy-workspace')&&!document.querySelector('.privacy-workspace fieldset').disabled);
  async function shot(label,checks){await page.evaluate(()=>document.fonts.ready);assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth+1),false,label+' overflow');const screenshot=path.join(output,label+'.png');await page.screenshot({path:screenshot});report.pages.push({label,url:page.url(),viewport:page.viewportSize(),screenshot,checks});}
  for(const [lang,width] of [['zh-CN',1440],['en',1440],['zh-CN',375],['en',375]]){await page.setViewportSize({width,height:900});await locale(lang);await view('privacy');await ready();assert.match(await page.locator('.privacy-case').last().innerText(),/cccccccccccc/);await page.locator('.privacy-case button').click();const dialog=page.getByRole('dialog');await dialog.getByText('Fictional original request evidence').waitFor();assert.equal(await dialog.getByText('Fictional corrected title').count(),1);await shot('privacy-review-'+lang+'-'+width,['original evidence','requested changes','contact link','execution receipt and expiry','responsive review']);await page.keyboard.press('Escape');}
  await page.setViewportSize({width:1440,height:900});await locale('en');await view('privacy');await ready();const filters=page.locator('.privacy-filters select');await filters.nth(2).selectOption('mine');await page.waitForURL(/scope=mine/);await ready();await filters.nth(3).selectOption('overdue');await page.waitForFunction(()=>document.querySelectorAll('.privacy-case').length===0);assert.match(page.url(),/due=overdue/);await view('privacy');await ready();
  conflict=true;await page.locator('.privacy-case button').click();let dialog=page.getByRole('dialog');await dialog.locator('textarea').fill('Fictional reviewed decision');await dialog.getByRole('button',{name:'Confirm',exact:true}).click();await dialog.getByText(en['privacyFlow.reloadReview'],{exact:true}).first().waitFor();await page.keyboard.press('Escape');conflict=false;await view('privacy');await ready();
  const create=page.locator('.v200-action-form');await create.locator('.select-trigger').click();await page.getByRole('option',{name:'Fictional Contact'}).click();await create.locator('textarea').fill('Fictional creation evidence');lose=true;await create.locator('button[type=submit]').click();await page.getByText(en['privacyFlow.uncertain'],{exact:true}).waitFor();const original=writes.at(-1);nextReadFail=true;await page.getByRole('button',{name:en['business.retrySame'],exact:true}).click();await page.getByText(en['privacyFlow.savedRefreshFailed'],{exact:true}).waitFor();assert.equal(writes.at(-1),original);readFail=false;await page.getByRole('button',{name:en['common.refresh'],exact:true}).click();await ready();await shot('privacy-recovery',['shareable filters','stale review conflict','same-payload retry','saved versus refresh failure']);
  for(const [lang,width] of [['zh-CN',1440],['en',1440],['zh-CN',375],['en',375]]){await page.setViewportSize({width,height:900});await locale(lang);await view('calendar');await page.locator('.reminder-item').first().waitFor();assert.equal(await page.locator('.reminder-item').last().locator('.reminder-actions').count(),0);await page.locator('.calendar-history-controls input').check();await page.locator('.completed-calendar-row').waitFor();assert.equal(await page.locator('.completed-calendar-row .reminder-actions').count(),0);await shot('calendar-history-'+lang+'-'+width,['completed display','five periods','relation labels and colors','incoming invitation read only']);}
  const period=page.locator('.calendar-history-controls select');for(const value of ['1y','6m','3m','1m','1w']){await period.selectOption(value);await page.waitForFunction(value=>document.querySelector('.completed-calendar-history')?.getAttribute('aria-busy')==='false'&&document.querySelector('.calendar-history-controls select')?.value===value,value);assert.equal(historyReads.at(-1).period,value);}
  await Promise.all([page.waitForResponse(response=>{const url=new URL(response.url());return url.pathname==='/api/calendar'&&url.searchParams.get('view')==='completed'&&url.searchParams.get('page')==='2';}),page.locator('.completed-calendar-history .pagination').getByRole('button',{name:'2',exact:true}).click()]);await page.waitForFunction(()=>document.querySelector('.completed-calendar-history')?.getAttribute('aria-busy')==='false');assert.equal(historyReads.at(-1).page,'2');
  await page.setViewportSize({width:1440,height:900});await page.getByRole('button',{name:en['calendar.new'],exact:true}).click();dialog=page.getByRole('dialog');
  const input=dialog.getByRole('combobox',{name:en['calendar.relations'],exact:true});
  await dialog.locator('input[name=title]').fill('Fictional mixed appointment');
  await input.fill('Internal');await dialog.getByRole('option',{name:/Fictional Internal Member/}).waitFor();await input.press('Enter');
  await Promise.all([page.waitForRequest(request=>new URL(request.url()).searchParams.get('q')==='slow'),input.fill('slow')]);
  await input.fill('Contact');await dialog.getByRole('option',{name:/Fictional Contact B/}).waitFor();
  await staleSearch?.fulfill({json:{items:[relation(94,'USER','旧结果','Old Result')]}}).catch(()=>{});
  assert.equal(await dialog.getByRole('option',{name:/Old Result/}).count(),0);
  await input.press('ArrowDown');await input.press('Enter');
  await dialog.getByRole('option',{name:/Fictional Contact A/}).click();
  await input.fill('partial');await dialog.getByText(en['multiSelect.partial'],{exact:true}).waitFor();
  await dialog.getByRole('option',{name:/Fictional School/}).click();
  assert.equal(await dialog.locator('.multi-selected li').count(),4);
  await dialog.getByRole('button',{name:'Remove Fictional Contact B',exact:true}).click();
  assert.equal(await dialog.locator('.multi-selected li').count(),3);
  await input.fill('Contact');await dialog.getByRole('option',{name:/Fictional Contact B/}).click();
  assert.equal(await dialog.locator('.multi-selected li').count(),4);
  await shot('calendar-members-and-customers',['search and preserve multiple selections','keyboard selection','old request abort','partial results','remove and add']);
  rejectLink=true;await dialog.locator('button[type=submit]').click();
  await dialog.getByText(en['calendarCreate.relation'],{exact:true}).waitFor();
  assert.equal(await dialog.locator('.multi-selected li').count(),4);
  await dialog.locator('button[type=submit]').click();await dialog.waitFor({state:'hidden'});
  const saved=JSON.parse(writes.at(-1));assert.deepEqual(new Set(saved.relations.map(item=>item.id)),new Set(known.map(item=>item.id)));
  assert.ok(saved.relations.every(item=>Object.keys(item).sort().join(',')==='id,type'));assert.deepEqual(saved.attendees,[]);
  await page.setViewportSize({width:390,height:900});await locale('zh-CN');
  const event=page.locator('.reminder-item').filter({hasText:'Fictional mixed appointment'});
  await event.locator('.reminder-actions button').first().click();await dialog.locator('.multi-selected').waitFor();
  assert.equal(await dialog.locator('.multi-selected li').count(),4);
  await dialog.getByRole('button',{name:'清除选择',exact:true}).click();
  await dialog.getByRole('combobox',{name:'关联对象',exact:true}).fill('示例机构');
  await dialog.getByRole('option',{name:/示例机构/}).click();
  await shot('calendar-relations-mobile',['edit current relations','clear selection','responsive drawer','Chinese labels']);
  await dialog.locator('button[type=submit]').click();await dialog.waitFor({state:'hidden'});
  const updated=JSON.parse(writes.at(-1));assert.equal(updated.expectedVersion,1);assert.deepEqual(updated.relations,[{type:'ORGANIZATION',id:known[3].id}]);
  await event.locator('.calendar-relation-chips').getByText('示例机构',{exact:true}).waitFor();
  await page.locator('button').filter({hasText:'安排日程'}).first().click();
  await dialog.getByRole('combobox',{name:'关联对象',exact:true}).fill('Batch');
  const batchOptions=dialog.getByRole('listbox',{name:'关联对象',exact:true}).getByRole('option');
  for(let n=0;n<30;n++)await batchOptions.nth(n).click();
  assert.equal(await dialog.locator('.multi-selected li').count(),30);
  assert.equal(await batchOptions.nth(30).getAttribute('aria-disabled'),'true');
  await batchOptions.nth(30).click({force:true});
  assert.equal(await dialog.locator('.multi-selected li').count(),30);
  assert.ok(await dialog.evaluate(element=>element.scrollWidth<=element.clientWidth+1));
  await shot('calendar-selection-limit',['31 options','30 retained links','long names fit the mobile drawer']);
  assert.equal(report.errors.length,0);
 }finally{await context.close();}
};
