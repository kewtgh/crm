"use client";
import Link from "next/link";
import type { ReactNode } from "react";
import { EmptyState } from "./data-state";
import { SectionHeader } from "./responsive-detail-layout";
import { InlineMessage } from "./ui";
import { UiIcon } from "./ui-icon";
export type AttentionItem = { id: string; title: string; description: string; href: string; actionLabel: string; priority: "urgent" | "high" | "normal" };
/** The owner supplies authorized items. This component has no task/count engine. */
export function AttentionPanel({ title, items, emptyLabel, summary, action, unavailable, restricted }: {
  title: string;
  items: readonly AttentionItem[];
  emptyLabel: string;
  summary?: ReactNode;
  action?: ReactNode;
  unavailable?: string;
  restricted?: string;
}) {
  const hasItems = items.length > 0;
  return (
    <section className="surface ux-attention-panel" aria-label={title}>
      <SectionHeader title={title} icon={<UiIcon name="attention"/>} action={hasItems ? action : undefined}/>
      {summary && <div className="attention-summary">{summary}</div>}
      {hasItems ? <>
        {unavailable && <InlineMessage type="warning">{unavailable}</InlineMessage>}
        {items.map(item => <article key={item.id} data-priority={item.priority}>
          <div><b>{item.title}</b><p>{item.description}</p></div>
          <Link href={item.href} className="secondary-button">{item.actionLabel}</Link>
        </article>)}
      </> : <EmptyState message={unavailable ?? restricted ?? emptyLabel} action={action}
        icon={unavailable ? "caution" : restricted ? "governance" : "confirmed"}
        tone={unavailable ? "warning" : restricted ? "neutral" : "success"}/>}
    </section>
  );
}
