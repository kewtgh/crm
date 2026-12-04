/* eslint-disable @typescript-eslint/no-require-imports */
const assert=require('node:assert/strict'),fs=require('node:fs'),path=require('node:path'),{build}=require('esbuild');
module.exports=async({browser,base,output,report,observe})=>{
 const data=await import('../tests/fixtures/commercial-links-data.mjs'),{ids,cohorts}=data,op={...data.opportunity},quote={...data.quote},event={...data.event},links=[],writes=[],receipts=new Map();let unknownNext=true;
 const context=await browser.newContext({locale:'zh-CN',bypassCSP:true});
 try{
  const page=await context.newPage();observe(page);page.setDefaultTimeout(4000);await page.goto(base+'/api/health');
  for(const url of ['/api/opportunities','/api/education-business?resource=events','/api/finance',`/api/contracts/${ids.contract}/enrollments`,'/api/enrollments'])assert.equal((await context.request.get(base+url)).status(),401);
  await page.route('**/api/search/related**',route=>{
   const params=new URL(route.request().url()).searchParams;
   const products=params.get('q')==='寻'?data.finance.products.filter(p=>p.id===ids.product):data.finance.products;
   return route.fulfill({json:{items:params.get('types')==='PRODUCT'?products.map(p=>({value:'PRODUCT:'+p.id,labelZh:p.nameZh,labelEn:p.nameEn,type:'PRODUCT'})):[{value:'ORGANIZATION:'+ids.school,labelZh:'上海学校',labelEn:'Shanghai School',type:'ORGANIZATION'}]}});
  });
  await page.route('**/api/product-cohorts**',route=>{const params=new URL(route.request().url()).searchParams;return route.fulfill({json:params.has('id')?{item:cohorts.find(c=>c.id===params.get('id'))}:{items:cohorts.filter(c=>c.productId===params.get('productId')&&(params.get('usage')==='EVENT'||c.status==='RECRUITING'))}});});
  await page.route('**/api/products**',route=>route.fulfill({json:{items:data.finance.products.map(p=>({...p,active:true}))}}));
  await page.route('**/api/opportunities**',route=>{if(route.request().method()==='PATCH'){const body=route.request().postDataJSON();writes.push(body);Object.assign(op,{...body.commercialContext,revision:body.expectedRevision+1,cohortZh:cohorts.find(c=>c.id===body.commercialContext.cohortId)?.nameZh,cohortEn:cohorts.find(c=>c.id===body.commercialContext.cohortId)?.nameEn});return route.fulfill({json:{item:op}});}return route.fulfill({json:{items:[op],total:1,page:1,pageSize:20,funnel:[],currencies:['CNY'],currency:'CNY'}});});
  await page.route('**/api/finance**',route=>{if(route.request().method()==='POST'){const body=route.request().postDataJSON();writes.push(body);if(body.operation==='updateQuoteCohort')Object.assign(quote,{productId:body.target_product,cohortId:body.target_cohort,revision:body.expected_revision+1,cohortZh:cohorts[0].nameZh,cohortEn:cohorts[0].nameEn});return route.fulfill({json:{item:quote}});}return route.fulfill({json:{...data.finance,quotes:[quote]}});});
  await page.route('**/api/contract-documents?**',route=>route.fulfill({json:{canPreviewDraft:false,options:{contexts:[]},items:[],templates:[]}}));
  for(const endpoint of ['contract-document-uploads','applications','student-success']){
   await page.route(`**/api/${endpoint}?**`,route=>route.request().method()==='GET'?route.fulfill({json:{items:[],total:0,page:1,pageSize:5}}):route.continue());
  }
  const labels={[`ORGANIZATION:${ids.school}`]:'上海学校 / Shanghai School',[`PRODUCT:${ids.product}`]:'GAPP 产品 / GAPP Product',[`COHORT:${ids.historical}`]:'GAPP 秋季 2026 / GAPP Fall 2026',[`COHORT:${ids.cohort}`]:'GAPP 秋季 2027 / GAPP Fall 2027',[`CAMPAIGN:${ids.campaign}`]:'秋季招生 / Fall recruitment'};
  await page.route('**/api/education-business**',route=>{if(route.request().method()==='POST'){const body=route.request().postDataJSON();writes.push(body);Object.assign(event,body.data,{revision:body.expectedRevision+1});return route.fulfill({json:{item:event}});}return route.fulfill({json:{items:[event],total:1,page:1,pageSize:20,labels,editableIds:[ids.event],today:'2026-10-04'}});});
  await page.route('**/api/enrollments**',route=>{const url=new URL(route.request().url()),params=url.searchParams;if(url.pathname.endsWith('/finance'))return route.fulfill({json:{item:{enrollmentId:ids.enrollment,available:false,partial:false,allocationStatus:null,contracts:[],exclusiveTotalsByCurrency:[],sharedContracts:[]}}});return route.fulfill({json:params.get('resource')==='contracts'?{items:links}:params.get('resource')==='options'?{items:[{value:ids.campaign,labelZh:'秋季招生',labelEn:'Fall recruitment'}]}:{items:[]}});});
  const candidates=[
   {enrollment_id:ids.enrollment,student_name_zh:'张三',student_name_en:'Zhang San'},
   {enrollment_id:'00000000-0000-4000-8000-000000000987',student_name_zh:'虚构学生乙',student_name_en:'Fictional Student B'},
  ].map(item=>({...item,cohort_name_zh:cohorts[0].nameZh,cohort_name_en:cohorts[0].nameEn}));
  await page.route('**/api/contracts/**/enrollments**',route=>{
   const request=route.request();
   if(request.method()==='GET'){
    const params=new URL(request.url()).searchParams,q=(params.get('q')??'').toLowerCase();
    return route.fulfill({json:{items:params.get('resource')==='options'?candidates.filter(row=>(row.student_name_zh+' '+row.student_name_en).toLowerCase().includes(q)):links}});
   }
   const body=request.postDataJSON();writes.push(body);let response=receipts.get(body.requestKey);
   if(!response){
    if(body.operation==='link-batch'){
     const items=body.items.map(row=>({id:row.id,contract_id:ids.contract,...candidates.find(item=>item.enrollment_id===row.enrollmentId),
      revision:1,status:'ACTIVE',unlink_reason:'',linked_at:'2026-10-04T00:00:00Z',unlinked_at:null,contract_number:'C-GAPP',
      contract_status:'DRAFT',contract_value:10000,currency:'CNY',enrollment_status:'INTERESTED',
      product_name_zh:'GAPP 产品',product_name_en:'GAPP Product',buyer_household_zh:'张家',buyer_household_en:'Zhang Family',can_edit:true}));
     links.unshift(...items);response={items};
    }else{
     const item=links.find(row=>row.id===body.id);
     Object.assign(item,{revision:2,status:'UNLINKED',unlinked_at:'2026-10-04T01:00:00Z',unlink_reason:body.reason});response={item};
    }
    receipts.set(body.requestKey,response);
   }
   if(unknownNext){unknownNext=false;return route.fulfill({status:503,json:{code:'COMMERCIAL_SAVE_FAILED'}});}return route.fulfill({json:response});
  });
  const bundle=await build({entryPoints:['tests/fixtures/commercial-links-qa.tsx'],bundle:true,write:false,format:'iife',platform:'browser',jsx:'automatic',target:'chrome145',alias:{'next/link':path.resolve('tests/fixtures/qa-link.tsx'),'next/navigation':path.resolve('tests/fixtures/qa-navigation.ts')},define:{'process.env.NODE_ENV':'"production"'},logLevel:'silent'});
  await page.setContent('<html lang="zh-CN"><head><title>Commercial links QA</title></head><body><div id="root"></div></body></html>');
  for(const file of fs.readdirSync('dist/client/_next/static',{recursive:true}).filter(file=>file.endsWith('.css')))await page.addStyleTag({url:`${base}/_next/static/${file.replaceAll('\\','/')}`});await page.addScriptTag({content:bundle.outputFiles[0].text});
  const dialog=page.getByRole('dialog'),choose=async(label,name,scope=dialog)=>{await scope.getByRole('button',{name:label,exact:true}).click();await scope.getByRole('option').filter({hasText:name}).first().click();},shot=async(view,width,lang)=>{assert(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),view+' overflow');await page.screenshot({path:path.join(output,`commercial-${view}-${width}-${lang}.png`),fullPage:true});};
  for(const width of [1440,375])for(const lang of ['zh','en']){
   links.length=0;
   await page.setViewportSize({width,height:width===375?812:900});await page.getByRole('button',{name:lang==='en'?'QA English':'QA 中文',exact:true}).click();const en=lang==='en',edit=en?'Edit product / cohort':'编辑产品 / 批次',save=en?'Save':'保存',cancel=en?'Cancel':'取消',cohortLabel=en?'Cohort':'产品批次';
   await page.getByRole('button',{name:'QA Opportunity',exact:true}).click();await page.locator('.opportunity-card').getByRole('button',{name:edit,exact:true}).click();await dialog.getByRole('button',{name:cohortLabel,exact:true}).waitFor();
   if(width===1440&&!en){
    await dialog.getByText(/GAPP 秋季 2026/).waitFor();await choose('产品','夏令营');await dialog.getByText(/当前批次与产品不匹配/).waitFor();
    await dialog.getByRole('button',{name:'清除批次',exact:true}).click();
    await dialog.getByRole('button',{name:'产品',exact:true}).click();
    const aliasResult=page.waitForResponse(response=>new URL(response.url()).searchParams.get('q')==='寻');
    await dialog.getByRole('combobox',{name:'产品',exact:true}).fill('寻');
    await aliasResult;
    await dialog.getByRole('option').filter({hasText:'GAPP 产品'}).click();
    await dialog.getByRole('button',{name:'产品',exact:true}).getByText('GAPP 产品',{exact:true}).waitFor();
   }
   await choose(cohortLabel,en?'GAPP Fall 2027':'GAPP 秋季 2027');await shot('opportunity',width,lang);await dialog.getByRole('button',{name:save,exact:true}).click();await dialog.waitFor({state:'hidden'});
   await page.getByRole('button',{name:'QA Event',exact:true}).click();await page.locator('.business-record-card').getByRole('button',{name:en?'Edit record':'编辑资料',exact:true}).click();await choose(en?'Campaign':'Campaign 招生活动',en?'Fall recruitment':'秋季招生');await choose(cohortLabel,en?'GAPP Fall 2027':'GAPP 秋季 2027');await shot('event',width,lang);await dialog.getByRole('button',{name:save,exact:true}).click();await dialog.waitFor({state:'hidden'});assert.equal(event.campaign_id,ids.campaign);assert.equal(event.cohort_id,ids.cohort);
   await page.getByRole('button',{name:'QA Quote',exact:true}).click();await page.locator('.quote-card').getByRole('button',{name:edit,exact:true}).click();await choose(cohortLabel,en?'GAPP Fall 2027':'GAPP 秋季 2027');await shot('quote',width,lang);await dialog.getByRole('button',{name:save,exact:true}).click();await dialog.waitFor({state:'hidden'});
   await page.getByRole('button',{name:'QA Contract',exact:true}).click();await page.getByRole('button',{name:en?'Link enrollment':'关联项目参与记录',exact:true}).click();
   const form=page.locator('form').filter({has:page.locator('.multi-select')}),search=form.getByRole('combobox',{name:en?'Enrollments':'项目参与记录',exact:true});
   await search.fill(en?'Zhang':'张');await form.getByRole('option').filter({hasText:en?'Zhang San':'张三'}).click();
   await search.fill(en?'Fictional':'虚构');await form.getByRole('option').filter({hasText:en?'Fictional Student B':'虚构学生乙'}).click();
   assert.equal(await form.locator('.multi-selected li').count(),2);
   await form.getByRole('button',{name:save,exact:true}).click();if(width===1440&&!en){await form.getByRole('button',{name:'重试并确认保存结果',exact:true}).waitFor();assert.equal(await page.locator('[name="selectedContract"]').first().isDisabled(),true);await form.getByRole('button',{name:'重试并确认保存结果',exact:true}).click();assert.deepEqual(writes.at(-1),writes.at(-2));}
   await form.waitFor({state:'hidden'});await page.getByRole('link',{name:en?'Zhang San':'张三',exact:true}).first().waitFor();
   await page.getByRole('link',{name:en?'Fictional Student B':'虚构学生乙',exact:true}).first().waitFor();
   assert.deepEqual(new Set(writes.at(-1).items.map(item=>item.enrollmentId)),new Set(candidates.map(item=>item.enrollment_id)));
   await shot('contract',width,lang);
   await page.locator('.detail-record-list > article').filter({has:page.getByRole('link',{name:en?'Zhang San':'张三',exact:true})})
    .getByRole('button',{name:en?'Unlink enrollment':'解除参与关联',exact:true}).click();
   await page.locator('[name="unlink_reason"]').fill(en?'Corrected contract':'更换合同');await page.getByRole('button',{name:save,exact:true}).click();await page.getByText(en?'Unlinked history':'已解除（历史）',{exact:true}).first().waitFor();
   assert.equal(links.filter(row=>row.status==='ACTIVE').length,1);
   await page.getByRole('button',{name:'QA Enrollment',exact:true}).click();await dialog.getByRole('link',{name:en?'GAPP Recruitment':'GAPP 招生商机',exact:true}).waitFor();const related=dialog.getByRole('link',{name:'C-GAPP',exact:true}).first();await related.waitFor();assert((await related.getAttribute('href')).includes('focus='+ids.contract));await shot('enrollment',width,lang);assert(!/commercial\.[a-zA-Z]|business\.field\.(?:product|cohort|campaign)/.test(await dialog.textContent()));await page.keyboard.press('Escape');await dialog.waitFor({state:'hidden'});
   report.pages.push({label:`commercial-links-${width}-${lang}`,route:'isolated-actual-commercial-components',viewport:{width},locale:lang,checks:['Opportunity product/cohort and explicit clearing','Event campaign/product/cohort','Quote cohort editor','Contract link/unlink history','Enrollment commercial deep links','no page overflow'],boundary:'Actual affected components and production CSS, mocked authenticated business API; real unauthenticated routes and PostgreSQL security/atomicity verified separately.'});
   await page.getByRole('button',{name:cancel,exact:true}).count();
  }
  assert(writes.some(row=>row.commercialContext?.cohortId===ids.cohort));assert(writes.some(row=>row.operation==='updateQuoteCohort'&&row.target_cohort===ids.cohort));assert.equal(writes.filter(row=>row.operation==='unlink').length,4);
  const expected=report.errors.filter(error=>error.url?.includes('/enrollments')&&(error.kind==='response'&&error.message==='503'||error.kind==='console'&&/Failed to load resource.*503/.test(error.message)));report.expectedErrors=expected;report.errors=report.errors.filter(error=>!expected.includes(error));assert.equal(expected.filter(row=>row.kind==='response').length,1);
  console.log('PASS Commercial Chromium: five affected views, 1440/375, Chinese/English, historical cohort, explicit clearing, stable link retry and unlink history');
 }finally{await context.close();}
};
