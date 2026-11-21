import "server-only";
import { setWhatsAppAutomationPreference } from "@/features/whatsapp/actions";
import { retryWhatsAppMessage } from "@/app/dashboard/whatsapp/retry-actions";
import { createCommunicationGroup, updateCommunicationGroup, duplicateCommunicationGroup,
  deleteCommunicationGroup, previewGroupWhatsAppBroadcast, startGroupWhatsAppBroadcast,
  scheduleGroupWhatsAppBroadcast, cancelBroadcastCampaign } from "@/features/communications/broadcast-actions";
import { getBroadcastRunDetail } from "@/features/communications/broadcast-run-actions";
import { listAllBranchMembersForBroadcast, startBulkCommunication,
  processBulkCommunicationBatch, saveBulkMessageTemplates } from "@/features/communications/actions";
import { cancelAccountDeletion } from "@/app/account-deactivated/actions";
import {
  createMember,
  deleteMember,
  removeMemberAvatar,
  replaceMemberAvatar,
  resolveMemberAvatarUrls,
  replaceMemberIdCard,
  removeMemberIdCard,
  restoreMember,
  sendRenewalReminderSms,
  transferMemberToBranch,
  updateMember,
} from "@/features/members/actions";
import { resolveMemberIdCard } from "@/features/members/id-card-actions";
import { registerMobilePush, unregisterMobilePush, resolveMobilePushNotification } from "@/features/notifications/mobile-push-actions";
import { bulkImportMembers, notifyCsvImportCompleted } from "@/features/members/bulk-import-actions";
import {
  cancelPendingPayment,
  confirmPayment,
  editRecordedPayment,
  getAutoReceiptStatus,
  getRefundImpact,
  getVoidImpact,
  getEditImpact,
  recordMemberPayment,
  refundPayment,
  voidRecordedPayment,
} from "@/features/payments/actions";
import {
  getAddMemberOptions,
  getMemberPaymentContextForPayment,
  searchMembersForPayment,
  listRecentlyJoinedMembersForPayment,
} from "@/features/payments/global-payment-actions";
import { sendPaymentLink } from "@/features/payment-gateway/actions";
import { createCheckoutOrder, verifyCheckoutPayment } from "@/features/payment-gateway/checkout-actions";
import { cancelMembershipTerm, changeMembershipTermDates, freezeSubscription, sellMembership, unfreezeSubscription } from "@/features/subscriptions/actions";
import { sellMembershipWithPayment } from "@/features/subscriptions/sell-with-payment-actions";
import {
  archivePlan,
  archivePlanGroup,
  createPlan,
  createPlanGroup,
  unarchivePlan,
  unarchivePlanGroup,
  updatePlan,
  updatePlanGroup,
} from "@/features/plans/actions";
import { archiveBranch, createBranch, unarchiveBranch, updateBranch } from "@/features/branches/actions";
import { getBranchSwitchStats } from "@/features/branches/actions-stats";
import {
  addTeamMember,
  createStaffLogin,
  inviteStaff,
  removeStaffMember,
  resendTeamInvitation,
  resetStaffLoginPassword,
  revokeInvitation,
  setTeamAccessStatus,
  updateStaffMember,
} from "@/app/dashboard/staff/actions";
import {
  getNotificationsSummary,
  getUnreadNotificationCount,
  markAllNotificationsRead,
  markNotificationRead,
} from "@/features/notifications/actions";
import {
  removeGymLogo,
  replaceGymLogo,
  updateGstSettings,
  updateGymProfile,
  updateMembershipPolicy,
  updateReminderPreferences,
} from "@/features/settings/actions";
import { sendTestEmail } from "@/features/email/actions";
import { changePassword, requestAccountDeletion, updateOwnerName, signOutOtherDevices } from "@/features/settings/account-actions";
import { setFinancePageSize, setHideFinancialAmounts, updateUserPreferences } from "@/features/preferences/actions";
import { loadMoreAuditLog } from "@/app/dashboard/audit-log/actions";
import { createPackageOrder, createPlanOrder, verifyPackagePayment } from "@/app/dashboard/billing/actions";
import { createWhatsAppCreditOrder, verifyWhatsAppCreditPayment } from "@/app/dashboard/whatsapp/credit-actions";
import { completeGymSignup } from "@/features/onboarding/actions";
import { acceptInvitation } from "@/app/invite/accept/actions";
import { convertLead, createLead, updateLead, updateLeadStatus,markLeadLost,scheduleFollowUp,completeFollowUp } from "@/features/leads/actions";
import { sendExpiryWatchReminder, setExpiredReminderEnabled } from "@/features/expiry-watch/actions";
import { getReminderDashboard, getReminderTimeline, getTrackedReminder, getReminderContactStates, actOnReminder, setReminderSchedule } from "@/features/expiry-watch/tracking-actions";
import {
  cancelMemberEnrollment,
  cancelSmartAccessRequest,
  getStaffAttendanceDay,
  getStaffDeviceEnrollmentOptions,
  getMemberEnrollmentPanelAction,
  getMemberAttendance,
  linkDeviceIdToMember,
  linkUnassignedEnrollmentId,
  prepareDeviceForEnrollment,
  removeMemberDeviceEnrollment,
  requestMemberEnrollment,
  requestSmartAccess,
  searchMembersForEnrollment,
  setStaffEnrollment,
  setMemberEnrollment,
  syncMemberDoorAccess,
  unlinkStaffEnrollment,
  unlinkMemberEnrollment,
} from "@/features/smart-access/actions";
import {
  createProduct,
  deleteProduct,
  recordAdjustment,
  recordReturn,
  attachPurchaseReceipt,
  recordInvoiceSale,
  recordPurchase,
  recordSale,
  resolveInventoryReceiptUrls,
  resolveProductImageUrls,
  setProductStatus,
  updateProduct,
} from "@/features/inventory/actions";
import {
  createExpense,
  createRecurringExpense,
  deleteExpense,
  resolveExpenseReceiptUrls,
  toggleRecurringExpense,
  updateExpense,
} from "@/features/expenses/actions";

/**
 * Every server action the Android app may call, by name. Nothing outside
 * this list is reachable through `/api/mobile/actions/[action]`.
 *
 * Each entry is the web's own action, called unchanged — validation, role
 * checks, the billing read-only gate, plan limits, rate limits and RLS all
 * happen inside it, exactly as for a browser. Server actions are already
 * public endpoints that must treat their arguments as untrusted, and JSON is
 * a subset of what React's action protocol accepts, so this adds no input a
 * browser couldn't already send.
 *
 * Deliberately absent: sign-in/out and password reset (the app talks to
 * Supabase Auth directly), signup and forgot-password (unauthenticated — they
 * need their own rate-limited route when the app gets those screens), and
 * connection signup and webhook settings, which stay web-only. Credit checkout is
 * exposed (owner decision 2026-10-21) so the Android app opens the native Razorpay SDK.
 */

export type MobileAction =
  | { kind: "form"; run: (formData: FormData) => Promise<unknown> }
  | { kind: "args"; run: (args: unknown[]) => Promise<unknown> };

/** A `(prevState, formData)` action, called the way `useActionState` first
 * calls it on the web — none of these read the previous state. */
function formState<S>(action: (prev: S, formData: FormData) => Promise<S>, initial: S): MobileAction {
  return { kind: "form", run: (formData) => action(initial, formData) };
}

/** A `<form action>`-style action taking only FormData. */
function form(action: (formData: FormData) => Promise<unknown>): MobileAction {
  return { kind: "form", run: action };
}

/** A plain function action, called with the JSON `args` array. */
function args<A extends unknown[]>(action: (...a: A) => Promise<unknown>): MobileAction {
  return { kind: "args", run: (input) => action(...(input as A)) };
}

export const MOBILE_ACTIONS: Record<string, MobileAction> = {
  // WhatsApp uses the same owner, billing, credit and template guards as the web.
  "whatsapp.setAutomationPreference": args(setWhatsAppAutomationPreference),
  "whatsapp.retryMessage": args(retryWhatsAppMessage),
  "communications.listAllMembers": args(listAllBranchMembersForBroadcast),
  "communications.createGroup": args(createCommunicationGroup),
  "communications.updateGroup": args(updateCommunicationGroup),
  "communications.duplicateGroup": args(duplicateCommunicationGroup),
  "communications.deleteGroup": args(deleteCommunicationGroup),
  "communications.previewBroadcast": args(previewGroupWhatsAppBroadcast),
  "communications.startBroadcast": args(startGroupWhatsAppBroadcast),
  "communications.scheduleBroadcast": args(scheduleGroupWhatsAppBroadcast),
  "communications.cancelCampaign": args(cancelBroadcastCampaign),
  "communications.runDetail": args(getBroadcastRunDetail),
  "communications.startBulk": args(startBulkCommunication),
  "communications.processBulkBatch": args(processBulkCommunicationBatch),
  "communications.saveTemplates": formState(saveBulkMessageTemplates, { error: null }),
  // Members
  "members.create": formState(createMember, { error: null }),
  "members.update": formState(updateMember, { error: null }),
  "members.transfer": formState(transferMemberToBranch, { error: null }),
  "members.delete": formState(deleteMember, { error: null }),
  "members.restore": form(restoreMember),
  "members.sendRenewalReminderSms": formState(sendRenewalReminderSms, { error: null }),
  // replaceMemberAvatar takes the member id as its own argument; the app
  // sends it as a form field alongside the photo.
  "members.replaceAvatar": {
    kind: "form",
    run: (formData) => replaceMemberAvatar(String(formData.get("memberId") ?? ""), formData),
  },
  "members.removeAvatar": args(removeMemberAvatar),
  "members.resolveAvatarUrls": args(resolveMemberAvatarUrls),
  "members.resolveIdCard": args(resolveMemberIdCard),
  "members.replaceIdCard": {
    kind: "form",
    run: (formData) => replaceMemberIdCard(String(formData.get("memberId") ?? ""), formData),
  },
  "members.removeIdCard": args(removeMemberIdCard),
  "members.bulkImport": args(bulkImportMembers),
  "members.notifyCsvImportCompleted": args(notifyCsvImportCompleted),

  // Leads
  "leads.create": formState(createLead, { error: null }),
  "leads.update": formState(updateLead, { error: null }),
  "leads.updateStatus": form(updateLeadStatus),
  "leads.markLost": form(markLeadLost),
  "leads.scheduleFollowUp": form(scheduleFollowUp),
  "leads.completeFollowUp": form(completeFollowUp),
  "leads.convert": form(convertLead),

  // Expiry Watch
  "expiryWatch.setExpiredReminderEnabled": args(setExpiredReminderEnabled),
  "expiryWatch.sendExpiryWatchReminder": args(sendExpiryWatchReminder),
  "expiryWatch.dashboard": args(getReminderDashboard),
  "expiryWatch.getReminder": args(getTrackedReminder),
  "expiryWatch.contactStates": args(getReminderContactStates),
  "expiryWatch.timeline": args(getReminderTimeline),
  "expiryWatch.act": args(actOnReminder),
  "expiryWatch.schedule": args(setReminderSchedule),

  // Inventory
  "inventory.create": formState(createProduct, { error: null }),
  "inventory.update": formState(updateProduct, { error: null }),
  "inventory.setStatus": form(setProductStatus),
  "inventory.delete": args(deleteProduct),
  "inventory.recordPurchase": formState(recordPurchase, { error: null }),
  "inventory.recordSale": formState(recordSale, { error: null }),
  // The multi-product cart; the same action as the web, so billing/role checks and the automatic WhatsApp invoice are unchanged.
  "inventory.recordInvoiceSale": formState(recordInvoiceSale, { error: null }),
  "inventory.recordReturn": formState(recordReturn, { error: null }),
  "inventory.attachPurchaseReceipt": formState(attachPurchaseReceipt, { error: null }),
  "inventory.recordAdjustment": formState(recordAdjustment, { error: null }),
  "inventory.resolveImageUrls": args(resolveProductImageUrls),
  "inventory.resolveReceiptUrls": args(resolveInventoryReceiptUrls),

  // Expenses (owner-only inside each action)
  "expenses.create": formState(createExpense, { error: null }),
  "expenses.update": formState(updateExpense, { error: null }),
  "expenses.delete": form(deleteExpense),
  "expenses.createRecurring": formState(createRecurringExpense, { error: null }),
  "expenses.toggleRecurring": form(toggleRecurringExpense),
  "expenses.resolveReceiptUrls": args(resolveExpenseReceiptUrls),

  // Payments
  "payments.record": formState(recordMemberPayment, { error: null }),
  "payments.confirm": form(confirmPayment),
  "payments.cancelPending": form(cancelPendingPayment),
  "payments.getRefundImpact": args(getRefundImpact),
  "payments.getVoidImpact": args(getVoidImpact),
  "payments.getEditImpact": args(getEditImpact),
  "payments.refund": form(refundPayment),
  // Void keeps the web action's own canVoid permission, billing and audit checks.
  "payments.void": formState(voidRecordedPayment, { error: null }),
  // Edit keeps the web action's own canEdit permission, billing and audit checks.
  "payments.edit": formState(editRecordedPayment, { error: null }),
  "payments.getAutoReceiptStatus": args(getAutoReceiptStatus),
  "payments.searchMembers": args(searchMembersForPayment),
  "payments.listRecentMembers": args(listRecentlyJoinedMembersForPayment),
  "payments.getMemberPaymentContext": args(getMemberPaymentContextForPayment),
  "payments.getAddMemberOptions": args(getAddMemberOptions),
  "payments.sendPaymentLink": args(sendPaymentLink),
  "payments.createCheckoutOrder": args(createCheckoutOrder),
  "payments.verifyCheckoutPayment": args(verifyCheckoutPayment),

  // Memberships
  "subscriptions.sell": formState(sellMembership, { error: null }),
  "subscriptions.sellWithPayment": formState(sellMembershipWithPayment, { error: null }),
  "subscriptions.freeze": form(freezeSubscription),
  "subscriptions.unfreeze": form(unfreezeSubscription),
  "subscriptions.cancelTerm": args(cancelMembershipTerm),
  "subscriptions.changeTermDates": args(changeMembershipTermDates),

  // Plans
  "plans.create": formState(createPlan, { error: null }),
  "plans.update": formState(updatePlan, { error: null }),
  "plans.archive": form(archivePlan),
  "plans.unarchive": form(unarchivePlan),
  "plans.createGroup": formState(createPlanGroup, { error: null }),
  "plans.updateGroup": formState(updatePlanGroup, { error: null }),
  "plans.archiveGroup": form(archivePlanGroup),
  "plans.unarchiveGroup": form(unarchivePlanGroup),

  // Branches
  "branches.create": formState(createBranch, { error: null }),
  "branches.update": formState(updateBranch, { error: null }),
  "branches.archive": form(archiveBranch),
  "branches.unarchive": form(unarchiveBranch),
  "branches.getSwitchStats": args(getBranchSwitchStats),

  // Smart Access (eSSL): the same owner/staff, billing and activation checks as the web run inside each action.
  "smartAccess.request": formState(requestSmartAccess, { error: null }),
  "smartAccess.cancelRequest": args(cancelSmartAccessRequest),
  "smartAccess.setEnrollment": formState(setMemberEnrollment, { error: null }),
  "smartAccess.unlinkEnrollment": args(unlinkMemberEnrollment),
  "smartAccess.getMemberAttendance": args(getMemberAttendance),
  "smartAccess.getEnrollmentPanel": args(getMemberEnrollmentPanelAction),
  "smartAccess.requestEnrollment": args(requestMemberEnrollment),
  "smartAccess.cancelEnrollment": args(cancelMemberEnrollment),
  "smartAccess.prepareDevice": args(prepareDeviceForEnrollment),
  "smartAccess.linkDeviceId": args(linkDeviceIdToMember),
  "smartAccess.removeMemberDeviceId": args(removeMemberDeviceEnrollment),
  "smartAccess.searchMembersForEnrollment": args(searchMembersForEnrollment),
  "smartAccess.linkUnassignedEnrollmentId": args(linkUnassignedEnrollmentId),
  "smartAccess.syncDoorAccess": args(syncMemberDoorAccess),
  "smartAccess.setStaffEnrollment": formState(setStaffEnrollment, { error: null }),
  "smartAccess.unlinkStaffEnrollment": args(unlinkStaffEnrollment),
  "smartAccess.getStaffAttendanceDay": args(getStaffAttendanceDay),
  "smartAccess.getStaffDeviceEnrollmentOptions": args(getStaffDeviceEnrollmentOptions),
  // Roles
  "staff.invite": formState(inviteStaff, { error: null }),
  "staff.revokeInvitation": form(revokeInvitation),
  "staff.createLogin": formState(createStaffLogin, { error: null, created: null }),
  "staff.update": formState(updateStaffMember, { error: null }),
  "staff.resetLoginPassword": formState(resetStaffLoginPassword, { error: null, reset: null }),
  "staff.remove": form(removeStaffMember),
  // WhatsApp-first team creation; the invitation is sent by the action itself.
  "staff.addTeamMember": formState(addTeamMember, { error: null, warning: null, created: false }),
  "staff.setAccessStatus": form(setTeamAccessStatus),
  "staff.resendInvitation": formState(resendTeamInvitation, { error: null, sent: false }),

  // Notifications
  "notifications.getSummary": args(getNotificationsSummary),
  "notifications.registerPush": args(registerMobilePush),
  "notifications.resolvePush": args(resolveMobilePushNotification),
  "notifications.unregisterPush": args(unregisterMobilePush),
  "notifications.getUnreadCount": args(getUnreadNotificationCount),
  "notifications.markAllRead": args(markAllNotificationsRead),
  "notifications.markRead": args(markNotificationRead),

  // Settings & account
  "settings.updateGymProfile": formState(updateGymProfile, { fieldErrors: {}, formError: null }),
  "settings.replaceGymLogo": form(replaceGymLogo),
  "settings.removeGymLogo": args(removeGymLogo),
  "settings.updateGstSettings": formState(updateGstSettings, { error: null }),
  "settings.updateReminderPreferences": formState(updateReminderPreferences, { error: null }),
  "settings.updateMembershipPolicy": formState(updateMembershipPolicy, { error: null }),
  "settings.sendTestEmail": args(sendTestEmail),
  "account.updateOwnerName": formState(updateOwnerName, { error: null }),
  "account.changePassword": formState(changePassword, { error: null }),
  "account.signOutOtherDevices": args(signOutOtherDevices),
  "account.requestDeletion": formState(requestAccountDeletion, { error: null }),
  "account.cancelDeletion": args(cancelAccountDeletion),
  "preferences.update": formState(updateUserPreferences, { error: null }),
  "preferences.setHideFinancialAmounts": args(setHideFinancialAmounts),
  "preferences.setFinancePageSize": args(setFinancePageSize),

  // Activity
  "auditLog.loadMore": args(loadMoreAuditLog),

  // Subscription (MyFitDesk package)
  "billing.createPackageOrder": args(createPackageOrder),
  "billing.createPlanOrder": args(createPlanOrder),
  "billing.verifyPackagePayment": args(verifyPackagePayment),

  // WhatsApp credits (owner pays MyFitDesk): same order → Razorpay → verify shape as billing.
  "whatsapp.createCreditOrder": args(createWhatsAppCreditOrder),
  "whatsapp.verifyCreditPayment": args(verifyWhatsAppCreditPayment),

  // Signed in, not yet in a gym
  "onboarding.completeGymSignup": formState(completeGymSignup, { error: null }),
  "invite.accept": formState(acceptInvitation, { error: null }),
};
