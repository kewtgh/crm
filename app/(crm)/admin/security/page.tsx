import { SecurityAdminPage } from "@/components/admin-pages";
import { listAdminAudits, loadAdminDashboard } from "@/lib/admin-dashboard-repository";
import { requireRole } from "@/lib/auth";
import { loadWorkspaceSettings } from "@/lib/workspace-settings-repository";

export default async function Page() {
  const user = await requireRole("SUPER_ADMIN", "ADMIN");
  const [data, audits, settings] = await Promise.all([
    loadAdminDashboard().catch(() => null),
    listAdminAudits({ page: 1, pageSize: 20 }).catch(() => null),
    loadWorkspaceSettings(user).catch(() => null),
  ]);
  return (
    <SecurityAdminPage
      data={data}
      initialAudits={audits}
      turnstileEnabled={settings?.turnstileEnabled ?? null}
    />
  );
}
