/** Circular avatar used everywhere a member is shown — falls back to
 * initials on the same bg-sand/bg-ink treatment already used for the
 * initials-only badges this replaces, so a member with no photo looks
 * exactly like it always did. */
export function Avatar({
  url,
  name,
  size = 36,
  dark = false,
}: {
  url: string | null;
  name: string;
  size?: number;
  dark?: boolean;
}) {
  const initials =
    name
      .split(" ")
      .filter(Boolean)
      .map((w) => w[0])
      .join("")
      .slice(0, 2)
      .toUpperCase() || "?";

  const style = { width: size, height: size, fontSize: Math.max(10, size * 0.32) };

  if (url) {
    return (
      <img
        src={url}
        alt={name}
        style={style}
        className="flex-shrink-0 rounded-full border-[1.5px] border-ink object-cover"
      />
    );
  }

  return (
    <span
      style={style}
      className={`flex flex-shrink-0 items-center justify-center rounded-full font-bold ${
        dark ? "bg-ink text-hi" : "bg-sand text-ink"
      }`}
    >
      {initials}
    </span>
  );
}
