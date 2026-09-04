import type { ReceiptData, ReceiptStatus } from "@/features/payments/receipt-data";

/**
 * Renders the receipt in ReceiptData as a downloadable/shareable PNG using
 * nothing but the browser's own Canvas 2D API — deliberately no new
 * dependency (no headless browser, PDF lib, or DOM-to-image package). This
 * is client-only: it touches `document`/`HTMLCanvasElement`, so it must
 * only ever be called from a "use client" component, never at build/SSR
 * time.
 *
 * Layout mirrors `ReceiptPreview` (the same design imported from the Claude
 * Design project "Payment receipt redesign") 1:1, at the design's own
 * 460px card width so every padding/size below is the literal value from
 * the source rather than a translated one. Both renderers walk the same
 * `payment.detailRows` from receipt-data.ts, which is what keeps them from
 * drifting apart — the previous pair each built its own field list and they
 * diverged.
 */

/** The design's palette (`_ds` terracotta), which is this app's own "Clay &
 * Rust" set — kept as literals because a canvas can't read Tailwind
 * classes, and resolving eleven CSS variables at draw time to hardcode the
 * same values would only add a failure mode. */
const COLOR = {
  page: "#14100e",
  paper: "#f7f2ea",
  ink: "#1b1512",
  ink2: "#302620",
  muted: "#6f6259",
  placeholder: "#a9a69b",
  line: "#e4dacb",
  primary: "#bf3b15",
  secondary: "#f2c14e",
  onInk: "#b3a99d",
  onPrimary: "#f7d6c6",
  onSecondary: "#6b3b10",
  branding: "#6a615a",
} as const;

const CARD_W = 460;
const PAGE_PAD_X = 18;
const PAGE_PAD_TOP = 20;
const PAGE_PAD_BOTTOM = 24;
const WIDTH = CARD_W + PAGE_PAD_X * 2;
const CARD_X = PAGE_PAD_X;
/** Card horizontal padding, from the design's `padding: … 28px`. */
const PAD = 28;
const CONTENT_W = CARD_W - PAD * 2;
const COL_GAP = 18;
const COL_W = (CONTENT_W - COL_GAP) / 2;
const CARD_RADIUS = 6;
const TEAR_H = 12;

/** Backing-store multiplier, fixed rather than `window.devicePixelRatio` so
 * the exported file is consistently high-resolution regardless of the
 * device that generated it (WhatsApp recompresses images, so starting soft
 * looks worse there than anywhere else this could be viewed). */
const SCALE = 4;

const FALLBACK_BODY = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
const FALLBACK_DISPLAY = '"Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif';
const FALLBACK_MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

type Fonts = { display: string; body: string; mono: string };
type Align = "left" | "center" | "right";
type Mode = "measure" | "draw";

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

function roundRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  radii: number | [number, number, number, number],
) {
  const [tl, tr, br, bl] = typeof radii === "number" ? [radii, radii, radii, radii] : radii;
  ctx.beginPath();
  ctx.moveTo(x + tl, y);
  ctx.lineTo(x + w - tr, y);
  ctx.arcTo(x + w, y, x + w, y + tr, tr);
  ctx.lineTo(x + w, y + h - br);
  ctx.arcTo(x + w, y + h, x + w - br, y + h, br);
  ctx.lineTo(x + bl, y + h);
  ctx.arcTo(x, y + h, x, y + h - bl, bl);
  ctx.lineTo(x, y + tl);
  ctx.arcTo(x, y, x + tl, y, tl);
  ctx.closePath();
}

/** Greedy word-wrap using the context's currently-set font. Falls back to a
 * hard character split for a single "word" wider than maxWidth (a very long
 * unbroken name or address) so it can never overflow the card. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [""];

  const lines: string[] = [];
  let current = "";

  for (const word of words) {
    const candidate = current ? `${current} ${word}` : word;
    if (ctx.measureText(candidate).width <= maxWidth || !current) {
      current = candidate;
    } else {
      lines.push(current);
      current = word;
    }
    while (ctx.measureText(current).width > maxWidth && current.length > 1) {
      let cut = current.length - 1;
      while (cut > 1 && ctx.measureText(current.slice(0, cut)).width > maxWidth) cut--;
      lines.push(current.slice(0, cut));
      current = current.slice(cut);
    }
  }
  if (current) lines.push(current);
  return lines;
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

/** "object-fit: contain" — scaled down (never up) to fit the box, since a
 * gym's uploaded logo can be any aspect ratio and shouldn't be distorted. */
function drawContainedImage(
  ctx: CanvasRenderingContext2D,
  img: HTMLImageElement,
  x: number,
  y: number,
  size: number,
  inset: number,
) {
  const box = size - inset * 2;
  const scale = Math.min(1, box / img.width, box / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, x + size / 2 - w / 2, y + size / 2 - h / 2, w, h);
}

function totalLabelFor(status: ReceiptStatus): string {
  if (status === "succeeded") return "Total paid";
  if (status === "pending_confirmation") return "Amount due";
  if (status === "refunded") return "Total refunded";
  return "Total";
}

type Layout = { height: number; cardBottom: number };

/**
 * Runs the identical sequence of layout calls twice — once to measure, once
 * to draw at the measured height — so the exported canvas is exactly as
 * tall as its content, never clipped or padded with dead space. Only `mode`
 * differs; measurement works in both passes, so any box whose height
 * depends on wrapped text can size itself inline. `cardBottom` is the value
 * the measure pass returned, needed up front in the draw pass to paint the
 * card's background before any content goes on top of it.
 */
function renderLayout(
  ctx: CanvasRenderingContext2D,
  data: ReceiptData,
  fonts: Fonts,
  mode: Mode,
  logo: HTMLImageElement | null,
  knownCardBottom: number | null,
): Layout {
  const draw = mode === "draw";
  const { gym, member, payment } = data;
  const left = CARD_X + PAD;
  const right = CARD_X + CARD_W - PAD;
  let y = PAGE_PAD_TOP;

  function setFont(size: number, weight: number, family: string) {
    ctx.font = `${weight} ${size}px ${family}`;
  }

  /** Width of `text` once `tracking` px of letter-spacing is applied. */
  function trackedWidth(text: string, tracking: number): number {
    const chars = [...text];
    let total = 0;
    for (const ch of chars) total += ctx.measureText(ch).width;
    return total + tracking * Math.max(0, chars.length - 1);
  }

  /**
   * Draws letter-spaced text one glyph at a time.
   *
   * The previous version faked tracking by joining characters with literal
   * spaces, then passed the result through `wrapText` — which splits on
   * `/\s+/` and rejoins with a single space, collapsing the tracking and
   * deleting the gaps between words outright. That is what printed
   * "PAYMENTRECEIPT" and "MEMBERDETAILS" on every receipt. Real spacing
   * can't be re-collapsed by anything downstream.
   */
  function drawTracked(text: string, x: number, baseline: number, tracking: number, align: Align): number {
    const width = trackedWidth(text, tracking);
    if (draw) {
      const startX = align === "center" ? x - width / 2 : align === "right" ? x - width : x;
      const previous = ctx.textAlign;
      ctx.textAlign = "left";
      let cursor = startX;
      for (const ch of [...text]) {
        ctx.fillText(ch, cursor, baseline);
        cursor += ctx.measureText(ch).width + tracking;
      }
      ctx.textAlign = previous;
    }
    return width;
  }

  /** An uppercase micro-label (the design's eyebrows and pill text). */
  function eyebrow(
    text: string,
    x: number,
    size: number,
    em: number,
    color: string,
    weight = 400,
    align: Align = "left",
  ): number {
    setFont(size, weight, fonts.body);
    if (draw) ctx.fillStyle = color;
    drawTracked(text.toUpperCase(), x, y + size, size * em, align);
    return size * 1.25;
  }

  /** A run of body text, wrapped to `maxWidth`. Returns its height; does not
   * advance `y` (callers place blocks explicitly, as the design's grid
   * does). */
  function textBlock(
    text: string,
    opts: {
      x: number;
      top: number;
      size: number;
      weight?: number;
      family?: string;
      color?: string;
      maxWidth?: number;
      lineHeight?: number;
      align?: Align;
    },
  ): number {
    const size = opts.size;
    const weight = opts.weight ?? 400;
    const family = opts.family ?? fonts.body;
    const maxWidth = opts.maxWidth ?? CONTENT_W;
    const lineHeight = opts.lineHeight ?? size * 1.4;
    const align = opts.align ?? "left";
    setFont(size, weight, family);
    const lines = wrapText(ctx, text, maxWidth);
    if (draw) {
      ctx.fillStyle = opts.color ?? COLOR.ink;
      ctx.textAlign = align;
      ctx.textBaseline = "alphabetic";
      lines.forEach((line, i) => ctx.fillText(line, opts.x, opts.top + size + i * lineHeight));
      ctx.textAlign = "left";
    }
    return (lines.length - 1) * lineHeight + size * 1.25;
  }

  /** A stacked "LABEL / value" grid cell (meta and member sections). */
  function field(label: string, value: string, x: number, top: number, mono: boolean): number {
    setFont(10, 400, fonts.body);
    if (draw) ctx.fillStyle = COLOR.placeholder;
    const savedY = y;
    y = top;
    eyebrow(label, x, 10, 0.1, COLOR.placeholder);
    y = savedY;
    const valueTop = top + 10 * 1.25 + 4;
    const valueH = textBlock(value, {
      x,
      top: valueTop,
      size: mono ? 14 : 15,
      weight: mono ? 400 : 500,
      family: mono ? fonts.mono : fonts.body,
      color: COLOR.ink,
      maxWidth: COL_W,
    });
    return valueTop - top + valueH;
  }

  /** One label-left / value-right detail row, wrapping the value onto its
   * own line below the label when both can't share one. */
  function detailRow(label: string, value: string, size: number, labelColor: string, valueColor: string): number {
    setFont(size, 400, fonts.body);
    const labelW = ctx.measureText(label).width;
    const valueW = ctx.measureText(value).width;
    const oneLine = labelW + valueW + 16 <= CONTENT_W;

    if (draw) {
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = labelColor;
      ctx.textAlign = "left";
      ctx.fillText(label, left, y + size);
    }
    if (oneLine) {
      if (draw) {
        ctx.fillStyle = valueColor;
        ctx.textAlign = "right";
        ctx.fillText(value, right, y + size);
        ctx.textAlign = "left";
      }
      return size * 1.25;
    }
    const wrapped = textBlock(value, {
      x: left,
      top: y + size * 1.25 + 3,
      size,
      color: valueColor,
      maxWidth: CONTENT_W,
    });
    return size * 1.25 + 3 + wrapped;
  }

  // ── Card background ──────────────────────────────────────────────────
  if (draw && knownCardBottom !== null) {
    ctx.save();
    roundRectPath(ctx, CARD_X, PAGE_PAD_TOP, CARD_W, knownCardBottom - PAGE_PAD_TOP, [
      CARD_RADIUS,
      CARD_RADIUS,
      0,
      0,
    ]);
    ctx.clip();
    ctx.fillStyle = COLOR.paper;
    ctx.fillRect(CARD_X, PAGE_PAD_TOP, CARD_W, knownCardBottom - PAGE_PAD_TOP);
  }

  // ── Issuer band (dark) ───────────────────────────────────────────────
  const bandTop = y;
  const logoSize = 52;
  const logoGap = 16;

  let rightColW = 0;
  if (payment.invoiceNumber) {
    setFont(9.5, 400, fonts.body);
    const labelW = trackedWidth("RECEIPT", 9.5 * 0.18);
    setFont(12, 400, fonts.mono);
    const numberW = ctx.measureText(payment.invoiceNumber).width;
    rightColW = Math.max(labelW, numberW);
  }

  const midX = left + logoSize + logoGap;
  const midW = CONTENT_W - logoSize - logoGap - (rightColW > 0 ? rightColW + logoGap : 0);

  setFont(21, 400, fonts.display);
  const nameLines = wrapText(ctx, gym.name, midW);
  let midH = (nameLines.length - 1) * (21 * 1.15) + 21 * 1.2;
  let addressLines: string[] = [];
  if (gym.addressLabel) {
    setFont(11.5, 400, fonts.body);
    addressLines = wrapText(ctx, gym.addressLabel, midW);
    midH += 6 + (addressLines.length - 1) * (11.5 * 1.5) + 11.5 * 1.3;
  }
  const rightH = rightColW > 0 ? 9.5 * 1.25 + 5 + 12 * 1.25 : 0;
  const bandH = 26 + Math.max(logoSize, midH, rightH) + 24;

  if (draw) {
    ctx.fillStyle = COLOR.ink;
    ctx.fillRect(CARD_X, bandTop, CARD_W, bandH);
  }
  y = bandTop + 26;

  // Logo badge
  if (draw) {
    ctx.fillStyle = COLOR.paper;
    roundRectPath(ctx, left, y, logoSize, logoSize, 4);
    ctx.fill();
    if (logo) {
      ctx.save();
      roundRectPath(ctx, left, y, logoSize, logoSize, 4);
      ctx.clip();
      drawContainedImage(ctx, logo, left, y, logoSize, 5);
      ctx.restore();
    } else {
      setFont(19, 400, fonts.display);
      ctx.fillStyle = COLOR.ink;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(gym.initials, left + logoSize / 2, y + logoSize / 2 + 1);
      ctx.textAlign = "left";
      ctx.textBaseline = "alphabetic";
    }
  }

  // Gym name + address
  let midY = y;
  midY += textBlock(gym.name, {
    x: midX,
    top: midY,
    size: 21,
    family: fonts.display,
    color: COLOR.paper,
    maxWidth: midW,
    lineHeight: 21 * 1.15,
  });
  if (gym.addressLabel) {
    midY += 6;
    textBlock(gym.addressLabel, {
      x: midX,
      top: midY,
      size: 11.5,
      color: COLOR.onInk,
      maxWidth: midW,
      lineHeight: 11.5 * 1.5,
    });
  }

  // Receipt number, top-right
  if (payment.invoiceNumber) {
    const savedY = y;
    eyebrow("Receipt", right, 9.5, 0.18, COLOR.onInk, 400, "right");
    y = savedY + 9.5 * 1.25 + 5;
    textBlock(payment.invoiceNumber, {
      x: right,
      top: y,
      size: 12,
      family: fonts.mono,
      color: COLOR.secondary,
      align: "right",
      maxWidth: CONTENT_W,
    });
    y = savedY;
  }

  y = bandTop + bandH;

  // ── Meta grid ────────────────────────────────────────────────────────
  y += 22;
  let metaH = 0;
  if (payment.invoiceNumber) {
    metaH = Math.max(
      field("Receipt no", payment.invoiceNumber, left, y, true),
      field("Date issued", payment.dateLabel, left + COL_W + COL_GAP, y, true),
    );
  } else {
    metaH = field("Date issued", payment.dateLabel, left, y, true);
  }
  y += metaH;

  function divider() {
    y += 22;
    if (draw) {
      ctx.fillStyle = COLOR.line;
      ctx.fillRect(left, y, CONTENT_W, 1);
    }
    y += 1 + 22;
  }

  divider();

  // ── Member details ───────────────────────────────────────────────────
  y += eyebrow("Member details", left, 9.5, 0.16, COLOR.muted);
  y += 12;
  const memberH = Math.max(
    field("Name", member.name || "Walk-in member", left, y, false),
    member.phoneDisplay ? field("Mobile", member.phoneDisplay, left + COL_W + COL_GAP, y, true) : 0,
  );
  y += memberH;

  divider();

  // ── Payment details ──────────────────────────────────────────────────
  y += eyebrow("Payment details", left, 9.5, 0.16, COLOR.muted);
  y += 14;

  setFont(14, 400, fonts.body);
  if (draw) {
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = COLOR.ink2;
    ctx.textAlign = "left";
    ctx.fillText(payment.lineItemLabel, left, y + 14);
    setFont(14, 400, fonts.mono);
    ctx.fillStyle = COLOR.ink;
    ctx.textAlign = "right";
    ctx.fillText(payment.amountLabel, right, y + 14);
    ctx.textAlign = "left";
  }
  y += 14 * 1.25;

  y += 10;
  if (draw) {
    ctx.fillStyle = COLOR.line;
    ctx.globalAlpha = 0.7;
    ctx.fillRect(left, y, CONTENT_W, 1);
    ctx.globalAlpha = 1;
  }
  y += 1;

  for (const row of payment.detailRows) {
    y += 10;
    y += detailRow(row.label, row.value, 13, COLOR.muted, COLOR.ink2);
  }

  // ── Total block (dark) ───────────────────────────────────────────────
  y += 24;
  const blockTop = y;
  const blockH = 84;
  if (draw) {
    ctx.fillStyle = COLOR.ink;
    roundRectPath(ctx, left, blockTop, CONTENT_W, blockH, 4);
    ctx.fill();
  }

  const innerTop = blockTop + 20;
  const savedY = y;
  y = innerTop;
  eyebrow(totalLabelFor(payment.status), left + 22, 9.5, 0.18, COLOR.onInk);
  y = savedY;

  const isPaid = payment.status === "succeeded";
  const isPending = payment.status === "pending_confirmation";
  const pillTop = innerTop + 12 + 10;
  const pillH = 22;
  const pillBottom = pillTop + pillH;
  const pillLabel = (isPaid ? "Paid" : payment.statusLabel).toUpperCase();
  const checkSize = 12;
  const checkGap = 7;

  setFont(10.5, 700, fonts.body);
  const pillTextW = trackedWidth(pillLabel, 10.5 * 0.12);
  const pillW = (isPaid ? 9 + checkSize + checkGap : 11) + pillTextW + 11;
  const pillX = left + 22;

  if (draw) {
    if (isPaid || isPending) {
      ctx.fillStyle = isPaid ? COLOR.secondary : COLOR.primary;
      roundRectPath(ctx, pillX, pillTop, pillW, pillH, pillH / 2);
      ctx.fill();
    } else {
      ctx.strokeStyle = COLOR.onInk;
      ctx.lineWidth = 1;
      roundRectPath(ctx, pillX, pillTop + 0.5, pillW, pillH - 1, (pillH - 1) / 2);
      ctx.stroke();
    }
  }

  const pillFg = isPaid ? COLOR.onSecondary : isPending ? COLOR.onPrimary : COLOR.onInk;
  if (draw && isPaid) {
    // Stroked rather than a "✓" character: U+2713 resolves to whatever the
    // platform has and renders as a colour emoji on some systems, which
    // would drop a green tick into the gold pill.
    const cx = pillX + 9;
    const cy = pillTop + pillH / 2;
    ctx.strokeStyle = pillFg;
    ctx.lineWidth = 2.2;
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    ctx.beginPath();
    ctx.moveTo(cx + 2.4, cy + 0.3);
    ctx.lineTo(cx + 4.8, cy + 2.7);
    ctx.lineTo(cx + 9.6, cy - 2.3);
    ctx.stroke();
  }
  setFont(10.5, 700, fonts.body);
  if (draw) ctx.fillStyle = pillFg;
  drawTracked(
    pillLabel,
    pillX + (isPaid ? 9 + checkSize + checkGap : 11),
    pillTop + pillH / 2 + 10.5 * 0.36,
    10.5 * 0.12,
    "left",
  );

  if (draw) {
    setFont(32, 400, fonts.display);
    ctx.fillStyle = COLOR.paper;
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(payment.amountLabel, right - 22, pillBottom);
    ctx.textAlign = "left";
  }

  y = blockTop + blockH;

  // ── Footer ───────────────────────────────────────────────────────────
  y += 26;
  const centerX = CARD_X + CARD_W / 2;
  y += textBlock("Thank you for choosing us", {
    x: centerX,
    top: y,
    size: 13,
    color: COLOR.ink2,
    align: "center",
  });
  y += 3;
  y += textBlock(gym.name, {
    x: centerX,
    top: y,
    size: 13,
    weight: 500,
    color: COLOR.ink,
    align: "center",
  });
  const contact = [gym.contactPhone, gym.contactEmail].filter(Boolean).join(" · ");
  if (contact) {
    y += 6;
    y += textBlock(contact, {
      x: centerX,
      top: y,
      size: 12,
      family: fonts.mono,
      color: COLOR.muted,
      align: "center",
    });
  }
  y += 30;

  const cardBottom = y;
  if (draw && knownCardBottom !== null) ctx.restore();

  // ── Perforated tear edge ─────────────────────────────────────────────
  if (draw) {
    ctx.save();
    ctx.beginPath();
    ctx.rect(CARD_X, cardBottom, CARD_W, TEAR_H);
    ctx.clip();
    ctx.fillStyle = COLOR.paper;
    ctx.fillRect(CARD_X, cardBottom, CARD_W, TEAR_H);
    ctx.fillStyle = COLOR.page;
    for (let cx = CARD_X + 8; cx < CARD_X + CARD_W + 8; cx += 16) {
      ctx.beginPath();
      ctx.arc(cx, cardBottom, 7, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }
  y = cardBottom + TEAR_H;

  // ── Branding ─────────────────────────────────────────────────────────
  y += 18;
  y += eyebrow("Generated by MyFitDesk", centerX, 10.5, 0.16, COLOR.branding, 400, "center");
  y += PAGE_PAD_BOTTOM;

  return { height: y, cardBottom };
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
    data.gym.logoUrl ? loadImage(data.gym.logoUrl) : Promise.resolve(null),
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
  const refPart = slugify(data.payment.invoiceNumber ?? data.payment.dateShortLabel);
  return { blob, width: canvas.width, height: canvas.height, filename: `receipt-${namePart}-${refPart}.png` };
}
