"use client";

import { useState, type FormEvent, type ReactNode } from "react";
import { apiFetch } from "@/lib/api-client";
import {StudentPermissionEditor} from "./student-ai-permission";
import {isStudentRoute,studentPromptOptions} from "@/lib/ai/student-contracts";
import { aiAdminCommand, aiRouteKeys, dataClasses, providerKinds, type AiAdminCommand, type AiAdminOverview, type AiModel, type AiProvider, type AiRoute, type AiRouteKey } from "@/lib/ai/contracts";
import { defaultAiPolicy, defaultAiRoute, defaultProviderSettings, recommendedGuidance, recommendedPromptEdition } from "@/lib/ai/defaults";
import { EmptyState } from "./data-state";
import { DetailTabs } from "./detail-tabs";
import { useI18n } from "./i18n-provider";
import { PageHeader } from "./workspace-heading";
import { SectionHeader } from "./responsive-detail-layout";
import { InlineMessage, StatusBadge } from "./ui";
import { aiErrorText } from "./ai-assist";

const sections = ["overview", "providers", "models", "routes", "prompts", "policy", "activity", "audit"] as const;
type T = ReturnType<typeof useI18n>["t"];
type Submit = (command: unknown) => Promise<boolean>;
const endpoint = "/api/admin/ai";
const string = (fields: FormData, name: string) => String(fields.get(name) ?? "");
const number = (fields: FormData, name: string) => Number(string(fields, name));
const checked = (fields: FormData, name: string) => fields.get(name) === "on";
const micros = (fields: FormData, name: string) => Math.round(number(fields, name) * 1_000_000);
const optional = (fields: FormData, name: string, transform: (fields: FormData, name: string) => number) => string(fields, name) ? transform(fields, name) : null;
const dollars = (value: number | null | undefined) => value == null ? undefined : value / 1_000_000;

function Field({ name, label, value, type = "text", required = true, min, max, step, readOnly }: {
  name: string; label: string; value?: string | number; type?: string; required?: boolean; min?: number; max?: number; step?: number; readOnly?: boolean;
}) {
  return <label className="field"><span>{label}</span><input name={name} type={type} defaultValue={value} required={required} min={min} max={max} step={step} readOnly={readOnly} autoComplete={type === "password" ? "new-password" : undefined}/></label>;
}

function Money({ name, label, value, required = true }: { name: string; label: string; value?: number | null; required?: boolean }) {
  return <Field name={name} label={label} value={dollars(value)} type="number" min={0} max={1_000_000} step={0.000001} required={required}/>;
}

function Toggle({ name = "enabled", label, value }: { name?: string; label: string; value?: boolean }) {
  return <label className="check-row"><input type="checkbox" name={name} defaultChecked={value}/><span>{label}</span></label>;
}

function DataClass({ value, t }: { value?: string; t: T }) {
  return <label className="field"><span>{t("aiPlatform.dataClass")}</span><select name="dataClass" defaultValue={value ?? "PUBLIC"}>
    {dataClasses.map((type) => <option key={type} value={type}>{t(`aiPlatform.data.${type}`)}</option>)}
  </select></label>;
}

function Editor({ title, onSave, pending, children, label, closed = false }: {
  title: string; onSave: (fields: FormData, form: HTMLFormElement) => void; pending: boolean; children: ReactNode; label: string; closed?: boolean;
}) {
  const form = <form onSubmit={(event) => { event.preventDefault(); onSave(new FormData(event.currentTarget), event.currentTarget); }}>
    <fieldset className="form-grid two-column ai-config-fields" disabled={pending}>{children}</fieldset>
    <div className="ai-platform-actions"><button type="submit" className="primary-button" disabled={pending}>{label}</button></div>
  </form>;
  return closed ? <details className="surface ai-config-section"><summary>{title}</summary>{form}</details>
    : <section className="surface ai-config-section"><h2>{title}</h2>{form}</section>;
}

function ProviderForm({ item, save, pending }: { item?: AiProvider; save: Submit; pending: boolean }) {
  const { t } = useI18n();
  const settings = item?.settings;
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  const [protocol, setProtocol] = useState(settings?.kind ?? defaultProviderSettings.kind);
  return <Editor title={settings?.name ?? t("aiPlatform.newProvider")} closed={Boolean(item)} pending={pending} label={t("common.save")} onSave={(fields, form) => {
    const key = string(fields, "apiKey").trim();
    const secretInput = form.elements.namedItem("apiKey");
    if (secretInput instanceof HTMLInputElement) secretInput.value = "";
    void save({ kind: "provider", id, version: item?.version ?? 0, ...(key ? { apiKey: key } : {}), settings: {
      name: string(fields, "name"), kind: protocol, baseUrl: protocol === "COMPATIBLE" ? string(fields, "baseUrl") : "",
      enabled: checked(fields, "enabled"), dataClass: string(fields, "dataClass"), policyReference: string(fields, "policyReference"),
      timeoutSeconds: number(fields, "timeoutSeconds"), concurrency: number(fields, "concurrency"),
      requestsPerMinute: number(fields, "requestsPerMinute"), monthlyMicros: micros(fields, "monthlyMicros"),
    } }).then((saved) => { if (saved && !item) form.reset(); });
  }}>
    <Field name="name" label={t("aiPlatform.name")} value={settings?.name}/>
    <label className="field"><span>{t("aiPlatform.providerKind")}</span><select value={protocol} onChange={(event) => setProtocol(event.target.value as typeof protocol)}>
      {providerKinds.map((type) => <option key={type} value={type}>{({ OPENAI: "OpenAI", ANTHROPIC: "Anthropic", GEMINI: "Google Gemini", COMPATIBLE: "OpenAI-compatible" })[type]}</option>)}
    </select></label>
    {protocol === "COMPATIBLE" && <Field name="baseUrl" label={t("aiPlatform.baseURL")} value={settings?.baseUrl} type="url"/>}
    <div><Field name="apiKey" label={t("aiPlatform.apiKey")} type="password" required={false}/><small className="field-help">{t(item?.configured ? "aiPlatform.secretConfigured" : "aiPlatform.secretMissing")} · {t("aiPlatform.keyHelp")}</small></div>
    <DataClass value={settings?.dataClass ?? defaultProviderSettings.dataClass} t={t}/>
    <Field name="policyReference" label={t("aiPlatform.policyReference")} value={settings?.policyReference} required={false}/>
    <Field name="timeoutSeconds" label={t("aiPlatform.timeout")} value={settings?.timeoutSeconds ?? defaultProviderSettings.timeoutSeconds} type="number" min={2} max={12}/>
    <Field name="concurrency" label={t("aiPlatform.concurrency")} value={settings?.concurrency ?? defaultProviderSettings.concurrency} type="number" min={1} max={20}/>
    <Field name="requestsPerMinute" label={t("aiPlatform.rateLimit")} value={settings?.requestsPerMinute ?? defaultProviderSettings.requestsPerMinute} type="number" min={1} max={300}/>
    <Money name="monthlyMicros" label={t("aiPlatform.monthLimit")} value={settings?.monthlyMicros ?? defaultProviderSettings.monthlyMicros}/>
    <Toggle label={t("aiPlatform.enabled")} value={settings?.enabled ?? defaultProviderSettings.enabled}/>
  </Editor>;
}

function ModelForm({ item, providers, discovered, save, pending }: {
  item?: AiModel; providers: AiProvider[]; discovered?: { provider: string; models: string[] }; save: Submit; pending: boolean;
}) {
  const { t } = useI18n();
  const settings = item?.settings;
  const rates = settings?.rateCard;
  const [id] = useState(() => item?.id ?? crypto.randomUUID());
  return <Editor title={settings?.name ?? t("aiPlatform.newModel")} closed={Boolean(item)} pending={pending} label={t("common.save")} onSave={(fields) => {
    void save({ kind: "model", id, providerId: item?.provider_id ?? string(fields, "providerId"), modelKey: string(fields, "modelKey"), version: item?.version ?? 0, settings: {
      name: string(fields, "name"), enabled: checked(fields, "enabled"), outputMode: string(fields, "outputMode"),
      vision: checked(fields, "vision"), supportsTemperature: checked(fields, "supportsTemperature"),
      contextWindow: number(fields, "contextWindow"), maxOutput: number(fields, "maxOutput"),
      rateCard: { input: micros(fields, "input"), output: micros(fields, "output"), cached: optional(fields, "cached", micros), cacheWrite: optional(fields, "cacheWrite", micros), effectiveOn: string(fields, "effectiveOn") },
    } });
  }}>
    <label className="field"><span>{t("aiPlatform.providers")}</span><select name="providerId" disabled={Boolean(item)} defaultValue={item?.provider_id ?? discovered?.provider} required>
      {providers.map((provider) => <option key={provider.id} value={provider.id}>{provider.settings.name}</option>)}
    </select></label>
    <label className="field"><span>{t("aiPlatform.modelKey")}</span><input name="modelKey" list={!item && discovered ? "ai-discovered-models" : undefined} defaultValue={item?.model_key} required readOnly={Boolean(item)}/></label>
    {!item && discovered && <datalist id="ai-discovered-models">{discovered.models.map((model) => <option key={model} value={model}/>)}</datalist>}
    <Field name="name" label={t("aiPlatform.name")} value={settings?.name}/>
    <label className="field"><span>{t("aiPlatform.outputMode")}</span><select name="outputMode" defaultValue={settings?.outputMode ?? "TEXT"}>
      {["TEXT", "PROMPT_JSON", "NATIVE_JSON"].map((mode) => <option key={mode} value={mode}>{t(`aiPlatform.mode.${mode}`)}</option>)}
    </select></label>
    <Field name="contextWindow" label={t("aiPlatform.context")} value={settings?.contextWindow} type="number" min={256} max={2_000_000}/>
    <Field name="maxOutput" label={t("aiPlatform.maxOutput")} value={settings?.maxOutput} type="number" min={64} max={500_000}/>
    <Money name="input" label={t("aiPlatform.priceIn")} value={rates?.input}/><Money name="output" label={t("aiPlatform.priceOut")} value={rates?.output}/>
    <Money name="cached" label={t("aiPlatform.priceCache")} value={rates?.cached} required={false}/><Money name="cacheWrite" label={t("aiPlatform.priceCacheWrite")} value={rates?.cacheWrite} required={false}/>
    <Field name="effectiveOn" label={t("aiPlatform.effective")} value={rates?.effectiveOn ?? new Date().toISOString().slice(0, 10)} type="date"/>
    <Toggle name="vision" label={t("aiPlatform.modelVision")} value={settings?.vision}/><Toggle name="supportsTemperature" label={t("aiPlatform.modelTemperature")} value={settings?.supportsTemperature}/>
    <Toggle label={t("aiPlatform.enabled")} value={settings?.enabled}/>
  </Editor>;
}

function RouteForm({ route, item, data, save, pending }: { route: AiRouteKey; item?: AiRoute; data: AiAdminOverview; save: Submit; pending: boolean }) {
  const { t } = useI18n();
  const student=isStudentRoute(route);
  const settings = item?.settings ?? (student?{...defaultAiRoute,maxInputBytes:12000}:defaultAiRoute);
  const model = (name: string, label: string, value?: string, required = false) => <label className="field"><span>{label}</span>
    <select name={name} defaultValue={value ?? ""} required={required}><option value="">{required ? t("aiPlatform.selectModel") : t("common.none")}</option>
      {data.models.map((entry) => <option key={entry.id} value={entry.id}>{data.providers.find((provider) => provider.id === entry.provider_id)?.settings.name} / {entry.settings.name}</option>)}
    </select>
  </label>;
  return <Editor title={t(`aiPlatform.${route}`)} closed pending={pending} label={t("common.save")} onSave={(fields) => {
    const promptChoice = string(fields, "promptVersion");
    const useRecommended = promptChoice === recommendedPromptEdition;
    void save({ kind: "route", route, version: item?.version ?? 0, settings: {
      enabled: checked(fields, "enabled"), primaryModel: string(fields, "primaryModel"), fallbackModels: [string(fields, "fallback1"), string(fields, "fallback2")].filter(Boolean),
      promptVersion: useRecommended ? 0 : Number(promptChoice), ...(useRecommended ? { builtInPrompt: recommendedPromptEdition } : {}),
      dataClass: string(fields, "dataClass"), maxInputBytes: number(fields, "maxInputBytes"), maxOutputTokens: number(fields, "maxOutputTokens"),
      maxAttempts: number(fields, "maxAttempts"), timeoutSeconds: number(fields, "timeoutSeconds"), maxCostMicros: micros(fields, "maxCostMicros"), temperature: optional(fields, "temperature", number),
    } });
  }}>
    {model("primaryModel", t("aiPlatform.primary"), item?.settings.primaryModel, true)}
    {model("fallback1", t("aiPlatform.fallbackFirst"), item?.settings.fallbackModels[0])}{model("fallback2", t("aiPlatform.fallbackSecond"), item?.settings.fallbackModels[1])}
    <label className="field"><span>{t("aiPlatform.prompts")}</span><select name="promptVersion" defaultValue={settings.builtInPrompt ?? settings.promptVersion}>
      <option value={recommendedPromptEdition}>{t("aiPlatform.recommendedPrompt")}</option>
      <option value={0}>{t("aiPlatform.builtIn")}</option>{data.prompts.filter((prompt) => prompt.route_key === route).map((prompt) => <option key={prompt.version} value={prompt.version}>v{prompt.version}</option>)}
    </select></label>
    {student?<><input type="hidden" name="dataClass" value="STUDENT"/><p className="field-help">{t("aiPlatform.data.STUDENT")} · {t("studentAi."+route)}</p></>:<DataClass value={settings.dataClass} t={t}/>}
    <Field name="maxInputBytes" label={t("aiPlatform.maxInput")} value={settings.maxInputBytes} type="number" min={500} max={12000}/>
    <Field name="maxOutputTokens" label={t("aiPlatform.maxOutput")} value={settings.maxOutputTokens} type="number" min={64} max={2048}/>
    <Field name="timeoutSeconds" label={t("aiPlatform.timeout")} value={settings.timeoutSeconds} type="number" min={2} max={12}/>
    <Field name="maxAttempts" label={t("aiPlatform.maxAttempts")} value={settings.maxAttempts} type="number" min={1} max={3}/>
    <Field name="temperature" label={t("aiPlatform.temperature")} value={item?.settings.temperature ?? undefined} type="number" min={0} max={1} step={0.1} required={false}/>
    <Money name="maxCostMicros" label={t("aiPlatform.maxCost")} value={settings.maxCostMicros}/>
    <Toggle label={t("aiPlatform.enabled")} value={settings.enabled}/><small className="field-help">{t("aiPlatform.manualReview")}</small>
  </Editor>;
}

function PromptForm({ route, data, save, pending }: { route: AiRouteKey; data: AiAdminOverview; save: Submit; pending: boolean }) {
  const { t } = useI18n();
  const guidance = recommendedGuidance[route];
  const current = data.prompts.find((prompt) => prompt.route_key === route);
  const active = data.routes.find((item) => item.route_key === route)?.settings;
  const [edit, setEdit] = useState<{ version: number; text: string }>();
  const version = current?.version ?? 0;
  const activeLabel = active?.promptVersion ? `v${active.promptVersion}` : active?.builtInPrompt ? t("aiPlatform.recommendedPrompt") : t("aiPlatform.builtIn");

  return <Editor title={t(`aiPlatform.${route}`)} closed pending={pending} label={t("aiPlatform.publish")}
    onSave={(fields) => void save({ kind: "prompt", route, version, guidance: string(fields, "guidance") })}>
    <div className="ai-prompt-context">
      <details className="ai-template"><summary>{t("aiPlatform.recommendedPrompt")}</summary><p lang="en">{guidance}</p></details>
      {active && <span className="field-help">{t("aiPlatform.routePrompt", { prompt: activeLabel })}</span>}
      {current && <span className="field-help">{t("aiPlatform.publishedPrompt", { version })}</span>}
    </div>
    <label className="field ai-guidance"><span>{t("aiPlatform.customGuidance")}</span>
      {isStudentRoute(route)?<select name="guidance" value={edit?.version===version?edit.text:current?.guidance??guidance}
        onChange={e=>setEdit({version,text:e.target.value})}>
        {studentPromptOptions(route).map((option,i)=><option value={option} key={i}>{t("studentAi.emphasis"+i)}</option>)}
      </select>:<textarea rows={5} name="guidance" required maxLength={2000} value={edit?.version === version ? edit.text : current?.guidance ?? guidance}
        onChange={(event) => setEdit({ version, text: event.target.value })}/>}
      <small>{t("aiPlatform.publishHelp")}</small>
    </label>
    <div className="ai-platform-actions"><button type="button" className="secondary-button" onClick={() => setEdit({ version, text: guidance })}>{t("aiPlatform.usePromptTemplate")}</button></div>
  </Editor>;
}

export function AiAdmin({ initial }: { initial: AiAdminOverview }) {
  const { t, locale } = useI18n();
  const [data, setData] = useState(initial);
  const [section, setSection] = useState<(typeof sections)[number]>("overview");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; error?: boolean }>();
  const [newProvider, setNewProvider] = useState(0);
  const [newModel, setNewModel] = useState(0);
  const [discovery, setDiscovery] = useState<{ provider: string; models: string[]; more: boolean }>();
  const money = (value: number) => new Intl.NumberFormat(locale, { style: "currency", currency: "USD", maximumFractionDigits: 6 }).format(value / 1_000_000);

  async function refresh() { setData(await apiFetch<AiAdminOverview>(endpoint)); }

  async function save(value: unknown) {
    const command = aiAdminCommand.safeParse(value);
    if (!command.success) { setMessage({ error: true, text: aiErrorText("AI_INVALID_INPUT", t) }); return false; }
    setBusy(true); setMessage(undefined);
    let accepted = false;
    try {
      const result = await apiFetch<{ ids?: string[]; more?: boolean }>(endpoint, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(command.data) });
      accepted = true;
      if (command.data.kind === "discover") setDiscovery({ provider: command.data.id, models: result.ids ?? [], more: Boolean(result.more) });
      await refresh();
      setMessage({ text: command.data.kind === "discover" ? t("aiPlatform.status.AVAILABLE") : t("aiPlatform.saved") });
    } catch (error) {
      setMessage({ error: true, text: accepted ? t("aiPlatform.refreshFailed") : aiErrorText(error, t, "aiPlatform.saveFailed") });
      if (!accepted && command.data.kind === "discover") await refresh().catch(() => undefined);
    } finally { setBusy(false); }
    return accepted;
  }

  function discover(id: string) { void save({ kind: "discover", id } satisfies AiAdminCommand); }

  const policy = data.policy?.settings ?? defaultAiPolicy;
  const totals = data.totals;
  const auditTable = <div className="ai-table-scroll" role="region" aria-label={t("aiPlatform.audit")} tabIndex={0}><table className="ai-table"><thead><tr>
    {["when", "event", "actor"].map((label) => <th scope="col" key={label}>{t(`aiPlatform.${label}`)}</th>)}
  </tr></thead><tbody>{data.audit.map((entry) => <tr key={entry.id}><td>{new Date(entry.created_at).toLocaleString(locale)}</td>
    <td>{entry.entity} / {entry.action}<small>{entry.entity_key} · v{entry.version}</small></td><td>{entry.actor_id ?? "—"}</td></tr>)}</tbody></table></div>;

  return <div className="page-stack ai-management">
    <PageHeader title={t("aiPlatform.title")} description={t("aiPlatform.meta")}/>
    <DetailTabs items={sections.map((key) => ({ key, label: `aiPlatform.${key}` }))} active={section} label={t("aiPlatform.title")}
      onChange={(key) => { setSection(key as typeof section); setMessage(undefined); }}>
    {!data.runtimeReady && <InlineMessage type="info">{t("aiPlatform.runtimeOff")}</InlineMessage>}
    {message && <InlineMessage type={message.error ? "error" : "success"}>{message.text}</InlineMessage>}
    {section === "overview" && <section className="surface ai-config-section">
      <SectionHeader title={t("aiPlatform.overview")} action={<StatusBadge tone={policy.enabled ? "green" : "gray"}>{t(policy.enabled ? "aiPlatform.enabled" : "aiPlatform.disabled")}</StatusBadge>}/>
      <dl className="ai-metrics">{Object.entries({ monthLimit: money(policy.monthlyMicros), estimated: money(totals.estimatedMicros), confirmed: money(totals.confirmedMicros), held: money(totals.heldMicros), attempts: totals.attemptCount, unknown: totals.unknownCount }).map(([key, value]) =>
        <div key={key}><dt>{t(`aiPlatform.${key}`)}</dt><dd>{value}</dd></div>)}</dl>
    </section>}
    {section === "providers" && <>
      <ProviderForm key={newProvider} pending={busy} save={async (command) => { const saved = await save(command); if (saved) setNewProvider((key) => key + 1); return saved; }}/>
      {data.providers.map((provider) => <div key={provider.id} className="ai-provider-row">
        <ProviderForm key={provider.version} item={provider} pending={busy} save={save}/>
        <div className="ai-platform-actions"><button type="button" className="secondary-button" disabled={!provider.configured || busy} onClick={() => discover(provider.id)}>{t("aiPlatform.testDiscover")}</button>
          <small>{t(`aiPlatform.status.${provider.health ?? "UNCHECKED"}`)}</small></div><p className="field-help">{t("aiPlatform.discoveryHelp")}</p>
        {discovery?.provider === provider.id && <div className="ai-discovery">
          {discovery.models.length ? <><label className="field"><span>{t("aiPlatform.models")}</span><select>{discovery.models.map((model) => <option key={model}>{model}</option>)}</select></label>
            <button type="button" className="secondary-button" onClick={() => setSection("models")}>{t("aiPlatform.newModel")}</button></> : <p>{t("aiPlatform.discoveryEmpty")}</p>}
          {discovery.more && <p>{t("aiPlatform.discoveryMore")}</p>}
        </div>}
      </div>)}
    </>}
    {section === "models" && (data.providers.length ? <>
      <ModelForm key={newModel} providers={data.providers} discovered={discovery} pending={busy} save={async (command) => { const saved = await save(command); if (saved) setNewModel((key) => key + 1); return saved; }}/>
      {data.models.map((item) => <ModelForm key={`${item.id}:${item.version}`} item={item} providers={data.providers} pending={busy} save={save}/>)}
    </> : <InlineMessage type="info">{t("aiPlatform.startWithProvider")}</InlineMessage>)}
    {section === "routes" && (data.models.length ? aiRouteKeys.map((route) => {
      const item = data.routes.find((entry) => entry.route_key === route);
      return <RouteForm key={`${route}:${item?.version ?? 0}`} route={route} item={item} data={data} save={save} pending={busy}/>;
    }) : <InlineMessage type="info">{t("aiPlatform.startWithModel")}</InlineMessage>)}
    {section === "prompts" && aiRouteKeys.map((route) => <PromptForm key={route} route={route} data={data} save={save} pending={busy}/>)}
    {section==="policy"&&<StudentPermissionEditor providers={data.providers.filter(p=>p.settings.dataClass==="STUDENT")} save={save} pending={busy}/>}
    {section === "policy" && <Editor title={t("aiPlatform.policy")} key={data.policy?.version ?? 0} pending={busy} label={t("common.save")} onSave={(fields) => void save({ kind: "policy", version: data.policy?.version ?? 0, settings: {
      enabled: checked(fields, "enabled"), monthlyMicros: micros(fields, "monthlyMicros"), userMonthlyMicros: micros(fields, "userMonthlyMicros"),
      moduleMonthlyMicros: micros(fields, "moduleMonthlyMicros"), userDailyAttempts: number(fields, "userDailyAttempts"),
    } })}>
      <Money name="monthlyMicros" label={t("aiPlatform.monthLimit")} value={policy.monthlyMicros}/>
      <Money name="userMonthlyMicros" label={t("aiPlatform.userLimit")} value={policy.userMonthlyMicros}/>
      <Money name="moduleMonthlyMicros" label={t("aiPlatform.moduleLimit")} value={policy.moduleMonthlyMicros}/>
      <Field name="userDailyAttempts" label={t("aiPlatform.dailyLimit")} value={policy.userDailyAttempts} type="number" min={1} max={500}/>
      <Toggle label={t("aiPlatform.enabled")} value={policy.enabled}/>
    </Editor>}
    {section === "activity" && (data.activity.length ? <section className="surface ai-config-section"><div className="ai-table-scroll" role="region" aria-label={t("aiPlatform.activity")} tabIndex={0}>
      <table className="ai-table"><thead><tr>{["when", "routes", "models", "tokens", "cost"].map((label) => <th scope="col" key={label} className={label === "tokens" || label === "cost" ? "ai-number" : undefined}>{t(`aiPlatform.${label}`)}</th>)}<th scope="col">{t("common.status")}</th></tr></thead>
        <tbody>{data.activity.map((entry) => <tr key={entry.id}>
          <td>{new Date(entry.started_at).toLocaleString(locale)}<small>{entry.elapsed_ms !== null ? `${entry.elapsed_ms} ms` : "—"}</small></td>
          <td>{t(`aiPlatform.${entry.route_key}`)}<small>{entry.module} · v{entry.route_version} / v{entry.prompt_version} · {entry.actor_id}</small></td>
          <td>{entry.model_key}<small>{data.providers.find(({ id }) => id === entry.provider_id)?.settings.name} · #{entry.attempt_number}</small></td>
          <td className="ai-number">{entry.usage ? `${entry.usage.input} / ${entry.usage.output}` : "—"}</td>
          <td className="ai-number">{entry.cost_micros !== null ? money(entry.cost_micros) : money(entry.reserved_micros)}</td>
          <td>{t(`aiPlatform.status.${entry.state}`)}<small>{t(`aiPlatform.status.${entry.run_state}`)}{entry.failure && ` · ${aiErrorText(entry.failure, t)}`}</small>
            {(entry.state === "UNKNOWN" || entry.state === "ESTIMATED") && <details><summary>{t("aiPlatform.reconcile")}</summary>
              <form onSubmit={(event: FormEvent<HTMLFormElement>) => { event.preventDefault(); void save({ kind: "reconcile", attemptId: entry.id, confirmedMicros: micros(new FormData(event.currentTarget), "charge") }); }}>
                <Money name="charge" label={t("aiPlatform.billInstruction")}/><button type="submit" className="secondary-button" disabled={busy}>{t("common.save")}</button>
              </form></details>}
          </td>
        </tr>)}</tbody></table></div></section> : <EmptyState messageKey="aiPlatform.noActivity" icon="activity"/>)}
    {section === "audit" && (data.audit.length ? <section className="surface ai-config-section">{auditTable}</section> : <EmptyState messageKey="aiPlatform.noAudit" icon="governance"/>)}
    </DetailTabs>
  </div>;
}
