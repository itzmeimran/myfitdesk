import { AccessSection } from "./components/AccessSection";
import { CtaSection } from "./components/CtaSection";
import { DevicesSection } from "./components/DevicesSection";
import { FeaturesSection } from "./components/FeaturesSection";
import { FinanceSection } from "./components/FinanceSection";
import { Hero } from "./components/Hero";
import { InventorySection } from "./components/InventorySection";
import { LandingFooter } from "./components/LandingFooter";
import { LandingHeader } from "./components/LandingHeader";
import { LeadsSection } from "./components/LeadsSection";
import { SmoothScroll } from "./components/SmoothScroll";
import { WhatsAppSection } from "./components/WhatsAppSection";

/**
 * The public marketing page served at `/`. Static (no cookies, no queries), so
 * it prerenders once and is served from the CDN; only the proxy decides
 * whether a signed-in visitor should be sent on to the dashboard instead.
 */
export function LandingPage() {
  return (
    <div className="flex min-h-screen flex-col bg-paper text-ink">
      <SmoothScroll />
      <LandingHeader />
      <main className="flex-1">
        <Hero />
        <FeaturesSection />
        <AccessSection />
        <DevicesSection />
        <FinanceSection />
        <InventorySection />
        <LeadsSection />
        <WhatsAppSection />
        <CtaSection />
      </main>
      <LandingFooter />
    </div>
  );
}
