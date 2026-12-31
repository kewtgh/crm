import {checkOperations} from "./test-product-operations.mjs";
import assert from "node:assert/strict";
import {randomUUID as id} from "node:crypto";
import {withAiActor} from "../lib/ai/repository.ts";
import {writeSpec,readSpec} from "../lib/product-specification-repository.ts";

export async function exerciseSpecs({owner,reviewer,reader,outside,db,ws,draft}){
 const one=async(sql,args=[])=>withAiActor(owner,async client=>(await client.query(sql,args)).rows[0]);
 const org=(await db.query("insert into organizations(workspace_id,name_zh,name_en,owner_id,created_by) values($1,'虚构学校','Fictional school',$2,$2) returning id",[ws,owner.authorization.userId])).rows[0].id;
 const create=async(code)=>one("select * from create_product_with_price($1,$1,$1,'PROJECT','一年','Year','','','ACTIVE','CNY',500)",[code]);
 const p=(await create("EX-01")).id,other=(await create("EX-02")).id;
 assert.equal((await one("select count(*)::int n from product_prices where product_id=$1",[p])).n,1);
 const {post,design,approve,publish,m}=designer(owner,reader,reviewer);
 const v1=await publish(p),second=await publish(other);
 await assert.rejects(readSpec(outside,{product:p}),{code:"SPEC_DENIED"});
 await assert.rejects(post({...design,product:p,...v1}),{code:"SPEC_LOCKED"});
 await assert.rejects(one("delete from product_specs where id=$1",[v1.id]),{code:"42501"});
 await publish(draft);
 assert.deepEqual(await one("select active,lifecycle_status,exists(select from product_prices where product_id=$1) priced from products where id=$1",[draft]),{active:false,lifecycle_status:"DRAFT",priced:false});
 await one("select set_product_price($1,'CNY',200,current_date)",[draft]);
 await one("select idempotent_set_product_lifecycle($1,'ACTIVE',$2)",[draft,id()]);
 assert.equal((await one("select active from products where id=$1",[draft])).active,true);
 console.log("PASS approved design on converted draft, catalog pricing and activation, role isolation");
 const cohort=id();
 await one("select save_product_cohort($1,null,$2,$3)",[cohort,{product_id:p,code:"DS-01",name_zh:"指导",name_en:"Advisory",intake_type:"CUSTOM",academic_year:"",application_open_on:null,application_deadline:null,start_on:null,end_on:null,target_enrollment:null,capacity:null,status:"RECRUITING",default_currency:"CNY",owner_id:owner.authorization.userId},id()]);
 const quote=async(bundle=null)=>(await one("select * from create_customer_quote(quote_no=>$1,target_organization=>$2,target_household=>null,target_opportunity=>null,target_product=>$3,target_bundle=>$4,target_exchange_rate=>null,quote_currency=>'CNY',quote_subtotal=>500,quote_discount=>0,valid_through=>current_date+30,p_request_key=>$5)",["Q-"+id(),org,bundle?null:p,bundle,id()])).id;
 const refs=async(kind,subject)=>(await readSpec(owner,{kind,subject})).items;
 const bind=async(kind,subject,version,product=p)=>{
  const entry=(await refs(kind,subject)).find(x=>x.product===product);
  assert.ok(entry?.editable,kind);
  const cmd={op:"bind",kind,subject,product,line:entry.line,stamp:entry.stamp,...version,reason:"Standard service reference",requestKey:id()};
  await post(cmd);assert.ok((await post(cmd)).replayed);
 };
 await assert.rejects(bind("cohort",cohort,second),{code:"SPEC_CONFLICT"});
 await bind("cohort",cohort,v1);
 const afterPublication=await checkOperations({owner,reviewer,reader,outside,p,other,cohort,v1,db});
 const q=await quote();
 await bind("quote",q,v1);
 const accept=async key=>{
  await one("select submit_quote($1,'Review')",[key]);
  await one("select idempotent_accept_quote($1,$2)",[key,id()]);
 };
 await accept(q);
 const revised=await quote();
 await bind("quote",revised,v1);
 await assert.rejects(one("select add_quote_version($1,550,0,'服务','Service','New scope')",[revised]),{code:"42501"});
 const fresh=await quote();
 assert.equal((await refs("quote",fresh))[0].assigned,null);
 const bundle=await one("select id from create_product_bundle('DS-SET','产品组合','Set',$1)",[JSON.stringify([p,other].map(productId=>({productId,optional:false,quantity:1,discountCeiling:0})))]);
 const grouped=await quote(bundle.id);
 await bind("quote",grouped,v1);
 await bind("quote",grouped,second,other);
 await accept(grouped);
 const direct=(await one("select * from create_buyer_contract($1,$2,null,$3,current_date,current_date+60,'CNY',500,1::smallint)",["D-"+id(),org,p])).id;
 await bind("contract",direct,v1);
 m.properties.quantity=3;
 const publish2=await approve(p,v1.id);
 assert.equal((await readSpec(owner,{product:p})).current.id,v1.id);
 const race=await Promise.allSettled([post(publish2),post(publish2)]);
 assert.equal(race.filter(x=>x.status==="fulfilled").length,1);
 await afterPublication();
 const compared=await readSpec(owner,{product:p,compare:v1.id});
 assert.deepEqual(compared.selected.sections[1].stages,compared.comparison.sections[1].stages);
 assert.equal(compared.selected.sections[1].stages[0].condition,"By request");
 assert.equal(compared.selected.sections[1].properties.quantity,3);
 assert.equal(compared.comparison.sections[1].properties.quantity,1);
 const convert=key=>one("select * from convert_quote_to_contract($1,$2,current_date,current_date+365)",[key,"C-"+id()]);
 const contract=await convert(q);
 assert.equal(Number(contract.contract_value),500);
 await assert.rejects(readSpec(outside,{kind:"contract",subject:contract.id}),{code:"SPEC_DENIED"});
 for(const [kind,key] of [["contract",contract.id],["contract",direct],["cohort",cohort],["quote",q]]){
  const [row]=await refs(kind,key);assert.equal(row.assigned.id,v1.id);assert.equal(row.current.version,2);
 }
 const lines=await refs("contract",(await convert(grouped)).id);
 assert.deepEqual(new Set(lines.map(x=>x.assigned.id)),new Set([v1.id,second.id]));
 await bind("quote",fresh,race.find(x=>x.status==="fulfilled").value);
 console.log("PASS disabled legacy revision, two-line bundle, accepted V1 converted after V2, direct draft and cohort, immutable history, concurrent publication");
}

export function designer(owner,reader,reviewer){
 const post=(data,actor=owner)=>writeSpec(actor,{requestKey:id(),...data});
 const part=(kind,title,parent)=>({id:id(),kind,title,parent,properties:{criteria:"Verify",quantity:1,unit:"session"}});
 const stage=part("stage","Preparation"),m=part("module","Advisory",stage.id);
 const follow=part("stage","Follow-up");m.stages=[{stage:follow.id,condition:"By request"}];
 const design={op:"save",title:"Support",confirmed:true,brief:{change:"Initial",format:"STAGED",audience:"Students",scope:"Advice",goal:"Prepare",exclusions:"No placement guarantee"},
  sections:[stage,m,part("module","Support"),part("deliverable","Report",m.id),part("deliverable","Meeting"),part("standard","Review"),follow]};
 const approve=async(product,previous)=>{
  const save={...design,product,previous,requestKey:id()};
  const record=await post(save);
  assert.equal((await post(save)).replayed,true);
  assert.equal((await readSpec(reader,{product})).working,undefined);
  const action=(op,item)=>({op,product,id:item.id,revision:item.revision,reason:"Checked"});
  const sub=await post(action("submit",record));
  await assert.rejects(post(action("approve",sub)),{code:"SPEC_LOCKED"});
  const yes=await post(action("approve",sub),reviewer);
  await assert.rejects(post(action("publish",yes),reader),{code:"SPEC_DENIED"});
  const publish=action("publish",yes);
  await assert.rejects(post({...save,...yes,requestKey:id()}),{code:"SPEC_LOCKED"});
  return publish;
 };
 const publish=async product=>post(await approve(product));
 return {post,design,approve,publish,m};
}
