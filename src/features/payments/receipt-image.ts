import type { ReceiptData } from "@/features/payments/receipt-data";
import {
  WIDTH,
  SCALE,
  FALLBACK_BODY,
  FALLBACK_DISPLAY,
  FALLBACK_MONO,
  COLOR,
  renderLayout,
  type Fonts,
} from "@/features/payments/receipt-image-core";

/**
 * Renders the receipt in ReceiptData as a downloadable/shareable PNG using
 * nothing but the browser's own Canvas 2D API — deliberately no new
 * dependency (no headless browser, PDF lib, or DOM-to-image package). This
 * is client-only: it touches `document`/`HTMLCanvasElement`, so it must
 * only ever be called from a "use client" component, never at build/SSR
 * time.
 *
 * The actual layout (`renderLayout`, in `receipt-image-core.ts`) is shared
 * with the server-side renderer (`receipt-image-server.ts`) used to build
 * the image attached to the automatic WhatsApp payment receipt — this file
 * only supplies the browser-specific font/image loading around it.
 */

/**
 * Resolves this app's real webfaces (Archivo Black / Space Grotesk, the
 * same two the design uses) for canvas drawing.
 *
 * next/font generates an unpredictable family name per build, so it can't
 * be hardcoded — but it publishes that name in the `--font-archivo-black`
 * / `--font-space-grotesk` custom properties, and custom properties are
 * var()-substituted at computed-value time, so `--font-display` /
 * `--font-body` (globals.css aliases them) read back as the real family
 * string. Each is validated by assignment before use: an unparseable
 * `ctx.font` is silently ignored by the spec, keeping whatever was set
 * before, which is exactly the "blurry wrong font, no error" failure the
 * previous system-font-only version was written to avoid. Here we detect
 * it instead and fall back deliberately.
 */
async function resolveFonts(probe: CanvasRenderingContext2D): Promise<Fonts> {
  const fallback: Fonts = { display: FALLBACK_DISPLAY, body: FALLBACK_BODY, mono: FALLBACK_MONO };
  if (typeof document === "undefined") return fallback;

  const styles = getComputedStyle(document.documentElement);
  // Custom-property values keep their source newlines; a font shorthand
  // containing one doesn't parse.
  const read = (name: string) => styles.getPropertyValue(name).replace(/\s+/g, " ").trim();

  const withFallback = (value: string, tail: string) => (value ? `${value}, ${tail}` : tail);
  const candidate: Fonts = {
    display: withFallback(read("--font-display") || read("--font-archivo-black"), FALLBACK_DISPLAY),
    body: withFallback(read("--font-body") || read("--font-space-grotesk"), FALLBACK_BODY),
    mono: read("--font-mono") || FALLBACK_MONO,
  };

  const usable = (family: string) => {
    const sentinel = "10px serif";
    probe.font = sentinel;
    probe.font = `400 10px ${family}`;
    return probe.font !== sentinel;
  };

  const fonts: Fonts = {
    display: usable(candidate.display) ? candidate.display : FALLBACK_DISPLAY,
    body: usable(candidate.body) ? candidate.body : FALLBACK_BODY,
    mono: usable(candidate.mono) ? candidate.mono : FALLBACK_MONO,
  };

  // A face that hasn't finished loading measures and draws as its fallback
  // with no warning, so wait for the specific weights this layout uses.
  if (document.fonts) {
    try {
      await Promise.all([
        document.fonts.load(`400 32px ${fonts.display}`),
        document.fonts.load(`400 14px ${fonts.body}`),
        document.fonts.load(`500 15px ${fonts.body}`),
        document.fonts.load(`600 16px ${fonts.body}`),
        document.fonts.load(`700 11px ${fonts.body}`),
      ]);
      await document.fonts.ready;
    } catch {
      // Font loading is an optimisation, never a hard requirement — a
      // fallback face still produces a correct, readable receipt.
    }
  }

  return fonts;
}

/** Loads a gym's uploaded logo. Resolves to null (never rejects) on any
 * failure — missing file, network error, or a cross-origin load canvas
 * won't let us read back — so a broken logo URL degrades to the initials
 * monogram instead of failing the whole receipt. `crossOrigin` is required
 * for `canvas.toBlob()` to read the pixels back afterward; Supabase
 * Storage's public buckets (gym-logos included, migration 0018) serve
 * permissive CORS headers, which is what makes this work in practice. */
function loadImage(url: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = "anonymous";
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = url;
  });
}

export type RenderedReceipt = { blob: Blob; width: number; height: number; filename: string };

function slugify(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "")
    .slice(0, 40);
}

/** Renders the receipt to a high-resolution PNG blob, entirely client-side.
 * Throws on failure (canvas unsupported, toBlob rejection) — callers should
 * catch and show a clean message, never expose the raw error. */
export async function renderReceiptPng(data: ReceiptData): Promise<RenderedReceipt> {
  if (typeof document === "undefined") {
    throw new Error("Receipt image generation is only available in the browser.");
  }

  const measureCanvas = document.createElement("canvas");
  const measureCtx = measureCanvas.getContext("2d");
  if (!measureCtx) throw new Error("Canvas 2D context is unavailable.");

  const [logo, fonts] = await Promise.all([
    data.gym.logoUrl
      ? loadImage(data.gym.logoUrl).then((img) => img ?? loadImage("/api/gym-logo"))
      : Promise.resolve(null),
    resolveFonts(measureCtx),
  ]);

  const measured = renderLayout(measureCtx, data, fonts, "measure", logo, null);
  const height = Math.ceil(measured.height);

  const canvas = document.createElement("canvas");
  canvas.width = WIDTH * SCALE;
  canvas.height = height * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("Canvas 2D context is unavailable.");
  ctx.scale(SCALE, SCALE);

  ctx.fillStyle = COLOR.page;
  ctx.fillRect(0, 0, WIDTH, height);

  renderLayout(ctx, data, fonts, "draw", logo, measured.cardBottom);

  const blob: Blob | null = await new Promise((resolve) => canvas.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("Couldn't export the receipt image.");

  const namePart = slugify(data.member.name || "member");
  const refPart = slugify(data.payment.invoiceNumber ?? data.payment.dateLabel);
  return { blob, width: canvas.width, height: canvas.height, filename: `receipt-${namePart}-${refPart}.png` };
}
