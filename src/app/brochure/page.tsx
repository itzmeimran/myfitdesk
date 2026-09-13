import { PrintButton } from "@/features/brochure/components/PrintButton";
import {
  BenefitsSection,
  ClosingSection,
  ContactSection,
  CtaBanner,
  DevicesSection,
  FeaturesSection,
  HeroSection,
  PlansSection,
  PositioningSection,
  ProblemSection,
  StatsStrip,
} from "@/features/brochure/components/sections";

/**
 * The client-facing MyFitDesk brochure.
 *
 * A single continuous document rather than a set of fixed sheets — the format
 * the reference brochure uses, and the one that actually gets shared: it reads
 * as one scroll on a phone, and prints to a clean multi-page PDF because every
 * band carries `break-inside: avoid` so page breaks land between sections
 * instead of through a card. See ./brochure-print.css.
 *
 * Fully static: reads no database, needs no session, touches nothing in the
 * application.
 */
export const dynamic = "force-static";

export default function BrochureRoute() {
  return (
    <>
      <div className="br-no-print border-b-[1.5px] border-line bg-sand">
        <div className="mx-auto flex w-full max-w-[900px] flex-wrap items-center justify-between gap-3 px-5 py-4 sm:px-8">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-[0.18em] text-mute2">MyFitDesk</div>
            <p className="mt-1.5 max-w-[52ch] text-[11.5px] leading-snug text-mute">
              Product brochure. Use the button to save it as a PDF — in the print dialog choose
              &ldquo;Save as PDF&rdquo;, set margins to &ldquo;None&rdquo; and tick
              &ldquo;Background graphics&rdquo;.
            </p>
          </div>
          <PrintButton />
        </div>
      </div>

      <main className="br-doc">
        <HeroSection />
        <StatsStrip />
        <PositioningSection />
        <ProblemSection />
        <FeaturesSection />
        <BenefitsSection />
        <DevicesSection />
        <PlansSection />
        <ClosingSection />
        {/*
          The closing banner and the contact block are one unbreakable unit.
          Left to itself the contact block is short enough to be pushed alone
          onto a final sheet, ending the PDF on a mostly-empty page. Together
          they are still under one sheet, so they land as one closing page.
        */}
        <div className="br-avoid-break">
          <CtaBanner />
          <ContactSection />
        </div>
      </main>
    </>
  );
}
