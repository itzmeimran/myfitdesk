import "server-only";
import sharp from "sharp";
import {renderSaleInvoicePdf} from "./sale-invoice-pdf";
import type {SaleInvoiceView} from "./invoice-model";

/** Shared by web/mobile downloads and automatic WhatsApp invoice PDFs. */
export async function buildSaleInvoicePdf(view:SaleInvoiceView):Promise<ArrayBuffer> {
  let logo:Buffer|null=null;
  if(view.seller.logoUrl)try {
    const target=new URL(view.seller.logoUrl);
    const bases=[process.env.R2_PUBLIC_URL_BASE,process.env.R2_LEGACY_PUBLIC_URL_BASE,
      process.env.NEXT_PUBLIC_SUPABASE_URL ? `${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/gym-logos` : undefined];
    const allowed=target.protocol === "https:" && !target.username && !target.password && bases.some(value=>{
      if(!value)return false;const base=new URL(value);
      return target.origin===base.origin && target.pathname.startsWith(base.pathname.replace(/\/$/,"")+"/") && target.pathname.endsWith("/gym-logo.webp");
    });
    if(allowed) {
      const response=await fetch(target.href,{signal:AbortSignal.timeout(5_000),redirect:"error"});
      if(response.ok && response.headers.get("content-type")?.startsWith("image/") && Number(response.headers.get("content-length") ?? 0)<=5*1024*1024 && response.body) {
        const chunks:Uint8Array[]=[];let size=0;const reader=response.body.getReader();
        try {while(true){const chunk=await reader.read();if(chunk.done)break;size+=chunk.value.length;if(size>5*1024*1024)throw Error("Logo too large");chunks.push(chunk.value);}}
        finally {await reader.cancel().catch(()=>{});}
        logo=await sharp(Buffer.concat(chunks),{failOn:"error",limitInputPixels:25_000_000}).rotate().resize(256,256,{fit:"cover"}).png().toBuffer();
      }
    }
  }catch{/* A missing/invalid logo uses the existing square initials tile. */}
  return renderSaleInvoicePdf(view,logo);
}
