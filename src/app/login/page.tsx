import { Suspense } from "react";
import { LoginForm } from "./LoginForm";
import { LoginFormFromUrl } from "./LoginFormFromUrl";

// Deliberately does not read `searchParams`: that would make every visit to
// the sign-in screen (including bots and signed-out refreshes) a server render
// billed as Fluid Active CPU. The ?authError / ?reason / ?returnTo banners are
// resolved in the browser by LoginFormFromUrl, so this page prerenders once and
// is served from the CDN. The Suspense fallback is the plain form, which is
// exactly what a visit with no query parameters shows.
export default function LoginPage() {
  return (
    <Suspense fallback={<LoginForm authErrorMessage={null} />}>
      <LoginFormFromUrl />
    </Suspense>
  );
}
