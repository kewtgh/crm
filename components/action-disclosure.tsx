"use client";

import { useCallback, useEffect, useId, useRef } from "react";
import { MoreHorizontal } from "lucide-react";
import { useI18n } from "./i18n-provider";

// Keep native disclosure activation. Menus render the same DOM in the top layer
// so record headers and responsive side panels cannot clip their actions.
export function ActionDisclosure({ children, label, menu = false }: {children: React.ReactNode; label?: string; menu?: boolean}) {
  const details = useRef<HTMLDetailsElement>(null);
  const trigger = useRef<HTMLElement>(null);
  const content = useRef<HTMLDivElement>(null);
  const id = useId();
  const {t} = useI18n();
  const position = useCallback(() => {
    const popup = content.current, anchor = trigger.current;
    if (!menu || !anchor || !details.current?.open || !popup?.matches(":popover-open")) return;
    const inset = 8, gap = 6;
    const {clientWidth: width, clientHeight: height} = document.documentElement;
    const button = anchor.getBoundingClientRect();
    const below = height - button.bottom - gap - inset;
    const above = button.top - gap - inset;
    const upward = popup.scrollHeight > below && above > below;
    popup.style.maxHeight = `${Math.max(0, upward ? above : below)}px`;
    const box = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(inset, Math.min(button.right - box.width, width - box.width - inset))}px`;
    popup.style.top = `${upward ? Math.max(inset, button.top - gap - box.height) : button.bottom + gap}px`;
  }, [menu]);

  const sync = () => {
    const popup = content.current;
    if (!menu || !popup) return;
    if (details.current?.open) {
      if (!popup.matches(":popover-open")) popup.showPopover();
      position();
    } else if (popup.matches(":popover-open")) popup.hidePopover();
  };

  const close = useCallback((returnFocus = false) => {
    if (!details.current?.open) return;
    details.current.open = false;
    const popup = content.current;
    if (menu && popup?.matches(":popover-open")) popup.hidePopover();
    if (returnFocus) trigger.current?.focus();
  }, [menu]);

  useEffect(() => {
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !details.current?.contains(event.target)) close();
    };
    document.addEventListener("pointerdown", outside);
    window.addEventListener("resize", position);
    window.addEventListener("scroll", position, true);
    return () => {
      document.removeEventListener("pointerdown", outside);
      window.removeEventListener("resize", position);
      window.removeEventListener("scroll", position, true);
    };
  }, [close, position]);

  return <details ref={details} className="action-disclosure" onToggle={sync} onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget as Node | null)) close();
  }} onKeyDown={event => {
    if (!event.currentTarget.contains(event.target as Node)) return;
    if (event.key === "Escape" && details.current?.open) {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
    if (!menu || !details.current || !["ArrowDown", "ArrowUp", "Home", "End"].includes(event.key)) return;
    event.preventDefault();
    details.current.open = true;
    sync();
    const items = Array.from(content.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not(:disabled):not([aria-disabled="true"])') ?? [])
      .filter(item => item.getClientRects().length && !item.closest("[hidden],[inert]"));
    if (!items.length) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "Home" ? 0 : event.key === "End" ? items.length - 1
      : event.key === "ArrowDown" ? (index + 1) % items.length : (index <= 0 ? items.length : index) - 1;
    items[next].focus();
  }}>
    <summary ref={trigger} aria-haspopup={menu ? "menu" : undefined} aria-controls={id} aria-label={label || t("ui.moreActions")} title={t("ui.moreActions")}><MoreHorizontal size={18}/></summary>
    <div ref={content} id={id} className="action-disclosure-content" popover={menu ? "manual" : undefined} role={menu ? "menu" : undefined} aria-label={menu ? label || t("ui.moreActions") : undefined} onClick={event => {
      if (!(event.target instanceof Element) || !event.currentTarget.contains(event.target)) return;
      const action = event.target.closest("button:not(:disabled),a[href]");
      if (action && action.getAttribute("aria-disabled") !== "true") close(menu);
    }}>{children}</div>
  </details>;
}
