"use client";
import { createContext, useContext, type ReactNode } from "react";
import { UiIcon, type UiIconName } from "./ui-icon";

export const WorkspaceIconContext = createContext<UiIconName>("section");

export function PageHeader({ title, description, eyebrow, actions, status }: {
  title: ReactNode;
  description?: ReactNode;
  eyebrow?: ReactNode;
  actions?: ReactNode;
  status?: ReactNode;
}) {
  const icon = useContext(WorkspaceIconContext);
  return (
    <header className="surface page-heading-row">
      <div className="page-header-main">
        {eyebrow && <p className="eyebrow page-header-eyebrow">{eyebrow}</p>}
        <span className="workspace-heading-icon" aria-hidden="true"><UiIcon name={icon} size={24}/></span>
        <div className="page-header-copy">
          <h1>{title}</h1>
          {description && <p className="page-header-description">{description}</p>}
        </div>
      </div>
      {(actions || status) && <div className="page-actions page-header-actions">{status}{actions}</div>}
    </header>
  );
}
