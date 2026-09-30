import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import type { EmailOtpType } from "@supabase/supabase-js";
import { createClient } from "@/core/db/server-client";

const VALID_TYPES: EmailOtpType[] = ["signup", "invite", "magiclink", "recovery", "email_change", "email"];

/**
 * Lands here from the branded confirmation email src/app/signup/actions.ts
 * sends (never Supabase's own "Confirm signup" email — see that file's
 * comment for why). Deliberately NOT the same route as /auth/callback:
 * that one exchanges a PKCE `?code=` a browser-initiated flow generated for
 * itself (invite-accept). This route redeems a `token_hash` minted
 * server-side by the Admin API's generateLink() — there's no browser-held
 * PKCE code_verifier for an admin-generated link, so `code` was never an
 * option here; `token_hash` + verifyOtp() is Supabase's documented pattern
 * for exactly this "send the email yourself" case, and it sets the same
 * session cookies exchangeCodeForSession() would.
 */
async function handleGET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const tokenHash = searchParams.get("token_hash");
  const type = searchParams.get("type");
  const next = searchParams.get("next") ?? "/dashboard";

  if (tokenHash && type && VALID_TYPES.includes(type as EmailOtpType)) {
    const supabase = await createClient();
    const { error } = await supabase.auth.verifyOtp({ token_hash: tokenHash, type: type as EmailOtpType });
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?authError=1`);
}

export const GET = withApiMonitoring(handleGET);
