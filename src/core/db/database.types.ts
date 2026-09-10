// Hand-authored to match supabase/migrations/0001_init.sql.
// Once the project is linked to the Supabase CLI, regenerate with:
//   supabase gen types typescript --project-id <ref> > src/core/db/database.types.ts
// and delete this comment.

export type Database = {
  public: {
    Tables: {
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
          email: string;
          first_name: string | null;
          last_name: string | null;
          phone_e164: string | null;
          username: string | null;
          must_change_password: boolean;
          deletion_requested_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          user_id: string;
          branch_id?: string | null;
          role: "owner" | "staff" | "trainer";
          email: string;
          first_name?: string | null;
          last_name?: string | null;
          phone_e164?: string | null;
          username?: string | null;
          must_change_password?: boolean;
          deletion_requested_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["staff_memberships"]["Insert"]>;
        Relationships: [];
      };
      staff_invitations: {
        Row: {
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
          deleted_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["members"]["Insert"]>;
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
        };
        Update: Partial<Database["public"]["Tables"]["member_subscriptions"]["Insert"]>;
        Relationships: [];
      };
      platform_packages: {
        Row: {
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
          created_at: string;
          updated_at: string;
        };
        Insert: {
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
        Row: {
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
          created_at: string;
          updated_at: string;
        };
        Insert: {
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
        };
        Update: Partial<Database["public"]["Tables"]["organization_subscriptions"]["Insert"]>;
        Relationships: [];
      };
      platform_payments: {
        Row: {
          id: string;
          organization_id: string;
          package_id: string | null;
          amount_minor: number;
          currency: string;
          status: "created" | "succeeded" | "failed" | "refunded";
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
        Insert: {
          id?: string;
          organization_id: string;
          package_id?: string | null;
          amount_minor: number;
          currency?: string;
          status?: "created" | "succeeded" | "failed" | "refunded";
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
          method: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
          status: "pending_confirmation" | "succeeded" | "cancelled" | "refunded";
          reference: string | null;
          paid_at: string;
          recorded_by: string | null;
          confirmed_by: string | null;
          confirmed_at: string | null;
          refunded_by: string | null;
          refunded_at: string | null;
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
        };
        Insert: {
          id?: string;
          organization_id: string;
          branch_id: string;
          member_id: string;
          subscription_id?: string | null;
          amount_minor: number;
          currency?: string;
          method: "cash" | "upi" | "card" | "bank_transfer" | "cheque";
          status?: "pending_confirmation" | "succeeded" | "cancelled" | "refunded";
          reference?: string | null;
          paid_at?: string;
          recorded_by?: string | null;
          confirmed_by?: string | null;
          confirmed_at?: string | null;
          refunded_by?: string | null;
          refunded_at?: string | null;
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
      user_preferences: {
        Row: {
          user_id: string;
          bell_show_expiring: boolean;
          bell_show_pending_payments: boolean;
          weekly_digest_opt_in: boolean;
          show_plan_usage_widget: boolean;
          created_at: string;
          updated_at: string;
        };
        Insert: {
          user_id: string;
          bell_show_expiring?: boolean;
          bell_show_pending_payments?: boolean;
          weekly_digest_opt_in?: boolean;
          show_plan_usage_widget?: boolean;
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
          phone_number_e164: string | null;
          token_expires_at: string | null;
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
          status?: "connected" | "disconnected" | "error";
          waba_id?: string | null;
          phone_number_id?: string | null;
          business_name?: string | null;
          phone_number_e164?: string | null;
          token_expires_at?: string | null;
          last_error?: string | null;
          connected_by?: string | null;
          connected_at?: string | null;
          disconnected_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_integrations"]["Insert"]>;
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
          status: "queued" | "sent" | "delivered" | "read" | "failed";
          meta_message_id: string | null;
          error_code: string | null;
          error_message: string | null;
          sent_at: string | null;
          delivered_at: string | null;
          read_at: string | null;
          created_at: string;
        };
        Insert: {
          id?: string;
          organization_id: string;
          member_id?: string | null;
          phone_number_e164: string;
          template_name?: string | null;
          message_type?: "template" | "text";
          direction?: "outbound" | "inbound";
          status?: "queued" | "sent" | "delivered" | "read" | "failed";
          meta_message_id?: string | null;
          error_code?: string | null;
          error_message?: string | null;
          sent_at?: string | null;
          delivered_at?: string | null;
          read_at?: string | null;
        };
        Update: Partial<Database["public"]["Tables"]["whatsapp_messages"]["Insert"]>;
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
        Row: {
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
        Insert: {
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
    };
    // postgrest-js's GenericSchema requires these keys to exist even when
    // empty — omitting them silently collapses every row type to `never`.
    Views: Record<string, never>;
    Functions: {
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
      /** migration 0056 — audit M-18's remaining half. Cancels
       * `p_superseded_ids` and inserts the new term in one statement, so an
       * unhandled exception from the insert rolls back the cancel too. */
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
          p_superseded_ids: string[];
        };
        Returns: string;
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
      /** migration 0043 — how much succeeded money is attached to one
       * subscription. An aggregate, not rows: since 0025 a staff member
       * cannot read a colleague's payments, so summing client-side would
       * silently under-report what a membership has been paid. */
      subscription_paid_minor: {
        Args: { p_subscription_id: string };
        Returns: number;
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
    };
    Enums: Record<string, never>;
    CompositeTypes: Record<string, never>;
  };
};
