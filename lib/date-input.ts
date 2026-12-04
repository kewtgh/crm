export type DateInputType="date"|"time"|"datetime-local"|"month"|"year";
export type DatePrecision="day"|"month"|"year";
export type DateRangeValue={start:string;end:string;precision:DatePrecision;openEnded?:boolean};

export const precisionType={day:"date",month:"month",year:"year"} as const;

export function normalizeDateInput(value:string,type:DateInputType,currentYear=new Date().getFullYear()):string|null{
 const input=value.trim();if(!input)return "";
 if(type==="year")return /^\d{4}$/.test(input)&&Number(input)>0?input:null;
 if(type==="time"){
  const parts=/^(\d{2}):?(\d{2})(?::(\d{2})(\.\d{1,3})?)?$/.exec(input);
  if(!parts||Number(parts[1])>23||Number(parts[2])>59||Number(parts[3]??0)>59)return null;
  return `${parts[1]}:${parts[2]}${Number(parts[3]??0)||Number(parts[4]??0)?`:${parts[3]}${parts[4]??""}`:""}`;
 }
 if(type==="datetime-local"){
  const [date,time,...extra]=input.split("T");if(!date||!time||extra.length)return null;
  const day=normalizeDateInput(date,"date",currentYear),clock=normalizeDateInput(time,"time",currentYear);
  return day&&clock?`${day}T${clock}`:null;
 }
 const expanded=type==="date"&&/^\d{4}$/.test(input)?`${String(currentYear).padStart(4,"0")}-${input.slice(0,2)}-${input.slice(2)}`:input;
 const parts=(type==="month"?/^(\d{4})-(\d{2})$/:/^(\d{4})-(\d{2})-(\d{2})$/).exec(expanded);
 if(!parts)return null;
 const year=Number(parts[1]),month=Number(parts[2]);if(year<1||month<1||month>12)return null;
 if(type==="month")return expanded;
 const leap=year%4===0&&(year%100!==0||year%400===0),maximum=[31,leap?29:28,31,30,31,30,31,31,30,31,30,31][month-1];
 return Number(parts[3])>=1&&Number(parts[3])<=maximum?expanded:null;
}

// UTC fields are an arithmetic coordinate system for civil dates, never a
// conversion of a user's local date or local time to a timestamp.
export function civilDay(year:number,month:number,day:number) {
 const date=new Date(0);
 date.setUTCFullYear(year,month-1,day);
 return date;
}
export function civilKey(date:Date) {
 return [String(date.getUTCFullYear()).padStart(4,"0"),String(date.getUTCMonth()+1).padStart(2,"0"),String(date.getUTCDate()).padStart(2,"0")].join("-");
}
export function dateCursor(value:string,fallback:string) {
 const candidate=value.slice(0,10);
 const day=candidate.length===4?candidate+"-01-01":candidate.length===7?candidate+"-01":candidate;
 const [year,month,date]=(normalizeDateInput(day,"date")||fallback).split("-").map(Number);
 return civilDay(year!,month!,date!);
}
export function monthDays(month:Date) {
 const start=civilDay(month.getUTCFullYear(),month.getUTCMonth()+1,1);
 return Array.from({length:42},(_,index)=>civilDay(start.getUTCFullYear(),start.getUTCMonth()+1,1-start.getUTCDay()+index));
}
function measure(value:string,type:DateInputType) {
 if(type==="year")return Number(value);
 if(type==="month")return Number(value.slice(0,4))*12+Number(value.slice(5))-1;
 const time=(clock:string)=>{
  const [hour,minute,second]=clock.split(":").map(Number);
  return hour!*3600+minute!*60+(second??0);
 };
 if(type==="time")return time(value);
 const day=dateCursor(value,"1970-01-01").getTime()/86400000;
 return type==="date"?day:day*86400+time(value.slice(11));
}
export function dateValueError(value:string,type:DateInputType,options:{min?:string;max?:string;step?:string|number;base?:string;year?:number}={}) {
 const normalized=normalizeDateInput(value,type,options.year);
 if(normalized===null)return "format";
 if(!normalized)return null;
 const min=options.min?normalizeDateInput(options.min,type,options.year):null;
 const max=options.max?normalizeDateInput(options.max,type,options.year):null;
 const x=measure(normalized,type);
 const lower=min?measure(min,type):null,upper=max?measure(max,type):null;
 if(type==="time"&&lower!==null&&upper!==null&&lower>upper){
  if(x<lower&&x>upper)return "bounds";
 }else if((lower!==null&&x<lower)||(upper!==null&&x>upper))return "bounds";
 if(options.step==="any")return null;
 const explicit=Number(options.step),step=explicit>0&&Number.isFinite(explicit)?explicit:type==="time"||type==="datetime-local"?60:1;
 const base=options.base?normalizeDateInput(options.base,type,options.year):null;
 const steps=(x-(lower??(base?measure(base,type):type==="year"?1970:type==="month"?1970*12:0)))/step;
 return Math.abs(steps-Math.round(steps))>1e-6?"step":null;
}
export function changeRangePrecision(value:DateRangeValue,precision:DatePrecision):DateRangeValue {
 if(value.precision===precision)return value;
 const length={day:10,month:7,year:4}[precision];
 const convert=(key:string)=>key.length>=length?(normalizeDateInput(key.slice(0,length),precisionType[precision])??""):"";
 const start=convert(value.start);
 return {start,end:convert(value.end),precision,openEnded:Boolean(value.openEnded&&start)};
}
export function pickRangeEndpoint(value:DateRangeValue,part:"start"|"end",key:string):DateRangeValue {
 if(part==="start")return {...value,start:key,end:value.end&&key>value.end?"":value.end,openEnded:Boolean(key&&value.openEnded)};
 return {...value,end:key,openEnded:false};
}
