import { redirect } from "next/navigation";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError } from "@/core/db/missing-table";
import { selectWorkspace } from "./actions";
import { SubmitButton } from "@/components/SubmitButton";

export default async function SelectWorkspacePage() {
  const supabase = await createClient();
  const { data: claims } = await supabase.auth.getClaims();
  const userId = claims?.claims?.sub;
  if (!userId) redirect("/login");
  let result = await supabase
    .from("staff_memberships")
    .select("organization_id, role, organization:organizations(name)")
    .eq("user_id", userId)
    .eq("access_status", "active")
    .order("created_at");

  // During a rolling deploy the app can be ahead of migration 0089. Retry
  // without the new filter only when PostgREST confirms that the column is
  // absent; every other query error remains visible, and a migrated schema
  // still excludes disabled memberships in the database.
  if (isMissingColumnError(result.error)) {
    result = await supabase
      .from("staff_memberships")
      .select("organization_id, role, organization:organizations(name)")
      .eq("user_id", userId)
      .order("created_at");
  }
  if (result.error) throw new Error(`Failed to load workspaces: ${result.error.message}`);

  const memberships = (result.data ?? []) as unknown as Array<{
    organization_id: string;
    role: "owner" | "staff" | "trainer";
    organization: { name: string } | null;
  }>;
  if (!memberships.length) redirect("/access-disabled");

  return (
    <main className="flex min-h-[100dvh] items-center justify-center px-4 py-8">
      <div className="flex w-full max-w-md flex-col gap-4 border-[1.5px] border-ink bg-paper p-6">
        <div><h1 className="font-display text-2xl">Choose a workspace</h1><p className="mt-1 text-[12px] text-mute">Your mobile number has access to more than one gym.</p></div>
        <div className="flex flex-col gap-2">
          {memberships.map((membership) => (
            <form key={membership.organization_id} action={selectWorkspace}>
              <input type="hidden" name="organizationId" value={membership.organization_id} />
              <SubmitButton pendingLabel="Opening…" className="flex w-full items-center justify-between border-[1.5px] border-line px-4 py-3 text-left transition hover:border-ink">
                <span className="font-semibold">{membership.organization?.name ?? "Gym workspace"}</span>
                <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">{membership.role}</span>
              </SubmitButton>
            </form>
          ))}
        </div>
      </div>
    </main>
  );
}
