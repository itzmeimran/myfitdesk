import { ToastProvider } from "@/components/Toast";

/**
 * Onboarding sits outside `/dashboard`, so it does not inherit that
 * layout's ToastProvider — but it renders the same client components the
 * dashboard does. `/onboarding/subscription` shows BillingCheckoutButton,
 * which calls `useToast()` to confirm an activated package, and that threw
 * "useToast must be used within a ToastProvider" in production the moment
 * the screen rendered.
 *
 * Mounted for the whole `/onboarding` segment rather than just the
 * subscription step: every screen here is a shared-component surface with
 * the same exposure, and a provider with no toasts to show renders nothing.
 */
export default function OnboardingLayout({ children }: { children: React.ReactNode }) {
  return <ToastProvider>{children}</ToastProvider>;
}
