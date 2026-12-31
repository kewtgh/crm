import {z} from "zod";
export const kinds=["stage","module","deliverable","standard"] as const;
export const formats=["ONCE","SESSION","PERIOD","STAGED","CONTINUOUS","CONDITIONAL"] as const;
export const measures=["QUALITATIVE","QUANTITATIVE","MANUAL","CONDITIONAL","NA"] as const;
export const units=["MINUTE","HOUR","DAY","WEEK","MONTH"] as const;
export const fields=["change","audience","buyer","eligibility","goal","scope","exclusions","cooperation","thirdParty","applicability"] as const;
export const attributes=["description","conditions","timing","criteria","exceptions","method","skills","resources","frequency","unit"] as const;
export const targets=["quote","contract","cohort"] as const;
export type Target=typeof targets[number];
const id=z.uuid(),text=z.string().trim().min(1).max(600);
const brief=z.strictObject({format:z.enum(formats).optional(),...Object.fromEntries(fields.map(f=>[f,text.optional()]))});
const properties=z.strictObject({...Object.fromEntries(attributes.map(f=>[f,text.optional()])),
 quantity:z.int().min(1).max(100000).optional(),duration:z.int().min(1).max(100000).optional(),
 durationUnit:z.enum(units).optional(),optional:z.boolean().optional(),manual:z.boolean().optional(),measure:z.enum(measures).optional()});
const section=z.strictObject({id,kind:z.enum(kinds),title:text.max(120),parent:id.optional(),stages:z.array(z.strictObject({stage:id,condition:text.optional()})).max(79).optional(),properties});
const base={product:id,requestKey:id},target={...base,id,revision:z.int().positive()},reason=text.max(300);
export const specCommand=z.union([
 z.strictObject({...base,op:z.literal("save"),confirmed:z.literal(true),title:text.max(120),previous:id.optional(),id:id.optional(),revision:target.revision.optional(),brief,sections:z.array(section).max(80)})
 .refine(x=>Boolean(x.id)===Boolean(x.revision)&&x.sections.every(s=>Boolean(s.properties.duration)===Boolean(s.properties.durationUnit)
 &&(!s.properties.quantity||!!(s.properties as Record<string,unknown>).unit))),
 z.strictObject({...target,op:z.enum(["submit","return","approve","publish","cancel","retire"]),reason}),
 z.strictObject({...target,op:z.literal("bind"),kind:z.enum(targets),subject:id,line:z.int().min(0).max(9999),stamp:text.max(100),reason})
]);
export const querySchema=z.union([z.strictObject({product:id,focus:id.optional(),compare:id.optional(),page:z.coerce.number().int().min(1).max(10000).default(1)}),
 z.strictObject({kind:z.enum(targets),subject:id})]);
export type Part={id:string;kind:typeof kinds[number];title:string;parent?:string;stages?:{stage:string;condition?:string}[];properties:Record<string,string|number|boolean>};
export type Design={title:string;brief:Record<string,string>;sections:Part[]};
export type Summary={id:string;title:string;version:number;revision:number;status:string;previous_id:string|null;published_at?:string;mine:boolean};
export type Definition=Summary&Design&{author:string;events:{action:string;actor:string;reason:string;recorded:string}[]};
export type SpecPage={product:{zh:string;en:string};manage:boolean;current?:Summary;working?:Summary;latest?:Summary;history:Summary[];more:boolean;selected?:Definition;comparison?:Definition;strategy?:string};
export type Binding={product:string;zh:string;en:string;line:number;assigned?:Summary;current?:Summary;note?:string;stamp:string;editable:boolean;viaQuote:boolean};
