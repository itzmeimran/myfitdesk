/**
 * A small status dot that says "this is live". `pulse` fades it in and out;
 * `ring` also sends an expanding ring off it (the header's Active badge).
 * The colour is a background class (`bg-ok`, `bg-accent`), so the dot always
 * follows the tone of whatever it sits in.
 */
export function LiveDot({
  className = "bg-ok",
  size = 7,
  ring = false,
}: {
  className?: string;
  size?: number;
  ring?: boolean;
}) {
  const box = { width: size, height: size };
  if (ring) {
    return (
      <span aria-hidden className="relative flex flex-shrink-0" style={box}>
        <span className={`db-ring absolute inset-0 rounded-full ${className}`} />
        <span className={`relative rounded-full ${className}`} style={box} />
      </span>
    );
  }
  return <span aria-hidden className={`db-pulse flex-shrink-0 rounded-full ${className}`} style={box} />;
}
