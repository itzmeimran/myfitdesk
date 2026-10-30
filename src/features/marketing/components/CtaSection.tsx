import { Button } from "@/components/Button";
import { CalendarIcon, EmailIcon } from "@/core/ui/icons";
import { BOOK_DEMO_HREF, CONTACT_HREF } from "../content";
import { Reveal } from "./Reveal";
import { Section } from "./primitives";

export function CtaSection() {
  return (
    <Section ruled={false} labelledBy="cta-h" innerClassName="flex flex-wrap items-center justify-between gap-7">
      <Reveal>
        <h2
          id="cta-h"
          className="font-display text-[clamp(26px,3.4vw,42px)] font-normal leading-[1.06] tracking-[-0.03em] text-balance md:text-nowrap"
        >
          See how MyFitDesk fits{" "}
          <span className="relative inline-block">
            your gym.
            <span aria-hidden className="absolute right-[0.3em] bottom-[-0.06em] left-0 h-[0.09em] bg-accent" />
          </span>
        </h2>
      </Reveal>
      <div className="flex flex-wrap gap-2.5">
        <Button href={BOOK_DEMO_HREF} variant="ink" size="lg" icon={CalendarIcon}>
          Book a demo
        </Button>
        <Button href={CONTACT_HREF} variant="outline" size="lg" icon={EmailIcon}>
          Contact us
        </Button>
      </div>
    </Section>
  );
}
