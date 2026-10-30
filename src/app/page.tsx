import type { Metadata } from "next";
import { LandingPage } from "@/features/marketing/LandingPage";

export const metadata: Metadata = {
  title: "MyFitDesk | Gym management software",
  description:
    "Members, plans, check-ins, billing and WhatsApp for your gym, connected to the biometric devices at your front door.",
};

// The public landing page. A signed-in visitor never gets here: src/proxy.ts
// redirects "/" to the dashboard before this renders, which is also why the
// page can stay fully static. Sign-in lives at /login.
export default function RootPage() {
  return <LandingPage />;
}
