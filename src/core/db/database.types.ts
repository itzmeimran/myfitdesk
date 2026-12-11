export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];
import type { AutoPayFields, RecurringPackageFields, BillingOperation } from "@/features/billing/autopay-schema";
// Hand-authored to match supabase/migrations/0001_init.sql.
// Once the project is linked to the Supabase CLI, regenerate with:
//   supabase gen types typescript --project-id <ref> > src/core/db/database.types.ts
// and delete this comment.

/** inventory_products.category's check constraint (migration 0060). Labels
 * live in src/features/inventory/categories.ts. */
export type ProductCategoryKey = "supplements" | "apparels" | "snacks" | "equipments" | "other";

export type Database = {
  public: {
    Tables: {
      dashboard_list_revisions: {
        Row: { branch_id: string; members: number; expiry: number };
        Insert: never; Update: never; Relationships: [];
      };
      platform_billing_operations: { Row: BillingOperation; Insert: BillingOperation; Update: Partial<BillingOperation>; Relationships: [] };
      organizations: {
        Row: {
          id: string;
          slug: string;
          name: string;
          default_currency: string;
          default_timezone: string;
          contact_phone: string | null;
          contact_email: string | null;
          opens_at: string | null;
          closes_at: string | null;
          address_line: string | null;
          country: string | null;
          state: string | null;
          city: string | null;
          postal_code: string | null;
          grace_period_days: number;
          week_start: "Monday" | "Sunday";
          deletion_requested_at: string | null;
          logo_url: string | null;
          /** migration 0058 — org-level GST switch. Off by default; a plan
           * with its own gst_enabled falls back to gst_default_percent when
           * its own gst_percent is null. */
          gst_enabled: boolean;
          gst_default_percent: number;
          /** migration 0066 — human-readable business id, e.g. "GG-0926A".
           * Server-generated (BEFORE INSERT trigger), never set by the app. */
          gym_code: string;
          /** migration 0112 — optional slogan under the gym name on receipts
           * and invoices. Null when unset; at most 120 characters. Absent
           * (undefined) at runtime until 0112 is applied, so read it with
           * `?? null`. */
          tagline: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          slug: string;
          name: string;
          default_currency?: string;
          default_timezone?: string;
          contact_phone?: string | null;
          contact_email?: string | null;
          opens_at?: string | null;
          closes_at?: string | null;
          address_line?: string | null;
          country?: string | null;
          state?: string | null;
          city?: string | null;
          postal_code?: string | null;
          grace_period_days?: number;
          week_start?: "Monday" | "Sunday";
          deletion_requested_at?: string | null;
          logo_url?: string | null;
          gst_enabled?: boolean;
          gst_default_percent?: number;
          gym_code?: string;
          tagline?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["organizations"]["Insert"]>;
        Relationships: [];
      };
      gyms: {
        Row: {
          id: string;
          organization_id: string;
          slug: string;
          name: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          slug: string;
          name: string;
        };
        Update: Partial<Database["public"]["Tables"]["gyms"]["Insert"]>;
        Relationships: [];
      };
      branches: {
        Row: {
          id: string;
          organization_id: string;
          gym_id: string;
          name: string;
          timezone: string;
          currency: string;
          status: "active" | "archived";
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          gym_id: string;
          name: string;
          timezone?: string;
          currency?: string;
          status?: "active" | "archived";
        };
        Update: Partial<Database["public"]["Tables"]["branches"]["Insert"]>;
        Relationships: [];
      };
      staff_memberships: {
        Row: {
          id: string;
          organization_id: string;
          user_id: string;
          branch_id: string | null;
          role: "owner" | "staff" | "trainer";
          can_record_payments: boolean;
          can_edit_payments: boolean;
          can_void_payments: boolean;
          email: string;
          first_name: string | null;
          last_name: string | null;
          phone_e164: string | null;
          username: string | null;
          must_change_password: boolean;
          deletion_requested_at: string | null;
          access_status: "invite_pending" | "active" | "disabled";
          invited_at: string | null;
          invitation_message_id: string | null;
          activated_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          user_id: string;
          branch_id?: string | null;
          role: "owner" | "staff" | "trainer";
          can_record_payments?: boolean;
          can_edit_payments?: boolean;
          can_void_payments?: boolean;
          email: string;
          first_name?: string | null;
          last_name?: string | null;
          phone_e164?: string | null;
          username?: string | null;
          must_change_password?: boolean;
          deletion_requested_at?: string | null;
          access_status?: "invite_pending" | "active" | "disabled";
          invited_at?: string | null;
          invitation_message_id?: string | null;
          activated_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["staff_memberships"]["Insert"]>;
        Relationships: [];
      };
      signup_email_otps: {
        Row: {
          user_id: string;
          email: string;
          otp_hash: string;
          sent_at: string;
          expires_at: string;
          attempt_count: number;
          max_attempts: number;
        };
        Insert: {
          user_id: string;
          email: string;
          otp_hash: string;
          sent_at?: string;
          expires_at: string;
          attempt_count?: number;
          max_attempts?: number;
        };
        Update: Partial<{
          user_id: string;
          email: string;
          otp_hash: string;
          sent_at: string;
          expires_at: string;
          attempt_count: number;
          max_attempts: number;
        }>;
        Relationships: [];
      };
      auth_otp_codes: {
        Row: {
          id: string;
          user_id: string;
          phone_number: string;
          otp_hash: string;
          expires_at: string;
          attempt_count: number;
          max_attempts: number;
          consumed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          user_id: string;
          phone_number: string;
          otp_hash: string;
          expires_at: string;
          attempt_count?: number;
          max_attempts?: number;
          consumed_at?: string | null;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["auth_otp_codes"]["Insert"]>;
        Relationships: [];
      };
      staff_invitations: {
        Row: {
          invitation_channel: "email" | "whatsapp";
          phone_auth_user_id: string | null;
          phone_verified_at: string | null;
          id: string;
          organization_id: string;
          organization_name_snapshot: string;
          branch_id: string | null;
          email: string;
          role: "owner" | "staff" | "trainer";
          status: "pending" | "accepted" | "revoked";
          invited_by: string;
          expires_at: string;
          created_at: string;
          accepted_at: string | null;
          revoked_at: string | null;
          /** migration 1012 (admin_myfitdesk repo, shared Supabase project)
           * — set the first time an invitee lands on /invite/accept with a
           * valid session, i.e. the moment the emailed link's token
           * redeemed. Distinct from `status`/`accepted_at`: this fires
           * before the invitee sets a password. */
          email_verified_at: string | null;
          /** migration 1012 — the inviter's own reference snapshot of the
           * name/phone they typed at invite time; never authoritative
           * (the invitee's own values on `staff_memberships` are set fresh
           * at accept time). */
          invited_first_name: string | null;
          invited_last_name: string | null;
          invited_phone: string | null;
          resend_count: number;
          last_resent_at: string | null;
        };
        Insert: {
          id?: string;
          organization_id: string;
          organization_name_snapshot: string;
          branch_id?: string | null;
          email: string;
          role: "owner" | "staff" | "trainer";
          status?: "pending" | "accepted" | "revoked";
          invited_by: string;
          expires_at?: string;
          accepted_at?: string | null;
          revoked_at?: string | null;
          email_verified_at?: string | null;
          invited_first_name?: string | null;
          invited_last_name?: string | null;
          invited_phone?: string | null;
          resend_count?: number;
          last_resent_at?: string | null;
          invitation_channel?: "email" | "whatsapp";
          phone_auth_user_id?: string | null;
          phone_verified_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["staff_invitations"]["Insert"]>;
        Relationships: [];
      };
      members: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          first_name: string;
          last_name: string | null;
          phone_e164: string | null;
          email: string | null;
          status: "active" | "inactive" | "left";
          joined_on: string;
          avatar_url: string | null;
          avatar_path: string | null;
          /** migration 0066 — human-readable business id, e.g. "GG98701A".
           * Server-generated (BEFORE INSERT trigger), never set by the app. */
          member_code: string;
          /** migration 0068 — optional, collected but never required. */
          gender: "male" | "female" | null;
          /** migration 0068 — optional second photo slot, same shape as
           * avatar_url/avatar_path (a bare provider key going forward, a
           * legacy full URL for anything written before this existed). */
          id_card_url: string | null;
          id_card_path: string | null;
          /** migration 0075 — explicit opt-out, defaults false so every
           * existing member keeps being messaged exactly as before this
           * column existed. */
          whatsapp_opt_out: boolean;
          /** migration 0172 — unknown is explicitly not affirmative consent. */
          whatsapp_permission_status: "unknown" | "opted_in" | "opted_out";
          created_at: string;
          updated_at: string;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          first_name: string;
          last_name?: string | null;
          phone_e164?: string | null;
          email?: string | null;
          status?: "active" | "inactive" | "left";
          joined_on?: string;
          avatar_url?: string | null;
          avatar_path?: string | null;
          member_code?: string;
          gender?: "male" | "female" | null;
          id_card_url?: string | null;
          id_card_path?: string | null;
          whatsapp_opt_out?: boolean;
          whatsapp_permission_status?: "unknown" | "opted_in" | "opted_out";
          deleted_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["members"]["Insert"]>;
        Relationships: [];
      };
      plan_groups: {
        Row: {
          id: string;
          organization_id: string;
          gym_id: string;
          name: string;
          status: "active" | "archived";
          is_default: boolean;
          /** migration 0168 — unrestricted is the backwards-compatible
           * default; scheduled requires one matching weekly window. */
          access_mode: "unrestricted" | "scheduled";
          entry_early_minutes: number;
          entry_late_minutes: number;
          access_schedule_revision: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          gym_id: string;
          name: string;
          status?: "active" | "archived";
          is_default?: boolean;
          access_mode?: "unrestricted" | "scheduled";
          entry_early_minutes?: number;
          entry_late_minutes?: number;
          access_schedule_revision?: number;
        };
        Update: Partial<Database["public"]["Tables"]["plan_groups"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0168 — reusable weekly entry windows inherited by every
       * plan and live membership in the group. ISO weekday: Monday=1. */
      plan_group_access_windows: {
        Row: {
          id: string;
          organization_id: string;
          group_id: string;
          start_date: string | null;
          end_date: string | null;
          weekday: number;
          start_time: string;
          end_time: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          group_id: string;
          start_date?: string | null;
          end_date?: string | null;
          weekday: number;
          start_time: string;
          end_time: string;
        };
        Update: Partial<Database["public"]["Tables"]["plan_group_access_windows"]["Insert"]>;
        Relationships: [];
      };
      membership_plans: {
        Row: {
          id: string;
          organization_id: string;
          gym_id: string;
          name: string;
          duration_days: number;
          list_price_minor: number;
          currency: string;
          status: "active" | "archived";
          /** migration 0058 — null gst_percent with gst_enabled true means
           * "use the org's gst_default_percent" (resolved in app code, not
           * stored redundantly here). */
          gst_enabled: boolean;
          gst_percent: number | null;
          /** migration 0067 — every plan belongs to a group; existing plans
           * were backfilled onto their gym's auto-created "General" group. */
          group_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          gym_id: string;
          name: string;
          duration_days: number;
          list_price_minor: number;
          currency?: string;
          status?: "active" | "archived";
          gst_enabled?: boolean;
          gst_percent?: number | null;
          group_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["membership_plans"]["Insert"]>;
        Relationships: [];
      };
      member_subscriptions: {
        Row: {
          id: string;
          organization_id: string;
          member_id: string;
          branch_id: string;
          plan_id: string | null;
          plan_name_snapshot: string;
          start_date: string;
          end_date: string;
          status: "active" | "frozen" | "expired" | "cancelled";
          agreed_price_minor: number;
          list_price_minor: number;
          currency: string;
          price_override_reason: string | null;
          trainer_id: string | null;
          frozen_at: string | null;
          /** migration 0067 — the group this term was sold under, snapshotted
           * at sale time (never re-derived from plan_id, which can move to a
           * different group later without affecting an existing term). Scopes
           * `no_overlapping_terms` so a member can hold one live term PER
           * GROUP concurrently. */
          group_id: string;
          created_at: string;
          updated_at: string;
          deleted_at: string | null;
        };
        Insert: {
          id?: string;
          organization_id: string;
          member_id: string;
          branch_id: string;
          plan_id?: string | null;
          plan_name_snapshot: string;
          start_date: string;
          end_date: string;
          status?: "active" | "frozen" | "expired" | "cancelled";
          agreed_price_minor: number;
          list_price_minor: number;
          currency?: string;
          price_override_reason?: string | null;
          trainer_id?: string | null;
          frozen_at?: string | null;
          group_id: string;
        };
        Update: Partial<Database["public"]["Tables"]["member_subscriptions"]["Insert"]>;
        Relationships: [];
      };
      platform_packages: {
        Row: RecurringPackageFields & {
          id: string;
          code: string;
          name: string;
          description: string | null;
          price_minor: number;
          currency: string;
          // AdminMyFitdesk migration 1008 widened this from a 2-value CHECK
          // to an admin-defined label ("Quarterly" etc, for plan_id-owned
          // rows) — narrowed back to "monthly" | "yearly" here on purpose:
          // every legacy row this app's own code reads (listActivePackages
          // filters plan_id IS NULL) is still exactly one of those two, and
          // narrowing catches a typo if that filter is ever dropped by
          // mistake. New dynamic-plan code reads billing_period as a plain
          // string via its own separate type (see features/billing/queries.ts
          // PlanCycle) rather than through this Row type.
          billing_period: "monthly" | "yearly";
          duration_days: number;
          max_branches: number | null;
          max_members: number | null;
          max_staff: number | null;
          features: string[];
          status: "active" | "archived";
          sort_order: number;
          // AdminMyFitdesk migration 1008. NULL = legacy row (every package
          // this app seeded via 0031/0032/0033). Non-null = one billing
          // cycle of a plan created through AdminMyFitdesk's newer dynamic
          // Plans system — see plans/plan_features/plan_offers below.
          plan_id: string | null;
          is_purchasable: boolean;
          /** Migration 0113. Set only by platform admins. */
          includes_smart_access: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<RecurringPackageFields> & {
          id?: string;
          code: string;
          name: string;
          description?: string | null;
          price_minor: number;
          currency?: string;
          billing_period: "monthly" | "yearly";
          duration_days: number;
          max_branches?: number | null;
          max_members?: number | null;
          max_staff?: number | null;
          features?: string[];
          status?: "active" | "archived";
          sort_order?: number;
          plan_id?: string | null;
          is_purchasable?: boolean;
        };
        Update: Partial<Database["public"]["Tables"]["platform_packages"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "platform_packages_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
        ];
      };
      // AdminMyFitdesk migration 1008 — the dynamic Plans system's parent
      // table. A row here groups one or more platform_packages "billing
      // cycle" rows (plan_id pointing back at it) plus its own
      // plan_features. Read-only from this app's side (RLS: open select to
      // any authenticated user, same as platform_packages_select — no
      // write policy, all writes are AdminMyFitdesk's admin_* RPCs).
      plans: {
        Row: {
          id: string;
          code: string;
          name: string;
          description: string | null;
          status: "active" | "archived";
          is_purchasable: boolean;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          name: string;
          description?: string | null;
          status?: "active" | "archived";
          is_purchasable?: boolean;
          sort_order?: number;
        };
        Update: Partial<Database["public"]["Tables"]["plans"]["Insert"]>;
        Relationships: [];
      };
      // AdminMyFitdesk migration 1008 — a dynamic plan's admin-CRUD'd
      // marketing feature list (display only, no entitlement gating — see
      // that migration's own header comment for why). Read-only here.
      plan_features: {
        Row: {
          id: string;
          plan_id: string;
          name: string;
          description: string | null;
          is_enabled: boolean;
          sort_order: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          plan_id: string;
          name: string;
          description?: string | null;
          is_enabled?: boolean;
          sort_order?: number;
        };
        Update: Partial<Database["public"]["Tables"]["plan_features"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "plan_features_plan_id_fkey";
            columns: ["plan_id"];
            isOneToOne: false;
            referencedRelation: "plans";
            referencedColumns: ["id"];
          },
        ];
      };
      // AdminMyFitdesk migration 1008 — an optional discount on one specific
      // dynamic billing cycle (package_id → platform_packages.id, always a
      // plan_id-owned row). The authoritative payable amount is always
      // computed server-side via plan_effective_price(), never read off
      // this table directly for a real charge.
      plan_offers: {
        Row: {
          id: string;
          package_id: string;
          discount_type: "percent" | "fixed";
          discount_value: number;
          starts_at: string | null;
          expires_at: string | null;
          is_enabled: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          package_id: string;
          discount_type: "percent" | "fixed";
          discount_value: number;
          starts_at?: string | null;
          expires_at?: string | null;
          is_enabled?: boolean;
        };
        Update: Partial<Database["public"]["Tables"]["plan_offers"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "plan_offers_package_id_fkey";
            columns: ["package_id"];
            isOneToOne: false;
            referencedRelation: "platform_packages";
            referencedColumns: ["id"];
          },
        ];
      };
      // AdminMyFitdesk migration 1008 — one-row singleton, the global
      // Legacy/Dynamic switch. Open select to any authenticated user;
      // written only by AdminMyFitdesk's admin_set_billing_model RPC.
      platform_billing_settings: {
        Row: {
          id: boolean;
          billing_model: "legacy" | "dynamic";
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          id?: boolean;
          billing_model?: "legacy" | "dynamic";
          updated_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["platform_billing_settings"]["Insert"]>;
        Relationships: [];
      };
      organization_subscriptions: {
        Row: AutoPayFields & {
          organization_id: string;
          package_id: string | null;
          status: "trialing" | "active" | "cancelled";
          current_period_start: string | null;
          current_period_end: string;
          grace_days: number;
          auto_renew: boolean;
          provider_subscription_id: string | null;
          provider_mandate_id: string | null;
          cancelled_at: string | null;
          // migration 0074 — a package queued to take over at
          // current_period_end, never touching today's access/caps. All
          // three null, or all three set (see that migration's check
          // constraint).
          pending_package_id: string | null;
          pending_period_start: string | null;
          pending_period_end: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Partial<AutoPayFields> & {
          organization_id: string;
          package_id?: string | null;
          status?: "trialing" | "active" | "cancelled";
          current_period_start?: string | null;
          current_period_end: string;
          grace_days?: number;
          auto_renew?: boolean;
          provider_subscription_id?: string | null;
          provider_mandate_id?: string | null;
          cancelled_at?: string | null;
          pending_package_id?: string | null;
          pending_period_start?: string | null;
          pending_period_end?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["organization_subscriptions"]["Insert"]>;
        Relationships: [];
      };
      platform_payments: {
        Row: { provider_subscription_id: string | null; provider_invoice_id: string | null; receipt_claimed_at: string | null; pricing_review_required: boolean } & {
          id: string;
          organization_id: string;
          package_id: string | null;
          amount_minor: number;
          currency: string;
          status: "created" | "succeeded" | "failed" | "refunded" | "cancelled";
          provider: "razorpay";
          provider_order_id: string | null;
          provider_payment_id: string | null;
          provider_metadata: Record<string, unknown> | null;
          invoice_number: string | null;
          period_start: string | null;
          period_end: string | null;
          initiated_by: string | null;
          paid_at: string | null;
          created_at: string;
        };
        Insert: Partial<{ provider_subscription_id: string | null; provider_invoice_id: string | null; receipt_claimed_at: string | null; pricing_review_required: boolean }> & {
          id?: string;
          organization_id: string;
          package_id?: string | null;
          amount_minor: number;
          currency?: string;
          status?: "created" | "succeeded" | "failed" | "refunded" | "cancelled";
          provider?: "razorpay";
          provider_order_id?: string | null;
          provider_payment_id?: string | null;
          provider_metadata?: Record<string, unknown> | null;
          invoice_number?: string | null;
          period_start?: string | null;
          period_end?: string | null;
          initiated_by?: string | null;
          paid_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["platform_payments"]["Insert"]>;
        Relationships: [];
      };
      payments: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          member_id: string;
          subscription_id: string | null;
          amount_minor: number;
          currency: string;
          method: "cash" | "upi" | "card" | "bank_transfer" | "cheque" | "other";
          status: "pending_confirmation" | "succeeded" | "cancelled" | "refunded" | "voided";
          reference: string | null;
          note: string | null;
          idempotency_key: string | null;
          duplicate_override: boolean;
          paid_at: string;
          recorded_by: string | null;
          confirmed_by: string | null;
          confirmed_at: string | null;
          refunded_by: string | null;
          refunded_at: string | null;
          edit_reason: string | null;
          edited_by: string | null;
          edited_at: string | null;
          void_reason: string | null;
          voided_by: string | null;
          voided_at: string | null;
          /** migration 0051 — audit M-2. Set only by cancelPendingPayment;
           * confirmed_by/confirmed_at are reserved for an actual confirm. */
          rejected_by: string | null;
          rejected_at: string | null;
          created_at: string;
          provider: "razorpay" | "phonepe" | null;
          provider_payment_id: string | null;
          provider_order_id: string | null;
          provider_metadata: Record<string, unknown> | null;
          payment_link_id: string | null;
          payment_link_url: string | null;
          invoice_number: string | null;
          /** migration 0043 — the membership this payment is buying, held on
           * the payment row until the money is actually confirmed. Null on
           * every payment that buys no membership, and cleared the moment the
           * term is created (see materialiseRenewalIntent). */
          renewal_plan_id: string | null;
          renewal_plan_name: string | null;
          renewal_duration_days: number | null;
          renewal_start_date: string | null;
          renewal_price_minor: number | null;
          /** migration 0067 — the group the parked renewal term will belong
           * to once materialised (mirrors renewal_plan_id's snapshot
           * reasoning). Null for a payment that isn't buying a membership. */
          renewal_group_id: string | null;
          /** migration 0058 — populated only when the plan sold has
           * gst_enabled; amount_minor keeps meaning exactly what it always
           * has (base + gst) either way, so every existing reader is
           * unaffected. */
          base_amount_minor: number | null;
          gst_percent: number | null;
          gst_amount_minor: number | null;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          member_id: string;
          subscription_id?: string | null;
          amount_minor: number;
          currency?: string;
          method: "cash" | "upi" | "card" | "bank_transfer" | "cheque" | "other";
          status?: "pending_confirmation" | "succeeded" | "cancelled" | "refunded" | "voided";
          reference?: string | null;
          note?: string | null;
          idempotency_key?: string | null;
          duplicate_override?: boolean;
          paid_at?: string;
          recorded_by?: string | null;
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          refunded_by?: string | null;
          refunded_at?: string | null;
          edit_reason?: string | null;
          edited_by?: string | null;
          edited_at?: string | null;
          void_reason?: string | null;
          voided_by?: string | null;
          voided_at?: string | null;
          rejected_by?: string | null;
          rejected_at?: string | null;
          provider?: "razorpay" | "phonepe" | null;
          provider_payment_id?: string | null;
          provider_order_id?: string | null;
          provider_metadata?: Record<string, unknown> | null;
          payment_link_id?: string | null;
          payment_link_url?: string | null;
          invoice_number?: string | null;
          renewal_plan_id?: string | null;
          renewal_plan_name?: string | null;
          renewal_duration_days?: number | null;
          renewal_start_date?: string | null;
          renewal_price_minor?: number | null;
          renewal_group_id?: string | null;
          base_amount_minor?: number | null;
          gst_percent?: number | null;
          gst_amount_minor?: number | null;
        };
        Update: Partial<Database["public"]["Tables"]["payments"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0048 — one row per reminder email the cron has claimed,
       * unique on (subscription_id, kind, due_date). Claimed before the
       * send, so the unique key is the dedupe (audit M-11). Owner-readable;
       * only the cron's service client writes it. */
      reminder_dispatches: {
        Row: {
          id: string;
          organization_id: string;
          subscription_id: string;
          member_id: string;
          kind: "membership_renewal_reminder" | "membership_expired";
          due_date: string;
          status: "sent" | "failed" | "skipped";
          recipient: string | null;
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          subscription_id: string;
          member_id: string;
          kind: "membership_renewal_reminder" | "membership_expired";
          due_date: string;
          status?: "sent" | "failed" | "skipped";
          recipient?: string | null;
          error_message?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["reminder_dispatches"]["Insert"]>;
        Relationships: [];
      };
      bulk_message_templates: {
        Row: {
          organization_id: string;
          due_message: string | null;
          expiring_soon_message: string | null;
          expired_message: string | null;
          updated_at: string;
          updated_by: string | null;
        };
        Insert: {
          organization_id: string;
          due_message?: string | null;
          expiring_soon_message?: string | null;
          expired_message?: string | null;
          updated_at?: string;
          updated_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["bulk_message_templates"]["Insert"]>;
        Relationships: [];
      };
      bulk_communication_runs: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          initiated_by: string;
          channel: "sms" | "whatsapp";
          category: "due" | "expiring_soon" | "expired" | "broadcast";
          message_template: string;
          audience_type: "status" | "group";
          group_id: string | null;
          meta_template_name: string | null;
          template_language: string | null;
          template_category: "utility" | "marketing" | "authentication" | null;
          template_parameter_format: "named" | "positional" | null;
          template_parameters: Record<string, unknown> | null;
          total_recipients: number;
          sent_count: number;
          failed_count: number;
          skipped_no_phone_count: number;
          status: "draft" | "scheduled" | "queuing" | "running" | "completed" | "partially_failed" | "failed" | "cancelled";
          /** 0108 — finite transient campaign preparation retry budget. */
          expansion_failures: number;
          created_at: string;
          completed_at: string | null;
          /** migration 0085 — null for an immediate ("send now") run. */
          scheduled_at: string | null;
          timezone: string;
          credits_required: number | null;
          credits_consumed: number;
          queued_count: number;
          claimed_at: string | null;
          cancelled_at: string | null;
          cancelled_by: string | null;
          error_message: string | null;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          initiated_by: string;
          channel: "sms" | "whatsapp";
          category: "due" | "expiring_soon" | "expired" | "broadcast";
          message_template: string;
          audience_type?: "status" | "group";
          group_id?: string | null;
          meta_template_name?: string | null;
          template_language?: string | null;
          template_category?: "utility" | "marketing" | "authentication" | null;
          template_parameter_format?: "named" | "positional" | null;
          template_parameters?: Record<string, unknown> | null;
          total_recipients?: number;
          sent_count?: number;
          failed_count?: number;
          skipped_no_phone_count?: number;
          status?: "draft" | "scheduled" | "queuing" | "running" | "completed" | "partially_failed" | "failed" | "cancelled";
          expansion_failures?: number;
          completed_at?: string | null;
          scheduled_at?: string | null;
          timezone?: string;
          credits_required?: number | null;
          credits_consumed?: number;
          queued_count?: number;
          claimed_at?: string | null;
          cancelled_at?: string | null;
          cancelled_by?: string | null;
          error_message?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["bulk_communication_runs"]["Insert"]>;
        Relationships: [];
      };
      bulk_communication_recipients: {
        Row: {
          id: string;
          run_id: string;
          organization_id: string;
          member_id: string;
          subscription_id: string | null;
          member_name: string;
          phone_e164: string;
          status: "pending" | "sending" | "sent" | "failed" | "skipped";
          error_message: string | null;
          provider_message_id: string | null;
          attempted_at: string | null;
          /** migration 0072 — set when the row is claimed into 'sending', read
           * by claim_bulk_communication_recipients to recover a claim
           * abandoned by a crashed batch. Null while pending. */
          claimed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          run_id: string;
          organization_id: string;
          member_id: string;
          subscription_id?: string | null;
          member_name: string;
          phone_e164: string;
          status?: "pending" | "sending" | "sent" | "failed" | "skipped";
          error_message?: string | null;
          provider_message_id?: string | null;
          attempted_at?: string | null;
          claimed_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["bulk_communication_recipients"]["Insert"]>;
        Relationships: [];
      };
      communication_groups: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          name: string;
          description: string | null;
          created_by: string;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          name: string;
          description?: string | null;
          created_by: string;
        };
        Update: Partial<Database["public"]["Tables"]["communication_groups"]["Insert"]>;
        Relationships: [];
      };
      communication_group_members: {
        Row: {
          group_id: string;
          organization_id: string;
          member_id: string;
          added_at: string;
        };
        Insert: {
          group_id: string;
          organization_id: string;
          member_id: string;
          added_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["communication_group_members"]["Insert"]>;
        Relationships: [];
      };
      notification_preferences: {
        Row: {
          organization_id: string;
          renewal_reminders_enabled: boolean;
          payment_reminders_enabled: boolean;
          weekly_digest_enabled: boolean;
          default_channel: "WhatsApp" | "SMS";
          /** migration 0048 — when the reminders cron last got as far as
           * this organization. A value that stops moving is how a job that
           * silently stopped running becomes visible (audit M-11). */
          reminders_last_run_at: string | null;
          /** migration 0050 — the gym's own calendar date the weekly owner
           * digest was last sent on. A date, not a timestamp: the daily
           * cron compares it against the gym's local date (audit M-10). */
          digest_last_sent_on: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          organization_id: string;
          renewal_reminders_enabled?: boolean;
          payment_reminders_enabled?: boolean;
          weekly_digest_enabled?: boolean;
          default_channel?: "WhatsApp" | "SMS";
          reminders_last_run_at?: string | null;
          digest_last_sent_on?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["notification_preferences"]["Insert"]>;
        Relationships: [];
      };
      account_profile_photos: {
        Row: { user_id: string; revision: string; photo: string };
        Insert: { user_id: string; revision: string; photo: string };
        Update: Partial<Database["public"]["Tables"]["account_profile_photos"]["Insert"]>;
        Relationships: [];
      };
      user_preferences: {
        Row: {
          user_id: string;
          profile_photo_revision: string | null;
          bell_show_expiring: boolean;
          bell_show_pending_payments: boolean;
          weekly_digest_opt_in: boolean;
          show_plan_usage_widget: boolean;
          hide_financial_amounts: boolean;
          members_page_size: number;
          whatsapp_history_page_size: number;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          profile_photo_revision?: string | null;
          bell_show_expiring?: boolean;
          bell_show_pending_payments?: boolean;
          weekly_digest_opt_in?: boolean;
          show_plan_usage_widget?: boolean;
          hide_financial_amounts?: boolean;
          members_page_size?: number;
          whatsapp_history_page_size?: number;
        };
        Update: Partial<Database["public"]["Tables"]["user_preferences"]["Insert"]>;
        Relationships: [];
      };
      whatsapp_integrations: {
        Row: {
          id: string;
          organization_id: string;
          status: "connected" | "disconnected" | "error";
          waba_id: string | null;
          phone_number_id: string | null;
          business_name: string | null;
          business_id: string | null;
          phone_number_e164: string | null;
          phone_registered_at: string | null;
          token_expires_at: string | null;
          last_error: string | null;
          connected_by: string | null;
          connected_at: string | null;
          disconnected_at: string | null;
          expiry_reminder_enabled: boolean;
          expiry_reminder_days: number;
          auto_notifications_enabled: boolean;
          expired_reminder_enabled: boolean;
          receipt_enabled: boolean;
          /** migration 0111 */
          invoice_enabled: boolean;
          welcome_enabled: boolean;
          last_webhook_at: string | null;
          last_reminder_scan_at: string | null;
          last_reminder_queued: number | null;
          last_reminder_skipped: number | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          status?: "connected" | "disconnected" | "error";
          waba_id?: string | null;
          phone_number_id?: string | null;
          business_name?: string | null;
          business_id?: string | null;
          phone_number_e164?: string | null;
          phone_registered_at?: string | null;
          token_expires_at?: string | null;
          last_error?: string | null;
          connected_by?: string | null;
          connected_at?: string | null;
          disconnected_at?: string | null;
          expiry_reminder_enabled?: boolean;
          expiry_reminder_days?: number;
          auto_notifications_enabled?: boolean;
          expired_reminder_enabled?: boolean;
          receipt_enabled?: boolean;
          invoice_enabled?: boolean;
          welcome_enabled?: boolean;
          last_webhook_at?: string | null;
          last_reminder_scan_at?: string | null;
          last_reminder_queued?: number | null;
          last_reminder_skipped?: number | null;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_integrations"]["Insert"]>;
        Relationships: [];
      };
      owner_whatsapp_automation_settings: {
        Row: {
          saas_receipts_enabled: boolean;
          organization_id: string;
          daily_brief_enabled: boolean;
          daily_brief_time: string;
          inactivity_alerts_enabled: boolean;
          low_credit_alerts_enabled: boolean;
          low_credit_thresholds: number[];
          created_at: string;
          updated_at: string;
        };
        Insert: {
          saas_receipts_enabled?: boolean;
          organization_id: string;
          daily_brief_enabled?: boolean;
          daily_brief_time?: string;
          inactivity_alerts_enabled?: boolean;
          low_credit_alerts_enabled?: boolean;
          low_credit_thresholds?: number[];
        };
        Update: Partial<Database["public"]["Tables"]["owner_whatsapp_automation_settings"]["Insert"]>;
        Relationships: [];
      };
      owner_activity_state: {
        Row: {
          organization_id: string;
          owner_user_id: string;
          last_active_at: string;
          inactivity_cycle_started_at: string;
          updated_at: string;
        };
        Insert: {
          organization_id: string;
          owner_user_id: string;
          last_active_at?: string;
          inactivity_cycle_started_at?: string;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["owner_activity_state"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0076 — one row, platform-wide (id is always 'singleton').
       * Readable by any signed-in user (no tenant data); written only by the
       * cron routes' service-role client. */
      whatsapp_platform_status: {
        Row: {
          id: string;
          last_reminder_cron_at: string | null;
          last_reminder_cron_organizations: number | null;
          last_queue_drain_at: string | null;
          last_queue_drain_sent: number | null;
          last_queue_drain_failed: number | null;
          last_queue_drain_skipped: number | null;
          last_queue_drain_batches: number | null;
          // migration 0082
          managed_webhook_subscribed_at: string | null;
          managed_webhook_subscription_error: string | null;
          last_owner_notification_scan_at: string | null;
          last_owner_notification_queued: number | null;
          last_owner_notification_skipped: number | null;
          updated_at: string;
        };
        Insert: {
          id?: string;
          last_reminder_cron_at?: string | null;
          last_reminder_cron_organizations?: number | null;
          last_queue_drain_at?: string | null;
          last_queue_drain_sent?: number | null;
          last_queue_drain_failed?: number | null;
          last_queue_drain_skipped?: number | null;
          last_queue_drain_batches?: number | null;
          managed_webhook_subscribed_at?: string | null;
          managed_webhook_subscription_error?: string | null;
          last_owner_notification_scan_at?: string | null;
          last_owner_notification_queued?: number | null;
          last_owner_notification_skipped?: number | null;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_platform_status"]["Insert"]>;
        Relationships: [];
      };
      whatsapp_messages: {
        Row: {
          id: string;
          organization_id: string;
          member_id: string | null;
          phone_number_e164: string;
          template_name: string | null;
          message_type: "template" | "text";
          direction: "outbound" | "inbound";
          status: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped";
          meta_message_id: string | null;
          error_code: string | null;
          error_message: string | null;
          sent_at: string | null;
          /** Migration 0117: signed webhook confirmation, distinct from API acceptance. */
          sent_confirmed_at: string | null;
          delivered_at: string | null;
          read_at: string | null;
          created_at: string;
          attempts: number;
          max_attempts: number;
          next_attempt_at: string | null;
          locked_at: string | null;
          category: "utility" | "marketing" | "authentication";
          credits_used: number;
          failed_meta_message_ids: string[];
          payload: Record<string, unknown> | null;
          origin: "single" | "bulk" | "cron_reminder" | "auto_receipt" | "auto_invoice" | "auto_welcome" | "owner_notification" | "webhook_inbound";
          reminder_due_date: string | null;
          reminder_offset_days: number | null;
          subscription_id: string | null;
          payment_id: string | null;
          /** migration 0111 — the product-sale invoice an auto_invoice row delivers. */
          invoice_id: string | null;
          failed_at: string | null;
          /** migration 0075 — which number actually sent this message. Null
           * for a pre-0075 row or one that never reached a send attempt. */
          sender_mode: "own_waba" | "managed" | null;
          /** migration 0075 — this app's own internal template key, distinct
           * from template_name (the literal Meta template name, which can
           * differ by sender_mode). Null for a pre-0075 row. */
          template_key: string | null;
          bulk_run_id: string | null;
          bulk_recipient_id: string | null;
          recipient_user_id: string | null;
          recipient_role: "owner" | "staff" | "trainer" | null;
          notification_type: string | null;
          scheduled_for: string | null;
          idempotency_key: string | null;
          deep_link: string | null;
          web_fallback_url: string | null;
        };
        Insert: {
          id?: string;
          organization_id: string;
          member_id?: string | null;
          phone_number_e164: string;
          template_name?: string | null;
          message_type?: "template" | "text";
          direction?: "outbound" | "inbound";
          status?: "queued" | "processing" | "sent" | "delivered" | "read" | "failed" | "skipped";
          meta_message_id?: string | null;
          error_code?: string | null;
          error_message?: string | null;
          sent_at?: string | null;
          sent_confirmed_at?: string | null;
          delivered_at?: string | null;
          read_at?: string | null;
          attempts?: number;
          max_attempts?: number;
          next_attempt_at?: string | null;
          locked_at?: string | null;
          category?: "utility" | "marketing" | "authentication";
          credits_used?: number;
          failed_meta_message_ids?: string[];
          payload?: Record<string, unknown> | null;
          origin?: "single" | "bulk" | "cron_reminder" | "auto_receipt" | "auto_invoice" | "auto_welcome" | "owner_notification" | "webhook_inbound";
          reminder_due_date?: string | null;
          reminder_offset_days?: number | null;
          subscription_id?: string | null;
          payment_id?: string | null;
          invoice_id?: string | null;
          failed_at?: string | null;
          sender_mode?: "own_waba" | "managed" | null;
          template_key?: string | null;
          bulk_run_id?: string | null;
          bulk_recipient_id?: string | null;
          recipient_user_id?: string | null;
          recipient_role?: "owner" | "staff" | "trainer" | null;
          notification_type?: string | null;
          scheduled_for?: string | null;
          idempotency_key?: string | null;
          deep_link?: string | null;
          web_fallback_url?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_messages"]["Insert"]>;
        Relationships: [];
      };
      whatsapp_contact_preferences: {
        Row: {
          organization_id: string;
          phone_e164: string;
          status: "unknown" | "opted_in" | "opted_out";
          source: "manual_member" | "manual_lead" | "inbound_stop" | "legacy_member_opt_out";
          subject_type: "member" | "lead" | null;
          subject_id: string | null;
          updated_by: string | null;
          updated_at: string;
        };
        Insert: {
          organization_id: string;
          phone_e164: string;
          status: "unknown" | "opted_in" | "opted_out";
          source: "manual_member" | "manual_lead" | "inbound_stop" | "legacy_member_opt_out";
          subject_type?: "member" | "lead" | null;
          subject_id?: string | null;
          updated_by?: string | null;
          updated_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_contact_preferences"]["Insert"]>;
        Relationships: [];
      };
      whatsapp_contact_preference_events: {
        Row: {
          id: string;
          organization_id: string;
          phone_e164: string;
          previous_status: "unknown" | "opted_in" | "opted_out" | null;
          new_status: "unknown" | "opted_in" | "opted_out";
          source: "manual_member" | "manual_lead" | "inbound_stop" | "legacy_member_opt_out";
          subject_type: "member" | "lead" | null;
          subject_id: string | null;
          actor_user_id: string | null;
          inbound_meta_message_id: string | null;
          occurred_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          phone_e164: string;
          previous_status?: "unknown" | "opted_in" | "opted_out" | null;
          new_status: "unknown" | "opted_in" | "opted_out";
          source: "manual_member" | "manual_lead" | "inbound_stop" | "legacy_member_opt_out";
          subject_type?: "member" | "lead" | null;
          subject_id?: string | null;
          actor_user_id?: string | null;
          inbound_meta_message_id?: string | null;
          occurred_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_contact_preference_events"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0062 — one row per org, lazily created. Mutated only via
       * consume_whatsapp_credits/purchase_whatsapp_credits (SECURITY
       * DEFINER); no client write policy exists on this table. */
      whatsapp_credit_balances: {
        Row: {
          organization_id: string;
          balance: number;
          purchased_total: number;
          used_total: number;
          updated_at: string;
        };
        Insert: {
          organization_id: string;
          balance?: number;
          purchased_total?: number;
          used_total?: number;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_credit_balances"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0062 — the ledger; owner-only select, no client writes.
       * `purchase_id` (migration 0065) links a 'purchase' row back to the
       * real, Razorpay-verified payment that funded it. */
      whatsapp_credit_transactions: {
        Row: {
          id: string;
          organization_id: string;
          delta: number;
          reason: "purchase" | "consumption" | "adjustment" | "refund";
          message_id: string | null;
          purchase_id: string | null;
          refunded_transaction_id: string | null;
          balance_after: number;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          delta: number;
          reason: "purchase" | "consumption" | "adjustment" | "refund";
          message_id?: string | null;
          purchase_id?: string | null;
          refunded_transaction_id?: string | null;
          balance_after: number;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_credit_transactions"]["Insert"]>;
        Relationships: [
          {
            foreignKeyName: "whatsapp_credit_transactions_purchase_id_fkey";
            columns: ["purchase_id"];
            isOneToOne: false;
            referencedRelation: "whatsapp_credit_purchases";
            referencedColumns: ["id"];
          },
        ];
      };
      /** migration 0065 — the two-package price list (₹1,000 → 5,000
       * credits, ₹5,000 → 25,000 credits). Not org-scoped, readable by any
       * signed-in user, no client write policy. */
      whatsapp_credit_packages: {
        Row: {
          id: string;
          code: string;
          name: string;
          credits: number;
          price_minor: number;
          currency: string;
          status: "active" | "archived";
          sort_order: number;
          created_at: string;
        };
        Insert: {
          id?: string;
          code: string;
          name: string;
          credits: number;
          price_minor: number;
          currency?: string;
          status?: "active" | "archived";
          sort_order?: number;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_credit_packages"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0065 — the money log: one row per checkout attempt
       * against MyFitDesk's own Razorpay account. Owner-only select, no
       * client write policy — only the service-role checkout/verify action
       * and the billing webhook write this, same shape as platform_payments. */
      whatsapp_credit_purchases: {
        Row: {
          id: string;
          organization_id: string;
          package_id: string | null;
          credits: number;
          amount_minor: number;
          currency: string;
          status: "created" | "succeeded" | "failed";
          provider: "razorpay";
          provider_order_id: string | null;
          provider_payment_id: string | null;
          provider_metadata: Record<string, unknown> | null;
          initiated_by: string | null;
          paid_at: string | null;
          /** migration 0106 — MFD-YYYY-NNNNN, from the platform invoice sequence. */
          invoice_number: string | null;
          receipt_claimed_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          package_id?: string | null;
          credits: number;
          amount_minor: number;
          currency?: string;
          status?: "created" | "succeeded" | "failed";
          provider?: "razorpay";
          provider_order_id?: string | null;
          provider_payment_id?: string | null;
          provider_metadata?: Record<string, unknown> | null;
          initiated_by?: string | null;
          paid_at?: string | null;
          invoice_number?: string | null;
          receipt_claimed_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_credit_purchases"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0062 — global reference data (not org-scoped); readable
       * by any signed-in user, no client write policy. */
      whatsapp_credit_rates: {
        Row: {
          category: "utility" | "marketing" | "authentication";
          credits_cost: number;
          updated_at: string;
        };
        Insert: {
          category: "utility" | "marketing" | "authentication";
          credits_cost?: number;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_credit_rates"]["Insert"]>;
        Relationships: [];
      };
      email_log: {
        Row: {
          id: string;
          organization_id: string;
          member_id: string | null;
          recipient: string;
          email_type:
            | "welcome_member"
            | "membership_created"
            | "membership_renewal_reminder"
            | "membership_expired"
            | "payment_successful"
            | "payment_failed"
            | "payment_receipt"
            | "gym_owner_notification"
            | "test";
          subject: string;
          status: "sent" | "failed";
          provider_message_id: string | null;
          error_message: string | null;
          sent_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          member_id?: string | null;
          recipient: string;
          email_type:
            | "welcome_member"
            | "membership_created"
            | "membership_renewal_reminder"
            | "membership_expired"
            | "payment_successful"
            | "payment_failed"
            | "payment_receipt"
            | "gym_owner_notification"
            | "test";
          subject: string;
          status: "sent" | "failed";
          provider_message_id?: string | null;
          error_message?: string | null;
          sent_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["email_log"]["Insert"]>;
        Relationships: [];
      };
      notifications: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string | null;
          type: string;
          title: string;
          description: string | null;
          entity_type: string | null;
          entity_id: string | null;
          created_by: string | null;
          read_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id?: string | null;
          type: string;
          title: string;
          description?: string | null;
          entity_type?: string | null;
          entity_id?: string | null;
          created_by?: string | null;
          read_at?: string | null;
          created_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["notifications"]["Insert"]>;
        Relationships: [];
      };
      notification_reads: {
        Row: {
          notification_id: string;
          user_id: string;
          read_at: string;
        };
        Insert: {
          notification_id: string;
          user_id: string;
          read_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["notification_reads"]["Insert"]>;
        // The FK has to be described here (not left as []) or postgrest-js
        // can't resolve the `notifications -> notification_reads` embed and
        // collapses the row type to `never` — see CLAUDE.md's note on this
        // file being hand-authored.
        Relationships: [
          {
            foreignKeyName: "notification_reads_notification_id_fkey";
            columns: ["notification_id"];
            isOneToOne: false;
            referencedRelation: "notifications";
            referencedColumns: ["id"];
          },
        ];
      };
      /** migration 0061 — per-(user, organization, category) "last viewed"
       * marks backing the Financial Reports sidebar's live badges. No
       * embed anywhere reaches this from another table, so Relationships
       * stays empty (unlike notification_reads above). */
      report_category_views: {
        Row: {
          user_id: string;
          organization_id: string;
          category: string;
          last_viewed_at: string;
        };
        Insert: {
          user_id: string;
          organization_id: string;
          category: string;
          last_viewed_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["report_category_views"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0046 — the encrypted gateway secrets, split off
       * payment_gateway_integrations so a staff `select=*` can no longer
       * reach them (audit M-14). Owner-only RLS. */
      payment_gateway_secrets: {
        Row: {
          organization_id: string;
          key_secret_encrypted: string | null;
          webhook_secret_encrypted: string | null;
          updated_at: string;
        };
        Insert: {
          organization_id: string;
          key_secret_encrypted?: string | null;
          webhook_secret_encrypted?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["payment_gateway_secrets"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0046 — same split for the WhatsApp access token. */
      whatsapp_secrets: {
        Row: {
          organization_id: string;
          access_token_encrypted: string | null;
          updated_at: string;
        };
        Insert: {
          organization_id: string;
          access_token_encrypted?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_secrets"]["Insert"]>;
        Relationships: [];
      };
      payment_gateway_integrations: {
        Row: {
          id: string;
          organization_id: string;
          provider: "razorpay" | "phonepe";
          status: "connected" | "disconnected" | "error";
          key_id: string | null;
          last_error: string | null;
          connected_by: string | null;
          connected_at: string | null;
          disconnected_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          provider: "razorpay" | "phonepe";
          status?: "connected" | "disconnected" | "error";
          key_id?: string | null;
          last_error?: string | null;
          connected_by?: string | null;
          connected_at?: string | null;
          disconnected_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["payment_gateway_integrations"]["Insert"]>;
        Relationships: [];
      };
      document_sequences: {
        Row: {
          organization_id: string;
          branch_id: string;
          doc_type: string;
          period_key: string;
          prefix: string;
          next_value: number;
          padding: number;
        };
        Insert: {
          organization_id: string;
          branch_id: string;
          doc_type: string;
          period_key?: string;
          prefix: string;
          next_value?: number;
          padding?: number;
        };
        Update: Partial<Database["public"]["Tables"]["document_sequences"]["Insert"]>;
        Relationships: [];
      };
      payment_provider_events: {
        Row: { processing_started_at: string | null } & {
          id: string;
          provider: string;
          provider_event_id: string;
          event_type: string;
          payload: Record<string, unknown>;
          signature_verified: boolean;
          organization_id: string | null;
          processed_at: string | null;
          processing_error: string | null;
          attempts: number;
          received_at: string;
        };
        Insert: Partial<{ processing_started_at: string | null }> & {
          id?: string;
          provider: string;
          provider_event_id: string;
          event_type: string;
          payload: Record<string, unknown>;
          signature_verified: boolean;
          organization_id?: string | null;
          processed_at?: string | null;
          processing_error?: string | null;
          attempts?: number;
          received_at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["payment_provider_events"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0042 — H-9. Written only by app.write_audit() (a trigger
       * on payments/member_subscriptions/membership_plans/staff_memberships);
       * owner-only read via audit_log_select_owner, no client insert/update/
       * delete policy at all. */
      audit_log: {
        Row: {
          id: number;
          organization_id: string;
          actor_id: string | null;
          actor_role: string | null;
          action: "INSERT" | "UPDATE" | "DELETE";
          table_name: string;
          record_id: string | null;
          before: Record<string, unknown> | null;
          after: Record<string, unknown> | null;
          changed_fields: string[] | null;
          at: string;
        };
        Insert: {
          id?: number;
          organization_id: string;
          actor_id?: string | null;
          actor_role?: string | null;
          action: "INSERT" | "UPDATE" | "DELETE";
          table_name: string;
          record_id?: string | null;
          before?: Record<string, unknown> | null;
          after?: Record<string, unknown> | null;
          changed_fields?: string[] | null;
          at?: string;
        };
        Update: Partial<Database["public"]["Tables"]["audit_log"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0058 — branch-scoped product catalogue. current_stock and
       * average_cost_minor are never written directly by the app; only the
       * three record_inventory_* functions change them, as a side effect of
       * a row in inventory_transactions. */
      inventory_products: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          name: string;
          /** migration 0066 — human-readable business id, e.g. "PROD-000001".
           * Server-generated (BEFORE INSERT trigger), never set by the app. */
          product_code: string;
          /** One of the five keys in features/inventory/categories.ts
           * (migration 0060's check constraint). */
          category: ProductCategoryKey;
          sku: string | null;
          description: string | null;
          supplier: string | null;
          purchase_price_minor: number;
          selling_price_minor: number;
          currency: string;
          gst_enabled: boolean;
          gst_percent: number | null;
          current_stock: number;
          average_cost_minor: number;
          low_stock_threshold: number;
          expiry_date: string | null;
          status: "active" | "inactive";
          /** R2 object key of the compressed photo — never a URL (0060). */
          image_path: string | null;
          /** Soft delete (0060) — history rows keep referencing the product. */
          deleted_at: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          name: string;
          product_code?: string;
          category?: ProductCategoryKey;
          sku?: string | null;
          description?: string | null;
          supplier?: string | null;
          purchase_price_minor?: number;
          selling_price_minor?: number;
          currency?: string;
          gst_enabled?: boolean;
          gst_percent?: number | null;
          current_stock?: number;
          average_cost_minor?: number;
          low_stock_threshold?: number;
          expiry_date?: string | null;
          status?: "active" | "inactive";
          image_path?: string | null;
          deleted_at?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["inventory_products"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0058 — insert-only from record_inventory_purchase; no
       * insert/update/delete RLS policy exists for any client role. */
      inventory_purchases: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          product_id: string;
          quantity: number;
          unit_cost_minor: number;
          total_cost_minor: number;
          gst_percent: number | null;
          gst_amount_minor: number;
          currency: string;
          supplier: string | null;
          purchase_date: string | null;
          expiry_date: string | null;
          remaining_quantity: number;
          reference: string | null;
          notes: string | null;
          expense_id: string | null;
          receipt_path: string | null;
          idempotency_key: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          product_id: string;
          quantity: number;
          unit_cost_minor: number;
          total_cost_minor: number;
          gst_percent?: number | null;
          gst_amount_minor?: number;
          currency?: string;
          supplier?: string | null;
          purchase_date?: string | null;
          expiry_date?: string | null;
          remaining_quantity?: number;
          reference?: string | null;
          notes?: string | null;
          expense_id?: string | null;
          receipt_path?: string | null;
          idempotency_key?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["inventory_purchases"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0058 — insert-only from record_inventory_sale.
       * unit_cost_minor/total_cost_minor are the COGS snapshot taken at the
       * moment of sale (moving average cost), never recomputed later. */
      /** migration 0110 — one header per customer transaction; each cart line is
       * an inventory_sales row pointing back at it. Written only by
       * record_inventory_invoice (no client insert/update/delete policy). */
      inventory_invoices: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          invoice_number: string;
          member_id: string | null;
          customer_name: string | null;
          customer_code: string | null;
          customer_phone: string | null;
          payment_method: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
          sale_date: string;
          notes: string | null;
          subtotal_minor: number;
          discount_minor: number;
          base_amount_minor: number;
          gst_amount_minor: number;
          total_minor: number;
          currency: string;
          idempotency_key: string | null;
          request_payload: Json | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          invoice_number: string;
          member_id?: string | null;
          customer_name?: string | null;
          customer_code?: string | null;
          customer_phone?: string | null;
          payment_method: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
          sale_date: string;
          notes?: string | null;
          subtotal_minor?: number;
          discount_minor?: number;
          base_amount_minor?: number;
          gst_amount_minor?: number;
          total_minor?: number;
          currency?: string;
          idempotency_key?: string | null;
          request_payload?: Json | null;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["inventory_invoices"]["Insert"]>;
        Relationships: [];
      };
      inventory_sales: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          product_id: string;
          member_id: string | null;
          quantity: number;
          unit_price_minor: number;
          discount_minor: number;
          gst_percent: number | null;
          gst_amount_minor: number;
          base_amount_minor: number;
          final_amount_minor: number;
          unit_cost_minor: number;
          total_cost_minor: number;
          currency: string;
          payment_method: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
          sale_date: string;
          notes: string | null;
          idempotency_key: string | null;
          /** migration 0110 — the invoice this line belongs to. */
          invoice_id: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          product_id: string;
          member_id?: string | null;
          quantity: number;
          unit_price_minor: number;
          discount_minor?: number;
          gst_percent?: number | null;
          gst_amount_minor?: number;
          base_amount_minor: number;
          final_amount_minor: number;
          unit_cost_minor: number;
          total_cost_minor: number;
          currency?: string;
          payment_method: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
          sale_date?: string;
          notes?: string | null;
          idempotency_key?: string | null;
          invoice_id?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["inventory_sales"]["Insert"]>;
        // Described (not left as []) so postgrest-js can resolve the
        // `inventory_sales -> inventory_products` embed used by
        // listRecentSales — same reasoning as notification_reads' own
        // Relationships entry above.
        Relationships: [
          {
            foreignKeyName: "inventory_sales_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "inventory_products";
            referencedColumns: ["id"];
          },
        ];
      };
      /** migration 0058 — the append-only stock ledger. "Never treat stock
       * as one editable number": every current_stock change on
       * inventory_products has a matching row here, written inside the same
       * SECURITY DEFINER function that changed the stock. No update/delete
       * policy exists for any client role. */
      inventory_returns: {
        Row: {
          id: string; organization_id: string; branch_id: string; product_id: string; sale_id: string;
          quantity: number; restock: boolean; base_amount_minor: number; gst_amount_minor: number;
          refund_amount_minor: number; discount_minor: number; total_cost_minor: number; currency: string;
          payment_method: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
          return_date: string; reason: string; idempotency_key: string; request_payload: Json;
          created_by: string | null; created_at: string;
        };
        Insert: Database["public"]["Tables"]["inventory_returns"]["Row"];
        Update: Partial<Database["public"]["Tables"]["inventory_returns"]["Row"]>;
        Relationships: [];
      };
      inventory_batch_allocations: {
        Row: { id: string; organization_id: string; branch_id: string; product_id: string;
          transaction_id: number; purchase_id: string | null; quantity_change: number; returned_quantity: number };
        Insert: Database["public"]["Tables"]["inventory_batch_allocations"]["Row"];
        Update: Partial<Database["public"]["Tables"]["inventory_batch_allocations"]["Row"]>;
        Relationships: [];
      };
      inventory_transactions: {
        Row: {
          id: number;
          organization_id: string;
          branch_id: string;
          product_id: string;
          transaction_type: "purchase" | "sale" | "adjustment" | "damaged" | "expired" | "return";
          quantity_change: number;
          stock_before: number;
          stock_after: number;
          unit_cost_minor: number | null;
          reference_table: "inventory_purchases" | "inventory_sales" | null;
          reference_id: string | null;
          reason: string | null;
          idempotency_key: string | null;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: number;
          organization_id: string;
          branch_id: string;
          product_id: string;
          transaction_type: "purchase" | "sale" | "adjustment" | "damaged" | "expired" | "return";
          quantity_change: number;
          stock_before: number;
          stock_after: number;
          unit_cost_minor?: number | null;
          reference_table?: "inventory_purchases" | "inventory_sales" | null;
          reference_id?: string | null;
          reason?: string | null;
          idempotency_key?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["inventory_transactions"]["Insert"]>;
        // Described (not left as []) so postgrest-js can resolve the
        // `inventory_transactions -> inventory_products` embed used by
        // listBranchTransactions (Financial Reports' Stock Movement report)
        // — same reasoning as inventory_sales' own Relationships entry above.
        Relationships: [
          {
            foreignKeyName: "inventory_transactions_product_id_fkey";
            columns: ["product_id"];
            isOneToOne: false;
            referencedRelation: "inventory_products";
            referencedColumns: ["id"];
          },
        ];
      };
      /** migration 0058 — owner-only. A recurring template's own generated
       * occurrences carry is_recurring_generated/recurring_expense_id. */
      expenses: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          category: string;
          amount_minor: number;
          gst_enabled: boolean;
          gst_percent: number | null;
          gst_amount_minor: number;
          total_amount_minor: number;
          currency: string;
          expense_date: string;
          vendor: string | null;
          payment_method: "cash" | "upi" | "card" | "bank_transfer" | "cheque" | null;
          description: string | null;
          notes: string | null;
          is_recurring_generated: boolean;
          recurring_expense_id: string | null;
          receipt_url: string | null;
          receipt_path: string | null;
          payee_staff_membership_id: string | null;
          payee_name: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          category: string;
          amount_minor: number;
          gst_enabled?: boolean;
          gst_percent?: number | null;
          gst_amount_minor?: number;
          total_amount_minor: number;
          currency?: string;
          expense_date: string;
          vendor?: string | null;
          payment_method?: "cash" | "upi" | "card" | "bank_transfer" | "cheque" | null;
          description?: string | null;
          notes?: string | null;
          is_recurring_generated?: boolean;
          recurring_expense_id?: string | null;
          receipt_url?: string | null;
          receipt_path?: string | null;
          payee_staff_membership_id?: string | null;
          payee_name?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["expenses"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0058 — owner-only. A template only; generating the
       * actual expenses table row happens in the recurring-expenses cron
       * route (see recurring_expense_dispatches). */
      recurring_expenses: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          category: string;
          amount_minor: number;
          gst_enabled: boolean;
          gst_percent: number | null;
          currency: string;
          frequency: "weekly" | "monthly" | "yearly";
          start_date: string;
          end_date: string | null;
          vendor: string | null;
          description: string | null;
          active: boolean;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          category: string;
          amount_minor: number;
          gst_enabled?: boolean;
          gst_percent?: number | null;
          currency?: string;
          frequency: "weekly" | "monthly" | "yearly";
          start_date: string;
          end_date?: string | null;
          vendor?: string | null;
          description?: string | null;
          active?: boolean;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["recurring_expenses"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0058 — same claim-before-generate dedupe shape as
       * reminder_dispatches (0048): a row here is inserted BEFORE its
       * expense is created, and the unique index on
       * (recurring_expense_id, period_key) is the whole dedupe guarantee.
       * Owner-readable; only the cron's service client writes it. */
      recurring_expense_dispatches: {
        Row: {
          id: string;
          organization_id: string;
          recurring_expense_id: string;
          period_key: string;
          expense_id: string | null;
          status: "generated" | "failed";
          error_message: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          recurring_expense_id: string;
          period_key: string;
          expense_id?: string | null;
          status?: "generated" | "failed";
          error_message?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["recurring_expense_dispatches"]["Insert"]>;
        Relationships: [];
      };
      /** migration 0058 — owner+staff, branch-scoped; no trainer access. */
      leads: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          name: string;
          phone_e164: string | null;
          email: string | null;
          age: number | null;
          gender: "male" | "female" | "other" | null;
          source:
            | "walk_in"
            | "instagram"
            | "facebook"
            | "website"
            | "whatsapp"
            | "referral"
            | "advertisement"
            | "other";
          interested_plan_id: string | null;
          interested_service: string | null;
          assigned_staff_id: string | null;
          status: "new" | "contacted" | "follow_up" | "trial" | "converted" | "lost";
          expected_joining_date: string | null;
          follow_up_date: string | null;
          notes: string | null;
          last_contacted_at: string | null;
          converted_at: string | null;
          converted_member_id: string | null;
          whatsapp_permission_status: "unknown" | "opted_in" | "opted_out";
          whatsapp_opt_out: boolean;
          lost_reason:
            | "too_expensive"
            | "joined_another_gym"
            | "not_interested"
            | "no_response"
            | "location_issue"
            | "timing_issue"
            | "other"
            | null;
          lost_reason_note: string | null;
          follow_up_completed_at: string | null;
          referred_by_member_id: string | null;
          referred_by_name: string | null;
          created_by: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          name: string;
          phone_e164?: string | null;
          email?: string | null;
          age?: number | null;
          gender?: "male" | "female" | "other" | null;
          source:
            | "walk_in"
            | "instagram"
            | "facebook"
            | "website"
            | "whatsapp"
            | "referral"
            | "advertisement"
            | "other";
          interested_plan_id?: string | null;
          interested_service?: string | null;
          assigned_staff_id?: string | null;
          status?: "new" | "contacted" | "follow_up" | "trial" | "converted" | "lost";
          expected_joining_date?: string | null;
          follow_up_date?: string | null;
          notes?: string | null;
          last_contacted_at?: string | null;
          converted_at?: string | null;
          converted_member_id?: string | null;
          whatsapp_permission_status?: "unknown" | "opted_in" | "opted_out";
          whatsapp_opt_out?: boolean;
          lost_reason?:
            | "too_expensive"
            | "joined_another_gym"
            | "not_interested"
            | "no_response"
            | "location_issue"
            | "timing_issue"
            | "other"
            | null;
          lost_reason_note?: string | null;
          follow_up_completed_at?: string | null;
          referred_by_member_id?: string | null;
          referred_by_name?: string | null;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["leads"]["Insert"]>;
        Relationships: [];
      };
      lead_activities: {
        Row: {
          id: string;
          organization_id: string;
          branch_id: string;
          lead_id: string;
          activity_type:
            | "created"
            | "edited"
            | "status_changed"
            | "follow_up_scheduled"
            | "follow_up_completed"
            | "follow_up_rescheduled"
            | "message_sent"
            | "marked_lost"
            | "converted";
          description: string;
          metadata: Record<string, unknown>;
          created_by: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          lead_id: string;
          activity_type:
            | "created"
            | "edited"
            | "status_changed"
            | "follow_up_scheduled"
            | "follow_up_completed"
            | "follow_up_rescheduled"
            | "message_sent"
            | "marked_lost"
            | "converted";
          description: string;
          metadata?: Record<string, unknown>;
          created_by?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["lead_activities"]["Insert"]>;
        Relationships: [];
      };
      // Migration 0113 — Smart Access (eSSL). Gym clients can write only
      // member_biometric_enrollments; everything else is read-only or
      // service-role / platform-admin only.
      biometric_integrations: {
        Row: {
          id: string;
          organization_id: string;
          provider: "essl";
          integration_name: string;
          configuration_status: "pending_setup" | "configuring" | "connected" | "verified" | "failed" | "suspended";
          is_enabled: boolean;
          last_successful_sync_at: string | null;
          last_sync_error: string | null;
          last_event_received_at: string | null;
          activated_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: { organization_id: string; provider?: "essl"; integration_name?: string };
        Update: Record<string, never>;
        Relationships: [];
      };
      biometric_integration_credentials: {
        Row: { integration_id: string; organization_id: string; token_hash: string; token_hint: string; issued_by: string | null; issued_at: string };
        Insert: { integration_id: string; organization_id: string; token_hash: string; token_hint: string; issued_by?: string | null };
        Update: Partial<{ token_hash: string; token_hint: string }>;
        Relationships: [];
      };
      biometric_tracking_periods: {
        Row: { id: string; organization_id: string; integration_id: string; started_at: string; ended_at: string | null };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      smart_access_requests: {
        Row: {
          id: string;
          organization_id: string;
          requested_by: string;
          status: "pending" | "approved" | "rejected" | "cancelled";
          owner_note: string | null;
          requested_at: string;
          reviewed_by: string | null;
          reviewed_at: string | null;
          rejection_reason: string | null;
          admin_notes: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      member_biometric_enrollments: {
        Row: {
          id: string;
          organization_id: string;
          member_id: string;
          integration_id: string;
          essl_enrollment_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: { organization_id: string; member_id: string; integration_id: string; essl_enrollment_id: string };
        Update: { essl_enrollment_id?: string };
        Relationships: [];
      };
      biometric_enrollment_ids: {
        Row: {
          id: string;
          organization_id: string;
          integration_id: string;
          enrollment_id: string;
          enrollment_number: number | null;
          holder: "member" | "staff" | "unassigned";
          member_id: string | null;
          staff_membership_id: string | null;
          source: "allocated" | "manual" | "discovered";
          origin_device_serial: string | null;
          face_status: "none" | "pending" | "awaiting_device" | "enrolled" | "failed";
          face_enrolled_at: string | null;
          /** Set when the latest attempt to enroll it again failed while it stays enrolled (0129). */
          face_retry_failed_at?: string | null;
          fingerprint_status: "none" | "pending" | "awaiting_device" | "enrolled" | "failed";
          fingerprint_enrolled_at: string | null;
          fingerprint_retry_failed_at?: string | null;
          card_status: "none" | "pending" | "awaiting_device" | "enrolled" | "failed";
          card_enrolled_at: string | null;
          created_at: string;
          updated_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      biometric_devices: {
        Row: {
          id: string; serial: string; organization_id: string; integration_id: string; branch_id: string;
          label: string | null; device_model: string | null; firmware: string | null; status: "active" | "disabled";
          first_seen_at: string | null; last_seen_at: string | null; covered_until: string | null;
          offline_reported_at: string | null;
          scoped_removal_firmware: string | null; scoped_removal_verified_at: string | null;
          writes_quarantined_at: string | null; writes_quarantine_reason: string | null;
          validity_update_firmware: string | null; validity_update_verified_at: string | null;
          validity_command_profile: "tna_expires_v1" | null; validity_profile_verified_at: string | null;
          reported_user_count: number | null; reported_user_count_at: string | null;
          users_synced_at: string | null; push_dialect: "tna" | "acc"; created_at: string; updated_at: string;
        };
        Insert: never; Update: never; Relationships: [];
      };
      biometric_device_enrollments: {
        Row: {
          id: string; device_id: string; device_serial: string; organization_id: string; integration_id: string;
          enrollment_id: string; member_id: string | null; staff_membership_id: string | null;
          source: "allocated" | "manual" | "legacy"; enabled: boolean; is_present: boolean;
          confirmed_at: string; confirmed_by: string | null; created_at: string; updated_at: string;
          disabled_reason: string | null;
          desired_valid_from: string | null; desired_valid_until: string | null; desired_validity_revision: number;
          confirmed_valid_from: string | null; confirmed_valid_until: string | null; confirmed_validity_revision: number;
          validity_confirmed_at: string | null; validity_evaluated_at: string | null; validity_last_error: string | null;
          face_preverification_reported_at: string | null;
          face_status: "none" | "pending" | "awaiting_device" | "installing" | "unverified" | "enrolled" | "failed";
          face_enrolled_at: string | null; face_retry_failed_at: string | null;
          fingerprint_status: "none" | "pending" | "awaiting_device" | "enrolled" | "failed";
          fingerprint_enrolled_at: string | null; fingerprint_retry_failed_at: string | null;
          card_status: "none" | "pending" | "awaiting_device" | "unverified" | "enrolled" | "failed";
          card_enrolled_at: string | null; card_retry_failed_at: string | null;
        };
        Insert: never; Update: never; Relationships: [];
      };
      biometric_device_commands: {
        Row: {
          id: string;
          device_cmd_id: number;
          organization_id: string;
          integration_id: string;
          device_serial: string;
          device_enrollment_id: string | null;
          validity_start_date: string | null; validity_end_date: string | null; validity_revision: number | null;
          capture_completed_at: string | null; handback_authorized_at: string | null;
          handback_device_cmd_id: number | null; handback_result_code: number | null; handback_completed_at: string | null;
          inventory_verified_at: string | null; inventory_read_command_id: string | null;
          kind:
            | "info"
            | "sync_users"
            | "query_user"
            | "upsert_user"
            | "enroll_face"
            | "enroll_fingerprint"
            | "enroll_card"
            | "delete_user"
            | "authorize_user"
            | "delete_authorization"
            | "set_validity";
          enrollment_id: string | null;
          member_id: string | null;
          command_text: string;
          status: "queued" | "sent" | "succeeded" | "failed" | "expired" | "cancelled";
          attempts: number;
          result_code: number | null;
          result_detail: string | null;
          requested_by: string | null;
          created_at: string;
          sent_at: string | null;
          completed_at: string | null;
          expires_at: string;
        };
        Insert: never;
        Update: never;
        Relationships: [];
      };
      staff_biometric_enrollments: {
        Row: {
          id: string;
          organization_id: string;
          staff_membership_id: string;
          integration_id: string;
          essl_enrollment_id: string;
          created_at: string;
          updated_at: string;
        };
        Insert: { organization_id: string; staff_membership_id: string; integration_id: string; essl_enrollment_id: string };
        Update: { essl_enrollment_id?: string };
        Relationships: [];
      };
      staff_attendance_events: {
        Row: {
          id: string;
          organization_id: string;
          staff_membership_id: string;
          integration_id: string;
          essl_enrollment_id: string;
          device_id: string | null;
          event_type: "check_in" | "check_out" | "unknown";
          event_timestamp: string;
          received_at: string;
          external_event_id: string | null;
          created_at: string;
          biometric_device_id: string | null;
          recorded_branch_id: string | null;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      member_attendance_events: {
        Row: {
          id: string;
          organization_id: string;
          member_id: string;
          integration_id: string;
          essl_enrollment_id: string;
          device_id: string | null;
          event_type: "check_in" | "check_out" | "unknown";
          event_timestamp: string;
          received_at: string;
          external_event_id: string | null;
          created_at: string;
          biometric_device_id: string | null;
          recorded_branch_id: string | null;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
      biometric_sync_jobs: {
        Row: {
          id: string;
          organization_id: string;
          integration_id: string;
          requested_by: string | null;
          sync_type: "attendance_push" | "access_sync" | "member_sync" | "connection_test";
          status: "pending" | "running" | "completed" | "partially_failed" | "failed";
          total_records: number;
          successful_records: number;
          failed_records: number;
          started_at: string | null;
          completed_at: string | null;
          error_summary: string | null;
          created_at: string;
        };
        Insert: Record<string, never>;
        Update: Record<string, never>;
        Relationships: [];
      };
    };
    // postgrest-js's GenericSchema requires these keys to exist even when
    // empty — omitting them silently collapses every row type to `never`.
    Views: Record<string, never>;
    Functions: {
      record_gym_receipt_access: {
        Args: { p_payment: string; p_use: string; p_client: string }
        Returns: undefined
      }
      record_gym_access: {
        Args: { p_org: string; p_action: string; p_screen: string; p_record?: string; p_client?: string; p_client_event?: string; p_seen_at?: string; p_actor?: string }
        Returns: undefined
      }
      my_locked_staff_workspace: { Args: Record<never, never>; Returns: boolean }
      organization_operation_locked: { Args: { p_organization_id: string; p_lock_type: string }; Returns: boolean }
      import_gym_member: { Args: { p_org: string; p_branch: string; p_first: string; p_last: string | null; p_phone: string; p_email: string | null }; Returns: undefined }
      owner_email_status: {
        Args: { p_org: string }
        Returns: { invitationId: string; email: string; verified: boolean } | null
      }
      issue_owner_email_code: {
        Args: { p_invitation: string; p_email: string; p_code: string; p_nonce: string }
        Returns: string
      }
      cancel_owner_email_code: {
        Args: { p_invitation: string; p_nonce: string }
        Returns: undefined
      }
      verify_owner_email_code: {
        Args: { p_org: string; p_code: string }
        Returns: boolean
      }
      set_whatsapp_contact_preference: {
        Args: {
          p_organization_id: string;
          p_phone_e164: string;
          p_status: "unknown" | "opted_in" | "opted_out";
          p_source: "manual_member" | "manual_lead" | "inbound_stop";
          p_subject_type?: "member" | "lead" | null;
          p_subject_id?: string | null;
          p_inbound_meta_message_id?: string | null;
        };
        Returns: boolean;
      };
      /** migration 0170 — one RLS-scoped page plus exact branch aggregates. */
      lead_board_page: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_status?: string | null;
          p_source?: string | null;
          p_search?: string | null;
          p_today?: string;
          p_page_size?: number;
          p_offset?: number;
        };
        Returns: Json;
      };
      smart_access_state: { Args: { p_org: string }; Returns: Record<string, unknown> };
      request_smart_access: { Args: { p_org: string; p_note?: string | null }; Returns: string };
      cancel_smart_access_request: { Args: { p_request_id: string }; Returns: undefined };
      create_member_with_biometric_enrollment: {
        Args: {
          p_org: string;
          p_branch_id: string;
          p_first_name: string;
          p_last_name: string | null;
          p_phone_e164: string;
          p_email: string | null;
          p_gender: string | null;
          p_enrollment_id: string;
        };
        Returns: string;
      };
      ingest_biometric_attendance: {
        Args: { p_integration_id: string; p_events: unknown; p_covered_until?: string | null };
        Returns: { job_id: string; status: string; total: number; accepted: number; duplicates: number; failed: number };
      };
      prepare_biometric_handback: { Args: { p_serial: string; p_pin: string }; Returns: { command_id: string; device_cmd_id: number } | null };
      prepare_biometric_handback_for_type: { Args: { p_serial: string; p_pin: string; p_bio_type: number; p_no: number }; Returns: { command_id: string; device_cmd_id: number } | null };
      validate_biometric_handback: { Args: { p_serial: string; p_device_cmd_id: number }; Returns: boolean };
      biometric_note_user_count: { Args: { p_serial: string; p_count: number }; Returns: undefined };
      record_biometric_inventory_ids: { Args: { p_serial: string; p_pins: string[]; p_device_cmd_id?: number | null }; Returns: boolean };
      invalidate_biometric_device_inventory: { Args: { p_serial: string }; Returns: undefined };
      biometric_device_note_dialect: {
        Args: { p_serial: string; p_dialect: "tna" | "acc" };
        Returns: boolean;
      };
      biometric_device_report_offline: {
        Args: { p_serial: string };
        Returns: boolean;
      };
      biometric_device_checkin: {
        Args: { p_serial: string; p_firmware?: string | null; p_advance_coverage?: boolean };
        Returns:
          | { linked: false }
          | {
              linked: true;
              device_id: string;
              organization_id: string;
              integration_id: string;
              branch_id: string;
              timezone: string;
              status: string;
              active: boolean;
            };
      };
      allocate_biometric_enrollment: {
        Args: { p_member_id: string; p_device_id?: string | null };
        Returns: { enrollment_id: string; allocated: boolean };
      };
      queue_biometric_command: {
        Args: { p_kind: string; p_device_id: string; p_member_id?: string | null; p_finger_id?: number };
        Returns: string;
      };
      queue_staff_biometric_command: {
        Args: { p_kind: string; p_device_id: string; p_staff_membership_id: string; p_finger_id?: number };
        Returns: string;
      };
      list_staff_devices: {
        Args: { p_staff_membership_id: string };
        Returns: {
          device_id: string; label: string; branch_name: string; online: boolean;
          enrollment_id: string | null; enabled: boolean | null; is_present: boolean | null;
          face_status: string; fingerprint_status: string; removal_pending: boolean;
        }[];
      };
      remove_staff_door_access: { Args: { p_staff_membership_id: string; p_device_id?: string | null }; Returns: number };
      remove_member_device_enrollment: { Args: { p_member_id: string; p_device_id: string }; Returns: number };
      reconcile_member_door_access: { Args: { p_member_id: string; p_device_id: string }; Returns: number };
      queue_validity_backfill: { Args: { p_device_id: string }; Returns: number };
      accept_biometric_relay_request: { Args: { p_serial: string; p_nonce: string; p_sent_at: string }; Returns: string };
      authorize_biometric_handback: { Args: { p_serial: string; p_pin: string }; Returns: string | null };
      link_member_device_enrollment: { Args: { p_member_id: string; p_device_id: string; p_enrollment_id: string }; Returns: string };
      link_staff_device_enrollment: { Args: { p_membership_id: string; p_device_id: string; p_enrollment_id: string }; Returns: string };
      list_unassigned_device_enrollments: {
        Args: { p_member_id?: string | null; p_org?: string | null };
        Returns: { device_id: string; device_label: string; device_serial: string; enrollment_id: string; first_seen_at: string }[];
      };
      cancel_biometric_command: { Args: { p_command_id: string }; Returns: undefined };
      list_member_device_enrollment_options: {
        Args: { p_member_id: string };
        Returns: { id: string; label: string; branch_name: string; same_branch: boolean; online: boolean;
          supports_face: boolean | null; supports_fingerprint: boolean | null; supports_card: boolean | null;
          remote_card_enrollment: boolean }[];
      };
      list_member_devices: {
        Args: { p_member_id: string };
        Returns: { id: string; label: string; branch_name: string; same_branch: boolean; online: boolean }[];
      };
      prepare_device_for_enrollment: { Args: { p_device_id: string }; Returns: boolean };
      retry_stale_biometric_enrollment: {
        Args: { p_kind: string; p_device_id: string; p_member_id: string; p_finger_id?: number };
        Returns: string;
      };
      k90_fingerprint_panel: { Args: { p_member_id: string; p_device_id: string }; Returns: Json };
      pending_k90_network_changes: { Args: { p_organization_id: string }; Returns: { device_id: string; serial: string; challenge: string }[] };
      k90_network_notices: { Args: { p_organization_id: string }; Returns: { device_id: string; serial: string; challenge: string; branch_id: string | null; deferred: boolean }[] };
      defer_k90_network_change: { Args: { p_organization_id: string; p_device_id: string; p_challenge: string }; Returns: boolean };
      confirm_k90_network_change: { Args: { p_organization_id: string; p_device_id: string; p_challenge: string; p_proof: string }; Returns: boolean };
      refresh_k90_fingerprint_inventory: { Args: { p_member_id: string; p_device_id: string }; Returns: undefined };
      enable_k90_fingerprint_backup: { Args: { p_member_id: string; p_device_id: string }; Returns: undefined };
      queue_k90_fingerprint_operation: { Args: { p_member_id: string; p_device_id: string; p_restore: boolean }; Returns: undefined };
      queue_card_enrollment: { Args: { p_device_id: string; p_member_id: string }; Returns: string };
      list_device_id_candidates: {
        Args: { p_member_id: string };
        Returns: { enrollment_id: string; first_seen_at: string; face_enrolled: boolean }[];
      };
      claim_next_biometric_command: {
        Args: { p_serial: string };
        Returns: { id: string; device_cmd_id: number; command: string } | null;
      };
      claim_biometric_command_batch: {
        Args: { p_serial: string };
        Returns: {
          id: string;
          device_cmd_id: number;
          command: string;
          batch?: { id: string; device_cmd_id: number; command: string; kind: string }[];
        } | null;
      };
      complete_biometric_command: {
        Args: { p_serial: string; p_device_cmd_id: number; p_return_code: number; p_detail?: string | null };
        Returns: { found: boolean; status?: string; changed?: boolean };
      };
      biometric_note_device_ids: { Args: { p_serial: string; p_pins: string[] }; Returns: number };
      restore_gym_deletion: { Args: { p_organization_id: string }; Returns: undefined };
      gym_deletion_status: { Args: { p_organization_id: string }; Returns: { requestedAt: string; purgeAfter: string; state: string; canRestore: boolean; hasError: boolean } | null };
      reserve_platform_autopay: { Args: { p_org: string; p_package: string; p_environment: string; p_actor: string }; Returns: BillingOperation };
      prepare_platform_autopay_repricing: { Args: { p_operation: string }; Returns: BillingOperation };
      confirm_platform_pricing_refund: { Args: { p_payment: string; p_provider_payment: string; p_amount: number; p_currency: string }; Returns: undefined };
      reserve_platform_renewal_plan: { Args: { p_package: string; p_environment: string }; Returns: Record<string, unknown> };
      claim_platform_renewal_plan: { Args: { p_package: string; p_version: string }; Returns: boolean };
      finish_platform_renewal_plan: { Args: { p_package: string; p_version: string; p_provider_plan: string | null; p_failed?: boolean }; Returns: undefined };
      claim_platform_autopay_price_changes: { Args: { p_environment: string; p_limit?: number }; Returns: BillingOperation[] };
      claim_platform_billing_event: { Args: { p_event_id: string; p_type: string; p_payload: Record<string, unknown> }; Returns: { state: string; id?: string; token?: string } };
      sync_platform_autopay: { Args: { p_operation: string; p_subscription: string; p_status: string; p_observed_at: string; p_next_at: string | null; p_method?: string | null; p_failed_at?: string | null; p_failure_code?: string | null; p_cancel_at_end?: boolean; p_reconciled?: boolean }; Returns: undefined };
      settle_platform_recurring_charge: { Args: { p_operation: string; p_payment: string; p_invoice: string; p_order: string | null; p_amount: number; p_currency: string; p_start: string; p_end: string; p_paid_at: string; p_method: string | null }; Returns: string | null };
      settle_platform_manual_payment: { Args: { p_payment: string; p_provider_payment: string | null; p_metadata: Record<string, unknown> | null }; Returns: { outcome: 'settled'; invoiceNumber: string | null; periodEnd: string; scheduled: boolean } | { outcome: 'already_settled' | 'not_found' } };

      mark_invitation_viewed: {
        Args: { p_invitation_id: string };
        Returns: undefined;
      };
      clear_must_change_password: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      request_own_staff_deletion: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      clear_own_staff_deletion: {
        Args: Record<PropertyKey, never>;
        Returns: undefined;
      };
      complete_gym_signup: {
        Args: {
          p_org_name: string;
          p_org_slug: string;
          p_gym_name: string;
          p_first_name: string;
          p_last_name: string | null;
          p_branch_name?: string;
          p_owner_phone?: string | null;
        };
        Returns: string;
      };
      unread_notification_count: {
        Args: { p_org: string };
        Returns: number;
      };
      /** 0164 — service-role only; records one page view, idempotent per event. */
      track_pageview: {
        Args: { p_event: string; p_visitor: string; p_gym: string; p_path: string };
        Returns: { recorded: boolean; is_new: boolean }[];
      };
      /** 0164 — service role or platform admin only. */
      visitor_stats: {
        Args: { p_gym: string; p_from: string; p_to: string };
        Returns: { visitors: number; new_visitors: number; page_views: number }[];
      };
      touch_owner_activity: {
        Args: { p_organization_id: string };
        Returns: string;
      };
      enqueue_owner_whatsapp_notifications: {
        Args: { p_jobs: Record<string, unknown>[] };
        Returns: number;
      };
      /** 0108 — service-only due discovery claims and versioned completion. */
      claim_due_owner_whatsapp_organizations: {
        Args: { p_limit?: number };
        Returns: { organization_id: string; claim_token: string; daily_due: boolean }[];
      };
      queue_claimed_whatsapp_campaign: {
        Args: {
          p_run_id: string; p_recipients: Record<string, unknown>[];
          p_messages: Record<string, unknown>[]; p_skipped: number; p_required_credits: number;
        };
        Returns: string;
      };
      whatsapp_monthly_statistics: {
        Args: { p_organization_id: string; p_month_start: string; p_failure_start: string };
        Returns: {
          sent: number; delivered: number; read: number; failed: number; pending: number;
          notSent: number; creditsUsed: number; creditsByOrigin: Record<string, number>;
          recentFailures: number; lastFailedAt: string | null; truncated: boolean;
        };
      };
      whatsapp_queue_health: {
        Args: { p_organization_id: string };
        Returns: { backlog: number; oldestDueAt: string | null };
      };
      finish_owner_whatsapp_organizations: {
        Args: { p_claims: { organization_id: string; claim_token: string }[]; p_success: boolean };
        Returns: undefined;
      };
      /** migration 0061 — one row per Financial Reports category, each
       * counting real activity since the caller's own last-viewed mark
       * (report_category_views). See the migration's own comment for the
       * category -> source-table mapping. */
      report_category_badges: {
        Args: { p_org: string };
        Returns: { category: string; unread_count: number }[];
      };
      /** migration 0052 — names/roles only, no email, phone or username.
       * staff_memberships_select is owner-or-self since M-15 (0052), so this is
       * how a non-owner resolves a colleague's display name. */
      org_staff_directory: {
        Args: { p_org: string };
        Returns: {
          id: string;
          user_id: string;
          first_name: string | null;
          last_name: string | null;
          role: string;
          branch_id: string | null;
        }[];
      };
      /** migration 0054 — service-role only; called by the reminders cron. */
      run_retention: {
        Args: Record<string, never>;
        Returns: Record<string, number>;
      };
      prune_payment_provider_events: {
        Args: { p_keep_days?: number };
        Returns: number;
      };
      next_invoice_number: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_prefix: string;
        };
        Returns: string;
      };
      /** migration 0047 — allocates a number and writes it onto the payment
       * in one statement, so a failed write can no longer leave a hole in
       * the sequence (audit M-1). SECURITY DEFINER, because staff may
       * insert a payment but not update one since 0025. */
      attach_invoice_number: {
        Args: { p_payment_id: string; p_prefix: string };
        Returns: string | null;
      };
      next_platform_invoice_number: {
        Args: Record<PropertyKey, never>;
        Returns: string;
      };
      /** migration 0074 — service-role only; called by the
       * activate-pending-subscriptions cron. Promotes every
       * organization_subscriptions row whose pending package's start date
       * has arrived. Returns how many rows it activated. */
      activate_due_pending_subscription_packages: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      /** migration 0056 — audit M-18's remaining half. Cancels
       * `p_superseded_ids` and inserts the new term in one statement, so an
       * unhandled exception from the insert rolls back the cancel too. */
      renew_overlapping_membership: Database["public"]["Functions"]["sell_membership_write"];
      sell_membership_write: {
        Args: {
          p_organization_id: string;
          p_member_id: string;
          p_branch_id: string;
          p_plan_id: string | null;
          p_plan_name_snapshot: string;
          p_start_date: string;
          p_end_date: string;
          p_agreed_price_minor: number;
          p_list_price_minor: number;
          p_currency: string;
          p_price_override_reason: string | null;
          p_trainer_id: string | null;
          /** migration 0067 — the group this term is sold under; also
           * defense-in-depth for which group's terms this call may cancel. */
          p_group_id: string;
          p_superseded_ids: string[];
        };
        Returns: string;
      };
      /** migration 0104 — initial paid membership, with atomic receipt and retries. */
      sell_membership_with_payment_write: {
        Args: Database["public"]["Functions"]["sell_membership_write"]["Args"] & {
          p_payment_amount_minor: number;
          p_payment_method: string;
          p_payment_reference: string | null;
          p_payment_idempotency_key: string;
        };
        Returns: { subscription_id: string; payment_id: string; replayed: boolean };
      };
      /** migration 0067 — pass an explicit group id straight through, or
       * get-or-create the gym's own "General" default group when none is
       * given. */
      resolve_plan_group_id: {
        Args: {
          p_organization_id: string;
          p_gym_id: string;
          p_group_id?: string | null;
        };
        Returns: string;
      };
      /** migration 0168 — atomically replaces one group's access policy and
       * weekly windows. RLS limits it to the signed-in owner. */
      save_dated_plan_group_access_schedule: {
        Args: Omit<Database["public"]["Functions"]["save_plan_group_access_schedule"]["Args"], "p_windows"> & {
          p_windows: Array<{
            weekday: number;
            start_time: string;
            end_time: string;
            start_date: string | null;
            end_date: string | null;
          }>;
        };
        Returns: undefined;
      };
      save_plan_group_access_schedule: {
        Args: {
          p_group_id: string;
          p_access_mode: "unrestricted" | "scheduled";
          p_entry_early_minutes: number;
          p_entry_late_minutes: number;
          p_windows: Array<{ weekday: number; start_time: string; end_time: string }>;
        };
        Returns: undefined;
      };
      /** migration 0062 — race-safe, replay-safe credit deduction. Raises
       * (errcode 'P0001', message "Insufficient WhatsApp credits.") when the
       * balance can't cover the category's rate; a retry for a message id
       * that already has a 'consumption' ledger row is a no-op that returns
       * the balance unchanged rather than deducting a second time. */
      consume_whatsapp_credits: {
        Args: {
          p_organization_id: string;
          p_message_id: string;
          p_category?: string;
        };
        Returns: number;
      };
      /** migration 0082 — authenticated + service_role. Upserts the one
       * whatsapp_platform_status singleton row's managed-webhook-subscription
       * observability columns; a SECURITY DEFINER function specifically so
       * the RLS-scoped single/auto-receipt send path (not just the
       * service-role crons) can record an outcome. */
      record_managed_webhook_subscription: {
        Args: {
          p_ok: boolean;
          p_error?: string | null;
        };
        Returns: undefined;
      };
      /** migration 0062 — service_role only as of migration 0065 (the
       * `authenticated` grant that backed the manual "Add credits" top-up
       * was revoked once real, paid packages shipped). Adds credits and
       * records the purchase on the ledger; returns the new balance. */
      purchase_whatsapp_credits: {
        Args: {
          p_organization_id: string;
          p_amount: number;
        };
        Returns: number;
      };
      /** migration 0106 — numbers a succeeded credit purchase from the platform
       * invoice sequence (idempotent); service role only. */
      attach_whatsapp_credit_invoice: {
        Args: { p_purchase_id: string };
        Returns: string | null;
      };
      /** migration 0065 — service_role only. Status-guarded settlement for
       * a real, Razorpay-verified WhatsApp credit purchase: flips the
       * purchase row to 'succeeded', credits the balance and writes the
       * linked ledger row in one statement. Returns a single-row set;
       * `outcome: 'not_updated'` means the purchase was not found or was
       * already resolved — the caller re-reads to tell those apart. */
      settle_whatsapp_credit_purchase: {
        Args: {
          p_purchase_id: string;
          p_provider_payment_id: string | null;
          p_provider_metadata: Record<string, unknown> | null;
        };
        Returns: {
          outcome: string;
          balance: number | null;
          credits: number | null;
          org_id: string | null;
        }[];
      };
      prune_whatsapp_messages: {
        Args: { p_keep_days?: number };
        Returns: number;
      };
      /** migration 0063 — service_role only. Claims at most p_batch_size due
       * outbound messages with FOR UPDATE SKIP LOCKED, moving them to
       * 'processing'. Exists because PostgREST ignores `limit` on an UPDATE,
       * so the previous query-level claim took the whole backlog at once.
       * Also re-claims rows left in 'processing' longer than
       * p_stale_lock_minutes by a crashed run. */
      /** migration 0072 — claims at most p_limit still-pending recipients of one
       * bulk run, flipping them to 'sending'. SECURITY INVOKER: the owner's own
       * RLS on bulk_communication_recipients is the authorization, so a run
       * belonging to another organization simply returns no rows. Also recovers
       * rows a crashed batch left claimed for longer than p_stale_minutes.
       * Exists because PostgREST ignores `limit` on an UPDATE. */
      claim_bulk_communication_recipients: {
        Args: {
          p_run_id: string;
          p_limit?: number;
          p_stale_minutes?: number;
        };
        Returns: Database["public"]["Tables"]["bulk_communication_recipients"]["Row"][];
      };
      /** migration 0072 — the pair to the claim above: puts unattempted claimed
       * recipients back to 'pending' so the next poll picks them up at once
       * instead of waiting out the stale window. Returns how many were
       * released; never touches a row whose send was already recorded. */
      release_bulk_communication_claims: {
        Args: {
          p_recipient_ids: string[];
        };
        Returns: number;
      };
      /** migration 0084 — recomputes one bulk run's aggregate counters from
       * its recipient rows. Used by the WhatsApp queue worker after each
       * terminal recipient outcome so campaign progress is server-owned. */
      refresh_bulk_communication_run: {
        Args: { p_run_id: string };
        Returns: undefined;
      };
      claim_whatsapp_queue_batch: {
        Args: {
          p_batch_size?: number;
          p_stale_lock_minutes?: number;
        };
        Returns: Database["public"]["Tables"]["whatsapp_messages"]["Row"][];
      };
      /** migration 0085 — service_role only. Atomically claims due scheduled
       * broadcast campaigns (status 'scheduled' -> 'queuing') with FOR UPDATE
       * SKIP LOCKED, so two overlapping scheduler ticks can never claim the
       * same campaign twice. */
      claim_due_broadcast_campaigns: {
        Args: { p_limit?: number };
        Returns: Database["public"]["Tables"]["bulk_communication_runs"]["Row"][];
      };
      /** migration 0085 — service_role only. Puts a 'queuing' campaign the
       * scheduler could not expand (yet) back to 'scheduled' for a later
       * retry, e.g. a same-audience 'running' conflict. */
      release_broadcast_campaign_claim: {
        Args: { p_run_id: string; p_retry_at?: string | null };
        Returns: undefined;
      };
      /** migration 0085 — owner or service_role. Cancels a 'scheduled',
       * 'queuing' or 'running' campaign: still-pending recipients and queued
       * whatsapp_messages rows are marked 'skipped'; anything already sent is
       * left untouched. */
      cancel_broadcast_campaign: {
        Args: { p_run_id: string };
        Returns: Database["public"]["Tables"]["bulk_communication_runs"]["Row"];
      };
      /** migration 0039 — true when the call may proceed, false when the key
       * is over its limit for the current window. service_role only. */
      consume_rate_limit: {
        Args: {
          p_key: string;
          p_limit: number;
          p_window_ms: number;
        };
        Returns: boolean;
      };
      admin_get_owner_phone_delivery: {
        Args: { p_invitation_id: string };
        Returns: { email: string; phone: string; first_name: string | null; last_name: string | null };
      };
      link_gym_owner_phone_identity: {
        Args: { p_invitation_id: string };
        Returns: string | null;
      };
      complete_phone_login: {
        Args: { p_user_id: string; p_phone: string };
        Returns: boolean;
      };
      issue_signup_email_otp: {
        Args: {
          p_user_id: string;
          p_email: string;
          p_otp_hash: string;
          p_ttl_seconds?: number;
          p_cooldown_seconds?: number;
        };
        Returns: { issued: boolean; sent_at: string; expires_at: string }[];
      };
      signup_user_by_email: {
        Args: { p_email: string };
        Returns: { user_id: string; email_confirmed: boolean }[];
      };
      verify_signup_email_otp: {
        Args: { p_email: string; p_otp_hash: string };
        Returns: { status: string; user_id: string | null }[];
      };
      issue_auth_otp: {
        Args: {
          p_user_id: string;
          p_phone_number: string;
          p_otp_hash: string;
          p_expires_at: string;
          p_max_attempts?: number;
        };
        Returns: string;
      };
      record_auth_otp_failure: {
        Args: { p_id: string };
        Returns: number | null;
      };
      prune_rate_limits: {
        Args: Record<PropertyKey, never>;
        Returns: number;
      };
      /** migration 0041 — yes/no only. Lets a staff member be warned about a
       * duplicate a colleague recorded, without widening payments_select. */
      recent_duplicate_payment_exists: {
        Args: {
          p_member_id: string;
          p_amount_minor: number;
          p_method: string;
          p_window_minutes?: number;
        };
        Returns: boolean;
      };
      edit_recorded_payment: {
        Args: {
          p_payment_id: string;
          p_amount_minor: number;
          p_method: string;
          p_paid_at: string;
          p_reference: string | null;
          p_note: string | null;
          p_reason: string;
        };
        Returns: Database["public"]["Tables"]["payments"]["Row"];
      };
      void_recorded_payment: {
        Args: { p_payment_id: string; p_reason: string };
        Returns: Database["public"]["Tables"]["payments"]["Row"];
      };
      void_recorded_payment_and_cancel_term: {
        Args: { p_payment_id: string; p_reason: string };
        Returns: Database["public"]["Tables"]["payments"]["Row"];
      };
      cancel_unpaid_membership_term: {
        Args: { p_organization_id: string; p_subscription_id: string };
        Returns: string;
      };
      /** migration 0043 — how much succeeded money is attached to one
       * subscription. This aggregate remains the accounting source of truth;
       * receipt visibility and bounded receipt lists must not determine a
       * membership's paid or outstanding amount. */
      subscription_paid_minor: {
        Args: { p_subscription_id: string };
        Returns: number;
      };
      subscription_paid_totals: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_subscription_ids: string[];
        };
        Returns: { subscription_id: string; paid_minor: number }[];
      };
      expiry_watch_page: {
        Args: {
          p_org: string; p_branch: string; p_today: string; p_from: string; p_to: string;
          p_search: string; p_latest: boolean; p_page: number; p_focus?: string;
        };
        Returns: Json;
      };
      members_directory_page: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_today: string;
          p_search?: string;
          p_status?: string;
          p_plan?: string;
          p_expiry_from?: string;
          p_expiry_to?: string;
          p_join_from?: string;
          p_join_to?: string;
          p_pending_payment?: boolean;
          p_sort?: string;
          p_page_size?: number;
          p_page?: number;
          p_month_start?: string;
        };
        Returns: Json;
      };
      /** migration 0049 — the gym's own unprocessed gateway webhook events
       * and why each failed. A summary, deliberately without the raw
       * payload: payment_provider_events has no policies for any client
       * role and stays that way (audit M-12). Owner-only. */
      unresolved_gateway_events: {
        Args: { p_org: string };
        Returns: {
          id: string;
          provider: string;
          event_type: string;
          received_at: string;
          processing_error: string | null;
          attempts: number;
        }[];
      };
      /** migration 0044 — counts one resource across the caller's own
       * organization with the organization's authority, not the caller's.
       * members/branches are branch-scoped and staff_invitations is
       * owner-only, so a caller-scoped count compared a branch total
       * against an org-wide package cap (audit H-8). */
      plan_resource_count: {
        Args: { p_org: string; p_resource: string };
        Returns: number;
      };
      /** AdminMyFitdesk migration 1008. Server-computed effective price for
       * one dynamic billing cycle at a point in time — the ONLY place a
       * discount is ever trusted for a real charge (features/billing's
       * createPlanOrder calls this instead of reading price_minor
       * directly). No admin gate: a public pricing lookup, same openness
       * as platform_packages_select. */
      plan_effective_price: {
        Args: { p_package_id: string; p_at?: string };
        Returns: {
          package_id: string;
          price_minor: number;
          currency: string;
          offer_id: string | null;
          discount_type: "percent" | "fixed" | null;
          discount_value: number | null;
          discount_minor: number;
          effective_price_minor: number;
        }[];
      };
      /** migration 0058 — mirrors sell_membership_write (0056): one
       * statement does the stock update AND writes the ledger row, so a
       * crash between the two can't happen. Owner-only (matches
       * inventory_products_write_owner). Returns the new purchase's id. */
      create_inventory_product: {
        Args: { p_organization_id: string; p_branch_id: string; p_values: Json; p_idempotency_key: string };
        Returns: string;
      };
      record_inventory_return: {
        Args: { p_organization_id: string; p_sale_id: string; p_quantity: number; p_restock: boolean;
          p_payment_method: string; p_reason: string; p_idempotency_key: string };
        Returns: string;
      };
      attach_inventory_receipt: {
        Args: { p_organization_id: string; p_purchase_id: string; p_receipt_path: string };
        Returns: undefined;
      };
      inventory_dashboard_stats: {
        Args: { p_organization_id: string; p_branch_id: string };
        Returns: Json;
      };
      record_inventory_purchase: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_product_id: string;
          p_quantity: number;
          p_unit_cost_minor: number;
          p_gst_percent: number | null;
          p_supplier: string | null;
          p_purchase_date: string | null;
          p_reference: string | null;
          p_notes: string | null;
          p_expiry_date?: string | null;
          p_record_expense?: boolean;
          p_payment_method?: string | null;
          p_idempotency_key?: string | null;
          p_receipt_path?: string | null;
        };
        Returns: string;
      };
      /** migration 0058 — owner or staff (matches payments_insert's own
       * rule). Refuses with errcode 23514 if p_quantity exceeds current
       * stock. Returns the new sale's id. */
      /** migration 0110 — one invoice, many lines, one transaction. p_lines is a
       * JSON array of { product_id, quantity, unit_price_minor, discount_minor,
       * gst_percent }. Returns the invoice id. */
      record_inventory_invoice: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_member_id: string | null;
          p_customer_name: string | null;
          p_customer_phone: string | null;
          p_payment_method: string;
          p_sale_date: string | null;
          p_notes: string | null;
          p_lines: Json;
          p_idempotency_key: string;
        };
        Returns: string;
      };
      record_inventory_sale: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_product_id: string;
          p_member_id: string | null;
          p_quantity: number;
          p_unit_price_minor: number;
          p_discount_minor: number | null;
          p_gst_percent: number | null;
          p_payment_method: string;
          p_sale_date: string | null;
          p_notes: string | null;
          p_idempotency_key?: string | null;
        };
        Returns: string;
      };
      /** migration 0058 — owner-only. p_transaction_type is one of
       * 'adjustment' | 'damaged' | 'expired' | 'return'; p_reason is
       * mandatory. Returns the new ledger row's bigint id. */
      record_inventory_adjustment: {
        Args: {
          p_organization_id: string;
          p_branch_id: string;
          p_product_id: string;
          p_transaction_type: string;
          p_quantity_change: number;
          p_reason: string | null;
          p_actual_stock?: number | null;
          p_idempotency_key?: string | null;
          p_batch_id?: string | null;
        };
        Returns: number;
      };
      /** Migration 0060 — soft-deletes a product (writing any remaining
       * stock off through the ledger) and returns its R2 image key so the
       * caller can remove the object; null when there was none. */
      delete_inventory_product: {
        Args: { p_organization_id: string; p_product_id: string };
        Returns: string | null;
      };
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
