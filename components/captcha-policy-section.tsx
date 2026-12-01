"use client";

import { useState } from "react";
import { Save, ShieldCheck } from "lucide-react";
import { apiFetch } from "@/lib/api-client";
import { presentApiError } from "@/lib/api-error-presenter";
import type { WorkspaceSettings } from "@/lib/workspace-settings-repository";
import { useI18n } from "./i18n-provider";
import { InlineMessage, StatusBadge, Toast } from "./ui";

export function CaptchaPolicySection({ initialEnabled }: { initialEnabled: boolean | null }) {
  const { t } = useI18n();
  const [savedEnabled, setSavedEnabled] = useState(initialEnabled);
  const [enabled, setEnabled] = useState(initialEnabled);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");
  const [toast, setToast] = useState("");

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (enabled === null || enabled === savedEnabled || pending) return;
    setPending(true);
    setError("");
    setToast("");
    try {
      const response = await apiFetch<{ settings: WorkspaceSettings }>("/api/admin/workspace", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ turnstileEnabled: enabled }),
      });
      const saved = response.settings.turnstileEnabled;
      setSavedEnabled(saved);
      setEnabled(saved);
      setToast(t("admin.captcha.saved"));
    } catch (caught) {
      setError(presentApiError(caught, t, "admin.captcha.saveFailed").message);
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="surface" aria-labelledby="captcha-policy-title">
      <div className="surface-heading">
        <div>
          <p className="eyebrow">{t("admin.captcha.eyebrow")}</p>
          <h2 id="captcha-policy-title">{t("admin.captcha.title")}</h2>
          <p>{t("admin.captcha.description")}</p>
        </div>
        <ShieldCheck size={22} aria-hidden="true" />
      </div>
      {enabled === null ? <InlineMessage type="error">{t("admin.captcha.loadFailed")}</InlineMessage> : (
        <form onSubmit={save} aria-busy={pending}>
          <div className="captcha-policy-setting">
            <div>
              <b>{t("admin.captcha.turnstile")}</b>
              <p>{t("admin.captcha.turnstileHelp")}</p>
            </div>
            <label className="switch">
              <input
                type="checkbox"
                checked={enabled}
                disabled={pending}
                aria-label={t("admin.captcha.turnstile")}
                onChange={(event) => setEnabled(event.target.checked)}
              />
              <span />
            </label>
            <StatusBadge tone={enabled ? "green" : "blue"}>
              {t(enabled ? "admin.captcha.turnstileOn" : "admin.captcha.altchaOn")}
            </StatusBadge>
          </div>
          <InlineMessage type="info">
            {t(enabled ? "admin.captcha.turnstileActiveHelp" : "admin.captcha.altchaActiveHelp")}
          </InlineMessage>
          <InlineMessage type="warning">{t("admin.captcha.cloudflareOneNote")}</InlineMessage>
          {error && <InlineMessage type="error">{error}</InlineMessage>}
          <div className="drawer-actions">
            <button className="primary-button" type="submit" disabled={pending || enabled === savedEnabled}>
              <Save size={16} />
              {pending ? t("common.saving") : t("common.save")}
            </button>
          </div>
        </form>
      )}
      {toast && <Toast message={toast} onClose={() => setToast("")} />}
    </section>
  );
}
