import {
  AddMemberIcon,
  MembersIcon,
  PlansIcon,
  ReceiptIcon,
  RestoreIcon,
  BranchesIcon,
  ImportIcon,
  EditIcon,
  RejectIcon,
  NotificationsIcon,
  WarningIcon,
  ConfirmIcon,
  type IconType,
} from "@/core/ui/icons";
import type { NotificationType } from "@/features/notifications/create-notification";

/**
 * One icon per notification type, shared by the Notifications feed and
 * Overview's Recent Activity card so the two can't drift onto different
 * icons for the same event. Not "use client" itself — a plain data module
 * that happens to hold client-component references (icons.ts is the one
 * carrying that directive); a Server Component can still render these
 * directly in its own JSX, same as any other icon import elsewhere in this
 * app's Server Component pages.
 */
export const NOTIFICATION_ICONS: Record<NotificationType, IconType> = {
  k90_network_deferred: WarningIcon,
  k90_network_confirmed: ConfirmIcon,
  member_added: AddMemberIcon,
  member_transferred: MembersIcon,
  plan_changed: PlansIcon,
  payment_received: ReceiptIcon,
  payment_refunded: RestoreIcon,
  payment_edited: EditIcon,
  payment_voided: RejectIcon,
  branch_added: BranchesIcon,
  csv_import_completed: ImportIcon,
};

/** The fallback for a type this map doesn't cover. A plain object lookup at
 * the call site (`NOTIFICATION_ICONS[type] ?? NOTIFICATION_ICON_FALLBACK`),
 * not a function returning a component — `react-hooks/static-components`
 * flags a function call that yields a component reference as "created
 * during render" even though this one always returns the same stable
 * reference, so callers index the map directly instead. */
export const NOTIFICATION_ICON_FALLBACK: IconType = NotificationsIcon;
