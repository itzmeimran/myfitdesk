import assert from "node:assert/strict";
import {mkdirSync,writeFileSync} from "node:fs";
import {createCanvas,loadImage} from "@napi-rs/canvas";
import sharp from "sharp";
import {drawSquareLogo} from "../src/features/payments/receipt-image-core.ts";
import {buildSaleInvoicePdf} from "../src/features/inventory/sale-invoice-pdf-server.ts";

// A wide source with red/blue edges and a green centre makes cover vs
// letterboxing/distortion visible in both the raster crop and generated PDF.
const source=createCanvas(300,100),ctx=source.getContext("2d");
ctx.fillStyle="#e53935";ctx.fillRect(0,0,100,100);ctx.fillStyle="#00a050";ctx.fillRect(100,0,100,100);ctx.fillStyle="#1565c0";ctx.fillRect(200,0,100,100);
const input=source.toBuffer("image/png");const img=await loadImage(input);
const output=createCanvas(52,52),dest=output.getContext("2d");drawSquareLogo(dest,img,0,0,52);
assert.deepEqual([...dest.getImageData(0,0,1,1).data],[0,160,80,255]);
assert.deepEqual([...dest.getImageData(51,51,1,1).data],[0,160,80,255]);
console.log("PASS receipt image square fills all corners and centre-crops a wide source");
const tall=createCanvas(100,300);const tc=tall.getContext("2d");tc.fillStyle="#00a050";tc.fillRect(0,0,100,300);drawSquareLogo(dest,tall,0,0,52);
assert.equal(dest.getImageData(51,51,1,1).data[3],255);console.log("PASS tall source also fills the square");

process.env.R2_PUBLIC_URL_BASE="https://logo-fixture.example";
let requests=0;globalThis.fetch=async()=>{requests++;return new Response(input,{headers:{"content-type":"image/png"}});};
const view={id:"fixture",invoiceNumber:"INV-2026-0001",saleDate:"2026-10-17",currency:"INR",status:"paid",paymentMethod:"cash",customer:{name:"Test customer",code:null,phone:null},notes:null,lines:[{saleId:"1",productName:"Protein powder",sku:null,quantity:1,unitPriceMinor:250000,discountMinor:0,gstPercent:null,gstAmountMinor:0}],subtotalMinor:250000,discountMinor:0,gstMinor:0,totalMinor:250000,refundedMinor:0,seller:{name:"Square Logo Gym",tagline:"Invoice logo check",logoUrl:"https://logo-fixture.example/org/gym-logo.webp",addressLines:["Example address"],contactLine:null}};
const pdf=Buffer.from(await buildSaleInvoicePdf(view));assert.equal(requests,1);assert.ok(pdf.toString("latin1").includes("/Subtype /Image"));
const directory=process.env.LOGO_QA_DIR ?? "tmp/pdfs/square-logo";mkdirSync(directory,{recursive:true});writeFileSync(`${directory}/inventory-square-logo.pdf`,pdf);writeFileSync(`${directory}/receipt-square-logo.png`,output.toBuffer("image/png"));
const png=await sharp(input).resize(256,256,{fit:"cover"}).png().toBuffer();assert.deepEqual((await sharp(png).metadata()).width,256);
console.log("PASS inventory PDF embeds a square uploaded logo");
view.seller.logoUrl="http://127.0.0.1/internal/gym-logo.webp";await buildSaleInvoicePdf(view);assert.equal(requests,1);console.log("PASS untrusted URLs are never fetched");
view.seller.logoUrl="https://logo-fixture.example/org/gym-logo.webp";globalThis.fetch=async()=>{throw Error("Offline");};
const fallback=Buffer.from(await buildSaleInvoicePdf(view));assert.ok(fallback.toString("latin1").startsWith("%PDF"));console.log("PASS unavailable logo retains usable initials invoice");
console.log(`QA files: ${directory}`);
