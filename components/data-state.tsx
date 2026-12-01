"use client";

import { AlertTriangle, RefreshCcw } from "lucide-react";
import type { ReactNode } from "react";
import { useI18n } from "./i18n-provider";
import { UiIcon, type UiIconName } from "./ui-icon";

export function DataLoadError({ detailKey = "common.dataLoadError", headingLevel = 1 }: { detailKey?: string; headingLevel?: 1 | 2 }) {
  const { t } = useI18n();
  const Heading = headingLevel === 1 ? "h1" : "h2";
  return (
    <section className="surface data-state" role="alert">
      <span className="data-state-icon"><AlertTriangle size={24} /></span>
      <div>
        <Heading>{t("common.dataUnavailable")}</Heading>
        <p>{t(detailKey)}</p>
      </div>
      <button className="secondary-button" type="button" onClick={() => window.location.reload()}>
        <RefreshCcw size={16} />{t("common.retry")}
      </button>
    </section>
  );
}

export function EmptyState({ messageKey = "common.noData", message, description, icon, tone = "neutral", action, headingLevel }: {
  messageKey?: string;
  message?: string;
  description?: ReactNode;
  icon?: UiIconName;
  tone?: "neutral" | "success" | "warning";
  action?: ReactNode;
  headingLevel?: 2 | 3;
}) {
  const { t } = useI18n();
  const Title = headingLevel === 2 ? "h2" : headingLevel === 3 ? "h3" : "p";
  return <div className="empty-state" data-state-tone={tone}>
    <div className="empty-state-message" role="status">
      {icon && <UiIcon name={icon} size={24}/>}
      <Title className="empty-state-title">{message ?? t(messageKey)}</Title>
      {description && <p>{description}</p>}
    </div>
    {action && <div className="empty-state-action">{action}</div>}
  </div>;
}
