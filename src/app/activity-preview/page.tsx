import { PageHeader } from "@/components/PageHeader";
import { AuditLogList } from "@/features/audit-log/components/AuditLogList";
import type { AuditLogEntry } from "@/features/audit-log/queries";

const now = Date.now();
const entries: AuditLogEntry[] = [
  {
    id: 1284,
    actorId: "owner",
    action: "UPDATE",
    tableName: "member_subscriptions",
    recordId: "membership-1",
    before: { status: "active", end_date: "2026-10-04", trainer_id: null },
    after: { status: "frozen", end_date: "2026-10-18", trainer_id: "trainer-1" },
    changedFields: ["status", "end_date", "trainer_id", "updated_at"],
    at: new Date(now - 24 * 60_000).toISOString(),
  },
  {
    id: 1283,
    actorId: "owner",
    action: "INSERT",
    tableName: "payments",
    recordId: "payment-1",
    before: null,
    after: { amount_minor: 240000, currency: "INR", method: "upi", status: "confirmed" },
    changedFields: [],
    at: new Date(now - 86 * 60_000).toISOString(),
  },
  {
    id: 1282,
    actorId: "manager",
    action: "UPDATE",
    tableName: "membership_plans",
    recordId: "plan-1",
    before: { name: "Strength Monthly", price_minor: 180000 },
    after: { name: "Strength Monthly", price_minor: 200000 },
    changedFields: ["price_minor", "updated_at"],
    at: new Date(now - 26 * 60 * 60_000).toISOString(),
  },
];

export default function ActivityPreviewPage() {
  return (
    <main className="min-h-screen bg-paper">
      <div className="mx-auto flex max-w-[375px] flex-col gap-6 border-x border-line px-4 py-6">
        <PageHeader
          eyebrow="Administration"
          title="Activity log"
          subtitle="Review important changes across payments, memberships, plans and your team. Open any event to see exactly what changed."
        />
        <AuditLogList
          initialEntries={entries}
          initialCursor={null}
          actorNames={{ owner: "Ananya Rao", manager: "Vikram Shah" }}
        />
      </div>
    </main>
  );
}
