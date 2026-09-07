/**
 * Styled 404 (audit finding H-1). Without this, a mistyped URL or a stale
 * bookmark — e.g. a link to a member who has since been removed — rendered
 * Next's built-in 404: unstyled, outside the app's chrome, with no way back.
 *
 * A Server Component: there is nothing to retry on a 404, so it needs no
 * client-side state. `ErrorState` is a Client Component but takes no
 * callback here, so it serializes fine.
 */

import { ErrorState } from "@/components/ErrorState";

export default function NotFound() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-sand">
      <ErrorState
        title="We couldn't find that page"
        description="The link may be out of date, or the record it pointed to has been removed."
      />
    </main>
  );
}
