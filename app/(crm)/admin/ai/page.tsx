import { redirect } from "next/navigation";
import { AiAdmin } from "@/components/ai-admin";
import { DataLoadError } from "@/components/data-state";
import { loadAiAdmin } from "@/lib/ai/admin";
import { getCurrentSession, nextAuthenticatedPath, requireCapability } from "@/lib/auth";
import { localizedPageMetadata } from "@/lib/page-metadata";

export const generateMetadata = () => localizedPageMetadata("aiPlatform.title");

export default async function Page() {
  const user = await requireCapability("ai.usage.view");
  if (user.aal !== "aal2") redirect(nextAuthenticatedPath(user));
  const actor = await getCurrentSession();
  if (!actor) redirect("/login");
  const data = await loadAiAdmin(actor).catch(() => null);
  return data ? <AiAdmin initial={data}/> : <DataLoadError detailKey="aiPlatform.loadFailed"/>;
}
