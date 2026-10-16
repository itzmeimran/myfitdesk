"use server";

import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { getMemberIdCardUrl } from "@/core/storage/id-card-storage";
import { isPdfPath } from "@/core/storage/avatar-limits";

/** Member IDs only: storage keys and organization access are derived on the server.
 * The session client retains branch RLS, including read-only trainer access. */
export async function resolveMemberIdCard(memberId: string): Promise<{
  url: string | null; isPdf: boolean; error: string | null;
}> {
  const parsed = z.string().uuid().safeParse(memberId);
  if (!parsed.success) return { url: null, isPdf: false, error: "Couldn't find this member." };
  const ctx = await getSessionContext();
  const supabase = await createClient();
  const { data: member, error } = await supabase.from("members")
    .select("id_card_path, id_card_url")
    .eq("id", parsed.data)
    .eq("organization_id", ctx.organization.id)
    .is("deleted_at", null)
    .maybeSingle();
  if (error || !member) return { url: null, isPdf: false, error: "Couldn't load this member's ID document. Please try again." };
  const path = member.id_card_path ?? member.id_card_url;
  if (!path) return { url: null, isPdf: false, error: null };
  const url = await getMemberIdCardUrl(supabase, ctx.organization.id, path);
  return { url, isPdf: isPdfPath(path), error: url ? null : "Couldn't open this ID document. Please try again." };
}
