"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { OrgBadge } from "@/components/OrgBadge";
import { displayName, initialsFor } from "@/core/text/display-name";
import { SignOutIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import { navItemsForRole } from "./nav-items";
import { NavGroupItem } from "./nav-group-item";
import { useUnreadNotifications } from "@/features/notifications/components/UnreadNotificationsProvider";

/**
 * Tablet/desktop (md+) persistent nav rail — replaces DashboardChrome's
 * bottom-tab-bar + hamburger-drawer pattern once there's enough width for a
 * fixed sidebar instead. Hidden below `md`; DashboardChrome's phone chrome
 * is hidden at `md` and up, so exactly one of the two renders at a time.
 */
export function DashboardSidebar({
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
    <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:z-10 md:flex md:h-dvh md:w-60 md:flex-shrink-0 md:flex-col md:justify-between md:overflow-y-auto md:border-r-[1.5px] md:border-ink md:bg-ink md:p-4 md:text-paper">
      <div className="flex flex-col gap-6">
        <span className="flex items-center gap-2.5 px-1.5">
          <OrgBadge
            logoUrl={organizationLogoUrl ?? null}
            name={organizationName}
            className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center bg-hi text-[10.5px] font-bold text-ink"
          />
          <span className="truncate text-[10.5px] font-bold uppercase tracking-[0.12em]">
            {organizationName}
          </span>
        </span>

        <nav className="flex flex-col gap-0.5">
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
                  rowMinHeightClass="min-h-[44px]"
                />
              );
            }
            return (
              <Link
                key={item.href}
                href={`${item.href}${suffix}`}
                className={`flex min-h-[44px] items-center gap-3.5 border-l-2 px-3 text-[14px] ${
                  active
                    ? "border-hi bg-[#302620] font-bold text-paper"
                    : "border-transparent text-mute3 hover:bg-[#302620] hover:text-paper"
                }`}
              >
                <item.icon size={ICON_SIZE.nav} className="flex-shrink-0" aria-hidden />
                <span className="flex-1 truncate">{item.label}</span>
                {item.href === "/dashboard/notifications" && liveUnreadNotifications > 0 ? (
                  <span className="flex h-[17px] min-w-[17px] flex-shrink-0 items-center justify-center bg-accent px-1 text-[9px] font-bold text-paper">
                    {liveUnreadNotifications > 9 ? "9+" : liveUnreadNotifications}
                  </span>
                ) : null}
              </Link>
            );
          })}
        </nav>
      </div>

      <div className="flex flex-col gap-3 border-t border-inkline px-1.5 pt-3.5">
        <div className="flex items-center gap-2.5">
          <span className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center bg-hi text-[10.5px] font-bold text-ink">
            {initials}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5">
            <span className="truncate text-[11.5px] font-bold">{name}</span>
            <span className="truncate text-[10px] capitalize text-mute3">{role}</span>
          </span>
        </div>
        <form action={signOut}>
          <SubmitButton
            icon={SignOutIcon}
            pendingLabel="Signing out…"
            className="min-h-[36px] w-full border border-inkline text-[10px] font-bold text-mute3 hover:border-paper hover:text-paper"
          >
            Sign out
          </SubmitButton>
        </form>
      </div>
    </aside>
  );
}
