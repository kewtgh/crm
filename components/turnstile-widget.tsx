"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useI18n } from "./i18n-provider";
import { TURNSTILE_WAIT_MS, type CaptchaAction, type TurnstileFailureEvent } from "@/lib/captcha-types";

type TurnstileApi = {
  render: (container: HTMLElement, options: Record<string, unknown>) => string;
  reset: (widgetId?: string) => void;
  remove: (widgetId: string) => void;
};

declare global {
  interface Window { turnstile?: TurnstileApi; }
}

const SCRIPT_ID = "cloudflare-turnstile-script";

export function TurnstileWidget({
  onToken,
  onFailure,
  resetKey,
  siteKey,
  error,
  action = "staff_login",
}: {
  onToken: (token: string) => void;
  onFailure?: (event: TurnstileFailureEvent) => void;
  resetKey: number;
  siteKey: string;
  error?: string;
  action?: CaptchaAction;
}) {
  const { locale, t } = useI18n();
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<string | null>(null);
  const [status, setStatus] = useState<"loading" | "ready" | "verified" | "error">("loading");
  const [attempt, setAttempt] = useState(0);
  const errorId = `${useId().replace(/:/g, "")}-error`;
  const retry = () => setAttempt((value) => value + 1);

  useEffect(() => {
    let cancelled = false;
    let failed = false;
    const fail = (event: TurnstileFailureEvent) => {
      if (cancelled || failed) return;
      failed = true;
      window.clearTimeout(loadTimeout);
      setStatus("error");
      onToken("");
      onFailure?.(event);
    };
    const loadTimeout = window.setTimeout(() => fail("load_timeout"), TURNSTILE_WAIT_MS);
    const render = () => {
      if (cancelled || failed || !containerRef.current || !window.turnstile || widgetRef.current) return;
      try {
        setStatus("ready");
        widgetRef.current = window.turnstile.render(containerRef.current, {
          sitekey: siteKey,
          language: locale === "zh-CN" ? "zh-CN" : "en",
          theme: "light",
          size: "flexible",
          action,
          callback: (token: string) => {
            if (cancelled || failed) return;
            window.clearTimeout(loadTimeout);
            setStatus("verified");
            onToken(token);
          },
          "before-interactive-callback": () => {
            if (cancelled || failed) return;
            // The provider controls timeouts once the user can interact.
            window.clearTimeout(loadTimeout);
            setStatus("ready");
          },
          "expired-callback": () => fail("token_expired"),
          "timeout-callback": () => fail("verification_timeout"),
          "error-callback": () => fail("component_error"),
        });
      } catch {
        fail("component_error");
      }
    };
    const existing = document.getElementById(SCRIPT_ID) as HTMLScriptElement | null;
    const script = existing ?? document.createElement("script");
    const scriptFailed = () => {
      script.remove();
      fail("script_error");
    };
    if (window.turnstile) {
      render();
    } else {
      script.addEventListener("load", render, { once: true });
      script.addEventListener("error", scriptFailed, { once: true });
      if (!existing) {
        script.id = SCRIPT_ID;
        script.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
        script.async = true;
        script.defer = true;
        document.head.appendChild(script);
      }
    }
    return () => {
      cancelled = true;
      window.clearTimeout(loadTimeout);
      script.removeEventListener("load", render);
      script.removeEventListener("error", scriptFailed);
      if (widgetRef.current && window.turnstile) window.turnstile.remove(widgetRef.current);
      widgetRef.current = null;
    };
  }, [action, attempt, locale, onFailure, onToken, siteKey]);

  useEffect(() => {
    if (!resetKey || !widgetRef.current || !window.turnstile) return;
    window.turnstile.reset(widgetRef.current);
    setStatus("ready");
    onToken("");
  }, [onToken, resetKey]);

  return (
    <div className="captcha-provider turnstile-field" data-captcha-provider="turnstile" aria-describedby={error ? errorId : undefined}>
      <div ref={containerRef} className="turnstile-container" aria-label={t("auth.turnstile.ariaLabel")} />
      <div className={`turnstile-status ${status}`} role="status" aria-live="polite">
        <span>{t(`auth.turnstile.${status}`)}</span>
        {status === "error" && <button type="button" onClick={retry}>{t("common.retry")}</button>}
      </div>
      {error && <small className="field-error" id={errorId}>{error}</small>}
    </div>
  );
}
