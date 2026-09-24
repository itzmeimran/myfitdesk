"use client";

import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { OrgBadge } from "@/components/OrgBadge";
import { displayName, initialsFor } from "@/core/text/display-name";
import { SignOutIcon } from "@/core/ui/icons";
import { NavList } from "./nav-list";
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

  return (
    // Tablet (md, 768–1023px) gets a compact icon-only rail — 64px, well
    // under the "don't let the sidebar eat 25–30% of the screen" ceiling
    // (64/768 ≈ 8%, vs the old fixed 240px which was ≈31% at 768px). Desktop
    // (lg, 1024px+) keeps the full labelled rail unchanged. NavList's own
    // `compact` prop drives the matching label/tooltip behaviour inside.
    <aside className="hidden md:fixed md:inset-y-0 md:left-0 md:z-10 md:flex md:h-dvh md:w-16 md:flex-shrink-0 md:flex-col md:justify-between md:overflow-y-auto md:border-r-[1.5px] md:border-ink md:bg-ink md:px-2 md:py-4 md:text-paper lg:w-60 lg:px-4">
      <div className="flex flex-col gap-6">
        <span className="flex items-center justify-center gap-2.5 px-1.5 lg:justify-start">
          <OrgBadge
            logoUrl={organizationLogoUrl ?? null}
            name={organizationName}
            className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center bg-hi text-[10.5px] font-bold text-ink"
          />
          <span
            title={organizationName}
            className="hidden truncate text-[10.5px] font-bold uppercase tracking-[0.1em] lg:inline"
          >
            {organizationName}
          </span>
        </span>

        {/* gap-1 rather than the children's own tighter gap-0.5 (nav-list.tsx)
            — a small amount of extra room between top-level sections
            (Overview/Notifications/each group) without changing row height
            or introducing a visible divider (sidebar audit, 2026-09-24). */}
        <nav className="flex flex-col gap-1">
          <NavList
            role={role}
            unreadNotifications={liveUnreadNotifications}
            rowMinHeightClass="min-h-[44px]"
            compact
          />
        </nav>
      </div>

      <div className="flex flex-col gap-3 border-t border-inkline px-1.5 pt-3.5">
        <div className="flex items-center justify-center gap-2.5 lg:justify-start" title={`${name} · ${role}`}>
          <span className="flex h-[30px] w-[30px] flex-shrink-0 items-center justify-center bg-hi text-[10.5px] font-bold text-ink">
            {initials}
          </span>
          <span className="hidden min-w-0 flex-col gap-0.5 lg:flex">
            <span className="truncate text-[11.5px] font-bold">{name}</span>
            <span className="truncate text-[10px] capitalize text-mute3">{role}</span>
          </span>
        </div>
        <form action={signOut}>
          <SubmitButton
            icon={SignOutIcon}
            pendingLabel="Signing out…"
            ariaLabel="Sign out"
            className="min-h-[36px] w-full border border-inkline text-[10px] font-bold text-mute3 hover:border-paper hover:text-paper"
          >
            <span className="hidden lg:inline">Sign out</span>
          </SubmitButton>
        </form>
      </div>
    </aside>
  );
}
