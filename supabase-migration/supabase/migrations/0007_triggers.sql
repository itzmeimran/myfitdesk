-- Triggers, extracted via pg_get_triggerdef(). Depends on functions in
-- 0006_functions.sql already existing.

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.branches FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_expenses AFTER INSERT OR DELETE OR UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.expenses FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.gyms FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER assign_product_code BEFORE INSERT ON public.inventory_products FOR EACH ROW EXECUTE FUNCTION app.assign_product_code();

CREATE TRIGGER audit_inventory_products AFTER INSERT OR DELETE OR UPDATE ON public.inventory_products FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.inventory_products FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_inventory_purchases AFTER INSERT OR DELETE OR UPDATE ON public.inventory_purchases FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER audit_inventory_sales AFTER INSERT OR DELETE OR UPDATE ON public.inventory_sales FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER inventory_transactions_refuse_deleted BEFORE INSERT ON public.inventory_transactions FOR EACH ROW EXECUTE FUNCTION app.inventory_refuse_deleted_product();

CREATE TRIGGER audit_leads AFTER INSERT OR DELETE OR UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.leads FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_member_subscriptions AFTER INSERT OR DELETE OR UPDATE ON public.member_subscriptions FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.member_subscriptions FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER assign_member_code BEFORE INSERT ON public.members FOR EACH ROW EXECUTE FUNCTION app.assign_member_code();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.members FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_membership_plans AFTER INSERT OR DELETE OR UPDATE ON public.membership_plans FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.membership_plans FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.notification_preferences FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.organization_subscriptions FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER assign_gym_code BEFORE INSERT ON public.organizations FOR EACH ROW EXECUTE FUNCTION app.assign_gym_code();

CREATE TRIGGER create_default_subscription AFTER INSERT ON public.organizations FOR EACH ROW EXECUTE FUNCTION app.create_default_subscription();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.organizations FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.payment_gateway_integrations FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.payment_gateway_secrets FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_payments AFTER INSERT OR DELETE OR UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER payments_money_immutable BEFORE UPDATE ON public.payments FOR EACH ROW EXECUTE FUNCTION app.payments_money_is_immutable();

CREATE TRIGGER plan_features_set_updated_at BEFORE UPDATE ON public.plan_features FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_plan_groups AFTER INSERT OR DELETE OR UPDATE ON public.plan_groups FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.plan_groups FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER plan_offers_set_updated_at BEFORE UPDATE ON public.plan_offers FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER plans_set_updated_at BEFORE UPDATE ON public.plans FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.platform_packages FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_recurring_expenses AFTER INSERT OR DELETE OR UPDATE ON public.recurring_expenses FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.recurring_expenses FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER audit_staff_memberships AFTER INSERT OR DELETE OR UPDATE ON public.staff_memberships FOR EACH ROW EXECUTE FUNCTION app.write_audit();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.user_preferences FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.whatsapp_integrations FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();

CREATE TRIGGER set_updated_at BEFORE UPDATE ON public.whatsapp_secrets FOR EACH ROW EXECUTE FUNCTION app.set_updated_at();
