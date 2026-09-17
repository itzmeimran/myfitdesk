-- Function EXECUTE privileges (the 'both revokes' pattern this project
-- relies on: REVOKE from PUBLIC/anon/authenticated/service_role first,
-- then re-grant only to the roles that actually had it on the source).

REVOKE ALL ON FUNCTION app.assign_gym_code() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.assign_gym_code() TO anon;
GRANT EXECUTE ON FUNCTION app.assign_gym_code() TO authenticated;
GRANT EXECUTE ON FUNCTION app.assign_gym_code() TO service_role;

REVOKE ALL ON FUNCTION app.assign_member_code() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.assign_member_code() TO anon;
GRANT EXECUTE ON FUNCTION app.assign_member_code() TO authenticated;
GRANT EXECUTE ON FUNCTION app.assign_member_code() TO service_role;

REVOKE ALL ON FUNCTION app.assign_product_code() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.assign_product_code() TO anon;
GRANT EXECUTE ON FUNCTION app.assign_product_code() TO authenticated;
GRANT EXECUTE ON FUNCTION app.assign_product_code() TO service_role;

REVOKE ALL ON FUNCTION app.compute_gym_code(p_name text, p_created_at timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.compute_gym_code(p_name text, p_created_at timestamp with time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION app.compute_gym_code(p_name text, p_created_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION app.compute_member_code(p_organization_id uuid, p_phone_e164 text, p_member_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.compute_member_code(p_organization_id uuid, p_phone_e164 text, p_member_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app.compute_member_code(p_organization_id uuid, p_phone_e164 text, p_member_id uuid) TO service_role;

REVOKE ALL ON FUNCTION app.create_default_subscription() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.create_default_subscription() TO anon;
GRANT EXECUTE ON FUNCTION app.create_default_subscription() TO authenticated;
GRANT EXECUTE ON FUNCTION app.create_default_subscription() TO service_role;

REVOKE ALL ON FUNCTION app.current_user_branch_ids() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.current_user_branch_ids() TO anon;
GRANT EXECUTE ON FUNCTION app.current_user_branch_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION app.current_user_branch_ids() TO service_role;

REVOKE ALL ON FUNCTION app.current_user_org_ids() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.current_user_org_ids() TO anon;
GRANT EXECUTE ON FUNCTION app.current_user_org_ids() TO authenticated;
GRANT EXECUTE ON FUNCTION app.current_user_org_ids() TO service_role;

REVOKE ALL ON FUNCTION app.derive_subscription_state(p_status text, p_period_end timestamp with time zone, p_grace_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.derive_subscription_state(p_status text, p_period_end timestamp with time zone, p_grace_days integer) TO anon;
GRANT EXECUTE ON FUNCTION app.derive_subscription_state(p_status text, p_period_end timestamp with time zone, p_grace_days integer) TO authenticated;
GRANT EXECUTE ON FUNCTION app.derive_subscription_state(p_status text, p_period_end timestamp with time zone, p_grace_days integer) TO service_role;

REVOKE ALL ON FUNCTION app.gym_initials(p_name text, p_len integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.gym_initials(p_name text, p_len integer) TO authenticated;
GRANT EXECUTE ON FUNCTION app.gym_initials(p_name text, p_len integer) TO service_role;

REVOKE ALL ON FUNCTION app.inventory_refuse_deleted_product() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.inventory_refuse_deleted_product() TO anon;
GRANT EXECUTE ON FUNCTION app.inventory_refuse_deleted_product() TO authenticated;
GRANT EXECUTE ON FUNCTION app.inventory_refuse_deleted_product() TO service_role;

REVOKE ALL ON FUNCTION app.is_owner(p_org uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.is_owner(p_org uuid) TO anon;
GRANT EXECUTE ON FUNCTION app.is_owner(p_org uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app.is_owner(p_org uuid) TO service_role;

REVOKE ALL ON FUNCTION app.is_owner_or_staff(p_org uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.is_owner_or_staff(p_org uuid) TO anon;
GRANT EXECUTE ON FUNCTION app.is_owner_or_staff(p_org uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app.is_owner_or_staff(p_org uuid) TO service_role;

REVOKE ALL ON FUNCTION app.is_platform_admin() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.is_platform_admin() TO authenticated;

REVOKE ALL ON FUNCTION app.is_service_role() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.is_service_role() TO authenticated;
GRANT EXECUTE ON FUNCTION app.is_service_role() TO service_role;

REVOKE ALL ON FUNCTION app.next_product_code(p_organization_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.next_product_code(p_organization_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION app.next_product_code(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION app.payments_money_is_immutable() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.payments_money_is_immutable() TO anon;
GRANT EXECUTE ON FUNCTION app.payments_money_is_immutable() TO authenticated;
GRANT EXECUTE ON FUNCTION app.payments_money_is_immutable() TO service_role;

REVOKE ALL ON FUNCTION app.set_updated_at() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.set_updated_at() TO anon;
GRANT EXECUTE ON FUNCTION app.set_updated_at() TO authenticated;
GRANT EXECUTE ON FUNCTION app.set_updated_at() TO service_role;

REVOKE ALL ON FUNCTION app.suffix_letters(p_index integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.suffix_letters(p_index integer) TO authenticated;
GRANT EXECUTE ON FUNCTION app.suffix_letters(p_index integer) TO service_role;

REVOKE ALL ON FUNCTION app.write_audit() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION app.write_audit() TO anon;
GRANT EXECUTE ON FUNCTION app.write_audit() TO authenticated;
GRANT EXECUTE ON FUNCTION app.write_audit() TO service_role;

REVOKE ALL ON FUNCTION public.admin_billing_pipeline() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_billing_pipeline() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_billing_pipeline() TO service_role;

REVOKE ALL ON FUNCTION public.admin_cancel_subscription(p_organization_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_cancel_subscription(p_organization_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_cancel_subscription(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_change_subscription_package(p_organization_id uuid, p_package_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_change_subscription_package(p_organization_id uuid, p_package_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_change_subscription_package(p_organization_id uuid, p_package_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_package(p_code text, p_name text, p_description text, p_price_minor bigint, p_currency text, p_billing_period text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_package(p_code text, p_name text, p_description text, p_price_minor bigint, p_currency text, p_billing_period text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_package(p_code text, p_name text, p_description text, p_price_minor bigint, p_currency text, p_billing_period text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[]) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_plan(p_code text, p_name text, p_description text, p_is_purchasable boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_plan(p_code text, p_name text, p_description text, p_is_purchasable boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_plan(p_code text, p_name text, p_description text, p_is_purchasable boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_plan_billing_cycle(p_plan_id uuid, p_code text, p_billing_period text, p_price_minor bigint, p_currency text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_plan_billing_cycle(p_plan_id uuid, p_code text, p_billing_period text, p_price_minor bigint, p_currency text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_plan_billing_cycle(p_plan_id uuid, p_code text, p_billing_period text, p_price_minor bigint, p_currency text, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_plan_feature(p_plan_id uuid, p_name text, p_description text, p_is_enabled boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_plan_feature(p_plan_id uuid, p_name text, p_description text, p_is_enabled boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_plan_feature(p_plan_id uuid, p_name text, p_description text, p_is_enabled boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_create_plan_offer(p_package_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_is_enabled boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_create_plan_offer(p_package_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_is_enabled boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_create_plan_offer(p_package_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone, p_is_enabled boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_delete_plan_feature(p_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_plan_feature(p_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_plan_feature(p_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_delete_plan_offer(p_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_delete_plan_offer(p_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_delete_plan_offer(p_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_extend_subscription(p_organization_id uuid, p_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_extend_subscription(p_organization_id uuid, p_days integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_extend_subscription(p_organization_id uuid, p_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_grant_platform_admin(p_email text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_grant_platform_admin(p_email text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_grant_platform_admin(p_email text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_audit_log(p_organization_id uuid, p_search text, p_action text, p_actor_id uuid, p_date_from timestamp with time zone, p_date_to timestamp with time zone, p_sort_dir text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_audit_log(p_organization_id uuid, p_search text, p_action text, p_actor_id uuid, p_date_from timestamp with time zone, p_date_to timestamp with time zone, p_sort_dir text, p_limit integer, p_offset integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_audit_log(p_organization_id uuid, p_search text, p_action text, p_actor_id uuid, p_date_from timestamp with time zone, p_date_to timestamp with time zone, p_sort_dir text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_billing_history(p_organization_id uuid, p_status text, p_provider text, p_date_from timestamp with time zone, p_date_to timestamp with time zone, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_billing_history(p_organization_id uuid, p_status text, p_provider text, p_date_from timestamp with time zone, p_date_to timestamp with time zone, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_billing_history(p_organization_id uuid, p_status text, p_provider text, p_date_from timestamp with time zone, p_date_to timestamp with time zone, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_branches(p_organization_id uuid, p_search text, p_status text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_branches(p_organization_id uuid, p_search text, p_status text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_branches(p_organization_id uuid, p_search text, p_status text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_configuration(p_organization_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_configuration(p_organization_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_configuration(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_detail(p_organization_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_detail(p_organization_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_detail(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_directory() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_directory() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_directory() TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_members(p_organization_id uuid, p_search text, p_status text, p_branch_id uuid, p_plan_name text, p_expiry_state text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_members(p_organization_id uuid, p_search text, p_status text, p_branch_id uuid, p_plan_name text, p_expiry_state text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_members(p_organization_id uuid, p_search text, p_status text, p_branch_id uuid, p_plan_name text, p_expiry_state text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gym_staff(p_organization_id uuid, p_search text, p_role text, p_branch_id uuid, p_status text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gym_staff(p_organization_id uuid, p_search text, p_role text, p_branch_id uuid, p_status text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gym_staff(p_organization_id uuid, p_search text, p_role text, p_branch_id uuid, p_status text, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gyms_list(p_search text, p_status text, p_package_id uuid, p_billing_period text, p_min_branches integer, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gyms_list(p_search text, p_status text, p_package_id uuid, p_billing_period text, p_min_branches integer, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gyms_list(p_search text, p_status text, p_package_id uuid, p_billing_period text, p_min_branches integer, p_sort_col text, p_sort_dir text, p_limit integer, p_offset integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gyms_near_cap(p_limit integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gyms_near_cap(p_limit integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gyms_near_cap(p_limit integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_gyms_summary() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_gyms_summary() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_gyms_summary() TO service_role;

REVOKE ALL ON FUNCTION public.admin_list_platform_admins() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_list_platform_admins() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_list_platform_admins() TO service_role;

REVOKE ALL ON FUNCTION public.admin_overview_stats(p_period_start timestamp with time zone, p_period_end timestamp with time zone, p_prev_start timestamp with time zone, p_prev_end timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_overview_stats(p_period_start timestamp with time zone, p_period_end timestamp with time zone, p_prev_start timestamp with time zone, p_prev_end timestamp with time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_overview_stats(p_period_start timestamp with time zone, p_period_end timestamp with time zone, p_prev_start timestamp with time zone, p_prev_end timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.admin_package_mix() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_package_mix() TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_package_mix() TO service_role;

REVOKE ALL ON FUNCTION public.admin_reactivate_organization(p_organization_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reactivate_organization(p_organization_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reactivate_organization(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_reorder_plan_billing_cycles(p_plan_id uuid, p_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reorder_plan_billing_cycles(p_plan_id uuid, p_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reorder_plan_billing_cycles(p_plan_id uuid, p_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.admin_reorder_plan_features(p_plan_id uuid, p_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reorder_plan_features(p_plan_id uuid, p_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reorder_plan_features(p_plan_id uuid, p_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.admin_reorder_plans(p_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_reorder_plans(p_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_reorder_plans(p_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.admin_restore_subscription(p_organization_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_restore_subscription(p_organization_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_restore_subscription(p_organization_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_revenue_trend(p_weeks integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_revenue_trend(p_weeks integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revenue_trend(p_weeks integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_revoke_platform_admin(p_user_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_revoke_platform_admin(p_user_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_revoke_platform_admin(p_user_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_billing_model(p_model text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_billing_model(p_model text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_billing_model(p_model text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_package_status(p_id uuid, p_status text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_package_status(p_id uuid, p_status text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_package_status(p_id uuid, p_status text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_plan_billing_cycle_purchasable(p_id uuid, p_is_purchasable boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_billing_cycle_purchasable(p_id uuid, p_is_purchasable boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_billing_cycle_purchasable(p_id uuid, p_is_purchasable boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_plan_billing_cycle_status(p_id uuid, p_status text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_billing_cycle_status(p_id uuid, p_status text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_billing_cycle_status(p_id uuid, p_status text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_plan_caps(p_plan_id uuid, p_max_branches integer, p_max_members integer, p_max_staff integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_caps(p_plan_id uuid, p_max_branches integer, p_max_members integer, p_max_staff integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_caps(p_plan_id uuid, p_max_branches integer, p_max_members integer, p_max_staff integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_plan_feature_enabled(p_id uuid, p_is_enabled boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_feature_enabled(p_id uuid, p_is_enabled boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_feature_enabled(p_id uuid, p_is_enabled boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_plan_offer_enabled(p_id uuid, p_is_enabled boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_offer_enabled(p_id uuid, p_is_enabled boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_offer_enabled(p_id uuid, p_is_enabled boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_set_plan_status(p_id uuid, p_status text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_status(p_id uuid, p_status text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_set_plan_status(p_id uuid, p_status text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_suspend_organization(p_organization_id uuid, p_reason text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_suspend_organization(p_organization_id uuid, p_reason text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_suspend_organization(p_organization_id uuid, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.admin_update_organization_profile(p_organization_id uuid, p_name text, p_city text, p_address_line text, p_postal_code text, p_state text, p_country text, p_contact_email text, p_contact_phone text, p_default_timezone text, p_default_currency text, p_grace_period_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_organization_profile(p_organization_id uuid, p_name text, p_city text, p_address_line text, p_postal_code text, p_state text, p_country text, p_contact_email text, p_contact_phone text, p_default_timezone text, p_default_currency text, p_grace_period_days integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_organization_profile(p_organization_id uuid, p_name text, p_city text, p_address_line text, p_postal_code text, p_state text, p_country text, p_contact_email text, p_contact_phone text, p_default_timezone text, p_default_currency text, p_grace_period_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.admin_update_package(p_id uuid, p_name text, p_description text, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_package(p_id uuid, p_name text, p_description text, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_package(p_id uuid, p_name text, p_description text, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_features text[]) TO service_role;

REVOKE ALL ON FUNCTION public.admin_update_plan(p_id uuid, p_name text, p_description text, p_is_purchasable boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_plan(p_id uuid, p_name text, p_description text, p_is_purchasable boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_plan(p_id uuid, p_name text, p_description text, p_is_purchasable boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_update_plan_billing_cycle(p_id uuid, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_billing_cycle(p_id uuid, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_billing_cycle(p_id uuid, p_price_minor bigint, p_duration_days integer, p_max_branches integer, p_max_members integer, p_max_staff integer, p_is_purchasable boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_update_plan_feature(p_id uuid, p_name text, p_description text, p_is_enabled boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_feature(p_id uuid, p_name text, p_description text, p_is_enabled boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_feature(p_id uuid, p_name text, p_description text, p_is_enabled boolean) TO service_role;

REVOKE ALL ON FUNCTION public.admin_update_plan_offer(p_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_offer(p_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION public.admin_update_plan_offer(p_id uuid, p_discount_type text, p_discount_value numeric, p_starts_at timestamp with time zone, p_expires_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.attach_invoice_number(p_payment_id uuid, p_prefix text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.attach_invoice_number(p_payment_id uuid, p_prefix text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.attach_invoice_number(p_payment_id uuid, p_prefix text) TO service_role;

REVOKE ALL ON FUNCTION public.cash_dist(money, money) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.cash_dist(money, money) TO anon;
GRANT EXECUTE ON FUNCTION public.cash_dist(money, money) TO authenticated;
GRANT EXECUTE ON FUNCTION public.cash_dist(money, money) TO service_role;

REVOKE ALL ON FUNCTION public.citext(boolean) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext(boolean) TO anon;
GRANT EXECUTE ON FUNCTION public.citext(boolean) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext(boolean) TO service_role;

REVOKE ALL ON FUNCTION public.citext(inet) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext(inet) TO anon;
GRANT EXECUTE ON FUNCTION public.citext(inet) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext(inet) TO service_role;

REVOKE ALL ON FUNCTION public.citext(character) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext(character) TO anon;
GRANT EXECUTE ON FUNCTION public.citext(character) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext(character) TO service_role;

REVOKE ALL ON FUNCTION public.citext_cmp(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_cmp(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_cmp(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_cmp(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_eq(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_eq(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_eq(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_eq(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_ge(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_ge(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_ge(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_ge(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_gt(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_gt(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_gt(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_gt(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_hash(citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_hash(citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_hash(citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_hash(citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_hash_extended(citext, bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_hash_extended(citext, bigint) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_hash_extended(citext, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_hash_extended(citext, bigint) TO service_role;

REVOKE ALL ON FUNCTION public.citext_larger(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_larger(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_larger(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_larger(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_le(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_le(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_le(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_le(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_lt(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_lt(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_lt(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_lt(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_ne(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_ne(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_ne(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_ne(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_pattern_cmp(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_pattern_cmp(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_pattern_cmp(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_pattern_cmp(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_pattern_ge(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_pattern_ge(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_pattern_ge(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_pattern_ge(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_pattern_gt(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_pattern_gt(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_pattern_gt(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_pattern_gt(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_pattern_le(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_pattern_le(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_pattern_le(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_pattern_le(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_pattern_lt(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_pattern_lt(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_pattern_lt(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_pattern_lt(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citext_smaller(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citext_smaller(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citext_smaller(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citext_smaller(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.citextin(cstring) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citextin(cstring) TO anon;
GRANT EXECUTE ON FUNCTION public.citextin(cstring) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citextin(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.citextout(citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citextout(citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citextout(citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citextout(citext) TO service_role;

REVOKE ALL ON FUNCTION public.citextrecv(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citextrecv(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.citextrecv(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citextrecv(internal) TO service_role;

REVOKE ALL ON FUNCTION public.citextsend(citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.citextsend(citext) TO anon;
GRANT EXECUTE ON FUNCTION public.citextsend(citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.citextsend(citext) TO service_role;

REVOKE ALL ON FUNCTION public.claim_whatsapp_queue_batch(p_batch_size integer, p_stale_lock_minutes integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.claim_whatsapp_queue_batch(p_batch_size integer, p_stale_lock_minutes integer) TO service_role;

REVOKE ALL ON FUNCTION public.clear_must_change_password() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clear_must_change_password() TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_must_change_password() TO service_role;

REVOKE ALL ON FUNCTION public.clear_own_staff_deletion() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.clear_own_staff_deletion() TO authenticated;
GRANT EXECUTE ON FUNCTION public.clear_own_staff_deletion() TO service_role;

REVOKE ALL ON FUNCTION public.complete_gym_signup(p_org_name text, p_org_slug citext, p_gym_name text, p_first_name text, p_last_name text, p_branch_name text, p_owner_phone text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.complete_gym_signup(p_org_name text, p_org_slug citext, p_gym_name text, p_first_name text, p_last_name text, p_branch_name text, p_owner_phone text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.complete_gym_signup(p_org_name text, p_org_slug citext, p_gym_name text, p_first_name text, p_last_name text, p_branch_name text, p_owner_phone text) TO service_role;

REVOKE ALL ON FUNCTION public.consume_rate_limit(p_key text, p_limit integer, p_window_ms integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consume_rate_limit(p_key text, p_limit integer, p_window_ms integer) TO service_role;

REVOKE ALL ON FUNCTION public.consume_whatsapp_credits(p_organization_id uuid, p_message_id uuid, p_category text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.consume_whatsapp_credits(p_organization_id uuid, p_message_id uuid, p_category text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.consume_whatsapp_credits(p_organization_id uuid, p_message_id uuid, p_category text) TO service_role;

REVOKE ALL ON FUNCTION public.date_dist(date, date) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.date_dist(date, date) TO anon;
GRANT EXECUTE ON FUNCTION public.date_dist(date, date) TO authenticated;
GRANT EXECUTE ON FUNCTION public.date_dist(date, date) TO service_role;

REVOKE ALL ON FUNCTION public.delete_inventory_product(p_organization_id uuid, p_product_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.delete_inventory_product(p_organization_id uuid, p_product_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.delete_inventory_product(p_organization_id uuid, p_product_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.float4_dist(real, real) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.float4_dist(real, real) TO anon;
GRANT EXECUTE ON FUNCTION public.float4_dist(real, real) TO authenticated;
GRANT EXECUTE ON FUNCTION public.float4_dist(real, real) TO service_role;

REVOKE ALL ON FUNCTION public.float8_dist(double precision, double precision) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.float8_dist(double precision, double precision) TO anon;
GRANT EXECUTE ON FUNCTION public.float8_dist(double precision, double precision) TO authenticated;
GRANT EXECUTE ON FUNCTION public.float8_dist(double precision, double precision) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bit_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bit_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bit_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bit_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bit_consistent(internal, bit, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bit_consistent(internal, bit, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bit_consistent(internal, bit, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bit_consistent(internal, bit, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bit_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bit_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bit_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bit_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bit_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bit_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bit_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bit_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bit_same(gbtreekey_var, gbtreekey_var, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bit_same(gbtreekey_var, gbtreekey_var, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bit_same(gbtreekey_var, gbtreekey_var, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bit_same(gbtreekey_var, gbtreekey_var, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bit_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bit_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bit_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bit_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bool_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bool_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bool_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bool_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bool_consistent(internal, boolean, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bool_consistent(internal, boolean, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bool_consistent(internal, boolean, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bool_consistent(internal, boolean, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bool_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bool_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bool_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bool_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bool_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bool_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bool_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bool_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bool_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bool_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bool_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bool_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bool_same(gbtreekey2, gbtreekey2, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bool_same(gbtreekey2, gbtreekey2, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bool_same(gbtreekey2, gbtreekey2, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bool_same(gbtreekey2, gbtreekey2, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bool_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bool_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bool_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bool_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bpchar_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bpchar_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bpchar_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bpchar_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bpchar_consistent(internal, character, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bpchar_consistent(internal, character, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bpchar_consistent(internal, character, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bpchar_consistent(internal, character, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bytea_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bytea_consistent(internal, bytea, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_consistent(internal, bytea, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_consistent(internal, bytea, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_consistent(internal, bytea, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bytea_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bytea_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bytea_same(gbtreekey_var, gbtreekey_var, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_same(gbtreekey_var, gbtreekey_var, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_same(gbtreekey_var, gbtreekey_var, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_same(gbtreekey_var, gbtreekey_var, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_bytea_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_bytea_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_consistent(internal, money, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_consistent(internal, money, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_consistent(internal, money, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_consistent(internal, money, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_distance(internal, money, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_distance(internal, money, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_distance(internal, money, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_distance(internal, money, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_cash_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_cash_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_cash_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_cash_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_consistent(internal, date, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_consistent(internal, date, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_consistent(internal, date, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_consistent(internal, date, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_distance(internal, date, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_distance(internal, date, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_distance(internal, date, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_distance(internal, date, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_same(gbtreekey8, gbtreekey8, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_same(gbtreekey8, gbtreekey8, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_same(gbtreekey8, gbtreekey8, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_same(gbtreekey8, gbtreekey8, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_date_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_date_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_date_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_date_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_decompress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_decompress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_decompress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_decompress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_enum_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_enum_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_enum_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_enum_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_enum_consistent(internal, anyenum, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_enum_consistent(internal, anyenum, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_enum_consistent(internal, anyenum, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_enum_consistent(internal, anyenum, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_enum_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_enum_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_enum_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_enum_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_enum_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_enum_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_enum_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_enum_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_enum_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_enum_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_enum_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_enum_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_enum_same(gbtreekey8, gbtreekey8, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_enum_same(gbtreekey8, gbtreekey8, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_enum_same(gbtreekey8, gbtreekey8, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_enum_same(gbtreekey8, gbtreekey8, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_enum_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_enum_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_enum_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_enum_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_consistent(internal, real, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_consistent(internal, real, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_consistent(internal, real, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_consistent(internal, real, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_distance(internal, real, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_distance(internal, real, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_distance(internal, real, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_distance(internal, real, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_same(gbtreekey8, gbtreekey8, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_same(gbtreekey8, gbtreekey8, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_same(gbtreekey8, gbtreekey8, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_same(gbtreekey8, gbtreekey8, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float4_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float4_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float4_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float4_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_consistent(internal, double precision, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_consistent(internal, double precision, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_consistent(internal, double precision, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_consistent(internal, double precision, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_distance(internal, double precision, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_distance(internal, double precision, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_distance(internal, double precision, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_distance(internal, double precision, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_float8_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_float8_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_float8_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_float8_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_inet_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_inet_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_inet_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_inet_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_inet_consistent(internal, inet, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_inet_consistent(internal, inet, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_inet_consistent(internal, inet, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_inet_consistent(internal, inet, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_inet_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_inet_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_inet_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_inet_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_inet_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_inet_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_inet_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_inet_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_inet_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_inet_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_inet_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_inet_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_inet_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_inet_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_inet_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_inet_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_consistent(internal, smallint, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_consistent(internal, smallint, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_consistent(internal, smallint, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_consistent(internal, smallint, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_distance(internal, smallint, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_distance(internal, smallint, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_distance(internal, smallint, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_distance(internal, smallint, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_same(gbtreekey4, gbtreekey4, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_same(gbtreekey4, gbtreekey4, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_same(gbtreekey4, gbtreekey4, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_same(gbtreekey4, gbtreekey4, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int2_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int2_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int2_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int2_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_consistent(internal, integer, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_consistent(internal, integer, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_consistent(internal, integer, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_consistent(internal, integer, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_distance(internal, integer, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_distance(internal, integer, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_distance(internal, integer, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_distance(internal, integer, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_same(gbtreekey8, gbtreekey8, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_same(gbtreekey8, gbtreekey8, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_same(gbtreekey8, gbtreekey8, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_same(gbtreekey8, gbtreekey8, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int4_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int4_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int4_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int4_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_consistent(internal, bigint, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_consistent(internal, bigint, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_consistent(internal, bigint, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_consistent(internal, bigint, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_distance(internal, bigint, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_distance(internal, bigint, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_distance(internal, bigint, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_distance(internal, bigint, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_int8_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_int8_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_int8_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_int8_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_consistent(internal, interval, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_consistent(internal, interval, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_consistent(internal, interval, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_consistent(internal, interval, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_decompress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_decompress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_decompress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_decompress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_distance(internal, interval, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_distance(internal, interval, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_distance(internal, interval, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_distance(internal, interval, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_same(gbtreekey32, gbtreekey32, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_same(gbtreekey32, gbtreekey32, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_same(gbtreekey32, gbtreekey32, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_same(gbtreekey32, gbtreekey32, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_intv_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_intv_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_intv_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_intv_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad8_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad8_consistent(internal, macaddr8, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_consistent(internal, macaddr8, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_consistent(internal, macaddr8, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_consistent(internal, macaddr8, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad8_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad8_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad8_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad8_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad8_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad8_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad_consistent(internal, macaddr, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad_consistent(internal, macaddr, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad_consistent(internal, macaddr, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad_consistent(internal, macaddr, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_macad_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_macad_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_macad_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_macad_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_numeric_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_numeric_consistent(internal, numeric, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_consistent(internal, numeric, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_consistent(internal, numeric, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_consistent(internal, numeric, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_numeric_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_numeric_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_numeric_same(gbtreekey_var, gbtreekey_var, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_same(gbtreekey_var, gbtreekey_var, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_same(gbtreekey_var, gbtreekey_var, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_same(gbtreekey_var, gbtreekey_var, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_numeric_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_numeric_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_consistent(internal, oid, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_consistent(internal, oid, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_consistent(internal, oid, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_consistent(internal, oid, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_distance(internal, oid, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_distance(internal, oid, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_distance(internal, oid, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_distance(internal, oid, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_same(gbtreekey8, gbtreekey8, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_same(gbtreekey8, gbtreekey8, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_same(gbtreekey8, gbtreekey8, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_same(gbtreekey8, gbtreekey8, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_oid_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_oid_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_oid_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_oid_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_text_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_text_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_text_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_text_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_text_consistent(internal, text, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_text_consistent(internal, text, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_text_consistent(internal, text, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_text_consistent(internal, text, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_text_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_text_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_text_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_text_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_text_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_text_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_text_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_text_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_text_same(gbtreekey_var, gbtreekey_var, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_text_same(gbtreekey_var, gbtreekey_var, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_text_same(gbtreekey_var, gbtreekey_var, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_text_same(gbtreekey_var, gbtreekey_var, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_text_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_text_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_text_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_text_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_consistent(internal, time without time zone, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_consistent(internal, time without time zone, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_consistent(internal, time without time zone, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_consistent(internal, time without time zone, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_distance(internal, time without time zone, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_distance(internal, time without time zone, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_distance(internal, time without time zone, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_distance(internal, time without time zone, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_time_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_time_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_time_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_time_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_timetz_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_timetz_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_timetz_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_timetz_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_timetz_consistent(internal, time with time zone, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_timetz_consistent(internal, time with time zone, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_timetz_consistent(internal, time with time zone, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_timetz_consistent(internal, time with time zone, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_consistent(internal, timestamp without time zone, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_consistent(internal, timestamp without time zone, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_consistent(internal, timestamp without time zone, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_consistent(internal, timestamp without time zone, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_distance(internal, timestamp without time zone, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_distance(internal, timestamp without time zone, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_distance(internal, timestamp without time zone, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_distance(internal, timestamp without time zone, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_same(gbtreekey16, gbtreekey16, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_same(gbtreekey16, gbtreekey16, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_same(gbtreekey16, gbtreekey16, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_same(gbtreekey16, gbtreekey16, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_ts_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_ts_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_ts_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_ts_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_tstz_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_tstz_consistent(internal, timestamp with time zone, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_consistent(internal, timestamp with time zone, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_consistent(internal, timestamp with time zone, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_consistent(internal, timestamp with time zone, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_tstz_distance(internal, timestamp with time zone, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_distance(internal, timestamp with time zone, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_distance(internal, timestamp with time zone, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_tstz_distance(internal, timestamp with time zone, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_uuid_compress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_compress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_compress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_compress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_uuid_consistent(internal, uuid, smallint, oid, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_consistent(internal, uuid, smallint, oid, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_consistent(internal, uuid, smallint, oid, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_consistent(internal, uuid, smallint, oid, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_uuid_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_uuid_penalty(internal, internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_penalty(internal, internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_penalty(internal, internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_penalty(internal, internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_uuid_picksplit(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_picksplit(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_picksplit(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_picksplit(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_uuid_same(gbtreekey32, gbtreekey32, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_same(gbtreekey32, gbtreekey32, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_same(gbtreekey32, gbtreekey32, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_same(gbtreekey32, gbtreekey32, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_uuid_union(internal, internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_union(internal, internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_union(internal, internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_uuid_union(internal, internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_var_decompress(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_var_decompress(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_var_decompress(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_var_decompress(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbt_var_fetch(internal) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbt_var_fetch(internal) TO anon;
GRANT EXECUTE ON FUNCTION public.gbt_var_fetch(internal) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbt_var_fetch(internal) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey16_in(cstring) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey16_in(cstring) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey16_in(cstring) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey16_in(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey16_out(gbtreekey16) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey16_out(gbtreekey16) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey16_out(gbtreekey16) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey16_out(gbtreekey16) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey2_in(cstring) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey2_in(cstring) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey2_in(cstring) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey2_in(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey2_out(gbtreekey2) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey2_out(gbtreekey2) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey2_out(gbtreekey2) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey2_out(gbtreekey2) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey32_in(cstring) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey32_in(cstring) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey32_in(cstring) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey32_in(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey32_out(gbtreekey32) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey32_out(gbtreekey32) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey32_out(gbtreekey32) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey32_out(gbtreekey32) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey4_in(cstring) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey4_in(cstring) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey4_in(cstring) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey4_in(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey4_out(gbtreekey4) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey4_out(gbtreekey4) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey4_out(gbtreekey4) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey4_out(gbtreekey4) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey8_in(cstring) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey8_in(cstring) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey8_in(cstring) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey8_in(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey8_out(gbtreekey8) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey8_out(gbtreekey8) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey8_out(gbtreekey8) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey8_out(gbtreekey8) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey_var_in(cstring) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey_var_in(cstring) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey_var_in(cstring) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey_var_in(cstring) TO service_role;

REVOKE ALL ON FUNCTION public.gbtreekey_var_out(gbtreekey_var) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.gbtreekey_var_out(gbtreekey_var) TO anon;
GRANT EXECUTE ON FUNCTION public.gbtreekey_var_out(gbtreekey_var) TO authenticated;
GRANT EXECUTE ON FUNCTION public.gbtreekey_var_out(gbtreekey_var) TO service_role;

REVOKE ALL ON FUNCTION public.int2_dist(smallint, smallint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.int2_dist(smallint, smallint) TO anon;
GRANT EXECUTE ON FUNCTION public.int2_dist(smallint, smallint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.int2_dist(smallint, smallint) TO service_role;

REVOKE ALL ON FUNCTION public.int4_dist(integer, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.int4_dist(integer, integer) TO anon;
GRANT EXECUTE ON FUNCTION public.int4_dist(integer, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.int4_dist(integer, integer) TO service_role;

REVOKE ALL ON FUNCTION public.int8_dist(bigint, bigint) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.int8_dist(bigint, bigint) TO anon;
GRANT EXECUTE ON FUNCTION public.int8_dist(bigint, bigint) TO authenticated;
GRANT EXECUTE ON FUNCTION public.int8_dist(bigint, bigint) TO service_role;

REVOKE ALL ON FUNCTION public.interval_dist(interval, interval) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.interval_dist(interval, interval) TO anon;
GRANT EXECUTE ON FUNCTION public.interval_dist(interval, interval) TO authenticated;
GRANT EXECUTE ON FUNCTION public.interval_dist(interval, interval) TO service_role;

REVOKE ALL ON FUNCTION public.is_platform_admin() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO authenticated;
GRANT EXECUTE ON FUNCTION public.is_platform_admin() TO service_role;

REVOKE ALL ON FUNCTION public.next_invoice_number(p_organization_id uuid, p_branch_id uuid, p_prefix text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.next_invoice_number(p_organization_id uuid, p_branch_id uuid, p_prefix text) TO service_role;

REVOKE ALL ON FUNCTION public.next_platform_invoice_number() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.next_platform_invoice_number() TO service_role;

REVOKE ALL ON FUNCTION public.oid_dist(oid, oid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.oid_dist(oid, oid) TO anon;
GRANT EXECUTE ON FUNCTION public.oid_dist(oid, oid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.oid_dist(oid, oid) TO service_role;

REVOKE ALL ON FUNCTION public.org_staff_directory(p_org uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.org_staff_directory(p_org uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.org_staff_directory(p_org uuid) TO service_role;

REVOKE ALL ON FUNCTION public.plan_effective_price(p_package_id uuid, p_at timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.plan_effective_price(p_package_id uuid, p_at timestamp with time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION public.plan_effective_price(p_package_id uuid, p_at timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.plan_resource_count(p_org uuid, p_resource text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.plan_resource_count(p_org uuid, p_resource text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.plan_resource_count(p_org uuid, p_resource text) TO service_role;

REVOKE ALL ON FUNCTION public.prune_audit_log(p_keep_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_audit_log(p_keep_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.prune_bulk_communication_runs(p_keep_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_bulk_communication_runs(p_keep_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.prune_payment_provider_events(p_keep_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_payment_provider_events(p_keep_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.prune_query_perf_events(p_keep_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_query_perf_events(p_keep_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.prune_rate_limits() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_rate_limits() TO service_role;

REVOKE ALL ON FUNCTION public.prune_recurring_expense_dispatches(p_keep_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_recurring_expense_dispatches(p_keep_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.prune_reminder_dispatches(p_keep_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_reminder_dispatches(p_keep_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.prune_whatsapp_messages(p_keep_days integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.prune_whatsapp_messages(p_keep_days integer) TO service_role;

REVOKE ALL ON FUNCTION public.purchase_whatsapp_credits(p_organization_id uuid, p_amount integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.purchase_whatsapp_credits(p_organization_id uuid, p_amount integer) TO service_role;

REVOKE ALL ON FUNCTION public.recent_duplicate_payment_exists(p_member_id uuid, p_amount_minor bigint, p_method text, p_window_minutes integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.recent_duplicate_payment_exists(p_member_id uuid, p_amount_minor bigint, p_method text, p_window_minutes integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.recent_duplicate_payment_exists(p_member_id uuid, p_amount_minor bigint, p_method text, p_window_minutes integer) TO service_role;

REVOKE ALL ON FUNCTION public.record_inventory_adjustment(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_transaction_type text, p_quantity_change integer, p_reason text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_inventory_adjustment(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_transaction_type text, p_quantity_change integer, p_reason text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_inventory_adjustment(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_transaction_type text, p_quantity_change integer, p_reason text) TO service_role;

REVOKE ALL ON FUNCTION public.record_inventory_purchase(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_quantity integer, p_unit_cost_minor bigint, p_gst_percent numeric, p_supplier text, p_purchase_date date, p_reference text, p_notes text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_inventory_purchase(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_quantity integer, p_unit_cost_minor bigint, p_gst_percent numeric, p_supplier text, p_purchase_date date, p_reference text, p_notes text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_inventory_purchase(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_quantity integer, p_unit_cost_minor bigint, p_gst_percent numeric, p_supplier text, p_purchase_date date, p_reference text, p_notes text) TO service_role;

REVOKE ALL ON FUNCTION public.record_inventory_sale(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_member_id uuid, p_quantity integer, p_unit_price_minor bigint, p_discount_minor bigint, p_gst_percent numeric, p_payment_method text, p_sale_date date, p_notes text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.record_inventory_sale(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_member_id uuid, p_quantity integer, p_unit_price_minor bigint, p_discount_minor bigint, p_gst_percent numeric, p_payment_method text, p_sale_date date, p_notes text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.record_inventory_sale(p_organization_id uuid, p_branch_id uuid, p_product_id uuid, p_member_id uuid, p_quantity integer, p_unit_price_minor bigint, p_discount_minor bigint, p_gst_percent numeric, p_payment_method text, p_sale_date date, p_notes text) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_match(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_match(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_match(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_match(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_match(citext, citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_match(citext, citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_match(citext, citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_match(citext, citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_matches(citext, citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_matches(citext, citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_matches(citext, citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_matches(citext, citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_matches(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_matches(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_matches(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_matches(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_replace(citext, citext, text, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_replace(citext, citext, text, text) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_replace(citext, citext, text, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_replace(citext, citext, text, text) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_replace(citext, citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_replace(citext, citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_replace(citext, citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_replace(citext, citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_split_to_array(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_array(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_array(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_array(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_split_to_array(citext, citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_array(citext, citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_array(citext, citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_array(citext, citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_split_to_table(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_table(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_table(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_table(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.regexp_split_to_table(citext, citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_table(citext, citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_table(citext, citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.regexp_split_to_table(citext, citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.replace(citext, citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.replace(citext, citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.replace(citext, citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.replace(citext, citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.report_category_badges(p_org uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.report_category_badges(p_org uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.report_category_badges(p_org uuid) TO service_role;

REVOKE ALL ON FUNCTION public.request_own_staff_deletion() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.request_own_staff_deletion() TO authenticated;
GRANT EXECUTE ON FUNCTION public.request_own_staff_deletion() TO service_role;

REVOKE ALL ON FUNCTION public.resolve_plan_group_id(p_organization_id uuid, p_gym_id uuid, p_group_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.resolve_plan_group_id(p_organization_id uuid, p_gym_id uuid, p_group_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.resolve_plan_group_id(p_organization_id uuid, p_gym_id uuid, p_group_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.rls_auto_enable() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO anon;
GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO authenticated;
GRANT EXECUTE ON FUNCTION public.rls_auto_enable() TO service_role;

REVOKE ALL ON FUNCTION public.run_retention() FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.run_retention() TO service_role;

REVOKE ALL ON FUNCTION public.sell_membership_write(p_organization_id uuid, p_member_id uuid, p_branch_id uuid, p_plan_id uuid, p_plan_name_snapshot text, p_start_date date, p_end_date date, p_agreed_price_minor bigint, p_list_price_minor bigint, p_currency text, p_price_override_reason text, p_trainer_id uuid, p_group_id uuid, p_superseded_ids uuid[]) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.sell_membership_write(p_organization_id uuid, p_member_id uuid, p_branch_id uuid, p_plan_id uuid, p_plan_name_snapshot text, p_start_date date, p_end_date date, p_agreed_price_minor bigint, p_list_price_minor bigint, p_currency text, p_price_override_reason text, p_trainer_id uuid, p_group_id uuid, p_superseded_ids uuid[]) TO authenticated;
GRANT EXECUTE ON FUNCTION public.sell_membership_write(p_organization_id uuid, p_member_id uuid, p_branch_id uuid, p_plan_id uuid, p_plan_name_snapshot text, p_start_date date, p_end_date date, p_agreed_price_minor bigint, p_list_price_minor bigint, p_currency text, p_price_override_reason text, p_trainer_id uuid, p_group_id uuid, p_superseded_ids uuid[]) TO service_role;

REVOKE ALL ON FUNCTION public.settle_whatsapp_credit_purchase(p_purchase_id uuid, p_provider_payment_id text, p_provider_metadata jsonb) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.settle_whatsapp_credit_purchase(p_purchase_id uuid, p_provider_payment_id text, p_provider_metadata jsonb) TO service_role;

REVOKE ALL ON FUNCTION public.split_part(citext, citext, integer) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.split_part(citext, citext, integer) TO anon;
GRANT EXECUTE ON FUNCTION public.split_part(citext, citext, integer) TO authenticated;
GRANT EXECUTE ON FUNCTION public.split_part(citext, citext, integer) TO service_role;

REVOKE ALL ON FUNCTION public.strpos(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.strpos(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.strpos(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.strpos(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.subscription_paid_minor(p_subscription_id uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.subscription_paid_minor(p_subscription_id uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.subscription_paid_minor(p_subscription_id uuid) TO service_role;

REVOKE ALL ON FUNCTION public.texticlike(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticlike(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.texticlike(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticlike(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.texticlike(citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticlike(citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.texticlike(citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticlike(citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.texticnlike(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticnlike(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.texticnlike(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticnlike(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.texticnlike(citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticnlike(citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.texticnlike(citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticnlike(citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.texticregexeq(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticregexeq(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.texticregexeq(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticregexeq(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.texticregexeq(citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticregexeq(citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.texticregexeq(citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticregexeq(citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.texticregexne(citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticregexne(citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.texticregexne(citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticregexne(citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.texticregexne(citext, citext) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.texticregexne(citext, citext) TO anon;
GRANT EXECUTE ON FUNCTION public.texticregexne(citext, citext) TO authenticated;
GRANT EXECUTE ON FUNCTION public.texticregexne(citext, citext) TO service_role;

REVOKE ALL ON FUNCTION public.time_dist(time without time zone, time without time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.time_dist(time without time zone, time without time zone) TO anon;
GRANT EXECUTE ON FUNCTION public.time_dist(time without time zone, time without time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION public.time_dist(time without time zone, time without time zone) TO service_role;

REVOKE ALL ON FUNCTION public.translate(citext, citext, text) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.translate(citext, citext, text) TO anon;
GRANT EXECUTE ON FUNCTION public.translate(citext, citext, text) TO authenticated;
GRANT EXECUTE ON FUNCTION public.translate(citext, citext, text) TO service_role;

REVOKE ALL ON FUNCTION public.ts_dist(timestamp without time zone, timestamp without time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.ts_dist(timestamp without time zone, timestamp without time zone) TO anon;
GRANT EXECUTE ON FUNCTION public.ts_dist(timestamp without time zone, timestamp without time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION public.ts_dist(timestamp without time zone, timestamp without time zone) TO service_role;

REVOKE ALL ON FUNCTION public.tstz_dist(timestamp with time zone, timestamp with time zone) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.tstz_dist(timestamp with time zone, timestamp with time zone) TO anon;
GRANT EXECUTE ON FUNCTION public.tstz_dist(timestamp with time zone, timestamp with time zone) TO authenticated;
GRANT EXECUTE ON FUNCTION public.tstz_dist(timestamp with time zone, timestamp with time zone) TO service_role;

REVOKE ALL ON FUNCTION public.unread_notification_count(p_org uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.unread_notification_count(p_org uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unread_notification_count(p_org uuid) TO service_role;

REVOKE ALL ON FUNCTION public.unresolved_gateway_events(p_org uuid) FROM PUBLIC, anon, authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.unresolved_gateway_events(p_org uuid) TO authenticated;
GRANT EXECUTE ON FUNCTION public.unresolved_gateway_events(p_org uuid) TO service_role;