"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError } from "@/core/db/missing-table";

export async function selectWorkspace(formData: FormData): Promise<void> {
  const organizationId = z.string().uuid().parse(formData.get("organizationId"));
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/login");
  let result = await supabase
    .from("staff_memberships")
    .select("id")
    .eq("user_id", userId)
    .eq("organization_id", organizationId)
    .eq("access_status", "active")
    .maybeSingle();
  if (isMissingColumnError(result.error)) {
    result = await supabase
      .from("staff_memberships")
      .select("id")
      .eq("user_id", userId)
      .eq("organization_id", organizationId)
      .maybeSingle();
  }
  if (result.error) throw new Error(`Failed to verify workspace access: ${result.error.message}`);
  const membership = result.data;
  if (!membership) throw new Error("You don't have access to that workspace.");
  (await cookies()).set("myfitdesk-workspace", organizationId, {
    httpOnly: true,
    sameSite: "lax",
    secure: process.env.NODE_ENV === "production",
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
  });
  redirect("/dashboard");
}
