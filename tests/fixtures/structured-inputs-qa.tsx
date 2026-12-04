import React, { useState } from "react";
import { createRoot } from "react-dom/client";
import { I18nProvider, useI18n } from "../../components/i18n-provider";
import { AccessibleDrawer, ConfirmDialog,SearchableSelect } from "../../components/ui";
import { AcademicYearInput, BilingualNameHint, CurrencySelect, DateInput, DateRangePicker, MoneyInput, OptionInput, TagsInput, YearInput } from "../../components/structured-inputs";
import { CalendarPage } from "../../components/calendar-page";
import { AppUserProvider } from "../../components/app-user-context";
import { UserPreferencesProvider } from "../../components/user-preferences-context";
import { dictionaries } from "../../lib/i18n";
import type { DateRangeValue } from "../../lib/date-input";
import { InstallmentsEditor } from "../../components/installments-editor";
import { ImportRepairField } from "../../components/import-repair-field";
import { zhV390 } from "../../lib/i18n/locales/v390";
import { zhV3120 } from "../../lib/i18n/locales/v3120";

// Isolated UI fixture, never a deployed application route. Uses the actual shared
// editing components, production stylesheet and pinned Chromium workflow.
function Fixture() {
  const locale=document.documentElement.lang==="en"?"en":"zh-CN";
  const [open,setOpen]=useState(false);
  const [confirm,setConfirm]=useState(false);
  const [result,setResult]=useState("");
  const [selection,setSelection]=useState(""),[options,setOptions]=useState<Array<{value:string;label:string}>>([]);
  const [dates,setDates]=useState(false);
  const [calendar,setCalendar]=useState(false);
  return <I18nProvider initialLocale={locale} initialMessages={locale==="en"?dictionaries.en:{...dictionaries["zh-CN"],...zhV390,...zhV3120,"common.close":"关闭","common.cancel":"取消","common.processing":"处理中"}}>
    <main><h1>编辑控件回归验证</h1><button id="open-editor" className="primary-button" onClick={()=>setOpen(true)}>编辑</button><output id="submitted" style={{display:"block",overflowWrap:"anywhere"}}>{result}</output>
      <button id="open-date-editor" className="secondary-button" onClick={()=>setDates(true)}>{locale==="en"?"Edit dates":"编辑日期"}</button>
      <button id="open-calendar-jump" className="secondary-button" onClick={()=>setCalendar(true)}>{locale==="en"?"Open schedule":"打开日程"}</button>
      {open&&<AccessibleDrawer title="编辑记录" description="金额、日期、分期与单语言名称" onClose={()=>setOpen(false)}>
        <form id="editor-form" onSubmit={event=>{event.preventDefault();setResult(JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))));}}>
          <SearchableSelect label="关联候选" options={options} value={selection} onChange={setSelection} onSearch={query=>{setOptions([{value:"school",label:query?"别名命中的学校":"最近学校"}]);}}/>
          <div className="form-grid two-column"><label className="field"><span>中文名</span><input name="nameZh"/></label><label className="field"><span>英文名</span><input name="nameEn"/></label><BilingualNameHint/></div>
          <div className="form-grid two-column"><label className="field"><span>金额</span><MoneyInput name="amount" defaultValue="1234.50" required/></label><label className="field"><span>折扣</span><MoneyInput name="discount" defaultValue="0" required/></label><label className="field"><span>币种</span><CurrencySelect name="currency" defaultValue="USD"/></label><label className="field"><span>日期</span><DateInput name="date" defaultValue="2026-10-01" required/></label><label className="field"><span>日期时间</span><DateInput name="datetime" type="datetime-local" defaultValue="2026-10-01T10:30"/></label><label className="field"><span>时间</span><DateInput name="time" type="time" defaultValue="10:30"/></label><label className="field"><span>学年</span><AcademicYearInput name="academicYear" defaultValue="2026-2027"/></label><label className="field"><span>成立年份</span><YearInput name="year" defaultValue="1890"/></label><label className="field"><span>语言</span><OptionInput name="language" options={["中文","English"]} defaultValue="legacy-language"/></label><label className="field"><span>标签</span><TagsInput name="tags" defaultValue="IB, AP"/></label></div>
          <div className="form-grid two-column"><label className="field"><span>导入出生日期</span><ImportRepairField field="birthDate" value="not-a-date"/></label><label className="field"><span>导入金额</span><ImportRepairField field="annualIncomeAmount" value="1,000.25"/></label></div>
          <InstallmentsEditor/>
          <div className="drawer-actions"><button type="button" id="confirm-editor" className="secondary-button" onClick={()=>setConfirm(true)}>确认操作</button><button type="reset" className="secondary-button">重置</button><button type="submit" id="submit-editor" className="primary-button">保存</button></div>
        </form>
      </AccessibleDrawer>}
      {confirm&&<ConfirmDialog title="确认" description="嵌套确认应保留编辑状态" confirmLabel="确认" onClose={()=>setConfirm(false)} onConfirm={()=>setConfirm(false)}/>}
      <UserPreferencesProvider initialPreferences={{timezone:"Asia/Taipei",dateFormat:"yyyy-MM-dd"}}>
        {dates&&<DateEditor onClose={()=>setDates(false)}/>}
        {calendar&&<AppUserProvider user={{id:"qa",username:"qa",email:"qa@example.invalid",displayName:"QA",displayNameZh:"QA",
          role:"SUPER_ADMIN",initials:"QA",mustChangePassword:false,mfaEnabled:false,aal:"aal2",emailVerified:true,accountStatus:"ACTIVE"}}>
          <CalendarPage initialDate="2024-02-01"/>
        </AppUserProvider>}
      </UserPreferencesProvider>
    </main>
  </I18nProvider>;
}

const defaultWindow:DateRangeValue={start:"2024-02-29",end:"2024-03-02",precision:"day"};

function DateEditor({onClose}:{onClose:()=>void}) {
  const {locale}=useI18n();
  const [date,setDate]=useState("1892-02-29");
  const [range,setRange]=useState(defaultWindow);
  const [result,setResult]=useState("");
  const name=locale==="en"?["Historical date","Month","Year","Local datetime","Time","Disabled date","Read-only date","From","To"]
    :["历史日期","月份","年份","本地日期时间","时间","禁用日期","只读日期","开始日期","结束日期"];
  return <AccessibleDrawer title={locale==="en"?"Date fields":"日期字段"} onClose={onClose} guardChanges>
    <form id="date-form" onReset={()=>{setDate("1892-02-29");setRange(defaultWindow);}}
      onSubmit={event=>{event.preventDefault();setResult(JSON.stringify(Object.fromEntries(new FormData(event.currentTarget))));}}>
      <div className="form-grid two-column">
        <label className="field"><span>{name[0]}</span><DateInput name="history" min="1800-01-01" max="2024-03-03" value={date} onChange={event=>setDate(event.target.value)} required/></label>
        <label className="field"><span>{name[1]}</span><DateInput type="month" name="month" defaultValue="2024-02"/></label>
        <label className="field"><span>{name[2]}</span><YearInput name="year" defaultValue="1892"/></label>
        <label className="field"><span>{name[3]}</span><DateInput type="datetime-local" name="local" defaultValue="2024-02-29T09:15"/></label>
        <label className="field"><span>{name[4]}</span><DateInput type="time" name="time" defaultValue="09:30" min="09:00" step={900}/></label>
        <label className="field"><span>{name[5]}</span><DateInput name="disabled" defaultValue="2024-02-29" disabled/></label>
        <label className="field"><span>{name[6]}</span><DateInput name="readonly" defaultValue="2024-01-20" readOnly/></label>
      </div>
      <DateRangePicker names={{start:"from",end:"to"}} labels={{start:name[7],end:name[8]}} value={range} onChange={setRange}
        allowedPrecisions={["day","month","year"]} allowOpenEnd openEndedName="ongoing"/>
      <div className="drawer-actions"><button type="reset" id="reset-dates">{locale==="en"?"Reset dates":"重置日期"}</button><button type="submit" id="save-dates">{locale==="en"?"Save dates":"保存日期"}</button></div>
      <output id="saved-dates">{result}</output>
    </form>
  </AccessibleDrawer>;
}

createRoot(document.getElementById("root")!).render(<Fixture/>);
