import { apiRoute, ApiError, requireApiUser } from "@/lib/api";
import { directorySchema, readBuyers, readDirectory } from "@/lib/product-directory";

export const GET=apiRoute(async(request:Request)=>{
  await requireApiUser();
  const params=new URL(request.url).searchParams;
  const buyers=params.get("buyers");
  params.delete("buyers");
  const filter=directorySchema.safeParse(Object.fromEntries(params));
  if(!filter.success)throw new ApiError("INVALID_INPUT",400);
  if(buyers!==null){
    const parsed=directorySchema.shape.focus.safeParse(buyers);
    if(!parsed.success||!parsed.data)throw new ApiError("INVALID_INPUT",400);
    return Response.json(await readBuyers(parsed.data,filter.data.page),{headers:{"Cache-Control":"private, no-store"}});
  }
  return Response.json(await readDirectory(filter.data),{headers:{"Cache-Control":"private, no-store"}});
},"PRODUCT_LOAD_FAILED");
