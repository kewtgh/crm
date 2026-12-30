import {SpecificationWorkspace} from "@/components/product-specification";
import { ProductsPage } from "@/components/products-page";
import { ProductPerformance } from "@/components/product-performance";
import { DataLoadError } from "@/components/data-state";
import { localizedPageMetadata } from "@/lib/page-metadata";
import { readDirectory,directorySchema } from "@/lib/product-directory";
import { listExchangeRates, listProductBundles } from "@/lib/operations-repository";
import {z} from "zod";
import {FocusedRecordNotice} from "@/components/focused-record-notice";

export const generateMetadata = () => localizedPageMetadata("meta.products");

export default async function Page({searchParams}:{searchParams:Promise<Record<string,string|undefined>>}) {
  const params=await searchParams,parsed=z.uuid().safeParse(params.focus),focus=parsed.success?parsed.data:undefined;
  if(params.view==="design"&&focus)return <SpecificationWorkspace key={[focus,params.spec,params.compare,params.page].join("/")} product={focus} focus={params.spec} compare={params.compare} page={Number(params.page||1)}/>;
  if(params.view==="performance"){
    const search=new URLSearchParams();
    for(const key of ["products","cohorts","currency","from","to","page","detail","detailPage","group"]){
      const value=params[key];
      if(value!==undefined)search.set(key,String(value));
    }
    return <ProductPerformance key={search.toString()} query={search.toString()}/>;
  }
  const [productsResult, bundlesResult, ratesResult] = await Promise.allSettled([
    readDirectory(directorySchema.parse({focus})),
    listProductBundles(),
    listExchangeRates(),
  ]);
  if (productsResult.status !== "fulfilled") return <DataLoadError detailKey="products.loadFailed"/>;
  return <div className="page-stack">{params.focus&&<FocusedRecordNotice found={Boolean(focus&&productsResult.value.focus)} href="/products"/>}<ProductsPage pricing={params.view==="pricing"} key={focus??"directory"}
    initialFocus={focus}
    initialProducts={productsResult.value.items}
    initialDirectory={productsResult.value}
    initialBundles={bundlesResult.status === "fulfilled" ? bundlesResult.value : []}
    initialExchangeRates={ratesResult.status === "fulfilled" ? ratesResult.value : []}
    initialCatalogError={bundlesResult.status !== "fulfilled" || ratesResult.status !== "fulfilled"}
  /></div>;
}
