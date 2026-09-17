-- Row Level Security: ENABLE/FORCE per table, then every policy, extracted
-- from pg_policies + pg_class.relrowsecurity/relforcerowsecurity on the live
-- source project. Depends on 0006_functions.sql (app.is_owner, etc.) and
-- 0003/0004 (tables + constraints) already existing.

-- ============ ENABLE + FORCE ROW LEVEL SECURITY ============
ALTER TABLE public.admin_audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_log FORCE ROW LEVEL SECURITY;
ALTER TABLE public.audit_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.branches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_communication_recipients ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_communication_recipients FORCE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_communication_runs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_communication_runs FORCE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_message_templates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.bulk_message_templates FORCE ROW LEVEL SECURITY;
ALTER TABLE public.document_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.document_sequences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.email_log ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.email_log FORCE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses FORCE ROW LEVEL SECURITY;
ALTER TABLE public.gyms ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gyms FORCE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_products ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_products FORCE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_purchases FORCE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sales ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_sales FORCE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.inventory_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.leads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.leads FORCE ROW LEVEL SECURITY;
ALTER TABLE public.member_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.member_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.members FORCE ROW LEVEL SECURITY;
ALTER TABLE public.membership_plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.membership_plans FORCE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.notification_reads ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_reads FORCE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organization_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organization_subscriptions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.organizations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payment_gateway_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_gateway_integrations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payment_gateway_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_gateway_secrets FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payment_provider_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payment_provider_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.plan_features ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_features FORCE ROW LEVEL SECURITY;
ALTER TABLE public.plan_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_groups FORCE ROW LEVEL SECURITY;
ALTER TABLE public.plan_offers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plan_offers FORCE ROW LEVEL SECURITY;
ALTER TABLE public.plans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.plans FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admins ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_admins FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_billing_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_billing_settings FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_document_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_document_sequences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_packages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.platform_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_payments FORCE ROW LEVEL SECURITY;
ALTER TABLE public.product_code_sequences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.product_code_sequences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.query_perf_events ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.query_perf_events FORCE ROW LEVEL SECURITY;
ALTER TABLE public.rate_limits ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expense_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expense_dispatches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.recurring_expenses FORCE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_dispatches ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reminder_dispatches FORCE ROW LEVEL SECURITY;
ALTER TABLE public.report_category_views ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.report_category_views FORCE ROW LEVEL SECURITY;
ALTER TABLE public.staff_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_invitations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.staff_memberships ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.staff_memberships FORCE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.user_preferences FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_balances ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_balances FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_packages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_packages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_purchases ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_purchases FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_rates ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_rates FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_credit_transactions FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_integrations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_integrations FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_secrets ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.whatsapp_secrets FORCE ROW LEVEL SECURITY;

-- ============ POLICIES ============

CREATE POLICY admin_audit_log_select ON public.admin_audit_log FOR SELECT TO authenticated USING (app.is_platform_admin());

CREATE POLICY audit_log_select_owner ON public.audit_log FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner(organization_id)));

CREATE POLICY branches_all_owner ON public.branches FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));
CREATE POLICY branches_select ON public.branches FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (id = ANY (app.current_user_branch_ids()))));

CREATE POLICY bulk_communication_recipients_insert_owner ON public.bulk_communication_recipients FOR INSERT TO authenticated WITH CHECK (app.is_owner(organization_id));
CREATE POLICY bulk_communication_recipients_select_owner ON public.bulk_communication_recipients FOR SELECT TO authenticated USING (app.is_owner(organization_id));
CREATE POLICY bulk_communication_recipients_update_owner ON public.bulk_communication_recipients FOR UPDATE TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY bulk_communication_runs_insert_owner ON public.bulk_communication_runs FOR INSERT TO authenticated WITH CHECK ((app.is_owner(organization_id) AND (initiated_by = auth.uid())));
CREATE POLICY bulk_communication_runs_select_owner ON public.bulk_communication_runs FOR SELECT TO authenticated USING (app.is_owner(organization_id));
CREATE POLICY bulk_communication_runs_update_owner ON public.bulk_communication_runs FOR UPDATE TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY bulk_message_templates_select_owner ON public.bulk_message_templates FOR SELECT TO authenticated USING (app.is_owner(organization_id));
CREATE POLICY bulk_message_templates_write_owner ON public.bulk_message_templates FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY document_sequences_select ON public.document_sequences FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY email_log_insert ON public.email_log FOR INSERT TO authenticated WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY email_log_select ON public.email_log FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY expenses_all_owner ON public.expenses FOR ALL TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner(organization_id))) WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner(organization_id)));

CREATE POLICY gyms_all_owner ON public.gyms FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));
CREATE POLICY gyms_select ON public.gyms FOR SELECT TO authenticated USING ((organization_id = ANY (app.current_user_org_ids())));

CREATE POLICY inventory_products_select ON public.inventory_products FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY inventory_products_write_owner ON public.inventory_products FOR ALL TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner(organization_id))) WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner(organization_id)));

CREATE POLICY inventory_purchases_select ON public.inventory_purchases FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY inventory_sales_select ON public.inventory_sales FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY inventory_transactions_select ON public.inventory_transactions FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY leads_insert ON public.leads FOR INSERT TO authenticated WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY leads_select ON public.leads FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY leads_update ON public.leads FOR UPDATE TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY subscriptions_insert ON public.member_subscriptions FOR INSERT TO authenticated WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY subscriptions_select ON public.member_subscriptions FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids()))));
CREATE POLICY subscriptions_update ON public.member_subscriptions FOR UPDATE TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY members_insert ON public.members FOR INSERT TO authenticated WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY members_select ON public.members FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids()))));
CREATE POLICY members_update ON public.members FOR UPDATE TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY plans_select ON public.membership_plans FOR SELECT TO authenticated USING ((organization_id = ANY (app.current_user_org_ids())));
CREATE POLICY plans_write_owner ON public.membership_plans FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY notification_preferences_select ON public.notification_preferences FOR SELECT TO authenticated USING ((organization_id = ANY (app.current_user_org_ids())));
CREATE POLICY notification_preferences_write_owner ON public.notification_preferences FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY notification_reads_delete_own ON public.notification_reads FOR DELETE TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY notification_reads_insert_own ON public.notification_reads FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (EXISTS ( SELECT 1
   FROM notifications n
  WHERE ((n.id = notification_reads.notification_id) AND (n.organization_id = ANY (app.current_user_org_ids())))))));
CREATE POLICY notification_reads_select_own ON public.notification_reads FOR SELECT TO authenticated USING ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY notifications_insert ON public.notifications FOR INSERT TO authenticated WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id) AND (created_by = ( SELECT auth.uid() AS uid)) AND ((branch_id IS NULL) OR (branch_id = ANY (app.current_user_branch_ids())))));
CREATE POLICY notifications_select ON public.notifications FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND ((branch_id IS NULL) OR (branch_id = ANY (app.current_user_branch_ids()))) AND (app.is_owner(organization_id) OR (type <> ALL (ARRAY['payment_received'::text, 'payment_refunded'::text])) OR (created_by = ( SELECT auth.uid() AS uid)))));

CREATE POLICY organization_subscriptions_admin_select ON public.organization_subscriptions FOR SELECT TO authenticated USING (app.is_platform_admin());
CREATE POLICY organization_subscriptions_select ON public.organization_subscriptions FOR SELECT TO authenticated USING ((organization_id = ANY (app.current_user_org_ids())));

CREATE POLICY organizations_admin_select ON public.organizations FOR SELECT TO authenticated USING (app.is_platform_admin());
CREATE POLICY organizations_select ON public.organizations FOR SELECT TO authenticated USING ((id = ANY (app.current_user_org_ids())));
CREATE POLICY organizations_update ON public.organizations FOR UPDATE TO authenticated USING (app.is_owner(id)) WITH CHECK (app.is_owner(id));

CREATE POLICY payment_gateway_integrations_select ON public.payment_gateway_integrations FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY payment_gateway_integrations_write_owner ON public.payment_gateway_integrations FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY payment_gateway_secrets_owner ON public.payment_gateway_secrets FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY payments_confirm_owner ON public.payments FOR UPDATE TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));
CREATE POLICY payments_insert ON public.payments FOR INSERT TO authenticated WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND app.is_owner_or_staff(organization_id) AND (app.is_owner(organization_id) OR (recorded_by = ( SELECT auth.uid() AS uid)))));
CREATE POLICY payments_select ON public.payments FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND (branch_id = ANY (app.current_user_branch_ids())) AND (app.is_owner(organization_id) OR (recorded_by = ( SELECT auth.uid() AS uid)))));

CREATE POLICY plan_features_select ON public.plan_features FOR SELECT TO authenticated USING (true);

CREATE POLICY plan_groups_select ON public.plan_groups FOR SELECT TO authenticated USING ((organization_id = ANY (app.current_user_org_ids())));
CREATE POLICY plan_groups_write_owner ON public.plan_groups FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY plan_offers_select ON public.plan_offers FOR SELECT TO authenticated USING (true);

CREATE POLICY plans_select ON public.plans FOR SELECT TO authenticated USING (true);

CREATE POLICY platform_admins_select ON public.platform_admins FOR SELECT TO authenticated USING (app.is_platform_admin());

CREATE POLICY platform_billing_settings_select ON public.platform_billing_settings FOR SELECT TO authenticated USING (true);

CREATE POLICY platform_packages_select ON public.platform_packages FOR SELECT TO authenticated USING (true);

CREATE POLICY platform_payments_admin_select ON public.platform_payments FOR SELECT TO authenticated USING (app.is_platform_admin());
CREATE POLICY platform_payments_select ON public.platform_payments FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner(organization_id)));

CREATE POLICY recurring_expense_dispatches_select_owner ON public.recurring_expense_dispatches FOR SELECT TO authenticated USING (app.is_owner(organization_id));

CREATE POLICY recurring_expenses_all_owner ON public.recurring_expenses FOR ALL TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner(organization_id))) WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner(organization_id)));

CREATE POLICY reminder_dispatches_select_owner ON public.reminder_dispatches FOR SELECT TO authenticated USING (app.is_owner(organization_id));

CREATE POLICY report_category_views_insert_own ON public.report_category_views FOR INSERT TO public WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND (organization_id = ANY (app.current_user_org_ids()))));
CREATE POLICY report_category_views_select_own ON public.report_category_views FOR SELECT TO public USING ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY report_category_views_update_own ON public.report_category_views FOR UPDATE TO public USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY staff_invitations_accept_self ON public.staff_invitations FOR UPDATE TO authenticated USING ((((email)::text = ( SELECT (auth.jwt() ->> 'email'::text))) AND (status = 'pending'::text))) WITH CHECK ((((email)::text = ( SELECT (auth.jwt() ->> 'email'::text))) AND (status = 'accepted'::text)));
CREATE POLICY staff_invitations_delete_owner ON public.staff_invitations FOR DELETE TO authenticated USING (app.is_owner(organization_id));
CREATE POLICY staff_invitations_insert_owner ON public.staff_invitations FOR INSERT TO authenticated WITH CHECK ((app.is_owner(organization_id) AND (invited_by = ( SELECT auth.uid() AS uid))));
CREATE POLICY staff_invitations_revoke_owner ON public.staff_invitations FOR UPDATE TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));
CREATE POLICY staff_invitations_select_org ON public.staff_invitations FOR SELECT TO authenticated USING (app.is_owner(organization_id));
CREATE POLICY staff_invitations_select_self ON public.staff_invitations FOR SELECT TO authenticated USING (((email)::text = ( SELECT (auth.jwt() ->> 'email'::text))));

CREATE POLICY staff_memberships_insert_via_invite ON public.staff_memberships FOR INSERT TO authenticated WITH CHECK (((user_id = ( SELECT auth.uid() AS uid)) AND ((email)::text = ( SELECT (auth.jwt() ->> 'email'::text))) AND (EXISTS ( SELECT 1
   FROM staff_invitations si
  WHERE ((si.organization_id = staff_memberships.organization_id) AND (si.email = staff_memberships.email) AND (si.role = staff_memberships.role) AND (NOT (si.branch_id IS DISTINCT FROM staff_memberships.branch_id)) AND (si.status = 'pending'::text) AND (si.expires_at > now()))))));
CREATE POLICY staff_memberships_select ON public.staff_memberships FOR SELECT TO authenticated USING (((user_id = ( SELECT auth.uid() AS uid)) OR app.is_owner(organization_id)));
CREATE POLICY staff_memberships_write_owner ON public.staff_memberships FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY user_preferences_insert_own ON public.user_preferences FOR INSERT TO public WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY user_preferences_select_own ON public.user_preferences FOR SELECT TO public USING ((user_id = ( SELECT auth.uid() AS uid)));
CREATE POLICY user_preferences_update_own ON public.user_preferences FOR UPDATE TO public USING ((user_id = ( SELECT auth.uid() AS uid))) WITH CHECK ((user_id = ( SELECT auth.uid() AS uid)));

CREATE POLICY whatsapp_credit_balances_select ON public.whatsapp_credit_balances FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY whatsapp_credit_packages_select ON public.whatsapp_credit_packages FOR SELECT TO authenticated USING (true);

CREATE POLICY whatsapp_credit_purchases_select ON public.whatsapp_credit_purchases FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner(organization_id)));

CREATE POLICY whatsapp_credit_rates_select ON public.whatsapp_credit_rates FOR SELECT TO authenticated USING (true);

CREATE POLICY whatsapp_credit_transactions_select_owner ON public.whatsapp_credit_transactions FOR SELECT TO authenticated USING (app.is_owner(organization_id));

CREATE POLICY whatsapp_integrations_select ON public.whatsapp_integrations FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY whatsapp_integrations_write_owner ON public.whatsapp_integrations FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

CREATE POLICY whatsapp_messages_insert ON public.whatsapp_messages FOR INSERT TO authenticated WITH CHECK (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));
CREATE POLICY whatsapp_messages_select ON public.whatsapp_messages FOR SELECT TO authenticated USING (((organization_id = ANY (app.current_user_org_ids())) AND app.is_owner_or_staff(organization_id)));

CREATE POLICY whatsapp_secrets_owner ON public.whatsapp_secrets FOR ALL TO authenticated USING (app.is_owner(organization_id)) WITH CHECK (app.is_owner(organization_id));

-- ============ storage.objects POLICIES (this project's buckets) ============
-- These apply on the Supabase-managed `storage.objects` table, gated on
-- `bucket_id` per policy. Depends on 0011_storage_buckets.sql having created
-- the buckets first (bucket existence isn't required for the policy itself,
-- but keep this file after that one for readability).

CREATE POLICY expense_receipts_delete ON storage.objects FOR DELETE TO authenticated USING (((bucket_id = 'expense-receipts'::text) AND app.is_owner(((storage.foldername(name))[1])::uuid)));
CREATE POLICY expense_receipts_insert ON storage.objects FOR INSERT TO authenticated WITH CHECK (((bucket_id = 'expense-receipts'::text) AND app.is_owner(((storage.foldername(name))[1])::uuid)));
CREATE POLICY expense_receipts_select ON storage.objects FOR SELECT TO authenticated USING (((bucket_id = 'expense-receipts'::text) AND app.is_owner(((storage.foldername(name))[1])::uuid)));
CREATE POLICY expense_receipts_update ON storage.objects FOR UPDATE TO authenticated USING (((bucket_id = 'expense-receipts'::text) AND app.is_owner(((storage.foldername(name))[1])::uuid)));

CREATE POLICY gym_logos_delete ON storage.objects FOR DELETE TO public USING (((bucket_id = 'gym-logos'::text) AND app.is_owner(((storage.foldername(name))[1])::uuid)));
CREATE POLICY gym_logos_insert ON storage.objects FOR INSERT TO public WITH CHECK (((bucket_id = 'gym-logos'::text) AND app.is_owner(((storage.foldername(name))[1])::uuid)));
CREATE POLICY gym_logos_read ON storage.objects FOR SELECT TO public USING ((bucket_id = 'gym-logos'::text));
CREATE POLICY gym_logos_update ON storage.objects FOR UPDATE TO public USING (((bucket_id = 'gym-logos'::text) AND app.is_owner(((storage.foldername(name))[1])::uuid)));

CREATE POLICY member_avatars_delete ON storage.objects FOR DELETE TO public USING (((bucket_id = 'member-avatars'::text) AND (((storage.foldername(name))[1])::uuid = ANY (app.current_user_org_ids()))));
CREATE POLICY member_avatars_insert ON storage.objects FOR INSERT TO public WITH CHECK (((bucket_id = 'member-avatars'::text) AND (((storage.foldername(name))[1])::uuid = ANY (app.current_user_org_ids()))));
CREATE POLICY member_avatars_read ON storage.objects FOR SELECT TO public USING ((bucket_id = 'member-avatars'::text));
CREATE POLICY member_avatars_update ON storage.objects FOR UPDATE TO public USING (((bucket_id = 'member-avatars'::text) AND (((storage.foldername(name))[1])::uuid = ANY (app.current_user_org_ids()))));
