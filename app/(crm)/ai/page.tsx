import { DataLoadError } from "@/components/data-state";
import { SuggestionsWorkspace } from "@/components/v200-workspaces";
import { getCurrentSession, requireCapability } from "@/lib/auth";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { listSuggestions } from "@/lib/v200-repository";
import { AssistanceWorkspaceHeader } from "@/components/assistance-workspace-header";
import { AiWorkCenter } from "@/components/ai-assist";
import { fetchAiDrafts, listAvailableAiRoutes } from "@/lib/ai/gateway";

export const generateMetadata = () => localizedPageMetadata("meta.ai");
export default async function Page() {
  await requireCapability("ai.review");
  const actor = await getCurrentSession();
  const platform = actor ? await Promise.all([listAvailableAiRoutes(actor), fetchAiDrafts(actor)]).catch(() => null) : null;
  const data = await listSuggestions({status:"OPEN"}).catch(() => null);
  return <div className="page-stack"><AssistanceWorkspaceHeader active="/ai"/>{platform && <AiWorkCenter available={platform[0]} initialDrafts={platform[1]}/>}{data ? <SuggestionsWorkspace initial={data}/> : <DataLoadError headingLevel={2}/>}</div>;
}
