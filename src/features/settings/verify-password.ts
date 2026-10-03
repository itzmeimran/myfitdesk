import "server-only";
import { createMobileAuthClient } from "@/core/db/mobile-auth-client";
import { checkRateLimit } from "@/core/rate-limit";

/** Verify credentials without replacing the caller's browser or mobile session. */
export async function verifySettingsPassword(userId: string, email: string | null, password: string): Promise<string | null> {
  if (!email) return "Contact support to update your account details.";
  if (!password) return "Enter your current password to confirm this change.";
  if (!(await checkRateLimit(`settings-password:${userId}`, 5, 10 * 60 * 1000))) {
    return "Too many attempts. Wait a few minutes and try again.";
  }
  const verifier = createMobileAuthClient();
  try {
    const { data, error } = await verifier.auth.signInWithPassword({ email, password });
    return error || data.user?.id !== userId ? "Couldn't verify your current password. Check it and try again." : null;
  } catch {
    return "Couldn't verify your password right now. Try again shortly.";
  } finally {
    // This client owns only its temporary verification session.
    await verifier.auth.signOut({ scope: "local" }).catch(() => undefined);
  }
}
