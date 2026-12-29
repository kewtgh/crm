import assert from "node:assert/strict";
import {test} from "node:test";
import {randomUUID} from "node:crypto";
import {metrics,metricKeys,money,period,performanceSchema,percent} from "../lib/product-performance.ts";

test("performance filters constrain dates, dimensions, units and paging",()=>{
  const ids=Array.from({length:9},()=>randomUUID());
  const parse=x=>performanceSchema.safeParse(x).success;
  assert.ok(parse({products:ids.slice(1).join(","),group:"cohort",from:"2024-02-29",to:"2025-01-01"}));
  for(const item of [{products:ids.join(",")},{cohorts:"bad"},{page:0},{currency:"cny"},{detail:"profit"},
    {from:"2026-02-29",to:"2026-03-03"},{from:"2026-03-02",to:"2026-03-01"},
    {from:"2024-01-01",to:"2027-01-01"},{to:"2026-01-01"},{workspace:ids[0]}])assert.equal(parse(item),false);
  assert.deepEqual(performanceSchema.parse({products:[ids[0],ids[0]].join(",")}).products,[ids[0]]);
});
test("period cash, current balances and distinct counts retain separate units",()=>{
  for(const key of metricKeys){
    assert.equal(performanceSchema.parse({detail:key}).detail,key);
    assert.ok(metrics[key][1]&&metrics[key][2]);
  }
  assert.ok(period("refunds")&&money("refunds"));
  assert.ok(period("won")&&!money("won"));
  assert.ok(money("collected")&&!period("collected"));
  assert.equal(percent("2",0),null);
  assert.equal(percent("1",null),null);
  assert.equal(percent("1",3),33.3);
  assert.equal(percent(undefined,2),0);
  assert.equal(percent("12",10),120);
});
