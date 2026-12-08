import "server-only";
import { z } from "zod";
import type { createClient } from "@/core/db/server-client";
import { isBareUsername, usernameToSyntheticEmail } from "./staff-login";
import { MAX, passwordField } from "@/core/validation/limits";

export type SignInState = { error: string | null; email?: string; needsVerification?: boolean };
const schema = z.object({
  email: z.string().trim().min(1, "Enter your email or username.").max(MAX.email, "That isn't a valid sign-in."),
  password: passwordField("Enter your password.", 1),
});

/** One sign-in policy for browser actions and the native token adapter. */
export async function authenticatePassword(
  input: { email: unknown; password: unknown },
  client: () => Promise<Awaited<ReturnType<typeof createClient>>>,
): Promise<{ signedIn: boolean; mustChangePassword?: boolean; state: SignInState }> {
  const parsed = schema.safeParse(input);
  const submitted = typeof input.email === "string" ? input.email : undefined;
  if (!parsed.success) return { signedIn: false, state: { error: parsed.error.issues[0]?.message ?? "Check your details and try again.", email: submitted } };
  const identifier = parsed.data.email;
  const email = isBareUsername(identifier) ? usernameToSyntheticEmail(identifier) : identifier;
  try {
    const supabase = await client();
    const { data, error } = await supabase.auth.signInWithPassword({ email, password: parsed.data.password });
    if (error) {
      if (error.code === "email_not_confirmed") return { signedIn: false, state: { error: null, email: identifier, needsVerification: !isBareUsername(identifier) } };
      const message = error.code === "over_request_rate_limit" || error.code === "over_email_send_rate_limit"
        ? "Too many sign-in attempts. Wait a few minutes and try again."
        : error.code === "user_banned"
          ? "This account has been restricted. Contact your gym owner or MyFitDesk support."
          : error.name === "AuthRetryableFetchError" || error.status === 0
            ? "Couldn't reach the server. Check your connection and try again."
            : "That email or password doesn't match an account.";
      return { signedIn: false, state: { error: message, email: identifier } };
    }
    if (!data.session) return { signedIn: false, state: { error: "Couldn't sign in. Try again.", email: identifier } };
    // Platform-admin resets mark the Auth identity. Read the live membership
    // flag: a later owner password change can already have satisfied the gate.
    if (data.user.app_metadata.owner_reset_ticket) {
      const { data: required, error: membershipError } = await supabase.from("staff_memberships")
        .select("id").eq("user_id", data.user.id).eq("must_change_password", true).limit(1).maybeSingle();
      if (membershipError) {
        await supabase.auth.signOut({ scope: "local" });
        return { signedIn: false, state: { error: "Could not check your password status. Try signing in again.", email: identifier } };
      }
      return { signedIn: true, mustChangePassword: !!required, state: { error: null } };
    }
    return { signedIn: true, state: { error: null } };
  } catch {
    return { signedIn: false, state: { error: "Couldn't reach the server. Check your connection and try again.", email: identifier } };
  }
}
