import "server-only";
import path from "node:path";
import { createCanvas, GlobalFonts, loadImage as loadCanvasImage, type Image } from "@napi-rs/canvas";
import type { ReceiptData } from "@/features/payments/receipt-data";
import { WIDTH, COLOR, renderLayout, type Fonts, type CanvasLike } from "@/features/payments/receipt-image-core";

/**
 * Server-side counterpart to `receipt-image.ts` — same `renderLayout`
 * (receipt-image-core.ts), same visual output, but running entirely in
 * Node via `@napi-rs/canvas` (a real Canvas 2D implementation with
 * prebuilt binaries — no browser, no headless Chromium). This is what lets
 * the automatic WhatsApp payment receipt (`src/features/whatsapp/
 * payment-receipt-image.ts`) attach the exact same receipt image a member
 * would see if they opened it in the app, from a background job with no
 * browser anywhere in the request.
 *
 * The two brand faces (Archivo Black / Space Grotesk) are committed as
 * real font files here (`server-fonts/`) rather than reused from
 * next/font's build output — that output lives under a hashed, rebuild-
 * dependent path in `.next/`, which is not something source code should
 * reference. Space Grotesk is the variable-font file Google actually
 * publishes for this family (`SpaceGrotesk[wght].ttf`); its `wght` axis is
 * addressed the normal CSS way (a numeric weight in the `ctx.font`
 * shorthand), which Skia (the engine behind @napi-rs/canvas) resolves
 * directly. Both files are the *unsubsetted* originals from the
 * google/fonts source repo, not the CDN's per-script subsets — the CDN's
 * "latin" subset for both families does not include U+20B9 (₹), which
 * every receipt amount needs; the full files do.
 */

const FONT_DIR = path.join(process.cwd(), "src/features/payments/server-fonts");
const DISPLAY_FAMILY = "MyFitDesk Receipt Display";
const BODY_FAMILY = "MyFitDesk Receipt Body";

let fontsRegistered = false;

/** Registers the two font files once per process. Idempotent — a module
 * can be re-evaluated more than once under Next's dev-server module
 * graph, and `GlobalFonts` is a process-wide registry, so registering
 * twice would otherwise just waste a little startup time, not fail; this
 * guard just avoids that repeat work on every call. */
function ensureFontsRegistered(): void {
  if (fontsRegistered) return;
  GlobalFonts.registerFromPath(path.join(FONT_DIR, "ArchivoBlack-Regular.ttf"), DISPLAY_FAMILY);
  GlobalFonts.registerFromPath(path.join(FONT_DIR, "SpaceGrotesk-Variable.ttf"), BODY_FAMILY);
  fontsRegistered = true;
}

// Archivo Black has no glyph for ₹ (U+20B9) — confirmed against the real,
// unsubsetted font file, not assumed. In a browser this is invisible: the
// engine silently falls back to a system font for just that one glyph,
// which is exactly why the existing client-side renderer (receipt-image.ts,
// shipped and "verified visually" before this pass) never showed a problem.
// @napi-rs/canvas has no OS font-fallback chain to fall back to, so without
// this it draws a tofu box instead — reproduced directly while building
// this renderer. Listing the body font (which does have ₹) after the
// display font in the CSS-style family list reproduces the same behavior
// explicitly, the same fix a browser would apply on its own.
const FONTS: Fonts = {
  display: `"${DISPLAY_FAMILY}", "${BODY_FAMILY}"`,
  body: `"${BODY_FAMILY}"`,
  mono: `"${BODY_FAMILY}"`,
};

/** Loads a gym's uploaded logo for the server renderer. Resolves to null
 * (never rejects/throws) on any failure — missing file, network error, an
 * unsupported format — so a broken logo URL degrades to the initials
 * monogram exactly like the browser renderer does. */
async function loadGymLogo(url: string | null): Promise<Image | null> {
  if (!url) return null;
  try {
    const response = await fetch(url);
    if (!response.ok) return null;
    const buffer = Buffer.from(await response.arrayBuffer());
    return await loadCanvasImage(buffer);
  } catch {
    return null;
  }
}

/** Server scale and encoding for the WhatsApp header image. Not the shared
 * 4x `SCALE`: that produced a ~2000x3500 canvas whose PNG encode cost
 * ~0.9-1.2s of Active CPU per receipt (measured 2026-10-21). WhatsApp
 * shows the image at phone width and re-compresses uploads to JPEG anyway,
 * so 2x JPEG (~992px wide, q90) looks the same to the member at ~125ms. */
const SERVER_SCALE = 2;
const JPEG_QUALITY = 90;

export type ServerReceiptImage = { buffer: Buffer; mimeType: "image/jpeg" };

/** Renders the receipt to a JPEG entirely in Node. Throws only on a
 * genuine rendering failure (never on a missing logo, which degrades
 * gracefully instead) — callers (the WhatsApp send path) already treat any
 * failure here as "couldn't attach the image", not a reason to fail the
 * whole receipt. */
export async function renderReceiptImageServer(data: ReceiptData): Promise<ServerReceiptImage> {
  ensureFontsRegistered();

  const logo = await loadGymLogo(data.gym.logoUrl);

  const measureCanvas = createCanvas(WIDTH, 100);
  const measureCtx = measureCanvas.getContext("2d") as unknown as CanvasLike;
  const measured = renderLayout(measureCtx, data, FONTS, "measure", logo, null);
  const height = Math.ceil(measured.height);

  const canvas = createCanvas(WIDTH * SERVER_SCALE, height * SERVER_SCALE);
  const ctx = canvas.getContext("2d") as unknown as CanvasLike;
  (ctx as unknown as { scale(x: number, y: number): void }).scale(SERVER_SCALE, SERVER_SCALE);

  ctx.fillStyle = COLOR.page;
  ctx.fillRect(0, 0, WIDTH, height);

  renderLayout(ctx, data, FONTS, "draw", logo, measured.cardBottom);

  return { buffer: canvas.toBuffer("image/jpeg", JPEG_QUALITY), mimeType: "image/jpeg" };
}
