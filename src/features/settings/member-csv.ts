import type { MemberRow } from "@/features/members/queries";

type ExportMember = Pick<MemberRow, "member_code" | "first_name" | "last_name" | "gender" | "phone_e164" | "email" | "status" | "joined_on">;

function csvCell(value: string): string {
  return `"${value.replace(/"/g, '""')}"`;
}

/** A numeric phone is an identifier. A literal text formula keeps +/zeros and
 * every digit when Excel opens the CSV. Only phone digits may enter the formula. */
function phoneText(phone: string | null): string {
  const value = phone?.trim() ?? "";
  return /^\+?\d+$/.test(value) ? `="${value}"` : value;
}

export function memberCsv(members: readonly ExportMember[]): string {
  const header = ["Member ID", "Name", "Gender", "Phone", "Email", "Status", "Joined"].map(csvCell).join(",");
  const rows = members.map(member => [
    member.member_code,
    `${member.first_name} ${member.last_name ?? ""}`.trim(),
    member.gender ?? "",
    phoneText(member.phone_e164),
    member.email ?? "",
    member.status,
    member.joined_on,
  ].map(csvCell).join(","));
  return [header, ...rows].join("\n") + "\n";
}
