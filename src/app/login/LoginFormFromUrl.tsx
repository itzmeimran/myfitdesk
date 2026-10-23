"use client";

import { useSearchParams } from "next/navigation";
import { LoginForm } from "./LoginForm";

// Confirmation/invite links (src/app/auth/callback/route.ts,
// src/app/auth/confirm/route.ts) used to fail silently — a dead session
// exchange just landed here with zero explanation, looking exactly like a
// broken login. Both routes now append ?authError=1 on failure so this
// screen can actually say what happened instead of showing a blank form.
const AUTH_ERROR_MESSAGE =
  "That link didn't work — it may have expired, already been used, or been opened on a different device or browser than where it was requested. If you're signing up, use \"Create an account\" below for a fresh link; if you were invited by your gym, ask your owner to resend the invite.";

export function LoginFormFromUrl() {
  const params = useSearchParams();
  const authError = params.get("authError");
  const returnTo = params.get("returnTo") ?? undefined;

  const authErrorMessage = authError ? AUTH_ERROR_MESSAGE : null;

  // Both proxy.ts and getSessionContext() append this when a request to a
  // protected route had no valid session at all — a routine timeout/sign-
  // out-elsewhere condition, not an error, so it gets its own quieter
  // banner rather than sharing the red "something went wrong" styling.
  const sessionExpired = !authErrorMessage && params.get("reason") === "session_expired";

  return <LoginForm authErrorMessage={authErrorMessage} sessionExpired={sessionExpired} returnTo={returnTo} />;
}
