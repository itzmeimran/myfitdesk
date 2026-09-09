/**
 * The small square gym badge shown in the header/sidebar/drawer next to the
 * organization name — shows the uploaded gym logo (Settings' GymLogoUpload)
 * when one is on file, falling back to the same two-letter monogram every
 * one of these spots already used. `className` carries each call site's own
 * sizing/background/text classes (they aren't identical everywhere), so this
 * only decides *what* renders inside that box, not its size or placement.
 */
export function OrgBadge({
  logoUrl,
  name,
  className,
}: {
  logoUrl: string | null;
  name: string;
  className: string;
}) {
  if (logoUrl) {
    return <img src={logoUrl} alt={name} className={`${className} object-cover`} />;
  }
  return <span className={className}>{name.slice(0, 2).toUpperCase()}</span>;
}
