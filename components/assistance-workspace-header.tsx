"use client";
import { PageHeader } from "./workspace-heading";


import { Sparkles, Workflow } from "lucide-react";
import { WorkspaceTabs } from "./workspace-tabs";
import { useI18n } from "./i18n-provider";
import { useCapability } from "./app-user-context";

export function AssistanceWorkspaceHeader({ active }: {active: string}) {
  const { t } = useI18n();
  const canReview = useCapability("ai.review"), canAutomate = useCapability("automation.manage");
  return <>
    <PageHeader eyebrow={t("ui.assistanceEyebrow")} title={t("nav.assistance")} description={t("ui.assistanceHelp")}/>
    <section className="surface assistance-header">
    <div className="assistance-guide">
      {canReview && <article><Sparkles size={20}/><div><h2>{t("nav.ai")}</h2><p>{t("ui.suggestionsHelp")}</p><small>{t("ui.suggestionsSteps")}</small></div></article>}
      {canAutomate && <article><Workflow size={20}/><div><h2>{t("nav.automation")}</h2><p>{t("ui.automationHelp")}</p><small>{t("ui.automationSteps")}</small></div></article>}
    </div>
    <WorkspaceTabs active={active} items={[{href:"/ai",label:"nav.ai",capability:"ai.review"},{href:"/automation",label:"nav.automation",capability:"automation.manage"}]}/>
    </section>
  </>;
}
