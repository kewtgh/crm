import { ApiError, apiRoute, requireApiUser } from "@/lib/api";
import { getCurrentSession } from "@/lib/auth";
import { withDatabaseContext } from "@/lib/db/context";
import { performanceSchema } from "@/lib/product-performance";
import { readPerformance } from "@/lib/product-performance-query";

export const GET = apiRoute(async (request: Request) => {
  await requireApiUser();
  const session = await getCurrentSession();
  if (!session) throw new ApiError("UNAUTHORIZED",401);
  const params = new URL(request.url).searchParams;
  const parsed = performanceSchema.safeParse(Object.fromEntries(params));
  if (!parsed.success || new Set(params.keys()).size !== params.size) throw new ApiError("INVALID_INPUT",400);
  const { authorization } = session;
  const data = await withDatabaseContext({kind:"user",authorization}, async client => {
    return readPerformance(client,authorization.workspaceId,authorization.role,parsed.data);
  });
  if (!data) throw new ApiError("SCOPE_UNAVAILABLE",403);
  return Response.json(data,{headers:{"cache-control":"private, no-store"}});
},"PRODUCT_PERFORMANCE_UNAVAILABLE");
