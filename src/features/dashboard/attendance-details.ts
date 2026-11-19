import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/core/db/database.types";
import { deriveMemberStatus, membershipCoverageEndDate, pickCurrentTerm } from "@/core/membership/status";

export type AttendanceMemberDetails = {
  id: string;
  memberCode: string;
  status: string;
  planName: string | null;
  startsOn: string | null;
  endsOn: string | null;
};

/** Only fetch people in today's attendance, with the session client's RLS. */
export async function getAttendanceMemberDetails(client: SupabaseClient<Database>, organizationId: string, branchId: string, memberIds: string[], today: string): Promise<AttendanceMemberDetails[]> {
  const result: AttendanceMemberDetails[] = [];
  for (let offset = 0; offset < memberIds.length; offset += 100) {
    const ids = memberIds.slice(offset, offset + 100);
    const [members, termRows] = await Promise.all([
      client.from("members").select("id, member_code, status, deleted_at")
        .eq("organization_id", organizationId).in("id", ids),
      client.from("member_subscriptions").select("id, member_id, plan_name_snapshot, start_date, end_date, status, group_id")
        .eq("organization_id", organizationId).eq("branch_id", branchId).in("member_id", ids)
        .is("deleted_at", null).order("id").range(0, 999),
    ]);
    if (members.error) throw new Error(`Failed to load attendance members: ${members.error.message}`);
    if (termRows.error) throw new Error(`Failed to load attendance memberships: ${termRows.error.message}`);
    type Term = Pick<Database["public"]["Tables"]["member_subscriptions"]["Row"], "id" | "member_id" | "plan_name_snapshot" | "start_date" | "end_date" | "status" | "group_id">;
    const terms: Term[] = [...(termRows.data ?? [])];
    for (let from = 1000; termRows.data?.length === 1000; from += 1000) {
      const page = await client.from("member_subscriptions").select("id, member_id, plan_name_snapshot, start_date, end_date, status, group_id")
        .eq("organization_id", organizationId).eq("branch_id", branchId).in("member_id", ids)
        .is("deleted_at", null).order("id").range(from, from + 999);
      if (page.error) throw new Error(`Failed to load attendance memberships: ${page.error.message}`);
      terms.push(...(page.data ?? []));
      if ((page.data?.length ?? 0) < 1000) break;
    }
    for (const member of members.data ?? []) {
      const memberTerms = terms.filter((term) => term.member_id === member.id);
      const current = pickCurrentTerm(memberTerms, today);
      result.push({ id: member.id, memberCode: member.member_code,
        status: member.deleted_at || member.status !== "active" ? "Archived" : deriveMemberStatus(memberTerms, today),
        planName: current?.plan_name_snapshot ?? null,
        startsOn: current?.start_date ?? null,
        endsOn: membershipCoverageEndDate(memberTerms, today) ?? current?.end_date ?? null });
    }
  }
  return result;
}
