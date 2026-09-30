import { withApiMonitoring } from "@/core/perf/api-monitor";
import { type NextRequest, NextResponse } from "next/server";
import { createClient } from "@/core/db/server-client";

// Lands here from the invite-link email (redirectTo set in
// dashboard/staff/actions.ts). @supabase/ssr uses the PKCE flow, so the
// email link carries a `code` that must be exchanged for a session before
// the invitee is signed in — that's all this route does.
async function handleGET(request: NextRequest) {
  const { searchParams, origin } = new URL(request.url);
  const code = searchParams.get("code");
  const next = searchParams.get("next") ?? "/dashboard";

  if (code) {
    const supabase = await createClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) {
      return NextResponse.redirect(`${origin}${next}`);
    }
  }

  return NextResponse.redirect(`${origin}/login?authError=1`);
}

export const GET = withApiMonitoring(handleGET);
