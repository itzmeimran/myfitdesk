import { gymOperationLocked } from "@/core/auth/gym-restrictions";
import { noteApiOrganization } from "@/core/perf/api-monitor";
import "server-only";
import { cache } from "react";
import { currentBearerToken, currentBearerWorkspace } from "./bearer-session";
import { redirect } from "next/navigation";
import { cookies } from "next/headers";
import { isAuthRetryableFetchError } from "@supabase/supabase-js";
import { createClient } from "@/core/db/server-client";
import { isMissingColumnError, isMissingTableError } from "@/core/db/missing-table";
import { JWT_SKEW_RETRY_DELAYS_MS, delay } from "@/core/db/clock-skew";
import { isTransientDbError } from "@/core/db/retryable-error";
import { hasActiveMembershipAccess } from "@/core/auth/membership-access";
import { contactLoginEmail } from "./staff-login";
import { resolveBillingAccess, type BillingAccess, type SubscriptionRow } from "@/features/billing/access";
import { DEFAULT_USER_PREFERENCES, type UserPreferences } from "@/features/preferences/queries";
import { resolveMembersPageSize } from "@/features/preferences/member-page-size";
import { resolveWhatsAppHistoryPageSize } from "@/features/preferences/whatsapp-page-size";
import type { Database } from "@/core/db/database.types";

type Organization = Database["public"]["Tables"]["organizations"]["Row"];
type Branch = Database["public"]["Tables"]["branches"]["Row"];
type StaffMembership = Database["public"]["Tables"]["staff_memberships"]["Row"];

export type SessionContext = {
  userId: string;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  profilePhotoRevision?: string | null;
  loginPhone?: string | null;
  organization: Organization;
  role: StaffMembership["role"];
  paymentPermissions: {
    canRecord: boolean;
    canEdit: boolean;
    canVoid: boolean;
  };
  branches: Branch[];
  currentBranch: Branch | null;
  /** Whether this gym's SaaS package still permits writes today — derived
   * from its subscription dates, never from a stored flag. Read it through
   * `assertCanWrite(ctx)` in a mutation rather than testing it by hand. */
  billing: BillingAccess;
  operationReadOnly?: boolean;
  /** Small, already-authorized slice of the subscription row needed by the
   * shared dashboard banner. Keeping it here avoids a second subscription
   * query on every owner dashboard route. */
  autoPayRenewalPrice: {
    status: string;
    amountMinor: number;
    currency: string;
  } | null;
  /** This signed-in user's own personal preferences (migration 0057) — never
   * a colleague's, and never gym configuration. Defaults when the user has
   * never saved one (see getUserPreferences's own doc comment). */
  preferences: UserPreferences;
};

/**
 * Resolves who is signed in and which organization/branches they can see.
 * Everything here runs through the RLS-scoped server client — a user with
 * no staff_memberships row simply gets empty results, not an error, because
 * that's what the database actually allows them to see.
 *
 * `requestedBranchId` is the `?branch=` search param from the calling page
 * (plan.md §6.4: active scope lives in the URL, not a cookie). It's resolved
 * against the branches this user can actually see — an unknown or omitted id
 * falls back to the first branch, so a stale/forged id can't smuggle in scope
 * the RLS-scoped query above didn't already return.
 *
 * Multi-organization identities are resolved by an httpOnly workspace
 * cookie. A user with more than one valid membership and no current choice
 * is sent to /select-workspace instead of silently taking an arbitrary gym.
 *
 * Wrapped in React's `cache()` below: within one request/render pass (e.g.
 * `dashboard/layout.tsx` and a `dashboard/**\/page.tsx` both resolving the
 * session for the same navigation), this dedupes what would otherwise be
 * the same 4 sequential Supabase round trips run twice. It does NOT dedupe
 * across separate Server Action invocations — each is its own request — so
 * a multi-step flow calling it more than once still pays for each call;
 * that's addressed separately by collapsing steps into fewer actions.
 */
async function getSessionContextUncached(requestedBranchId?: string): Promise<SessionContext> {
  let supabase = await createClient();

  // `getUser()` costs a full network round trip to the auth server on
  // *every* request (measured: ~400ms from this machine). `getClaims()`
  // verifies the access token's signature locally against the project's
  // cached JWKS — this project signs with ES256, so that is a real
  // cryptographic verification, not an unchecked decode — and comes back in
  // under a millisecond. It falls back to a network call by itself if the
  // project ever moves to a symmetric (HS256) secret, so this stays correct
  // either way.
  //
  // That JWKS is fetched from the auth server's own `.well-known` endpoint
  // and cached process-wide (auth-js's `GLOBAL_JWKS`) — so the *first* call
  // on a cold serverless instance is a real network request, and a blip on
  // it fails with `AuthRetryableFetchError`, auth-js's own name for "this
  // never reached the server, the session itself was never actually
  // checked." Treating that the same as "no session" was a real bug here:
  // it redirected a genuinely signed-in user to /login on nothing more than
  // a cold-start network hiccup, indistinguishable from being logged out.
  // Retrying locally (short, bounded, same budget as the clock-skew retry
  // below) fixes the false negative instead of just hiding it — an actually
  // expired/invalid/missing session still redirects immediately, since
  // `isAuthRetryableFetchError` never matches those.
  let { data: claimsData, error: claimsError } = await supabase.auth.getClaims();
  for (const wait of JWT_SKEW_RETRY_DELAYS_MS) {
    if (!isAuthRetryableFetchError(claimsError)) break;
    console.warn("[auth] getClaims() failed transiently, retrying —", claimsError.message);
    await delay(wait);
    // Same reasoning as the query retry below: a fresh client, so the retry
    // can't be handed back Next's memoized copy of the failed attempt.
    supabase = await createClient({ bustRequestMemoization: true });
    ({ data: claimsData, error: claimsError } = await supabase.auth.getClaims());
  }
  const userId = claimsData?.claims?.sub;

  if (claimsError || !userId) {
    if (claimsError) {
      console.error("[auth] getClaims() failed, redirecting to /login —", claimsError.message);
    }
    // Same reasoning as proxy.ts's own redirect — this is normally a
    // fallback (the proxy already catches an expired/missing session
    // before a Server Component or Action gets this far), but a Server
    // Action invoked directly can reach here first, so the login screen
    // needs the same "why am I here" context either way.
    redirect("/login?reason=session_expired");
  }

  // Two queries, issued together rather than one after another.
  //
  // The membership row carries the organization with it (`staff_memberships
  // .organization_id` is a real FK, so PostgREST can embed it) — that folds
  // what used to be a separate organizations round trip into this one.
  // Branches can't be embedded the same way: `branches.organization_id` has
  // no direct FK to `organizations` (only a composite one to `gyms`), so
  // PostgREST refuses the embed. They don't need to wait for the membership
  // either, though — `branches_select` already restricts the caller to
  // exactly the branches they may see, so the query is safe to fire in
  // parallel and filter to the resolved org afterwards.
  //
  // Net effect: 4 sequential round trips (~1.6s at this project's measured
  // ~400ms latency) become 1 (~400ms).
  //
  // The `user_id` filter is load-bearing. `staff_memberships_select`
  // deliberately exposes every membership row in the org (the Roles screen
  // lists them), so an unfiltered `.limit(1)` returns an *arbitrary*
  // colleague's row — in practice the owner's, since it is usually the
  // oldest. That handed every staff and trainer session the owner's role
  // and branch scope. Caught by signing in as a real staff user, not by any
  // type or build check.
  // The subscription joins this parallel batch rather than adding a round
  // trip: `organization_subscriptions_select` already restricts the caller
  // to their own organization's row, so an unfiltered select returns
  // exactly that one row — the same trick the branches query relies on.
  //
  // Preferences join it the same way, for a different reason: it's keyed on
  // `user_id` directly (RLS: `user_preferences_select_own`), so it never
  // needed the org resolved first — nothing about this row depends on
  // anything else in this function.
  const loadSubscriptionRow = async (client: Awaited<ReturnType<typeof createClient>>) => {
    const current = await client
      .from("organization_subscriptions")
      // Disambiguated by FK constraint name (0074 gave this table a
      // second FK to platform_packages via pending_package_id — an
      // unqualified `platform_packages(...)` embed is now ambiguous and
      // PostgREST refuses it outright).
      .select(
        "organization_id, status, current_period_end, grace_days, pending_package_id, renewal_price_status, renewal_price_minor, renewal_currency, platform_packages!organization_subscriptions_package_id_fkey(max_branches, max_members, max_staff)",
      );

    // Older deployments may have the subscription table but not the
    // AutoPay pricing columns. Preserve the existing fail-open billing
    // behaviour there; the banner simply remains absent.
    if (!isMissingColumnError(current.error)) return current;
    return client
      .from("organization_subscriptions")
      .select(
        "organization_id, status, current_period_end, grace_days, pending_package_id, platform_packages!organization_subscriptions_package_id_fkey(max_branches, max_members, max_staff)",
      );
  };

  const loadSessionRows = (client: Awaited<ReturnType<typeof createClient>>) =>
    Promise.all([
      client
        .from("staff_memberships")
        .select("*, organization:organizations(*)")
        .eq("user_id", userId)
        .order("created_at", { ascending: true }),
      client.from("branches").select("*").order("created_at", { ascending: true }),
      loadSubscriptionRow(client),
      client.from("user_preferences").select("*").eq("user_id", userId).maybeSingle(),
    ]);

  // This is the first Supabase call of every single request, and the one
  // that runs immediately after the proxy may have refreshed the session
  // cookie — which is exactly when a brand-new access token can be
  // rejected by PostgREST for being a fraction of a second early ("JWT
  // issued at future"; see core/db/clock-skew.ts). That took the whole
  // dashboard down intermittently, because both errors below `throw`.
  //
  // `isTransientDbError` (not just the clock-skew check that used to gate
  // this loop) also catches a cold-start connection blip that has nothing
  // to do with clock skew — same "the session is fine, the request just
  // didn't land" shape, same short bounded retry.
  //
  // Waiting the skew out here also covers the queries each page runs
  // afterwards: by the time this resolves, the token is no longer early.
  let results = await loadSessionRows(supabase);
  for (const wait of JWT_SKEW_RETRY_DELAYS_MS) {
    if (!results.some((result) => isTransientDbError(result.error))) break;
    console.warn(
      "[auth] session query failed transiently, retrying —",
      results.find((result) => isTransientDbError(result.error))?.error?.message,
    );
    await delay(wait);
    // A retry has to actually reach the database. Re-issuing the identical
    // query through the same client would be served from Next's per-render
    // fetch memoization — replaying the very error being retried — so the
    // retry goes through a client that opts out of it. See createClient.
    results = await loadSessionRows(await createClient({ bustRequestMemoization: true }));
  }
  const [membershipResult, branchesResult, subscriptionResult, preferencesResult] = results;

  const { data: memberships, error: membershipsError } = membershipResult;
  if (membershipsError) throw new Error(`Failed to load staff membership: ${membershipsError.message}`);
  if (!memberships?.length) {
    const client = await createClient();
    const locked = await client.rpc("my_locked_staff_workspace");
    if (locked.error) throw new Error("Could not verify workspace access.");
    redirect(locked.data ? "/access-disabled" : "/onboarding/finish");
  }

  // A deployment can reach the app before migration 0089 reaches its
  // Supabase project. On that legacy schema select("*") succeeds but the
  // access_status property is absent; treating undefined as disabled locked
  // every pre-existing owner out of both dev and production. The helper
  // keeps that pre-0089 state compatible while still rejecting explicit
  // invite_pending/disabled rows once the column exists.
  const availableMemberships = memberships.filter(hasActiveMembershipAccess);
  if (availableMemberships.length === 0) redirect("/access-disabled");
  const selectedOrganizationId = currentBearerToken()
    ? currentBearerWorkspace()
    : (await cookies()).get("myfitdesk-workspace")?.value;
  const membership = selectedOrganizationId
    ? availableMemberships.find((row) => row.organization_id === selectedOrganizationId)
    : availableMemberships.length === 1
      ? availableMemberships[0]
      : null;
  if (!membership) redirect("/select-workspace");

  // Billing must never be the reason the whole app fails to load. A missing
  // table (migration 0028 not applied) or any read error degrades to full
  // access — resolveBillingAccess(null) is deliberately permissive, since
  // locking every gym out of its own dashboard is a far worse failure than
  // a gym briefly getting access it hasn't paid for.
  const rawSubscriptionRow = subscriptionResult.data?.find(
    (row) => row.organization_id === membership.organization_id,
  ) as
    | (SubscriptionRow & {
        platform_packages: { max_branches: number | null; max_members: number | null; max_staff: number | null } | null;
      })
    | undefined;
  const renewalFields = rawSubscriptionRow as
    | (typeof rawSubscriptionRow & {
        renewal_price_status?: string | null;
        renewal_price_minor?: number | null;
        renewal_currency?: string | null;
      })
    | undefined;
  const autoPayRenewalPrice =
    renewalFields?.renewal_price_status && renewalFields.renewal_price_minor !== null && renewalFields.renewal_price_minor !== undefined
      ? {
          status: renewalFields.renewal_price_status,
          amountMinor: renewalFields.renewal_price_minor,
          currency: renewalFields.renewal_currency ?? "INR",
        }
      : null;
  if (subscriptionResult.error && !isMissingTableError(subscriptionResult.error)) {
    // A missing table just means 0028 hasn't been applied here; anything
    // else is worth knowing about — but neither changes the outcome, which
    // is always full access.
    console.error("Failed to read the subscription", subscriptionResult.error.message);
  }
  const operationReadOnly = await gymOperationLocked(supabase, membership.organization_id, "read_only");
  const billing = resolveBillingAccess(
    rawSubscriptionRow
      ? { ...rawSubscriptionRow, package_limits: rawSubscriptionRow.platform_packages }
      : null,
  );

  // Same "never the reason the whole app fails to load" treatment as
  // billing above — migration 0057 not being applied yet, or any transient
  // read error, degrades to defaults rather than throwing.
  if (preferencesResult.error && !isMissingTableError(preferencesResult.error)) {
    console.error("Failed to read user preferences", preferencesResult.error.message);
  }
  const preferences: UserPreferences = preferencesResult.data
    ? {
        bellShowExpiring: preferencesResult.data.bell_show_expiring,
        bellShowPendingPayments: preferencesResult.data.bell_show_pending_payments,
        showPlanUsageWidget: preferencesResult.data.show_plan_usage_widget,
        // Migration 0070 — absent from the row on a deployment that hasn't
        // applied it, which `select("*")` returns as undefined rather than
        // erroring. Defaults to visible, matching the card's old behaviour.
        hideFinancialAmounts: preferencesResult.data.hide_financial_amounts ?? false,
        membersPageSize: resolveMembersPageSize(undefined, preferencesResult.data.members_page_size),
        whatsappHistoryPageSize: resolveWhatsAppHistoryPageSize(preferencesResult.data.whatsapp_history_page_size),
      }
    : DEFAULT_USER_PREFERENCES;

  if (membership.must_change_password) {
    // Owner-provisioned login (dashboard/staff/actions.ts, createStaffLogin)
    // still on its temp password — force a real one before anything else.
    redirect("/onboarding/set-password");
  }

  if (membership.deletion_requested_at) {
    // Staff/trainer requested account deletion (settings/account-actions.ts)
    // — block dashboard access, but deliberately don't sign them out here:
    // /account-deactivated needs a still-authenticated session to offer a
    // real "cancel this request" action (migration 0022's
    // clear_own_staff_deletion RPC). Signing out is that page's own
    // explicit button, not something every blocked request should do.
    redirect("/account-deactivated");
  }

  const organization = (membership as typeof membership & { organization: Organization | null })
    .organization;

  if (!organization) {
    throw new Error("Failed to load organization: not found");
  }

  if (organization.deletion_requested_at) {
    // The owner requested deletion for the whole organization — blocks
    // every member's access, not just the owner's own session. Same
    // "don't sign out here" reasoning as the staff/trainer branch above —
    // only the owner can cancel it, and only while still authenticated.
    redirect("/account-deactivated");
  }

  if (branchesResult.error) {
    throw new Error(`Failed to load branches: ${branchesResult.error.message}`);
  }

  // RLS already limits this to branches the caller may see; the org filter
  // is belt-and-braces for the day a user belongs to more than one
  // organization (see the single-org note above).
  const branches = (branchesResult.data ?? []).filter(
    (b) => b.organization_id === membership.organization_id,
  );

  // A requested (or defaulted) branch must be `active` to become the
  // working branch — an archived one (migration 0021) is kept in
  // `branches` for historical name lookups elsewhere, but shouldn't be
  // selectable to add members/sell/pay against going forward. Falls back
  // to any branch (any status) only if the org somehow has zero active
  // branches, so the app degrades rather than hard-breaking — archiving
  // the last active branch is blocked at the source (see archiveBranch).
  const activeBranches = branches.filter((b) => b.status === "active");
  const currentBranch =
    (requestedBranchId ? activeBranches.find((b) => b.id === requestedBranchId) : undefined) ??
    activeBranches[0] ??
    branches[0] ??
    null;

  // Attribute this request to the gym for the admin panel's API Performance
  // section. No-op unless the request is inside a monitored route handler
  // (core/perf/api-monitor.ts) — page renders are not monitored.
  noteApiOrganization(organization.id);

  return {
    userId,
    // The email is a claim on the verified token, so it needs no lookup.
    email: contactLoginEmail((claimsData?.claims?.email as string | undefined) ?? membership.email),
    firstName: membership.first_name,
    profilePhotoRevision: preferencesResult.data?.profile_photo_revision ?? null,
    loginPhone: membership.phone_e164,
    lastName: membership.last_name,
    organization,
    role: membership.role,
    paymentPermissions: {
      canRecord: membership.role === "owner" || (membership.role === "staff" && membership.can_record_payments === true),
      canEdit: membership.role === "owner" || (membership.role === "staff" && membership.can_edit_payments === true),
      canVoid: membership.role === "owner" || (membership.role === "staff" && membership.can_void_payments === true),
    },
    branches,
    currentBranch,
    billing,
    operationReadOnly,
    autoPayRenewalPrice,
    preferences,
  };
}

const cachedSessionContext = cache(getSessionContextUncached);

export function getSessionContext(requestedBranchId?: string): Promise<SessionContext> {
  // React distinguishes cache(fn)() from cache(fn)(undefined). Normalize
  // the layout's no-argument call and a page's missing branch parameter so
  // they share the same session lookup within one render.
  return cachedSessionContext(requestedBranchId);
}
