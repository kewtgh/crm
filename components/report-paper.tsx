import type {Fact,ReportDocument} from "@/lib/student-reports";
import {aiIntegrationEn,aiIntegrationZh} from "@/lib/i18n/locales/ai-integration";

const labels:Record<string,[string,string]>={
 PROGRESS:["学生发展报告","Student progress report"],ACADEMIC:["学业测评报告","Academic assessment report"],
 PATHWAY:["教育路径报告","Education pathway report"],ADMISSIONS:["招生进展报告","Admissions progress report"],
 SUPPORT:["学生支持报告","Student support report"],COMPLETION:["服务结案报告","Service completion report"],
 DEVELOPMENT:["阶段发展","Progress this period"],LEARNING:["学习目标与进展","Learning and goals"],
 SERVICE:["服务与建议","Services and recommendations"],PLAN:["下一阶段计划","Next steps"],
 FAMILY:["家庭协作","Working together"],LIMITS:["限制与待核实信息","Limitations and open questions"],
 DRAFT:["草稿","Draft"],IN_REVIEW:["待审核","In review"],APPROVED:["已审核","Approved"],
 PUBLISHED:["已发布","Published"],WITHDRAWN:["已撤回","Withdrawn"],SUPERSEDED:["已替代","Superseded"],
 FEEDBACK:["待处理反馈","Pending feedback"],QUESTION:["提问","Question"],COMMENT:["反馈","Feedback"],
 CORRECTION:["请求核实或更正","Request a check or correction"],NEXT_STAGE:["下一阶段需求","Next-stage needs"],
 CASE:["教育服务","Service"],GOAL:["学习目标","Learning goal"],INTERVENTION:["已实施的支持","Support provided"],
 OUTCOME:["已记录的服务成果","Recorded service outcome"],REVIEW:["学习回访","Learning review"],
 minimum:["下限","Minimum"],maximum:["上限","Maximum"],grade:["等级","Grade"],actualEntry:["实际入学","Actual entry"],
 LANGUAGE_SUPPORT:["语言支持","Language support"],ACADEMIC_SUPPORT:["学业支持","Academic support"],
 LANGUAGE:["语言","Language"],TRANSITION:["升学衔接","Transition"],SCHOOL:["学校成绩","School results"],
 SUBJECT:["学科","Subject"],STANDARDIZED:["标准化考试","Standardized test"],ENTRANCE:["入学","Entrance"],
 PERIODIC:["阶段测评","Periodic assessment"],OTHER:["其他","Other"],CURRENT:["在读","Current"],
 PLANNED:["计划中","Planned"],ACTIVE:["进行中","Active"],PLANNING:["规划中","Planning"],PAUSED:["暂停","Paused"],
 CLOSED:["已关闭","Closed"],COMPLETED:["已完成","Completed"],NOT_ACHIEVED:["未实现","Not achieved"],
 ACHIEVED:["已实现","Achieved"],PARTIALLY_ACHIEVED:["部分实现","Partially achieved"],OBSERVED:["已观察","Observed"],
 CANCELLED:["已取消","Cancelled"],ACCEPTED:["已接受","Accepted"],OFFERED:["已录取","Offered"],SUBMITTED:["已提交","Submitted"],
 ADMITTED:["已录取","Admitted"],REJECTED:["被拒绝","Rejected"],DECLINED:["已拒绝","Declined"],WAITLISTED:["候补","Waitlisted"],
 PREPARING:["准备中","Preparing"],UNDER_REVIEW:["审核中","Under review"],PENDING:["待确认","Pending"],
 GRADUATED:["已毕业","Graduated"],TRANSFERRED:["已转学","Transferred"],SUSPENDED:["休学","Suspended"],HISTORICAL:["历史","Historical"],
 false:["否","No"],true:["是","Yes"],IN_PERSON:["当面核验","In person"],VERIFIED_CALLBACK:["核实回拨","Verified callback"],
 SENT:["已获发送回执","Sender receipt"],FAILED:["发送失败","Send failed"],QUEUED:["已排队","Queued"],PROCESSING:["发送中","Sending"],UNCERTAIN:["待核对","Uncertain"]
};
export function label(key:string,en:boolean){
 return labels[key]?.[en?1:0]??key.replaceAll("_"," ");
}
export function factText(f:Fact,en:boolean){
 const dict:Record<string,string>=en?aiIntegrationEn:aiIntegrationZh;
 const kind=labels[f.kind]?label(f.kind,en):dict["studentAi.kind."+f.kind]??f.kind;
 const fields=Object.entries(f.data).map(([k,v])=>[dict["studentAi.field."+k]??label(k,en),label(String(v),en)].join(" "));
 return [kind,f.stageLabel,f.series,...fields].filter(Boolean).join(" · ");
}

export function ReportPaper({value,version,status,published}:{value:ReportDocument;version:number;status:string;published?:string|null}){
 const lang=value.language;
 const say=(zh:string,en:string)=>lang==="both"?zh+" / "+en:lang==="en"?en:zh;
 const name=(key:string)=>say(label(key,false),label(key,true));
 return <article className="report-paper" lang={lang==="en"?"en":"zh-CN"} aria-label={name(value.type)}>
  <header><div className="report-kicker">{name(status)} · V{version} {published&&" · "+published.slice(0,10)}</div>
    <h2>{name(value.type)}</h2>{value.caption&&<p>{value.caption}</p>}
    <time>{value.from} — {value.through}</time></header>
  <section><h3>{say("所选记录","Selected records")}</h3>
    <small>{say("P 表示服务项目，S 表示可比测评系列。不同编号分别解读。","P marks a program and S a comparable assessment series. Read each separately.")}</small>
    <ol>{value.facts.map((f,i)=><li key={i}><span>{String(i+1).padStart(2,"0")}</span>
      <div>{(["zh","en"] as const).filter(l=>lang==="both"||lang===l).map(l=>{
       const [title,...values]=factText(f,l==="en").split(" · ");
       return <p key={l} lang={l==="en"?"en":"zh-CN"}><strong>{title}</strong>{values.map((v,k)=><span className="report-measure" key={k}>{v}</span>)}</p>;
      })}</div></li>)}</ol>
    <small>{say("仅列所选记录。变化量基于同系列可比成绩。服务完成与学习目标达成分别确认。","Selected records only. Changes compare like results in the same series. Completing a service does not confirm a learning goal.")}</small>
  </section>
  {value.sections.map(s=><section key={s.key}><h3>{name(s.key)}</h3>
    {lang!=="en"&&<p lang="zh-CN">{s.zh}</p>}{lang!=="zh"&&<p lang="en">{s.en}</p>}</section>)}
  <footer>{say("限获授权的接收人查阅。请妥善保管打印件。","For authorized recipients only. Keep printed copies private.")}</footer>
 </article>;
}
