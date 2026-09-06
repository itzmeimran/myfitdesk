/**
 * Visible asterisk for a required field's label. The input's own `required`
 * attribute already carries the semantics for assistive tech — this is a
 * sighted-user affordance only, so it stays `aria-hidden`.
 */
export function RequiredMark() {
  return (
    <span aria-hidden="true" className="text-accent">
      {" "}
      *
    </span>
  );
}
