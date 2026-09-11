"use client";

import { useState } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { OrgBadge } from "@/components/OrgBadge";
import { displayName, initialsFor } from "@/core/text/display-name";
import { MenuIcon, CancelIcon, SignOutIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { BOTTOM_TABS, navItemsForRole } from "./nav-items";
import { NavGroupItem } from "./nav-group-item";
import { useUnreadNotifications } from "@/features/notifications/components/UnreadNotificationsProvider";
import { AddPaymentGlobalSheet } from "@/features/payments/components/AddPaymentGlobalSheet";

/**
 * The design's two navigation surfaces, bundled into one Client Component so
 * the hamburger button (inline in the header) and the "More" tab (in the
 * bottom bar) can share the same open/close state for the side drawer.
 * Renders as a fragment: the hamburger button is meant to sit inline as the
 * first child of the header's flex row; the bottom nav and drawer overlay
 * are `position: fixed`, so where they land in the DOM doesn't affect their
 * on-screen position.
 */
export function DashboardChrome({
  organizationName,
  organizationLogoUrl,
  email,
  firstName,
  lastName,
  role,
  unreadNotifications = 0,
}: {
  organizationName: string;
  organizationLogoUrl?: string | null;
  email: string | null;
  firstName: string | null;
  lastName: string | null;
  role: string;
  unreadNotifications?: number;
}) {
  const [menuOpen, setMenuOpen] = useState(false);
  // Prop is the server-rendered value for first paint; live updates
  // arrive through the shared UnreadNotificationsProvider (see P2).
  const liveUnreadNotifications = useUnreadNotifications(unreadNotifications);
  const name = displayName({ firstName, lastName, email });
  const initials = initialsFor({ firstName, lastName, email });
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const branchParam = searchParams.get("branch");
  const suffix = branchParam ? `?branch=${encodeURIComponent(branchParam)}` : "";
  const childSuffix = branchParam ? `&branch=${encodeURIComponent(branchParam)}` : "";
  const activeCat = searchParams.get("cat");

  const isActive = (href: string) =>
    href === "/dashboard" ? pathname === href : pathname.startsWith(href);

  return (
    <>
      <button
        type="button"
        aria-label="Open menu"
        onClick={() => setMenuOpen(true)}
        className="-ml-2 flex h-11 w-11 flex-shrink-0 items-center justify-center text-ink md:hidden"
      >
        <MenuIcon size={20} aria-hidden />
      </button>

      <nav className="fixed inset-x-0 bottom-0 z-20 grid grid-cols-5 border-t-[1.5px] border-ink bg-paper md:hidden">
        {BOTTOM_TABS.map((tab) =>
          tab.kind === "link" ? (
            <Link
              key={tab.href}
              href={`${tab.href}${suffix}`}
              className={`flex min-h-[62px] flex-col items-center justify-center gap-1.5 px-0.5 ${
                isActive(tab.href) ? "bg-ink text-hi" : "text-mute"
              }`}
            >
              <tab.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
              {/* P4.3: bumped from 10.5px so bottom-tab labels read slightly
                  more confidently at a glance — still small enough that
                  five labels fit one row without wrapping. */}
              <span className="text-[11px] font-bold leading-none">{tab.label}</span>
            </Link>
          ) : (
            <AddPaymentGlobalSheet
              key="new-payment"
              label={tab.label}
              stacked
              className="min-h-[62px] border-none bg-transparent text-mute"
            />
          ),
        )}
      </nav>

      {menuOpen ? (
        <div className="fixed inset-0 z-30 flex">
          <nav className="flex w-[270px] flex-shrink-0 flex-col justify-between overflow-y-auto bg-ink p-3 text-paper">
            <div className="flex flex-col gap-5">
              <div className="flex items-center justify-between gap-2.5 px-1.5">
                <span className="flex items-center gap-2.5">
                  <OrgBadge
                    logoUrl={organizationLogoUrl ?? null}
                    name={organizationName}
                    className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center bg-hi text-[10.5px] font-bold text-ink"
                  />
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.12em]">
                    {organizationName}
                  </span>
                </span>
                <button
                  type="button"
                  aria-label="Close menu"
                  onClick={() => setMenuOpen(false)}
                  className="-mr-2 flex h-11 w-11 flex-shrink-0 items-center justify-center text-mute3"
                >
                  <CancelIcon size={18} aria-hidden />
                </button>
              </div>

              <div className="flex flex-col gap-0.5">
                {navItemsForRole(role).map((item) => {
                  const active = isActive(item.href);
                  if (item.children && item.children.length > 0) {
                    return (
                      <NavGroupItem
                        key={item.href}
                        item={item as typeof item & { children: NonNullable<typeof item.children> }}
                        active={active}
                        activeCat={activeCat}
                        suffix={childSuffix}
                        rowMinHeightClass="min-h-[48px]"
                        onNavigate={() => setMenuOpen(false)}
                      />
                    );
                  }
                  return (
                    <Link
                      key={item.href}
                      href={`${item.href}${suffix}`}
                      onClick={() => setMenuOpen(false)}
                      className={`flex min-h-[48px] items-center gap-3.5 border-l-2 px-3 text-[14px] ${
                        active
                          ? "border-hi bg-[#302620] font-bold text-paper"
                          : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
                      }`}
                    >
                      <item.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
                      <span className="flex-1">{item.label}</span>
                      {item.href === "/dashboard/notifications" && liveUnreadNotifications > 0 ? (
                        <span className="flex h-[17px] min-w-[17px] flex-shrink-0 items-center justify-center bg-accent px-1 text-[9px] font-bold text-paper">
                          {liveUnreadNotifications > 9 ? "9+" : liveUnreadNotifications}
                        </span>
                      ) : null}
                    </Link>
                  );
                })}
              </div>
            </div>

            <div className="flex flex-col gap-3 border-t border-inkline px-2.5 pt-3.5">
              <div className="flex items-center gap-2.5">
                <span className="flex h-[34px] w-[34px] flex-shrink-0 items-center justify-center bg-hi text-[11px] font-bold text-ink">
                  {initials}
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-[12.5px] font-bold">{name}</span>
                  <span className="truncate text-[10px] capitalize text-mute3">{role}</span>
                </span>
              </div>
              <form action={signOut}>
                <SubmitButton
                  icon={SignOutIcon}
                  pendingLabel="Signing out…"
                  className="min-h-[38px] w-full border border-inkline text-[10.5px] font-bold text-mute3 hover:border-paper hover:text-paper"
                >
                  Sign out
                </SubmitButton>
              </form>
            </div>
          </nav>
          <button
            type="button"
            aria-label="Dismiss"
            onClick={() => setMenuOpen(false)}
            className="flex-1 cursor-pointer border-none bg-black/45"
          />
        </div>
      ) : null}
    </>
  );
}
