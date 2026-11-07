/**
 * The one gym-logo square, used everywhere the gym's identity is shown in the
 * app UI (sidebar, header, drawer, branch sheet, Settings, invoice). The
 * uploaded logo fills the whole square edge to edge (`object-cover`, no
 * padding, frame or background behind it); with no logo it falls back to the
 * gym's two-letter monogram.
 *
 * Canvas/PDF/email renderers can't use a React component, so they follow the
 * same rule: a square slot, cover-fit logo, monogram fallback
 * (see `drawSquareLogo` in payments/receipt-image-core.ts).
 */
const TONES = {
  hi: "bg-hi text-ink",
  ink: "bg-ink text-hi",
} as const;

export const GYM_LOGO_SIZE = { sm: 30, md: 40, lg: 56 } as const;

export function GymLogo({
  logoUrl,
  name,
  size = GYM_LOGO_SIZE.md,
  tone = "hi",
}: {
  logoUrl: string | null;
  name: string;
  /** Square side in px. */
  size?: number;
  /** Monogram fallback colours only; a real logo ignores it. */
  tone?: keyof typeof TONES;
}) {
  const box = { width: size, height: size };
  if (logoUrl) {
    // eslint-disable-next-line @next/next/no-img-element -- logo URLs are stored absolute
    return <img src={logoUrl} alt={name} style={box} className="flex-shrink-0 object-cover" />;
  }
  return (
    <span
      style={{ ...box, fontSize: Math.max(10, Math.round(size * 0.3)) }}
      className={`flex flex-shrink-0 items-center justify-center font-bold ${TONES[tone]}`}
    >
      {name.slice(0, 2).toUpperCase()}
    </span>
  );
}
