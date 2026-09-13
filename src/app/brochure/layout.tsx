import type { Metadata } from "next";
import "./brochure-print.css";

/**
 * The brochure's own layout, and the only place its print stylesheet is
 * loaded — so nothing about paged media can leak into the application.
 *
 * This route is public: `src/proxy.ts` only guards `/dashboard`, so no proxy
 * change was needed to reach it signed out.
 *
 * `robots: noindex` because this is a sales document to hand to a prospect,
 * not a landing page that should compete with the real site in search. Drop
 * that block if the brochure is ever meant to be discoverable.
 */
export const metadata: Metadata = {
  title: "MyFitDesk — Gym management software",
  description:
    "Manage members, payments, plans, staff, branches, communication and finances from one simple platform.",
  robots: { index: false, follow: false },
};

export default function BrochureLayout({ children }: { children: React.ReactNode }) {
  return <div className="br-root">{children}</div>;
}
