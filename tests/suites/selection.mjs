import { security, fast, integration, release, registry, ordered } from "./registry.mjs";

// A path may select several rules. Unclassified and infrastructure edits fail towards more coverage.
const impact = [
  [/revenue.configuration|revenue-administration|revenue-controls|economic-policy|finance-guidance|cost-workspace|economics-workspace|channel.analytics|channel.account.pagination/, "finance-setup", ["controls","finance-ui","configuration-db","economics","cost","revenue"]],
  [/strategy|planning|research|improvement/, "strategy", ["research","journey","management-ui"]],
  [/specification|product-spec|catalog|product-price/, "spec", ["products","journey","cohorts","management-ui"]],
  [/quote|contract|commercial|payment|refund|commission|revenue/, "revenue", ["commercial-links","controls","journey","revenue","economics","management-ui"]],
  [/product-operation|workflow|task/, "operations", ["research","journey","cost","management-ui"]],
  [/cost|allocation|economics/, "cost", ["cost","economics","privacy","journey","management-ui"]],
  [/privacy|worker|export|erasure/, "privacy", ["privacy","privacy-calendar","research","journey","management-ui"]],
  [/cohort|enrollment|student/, "education", ["cohorts","enrollments","journey","test:education-journey:postgres"]],
  [/components\/|\.css$|ui-system|app-shell/, "ui", ["management-ui","test:ui-system"]],
  [/^(docs\/|README\.md$|AGENTS\.md$)/, "docs", []],
];
const critical=/db\/migrations|permission|capabilit|auth|polic|rls|gateway|^lib\/db\/|package(-lock)?\.json|Dockerfile|\.github\/|^scripts\/|^tests\/|\.nvmrc/;
export function select(scope,domains=[],files=[]){
  const reasons=new Map();
  function add(ids,why){
    for(const id of ids)reasons.set(id,[...new Set([...(reasons.get(id)??[]),why])]);
  }
  if(scope==="affected"){
    add(fast,"common baseline");
    if(!files.length)add(["contracts"],"no changed paths, verify application contracts");
    for(const file of files){
      const rules=impact.filter(([re])=>re.test(file));
      if(!rules.length||critical.test(file))add(release,"high risk or unmapped: "+file);
      else for(const [,key,ids] of rules)add(key==="docs"?[]:["contracts",...ids],key+": "+file);
    }
  }else if(scope==="domain"){
    if(!domains.length)throw Error("Specify a domain or suite ID");
    for(const name of domains){
      const rule=impact.find(([,key])=>key===name);
      const ids=[...registry.values()].filter(x=>x.id===name||x.domain===name).map(x=>x.id);
      if(!rule&&!ids.length)throw Error("Unknown domain "+name);
      add(["contracts",...(rule?.[2]??[]),...ids],"domain "+name);
    }
  }else{
    const levels={security,fast,integration,release};
    if(!Object.hasOwn(levels,scope)||domains.length)throw Error("Unknown scope or arguments");
    add(levels[scope],scope);
  }
  if(reasons.has("release-smokes")){
    // Full already covers management and application includes the production build.
    reasons.delete("management-ui");reasons.delete("finance-ui");reasons.delete("build");
  }
  const ids=ordered([...reasons.keys()]);
  return {scope,domains,files,selected:ids.map(id=>({id,why:reasons.get(id)??["prerequisite"]})),
    omitted:[...registry.keys()].filter(id=>!ids.includes(id))};
}
