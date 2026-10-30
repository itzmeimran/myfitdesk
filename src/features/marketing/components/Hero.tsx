import { Button } from "@/components/Button";
import { CalendarIcon, SignInIcon } from "@/core/ui/icons";
import { BOOK_DEMO_HREF } from "../content";
import { DashboardPreview } from "./DashboardPreview";
import { Eyebrow } from "./primitives";

export function Hero() {
  return (
    <section aria-labelledby="hero-h" className="border-b-[1.5px] border-ink">
      <div className="mx-auto grid w-full max-w-[1200px] grid-cols-[repeat(auto-fit,minmax(min(100%,440px),1fr))] items-center gap-[clamp(40px,6vw,72px)] px-[clamp(18px,4vw,40px)] py-[clamp(48px,8vw,104px)]">
        <div className="flex animate-[lp-rise_.8s_cubic-bezier(.2,.7,.2,1)_both] flex-col gap-6">
          <Eyebrow>Gym management software</Eyebrow>
          <h1
            id="hero-h"
            className="font-display text-[clamp(40px,6vw,72px)] font-normal leading-[0.98] tracking-[-0.035em] text-balance"
          >
            Run your gym from one desk.
          </h1>
          <p className="max-w-[500px] text-[clamp(16px,1.6vw,18px)] leading-relaxed text-mute text-pretty">
            Members, plans, check-ins, billing and WhatsApp, connected to the biometric devices at your front door.
          </p>
          <div className="flex flex-wrap gap-2.5">
            <Button href={BOOK_DEMO_HREF} variant="ink" size="lg" icon={CalendarIcon}>
              Book a demo
            </Button>
            <Button href="/login" variant="outline" size="lg" icon={SignInIcon}>
              Log in to your gym
            </Button>
          </div>
        </div>
        <DashboardPreview />
      </div>
    </section>
  );
}
