import type { ReceiptData, ReceiptStatus } from "@/features/payments/receipt-data";

/**
 * The receipt card's layout, shared verbatim by both render targets: the
 * browser's own Canvas 2D API (`receipt-image.ts`, used by the in-app
 * "Share receipt"/download flow) and the server-side renderer
 * (`receipt-image-server.ts`, `@napi-rs/canvas`, used to build the image
 * MyFitDesk attaches to the automatic WhatsApp payment receipt — see
 * `src/features/whatsapp/payment-receipt-image.ts`).
 *
 * Extracted here so there is exactly one drawing routine — the two
 * renderers previously would have needed to stay in lockstep by hand, which
 * is exactly the kind of drift this project's own history (the receipt/
 * email pair drifting apart, the ReceiptSheet/ReceiptPreview field-list
 * drifting apart) keeps warning against. `renderLayout` only touches the
 * small structural subset of the Canvas 2D API listed in `CanvasLike`
 * below — both `CanvasRenderingContext2D` (DOM lib) and `@napi-rs/canvas`'s
 * `SKRSContext2D` satisfy it structurally, so no `as any` cast is needed at
 * either call site.
 */

/** The design's palette (`_ds` terracotta), which is this app's own "Clay &
 * Rust" set — kept as literals because a canvas can't read Tailwind
 * classes, and resolving eleven CSS variables at draw time to hardcode the
 * same values would only add a failure mode. */
export const COLOR = {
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
  /** The gym tagline on the dark band: brighter than the address (onInk),
   * quieter than the name (paper). */
  taglineOnInk: "#e4dacb",
  onPrimary: "#f7d6c6",
  onSecondary: "#6b3b10",
  branding: "#6a615a",
} as const;

export const CARD_W = 460;
export const PAGE_PAD_X = 18;
export const PAGE_PAD_TOP = 20;
export const PAGE_PAD_BOTTOM = 24;
export const WIDTH = CARD_W + PAGE_PAD_X * 2;
export const CARD_X = PAGE_PAD_X;
/** Card horizontal padding, from the design's `padding: … 28px`. */
export const PAD = 28;
export const CONTENT_W = CARD_W - PAD * 2;
export const COL_GAP = 18;
export const COL_W = (CONTENT_W - COL_GAP) / 2;
export const CARD_RADIUS = 6;
export const TEAR_H = 12;

/** Backing-store multiplier, fixed rather than a device pixel ratio so the
 * exported file is consistently high-resolution regardless of the
 * device/environment that generated it (WhatsApp recompresses images, so
 * starting soft looks worse there than anywhere else this could be viewed). */
export const SCALE = 4;

export const FALLBACK_BODY = '-apple-system, "Segoe UI", Roboto, Helvetica, Arial, sans-serif';
export const FALLBACK_DISPLAY = '"Arial Black", "Helvetica Neue", Helvetica, Arial, sans-serif';
export const FALLBACK_MONO =
  'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", "Courier New", monospace';

export type Fonts = { display: string; body: string; mono: string };
export type Align = "left" | "center" | "right";
export type Mode = "measure" | "draw";

/** The minimal image surface `renderLayout` needs — a gym's uploaded logo.
 * `HTMLImageElement` and `@napi-rs/canvas`'s `Image` both satisfy this. */
export type ImageLike = { width: number; height: number };

/** The minimal 2D context surface `renderLayout` needs. Both
 * `CanvasRenderingContext2D` and `@napi-rs/canvas`'s `SKRSContext2D`
 * satisfy this structurally. `drawImage` is typed loosely (the two
 * environments' overload sets don't line up exactly) since every call site
 * here only ever uses the 5-argument form. */
export type CanvasLike = {
  font: string;
  textAlign: string;
  textBaseline: string;
  // Typed loosely (not `string`) on purpose: both the DOM's
  // `CanvasRenderingContext2D` and `@napi-rs/canvas`'s context type these
  // as `string | CanvasGradient | CanvasPattern` (or their own equivalent),
  // and every assignment here is a plain hex string — the looseness is
  // just what makes both real context types satisfy this structurally.
  fillStyle: string | unknown;
  strokeStyle: string | unknown;
  lineWidth: number;
  lineCap: string;
  lineJoin: string;
  globalAlpha: number;
  measureText(text: string): { width: number };
  fillText(text: string, x: number, y: number): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  beginPath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  arcTo(x1: number, y1: number, x2: number, y2: number, radius: number): void;
  arc(x: number, y: number, radius: number, startAngle: number, endAngle: number): void;
  closePath(): void;
  fill(): void;
  stroke(): void;
  clip(): void;
  save(): void;
  restore(): void;
  // `image` is deliberately untyped (not `ImageLike`): the DOM's own
  // `drawImage` overload set takes `CanvasImageSource` (a large union of
  // DOM-specific element/bitmap types), and `@napi-rs/canvas`'s takes its
  // own `Image`/`Canvas` types — neither is assignable to a plain
  // `{width,height}` shape, which is all `renderLayout` itself needs. This
  // is the one method on this interface both real contexts satisfy only
  // loosely.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  drawImage(image: any, dx: number, dy: number, dw: number, dh: number): void;
};

export function roundRectPath(
  ctx: CanvasLike,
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
export function wrapText(ctx: CanvasLike, text: string, maxWidth: number): string[] {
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

/** "object-fit: cover" in the caller's clipped square, matching OrgBadge. */
export function drawSquareLogo(
  ctx: CanvasLike,
  img: ImageLike,
  x: number,
  y: number,
  size: number,
) {
  if(img.width<=0 || img.height<=0)return;
  const scale = Math.max(size / img.width, size / img.height);
  const w = img.width * scale;
  const h = img.height * scale;
  ctx.drawImage(img, x + size / 2 - w / 2, y + size / 2 - h / 2, w, h);
}

export function totalLabelFor(status: ReceiptStatus): string {
  if (status === "succeeded") return "Total paid";
  if (status === "pending_confirmation") return "Amount due";
  if (status === "refunded") return "Total refunded";
  if (status === "voided") return "Voided amount";
  return "Total";
}

export type Layout = { height: number; cardBottom: number };

/** Inner horizontal padding of the dark total block. */
const TOTAL_PAD_X = 22;
/** Gap kept between the status pill and the total amount. */
const TOTAL_GAP = 16;

/**
 * Font size for the total amount, shrinking from 32px so a large figure
 * (₹10,00,000.00) still fits beside the status pill instead of running over
 * it. Deliberately an estimate from character counts rather than a canvas
 * measurement: the in-app preview (ReceiptPreview) calls this same function,
 * so the preview and the exported image always pick the identical size. The
 * per-character factors are slightly generous for Archivo Black / the pill's
 * tracked bold text, so the estimate errs towards smaller, never overlapping.
 */
export function totalAmountFontSize(amountLabel: string, pillLabel: string, isPaid: boolean): number {
  const pillChars = [...pillLabel].length;
  const pillW = (isPaid ? 9 + 12 + 7 : 11) + pillChars * 11.5 * 0.82 + 11;
  const available = CONTENT_W - TOTAL_PAD_X * 2 - pillW - TOTAL_GAP;
  const amountChars = Math.max(1, [...amountLabel].length);
  const fitted = available / (amountChars * 0.68);
  return Math.max(16, Math.min(32, Math.floor(fitted)));
}

/**
 * Runs the identical sequence of layout calls twice — once to measure, once
 * to draw at the measured height — so the exported canvas is exactly as
 * tall as its content, never clipped or padded with dead space. Only `mode`
 * differs; measurement works in both passes, so any box whose height
 * depends on wrapped text can size itself inline. `cardBottom` is the value
 * the measure pass returned, needed up front in the draw pass to paint the
 * card's background before any content goes on top of it.
 */
export function renderLayout(
  ctx: CanvasLike,
  data: ReceiptData,
  fonts: Fonts,
  mode: Mode,
  logo: ImageLike | null,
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
    const savedY = y;
    y = top;
    eyebrow(label, x, 11.5, 0.1, COLOR.muted, 700);
    y = savedY;
    const valueTop = top + 11.5 * 1.25 + 5;
    const valueH = textBlock(value, {
      x,
      top: valueTop,
      size: mono ? 16.5 : 17,
      weight: mono ? 500 : 600,
      family: mono ? fonts.mono : fonts.body,
      color: COLOR.ink,
      maxWidth: COL_W,
    });
    return valueTop - top + valueH;
  }

  /** One label-left / value-right detail row, wrapping the value onto its
   * own line below the label when both can't share one. The label is Medium
   * and the value SemiBold in ink, so what was paid reads before how. */
  const DETAIL_LABEL = { size: 15.5, weight: 500 };
  const DETAIL_VALUE = { size: 16, weight: 600 };
  function detailRow(label: string, value: string, labelColor: string, valueColor: string): number {
    const size = DETAIL_VALUE.size;
    setFont(DETAIL_LABEL.size, DETAIL_LABEL.weight, fonts.body);
    const labelW = ctx.measureText(label).width;
    setFont(DETAIL_VALUE.size, DETAIL_VALUE.weight, fonts.body);
    const valueW = ctx.measureText(value).width;
    const oneLine = labelW + valueW + 16 <= CONTENT_W;

    if (draw) {
      setFont(DETAIL_LABEL.size, DETAIL_LABEL.weight, fonts.body);
      ctx.textBaseline = "alphabetic";
      ctx.fillStyle = labelColor;
      ctx.textAlign = "left";
      ctx.fillText(label, left, y + size);
    }
    if (oneLine) {
      if (draw) {
        setFont(DETAIL_VALUE.size, DETAIL_VALUE.weight, fonts.body);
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
      weight: DETAIL_VALUE.weight,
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

  // The receipt number is shown once, in the "Receipt no" cell below the
  // band, so the gym name gets the band's full width.
  const midX = left + logoSize + logoGap;
  const midW = CONTENT_W - logoSize - logoGap;

  // Name (bold display), then the optional tagline (regular), then the
  // address (muted). Each block is measured with textBlock's own height rule
  // before anything is drawn, because the band's background has to be
  // painted first and must be exactly as tall as what goes on it.
  const NAME = { size: 21, lineHeight: 21 * 1.15, family: fonts.display, color: COLOR.paper };
  const TAGLINE = { size: 14, weight: 500, lineHeight: 14 * 1.4, family: fonts.body, color: COLOR.taglineOnInk, gap: 5 };
  const ADDRESS = { size: 12.5, weight: 500, lineHeight: 12.5 * 1.5, family: fonts.body, color: COLOR.onInk, gap: 6 };
  const blockHeight = (text: string, spec: { size: number; lineHeight: number; family: string; weight?: number }) => {
    setFont(spec.size, spec.weight ?? 400, spec.family);
    const lines = wrapText(ctx, text, midW);
    return (lines.length - 1) * spec.lineHeight + spec.size * 1.25;
  };
  let midH = blockHeight(gym.name, NAME);
  if (gym.tagline) midH += TAGLINE.gap + blockHeight(gym.tagline, TAGLINE);
  if (gym.addressLabel) midH += ADDRESS.gap + blockHeight(gym.addressLabel, ADDRESS);
  const bandH = 26 + Math.max(logoSize, midH) + 24;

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
      drawSquareLogo(ctx, logo, left, y, logoSize);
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

  // Gym name, tagline, address
  let midY = y;
  midY += textBlock(gym.name, { x: midX, top: midY, maxWidth: midW, ...NAME });
  if (gym.tagline) {
    midY += TAGLINE.gap;
    midY += textBlock(gym.tagline, { x: midX, top: midY, maxWidth: midW, ...TAGLINE });
  }
  if (gym.addressLabel) {
    midY += ADDRESS.gap;
    textBlock(gym.addressLabel, { x: midX, top: midY, maxWidth: midW, ...ADDRESS });
  }

  y = bandTop + bandH;

  // ── Meta grid ────────────────────────────────────────────────────────
  y += 22;
  let metaH = 0;
  if (payment.invoiceNumber) {
    metaH = Math.max(
      field("Receipt no", payment.invoiceNumber, left, y, true),
      field("Payment date", payment.dateLabel, left + COL_W + COL_GAP, y, true),
    );
  } else {
    metaH = field("Payment date", payment.dateLabel, left, y, true);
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
  y += eyebrow("Member details", left, 12, 0.16, COLOR.ink2, 700);
  y += 12;
  const memberH = Math.max(
    field("Name", member.name || "Walk-in member", left, y, false),
    member.phoneDisplay ? field("Mobile", member.phoneDisplay, left + COL_W + COL_GAP, y, true) : 0,
  );
  y += memberH;

  divider();

  // ── Payment details ──────────────────────────────────────────────────
  y += eyebrow("Payment details", left, 12, 0.16, COLOR.ink2, 700);
  y += 14;

  // The line item wraps within the space the amount leaves, so a long plan
  // name never runs into the price.
  setFont(16.5, 500, fonts.mono);
  const lineAmountW = ctx.measureText(payment.amountLabel).width;
  if (draw) {
    ctx.textBaseline = "alphabetic";
    ctx.fillStyle = COLOR.ink;
    ctx.textAlign = "right";
    // Same baseline as the 15.5px label beside it.
    ctx.fillText(payment.amountLabel, right, y + 15.5);
    ctx.textAlign = "left";
  }
  y += textBlock(payment.lineItemLabel, {
    x: left,
    top: y,
    size: 15.5,
    weight: 500,
    color: COLOR.ink2,
    maxWidth: CONTENT_W - lineAmountW - 16,
    lineHeight: 15.5 * 1.35,
  });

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
    y += detailRow(row.label, row.value, COLOR.muted, COLOR.ink);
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
  eyebrow(totalLabelFor(payment.status), left + 22, 11.5, 0.18, COLOR.onInk, 700);
  y = savedY;

  const isPaid = payment.status === "succeeded";
  const isPending = payment.status === "pending_confirmation";
  const pillTop = innerTop + 12 + 10;
  const pillH = 22;
  const pillBottom = pillTop + pillH;
  const pillLabel = (isPaid ? "Paid" : payment.statusLabel).toUpperCase();
  const checkSize = 12;
  const checkGap = 7;

  setFont(11.5, 700, fonts.body);
  const pillTextW = trackedWidth(pillLabel, 11.5 * 0.12);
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
  setFont(11.5, 700, fonts.body);
  if (draw) ctx.fillStyle = pillFg;
  drawTracked(
    pillLabel,
    pillX + (isPaid ? 9 + checkSize + checkGap : 11),
    pillTop + pillH / 2 + 11.5 * 0.36,
    11.5 * 0.12,
    "left",
  );

  if (draw) {
    setFont(totalAmountFontSize(payment.amountLabel, pillLabel, isPaid), 400, fonts.display);
    ctx.fillStyle = COLOR.paper;
    ctx.textAlign = "right";
    ctx.textBaseline = "alphabetic";
    ctx.fillText(payment.amountLabel, right - TOTAL_PAD_X, pillBottom);
    ctx.textAlign = "left";
  }

  y = blockTop + blockH;

  // ── Footer ───────────────────────────────────────────────────────────
  y += 26;
  const centerX = CARD_X + CARD_W / 2;
  y += textBlock("Thank you for choosing us", {
    x: centerX,
    top: y,
    size: 14.5,
    weight: 500,
    color: COLOR.ink2,
    align: "center",
  });
  y += 3;
  y += textBlock(gym.name, {
    x: centerX,
    top: y,
    size: 14.5,
    weight: 700,
    color: COLOR.ink,
    align: "center",
  });
  const contact = [gym.contactPhone, gym.contactEmail].filter(Boolean).join(" · ");
  if (contact) {
    y += 6;
    y += textBlock(contact, {
      x: centerX,
      top: y,
      size: 14,
      weight: 500,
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
    ctx.moveTo(CARD_X, cardBottom);
    ctx.lineTo(CARD_X + CARD_W, cardBottom);
    ctx.lineTo(CARD_X + CARD_W, cardBottom + TEAR_H);
    ctx.lineTo(CARD_X, cardBottom + TEAR_H);
    ctx.closePath();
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
  y += eyebrow("Generated by MyFitDesk", centerX, 11.5, 0.16, COLOR.branding, 500, "center");
  y += PAGE_PAD_BOTTOM;

  return { height: y, cardBottom };
}
