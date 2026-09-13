/**
 * The brochure's bands, top to bottom.
 *
 * Structure follows the reference brochure: masthead and hero → stat strip →
 * positioning sentence → the problem → the feature path → benefits → devices →
 * plans → closing statement → CTA banner → contact block. Each is exported
 * separately so the order lives in one readable list in `page.tsx`.
 */

import {
  BENEFITS,
  BRAND,
  CLOSING,
  CONTACT,
  CTA,
  DEVICE_PILLS,
  FEATURE_COUNT,
  FEATURES,
  PLAN_INCLUDES,
  PLAN_NOTE,
  PLANS,
  POSITIONING,
  PROBLEMS,
  STATS,
} from "@/features/brochure/content";
import {
  BenefitCard,
  BrochureWordmark,
  Chip,
  DisplayHeading,
  Eyebrow,
  FeatureCard,
  Section,
  Standfirst,
  TickItem,
} from "./primitives";
import { DashboardVisual, FinanceVisual, PhoneVisual, ReceiptVisual } from "./ProductVisual";

// ── Hero ──────────────────────────────────────────────────────────────────

export function HeroSection() {
  return (
    <Section className="pt-8 pb-14 sm:pt-10 sm:pb-16">
      <div className="flex justify-center sm:justify-start">
        <BrochureWordmark size="md" />
      </div>

      <div className="mt-12 sm:mt-14">
        <Eyebrow center>Gym management, simplified</Eyebrow>
        {/* Ink first, accent on the payoff. The reference colours its opening
            words, but its brand blue is far lighter than this terracotta —
            colouring the longer half here put a solid red block across two
            thirds of the hero. The shorter promise carries it better. */}
        <h1 className="mt-4 text-center font-display text-[36px] leading-[1.04] tracking-[-0.035em] sm:text-[52px]">
          <span className="text-ink">{BRAND.heroLead}</span>{" "}
          <span className="text-accent">{BRAND.heroRest}</span>
        </h1>
        <Standfirst className="mt-5">{BRAND.heroSupport}</Standfirst>
      </div>

      <div className="mt-10">
        <DashboardVisual />
      </div>
    </Section>
  );
}

// ── Stat strip ────────────────────────────────────────────────────────────

export function StatsStrip() {
  return (
    <Section tone="dark" className="py-9">
      <div className="grid grid-cols-2 gap-y-7 sm:grid-cols-4">
        {STATS.map((stat, i) => (
          <div
            key={stat.label}
            className={`px-2 text-center ${
              /* Hairline dividers between cells, never before the first in a
                 row — a `gap`-as-rule would paint a stub into an empty tail. */
              i % 2 === 1 ? "border-l-[1.5px] border-inkline" : ""
            } ${i > 0 ? "sm:border-l-[1.5px] sm:border-inkline" : "sm:border-l-0"}`}
          >
            <div className="font-display text-[30px] leading-none tracking-[-0.03em] text-paper sm:text-[36px]">
              {stat.figure}
            </div>
            <div className="mt-2 text-[10.5px] font-bold uppercase tracking-[0.14em] text-mute3">
              {stat.label}
            </div>
          </div>
        ))}
      </div>
    </Section>
  );
}

// ── Positioning ───────────────────────────────────────────────────────────

export function PositioningSection() {
  return (
    <Section className="py-14">
      <p className="mx-auto max-w-[62ch] text-center text-[16px] leading-[2] text-mute sm:text-[18px]">
        {POSITIONING.map((part, i) =>
          part.pill ? (
            <Chip key={i}>{part.text}</Chip>
          ) : (
            <span key={i}>{part.text}</span>
          ),
        ).reduce<React.ReactNode[]>((out, node, i) => (i === 0 ? [node] : [...out, " ", node]), [])}
      </p>
    </Section>
  );
}

// ── Problem ───────────────────────────────────────────────────────────────

export function ProblemSection() {
  return (
    <Section tone="dark" className="py-14">
      <Eyebrow tone="dark" center>
        The problem
      </Eyebrow>
      <DisplayHeading
        tone="dark"
        className="mt-4"
        lead="Running a Gym Shouldn't Mean"
        accent="Managing Everything Manually"
      />
      <Standfirst tone="dark" className="mt-5">
        Most gyms outgrow their notebooks and spreadsheets long before they replace them. These are the
        cracks that show up first.
      </Standfirst>

      <div className="mt-9 grid gap-x-8 gap-y-3.5 sm:grid-cols-2">
        {PROBLEMS.map((problem) => (
          <div key={problem} className="br-avoid-break flex gap-3 border-t-[1.5px] border-inkline pt-3.5">
            <svg viewBox="0 0 16 16" aria-hidden className="mt-[3px] h-3.5 w-3.5 shrink-0 text-accent">
              <path d="M3.5 3.5l9 9M12.5 3.5l-9 9" stroke="currentColor" strokeWidth="2" strokeLinecap="square" />
            </svg>
            <p className="text-[12.5px] leading-[1.55] text-mute3">{problem}</p>
          </div>
        ))}
      </div>
    </Section>
  );
}

// ── Features ──────────────────────────────────────────────────────────────

/**
 * The reference lays its features out as a zig-zag path: cards alternate left
 * and right, joined by a faint connecting line. Reproduced here with a
 * stepped, right-angled connector rather than the reference's soft curve —
 * this brand has no rounded corner anywhere, so a curve would be the only one
 * in the document.
 *
 * The stagger is `md:` and up only. Below that the cards stack in a single
 * column and the connector is hidden: a zig-zag at phone width is just two
 * half-width columns of unreadable cards.
 */
export function FeaturesSection() {
  return (
    <Section className="py-14">
      <Eyebrow center>What&rsquo;s inside</Eyebrow>
      <DisplayHeading className="mt-4" lead="Everything You Need to" accent="Run Your Gym" />
      <Standfirst className="mt-5">
        One platform covering the whole operation — the front desk, the back office and everything members
        see. All {FEATURE_COUNT} modules are included on every plan.
      </Standfirst>

      <div className="relative mt-11">
        {/* The spine the cards hang off. Decorative, so it is hidden from
            assistive tech and from narrow screens where there is no zig-zag. */}
        <span
          aria-hidden
          className="absolute left-1/2 top-0 hidden h-full w-px -translate-x-1/2 bg-line md:block"
        />

        {/* `md:-mt-7` on every row but the first pulls the alternating cards
            into each other's vertical space, which is what makes the path read
            as a zig-zag rather than as two sparse columns — and takes roughly
            a page off the printed length. */}
        <div className="flex flex-col gap-5 md:gap-0">
          {FEATURES.map((feature, i) => {
            const right = i % 2 === 1;
            return (
              <div
                key={feature.title}
                className={`relative md:flex md:items-center ${i > 0 ? "md:-mt-7" : ""}`}
              >
                {/* The rung joining this card to the spine. */}
                <span
                  aria-hidden
                  className={`absolute top-1/2 hidden h-px w-7 bg-line md:block ${
                    right ? "left-1/2" : "right-1/2"
                  }`}
                />
                <div className={`md:w-[calc(50%-1.75rem)] ${right ? "md:ml-auto" : ""}`}>
                  <FeatureCard {...feature} index={i + 1} />
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </Section>
  );
}

// ── Benefits ──────────────────────────────────────────────────────────────

export function BenefitsSection() {
  return (
    <Section className="border-t-[1.5px] border-line py-14">
      <Eyebrow center>Why gyms switch</Eyebrow>
      <DisplayHeading className="mt-4" lead="Built to Make Gym" accent="Management Simpler" />
      <Standfirst className="mt-5">
        Less time on admin, fewer renewals missed, and a clear view of the money — every month, not just at
        year end.
      </Standfirst>

      <div className="mt-9 grid gap-4 sm:grid-cols-2 md:grid-cols-3">
        {BENEFITS.map((benefit, i) => (
          <BenefitCard key={benefit.title} index={i + 1} title={benefit.title} body={benefit.body} />
        ))}
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2 md:items-center">
        <FinanceVisual />
        <div>
          <h3 className="font-display text-[20px] leading-tight tracking-[-0.025em] text-ink">
            Collections, expenses and profit in one view
          </h3>
          <p className="mt-3 max-w-[46ch] text-[12.5px] leading-[1.6] text-mute">
            Every payment your team records and every expense you enter roll into the same picture. Filter by
            branch or by period, then export the whole thing to CSV or PDF for your accountant.
          </p>
          <ul className="mt-4 flex flex-col gap-2">
            {[
              "Daily collections and outstanding dues",
              "Expenses, recurring bills and stock costs",
              "Per-branch performance side by side",
            ].map((line) => (
              <li key={line} className="flex gap-2.5 text-[12px] leading-snug text-mute">
                <span aria-hidden className="mt-[7px] h-[3px] w-[3px] shrink-0 bg-accent" />
                {line}
              </li>
            ))}
          </ul>
        </div>
      </div>

      <div className="mt-10 grid gap-6 md:grid-cols-2 md:items-center">
        <div className="md:order-2">
          <h3 className="font-display text-[20px] leading-tight tracking-[-0.025em] text-ink">
            The paperwork becomes the product
          </h3>
          <p className="mt-3 max-w-[46ch] text-[12.5px] leading-[1.6] text-mute">
            A payment recorded at the desk instantly updates the member&rsquo;s validity, your day&rsquo;s
            collections and the month&rsquo;s figures — and sends the member a branded receipt. One action,
            not four.
          </p>
        </div>
        <div className="md:order-1">
          <ReceiptVisual />
        </div>
      </div>
    </Section>
  );
}

// ── Devices ───────────────────────────────────────────────────────────────

export function DevicesSection() {
  return (
    <Section tone="dark" className="py-14">
      <DisplayHeading tone="dark" lead="Works On" accent="Any Device" />
      <Standfirst tone="dark" className="mt-5">
        MyFitDesk runs in the browser on desktop, tablet and phone — so you can{" "}
        <Chip tone="highlight">manage your gym anytime, anywhere.</Chip>
      </Standfirst>

      <div className="mt-11 grid items-center gap-9 md:grid-cols-[1.45fr_1fr]">
        <DashboardVisual />
        <PhoneVisual />
      </div>

      <div className="mt-10 flex flex-wrap justify-center gap-2.5">
        {DEVICE_PILLS.map((pill) => (
          <span
            key={pill}
            className="border-[1.5px] border-inkline px-3.5 py-2 text-[11px] font-bold uppercase tracking-[0.12em] text-hi"
          >
            {pill}
          </span>
        ))}
      </div>
    </Section>
  );
}

// ── Plans ─────────────────────────────────────────────────────────────────

export function PlansSection() {
  return (
    <Section className="py-14">
      <Eyebrow center>Plans</Eyebrow>
      <DisplayHeading className="mt-4" lead="Simple Plans That" accent="Grow With Your Gym" />
      <Standfirst className="mt-5">
        Three plans, one feature set. Pick the one that matches your size today and move up when you outgrow
        it — your data comes with you.
      </Standfirst>

      <div className="mt-9 grid gap-4 md:grid-cols-3">
        {PLANS.map((plan) => {
          const featured = plan.featured === true;
          return (
            <div
              key={plan.name}
              className={`br-avoid-break flex flex-col border-[1.5px] p-5 ${
                featured ? "border-ink bg-ink text-paper" : "border-line bg-paper text-ink"
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-[21px] leading-none tracking-[-0.025em]">{plan.name}</h3>
                {featured ? (
                  /* "Recommended", not "Most chosen" — the second is a claim
                     about other customers that nothing here can substantiate,
                     and it is the wording the product's own picker uses. */
                  <span className="whitespace-nowrap bg-hi px-2 py-[3px] text-[9px] font-bold uppercase tracking-[0.1em] text-on-hi">
                    Recommended
                  </span>
                ) : null}
              </div>
              <p className="mt-3.5 text-[12.5px] font-bold leading-snug">{plan.suits}</p>
              <p className={`mt-2 text-[12px] leading-[1.55] ${featured ? "text-mute3" : "text-mute"}`}>
                {plan.detail}
              </p>
              <div className={`mt-4 border-t-[1.5px] pt-3 ${featured ? "border-inkline" : "border-line"}`}>
                <span
                  className={`text-[9.5px] font-bold uppercase tracking-[0.16em] ${
                    featured ? "text-hi" : "text-accent"
                  }`}
                >
                  Monthly or yearly
                </span>
              </div>
            </div>
          );
        })}
      </div>

      <Standfirst className="mt-5">{PLAN_NOTE}</Standfirst>

      <div className="mt-10 border-[1.5px] border-line bg-sand p-6">
        <h3 className="text-center text-[10.5px] font-bold uppercase tracking-[0.18em] text-mute2">
          Every plan includes
        </h3>
        <ul className="mx-auto mt-5 grid max-w-[760px] gap-x-8 gap-y-2.5 sm:grid-cols-2">
          {PLAN_INCLUDES.map((item) => (
            <TickItem key={item}>{item}</TickItem>
          ))}
        </ul>
      </div>
    </Section>
  );
}

// ── Close ─────────────────────────────────────────────────────────────────

export function ClosingSection() {
  return (
    <Section className="py-14">
      <DisplayHeading lead={CLOSING.lead} accent={CLOSING.rest} />
      <p className="mx-auto mt-6 max-w-[52ch] text-center text-[15px] leading-relaxed text-mute sm:text-[16px]">
        {CLOSING.body} <span className="font-bold text-ink">{CLOSING.emphasis}</span>
      </p>
      <Standfirst className="mt-4">{CLOSING.access}</Standfirst>

      <ol className="mx-auto mt-10 grid max-w-[760px] gap-5 md:grid-cols-3">
        {CTA.steps.map((step, i) => (
          <li key={step.title} className="br-avoid-break border-t-[1.5px] border-line pt-4">
            <span className="font-display text-[14px] leading-none tracking-[-0.02em] text-accent">
              {String(i + 1).padStart(2, "0")}
            </span>
            <h3 className="mt-2.5 text-[13.5px] font-bold leading-snug text-ink">{step.title}</h3>
            <p className="mt-1.5 text-[12px] leading-[1.55] text-mute">{step.body}</p>
          </li>
        ))}
      </ol>
    </Section>
  );
}

/** The dark full-width banner the reference closes on, before the contact block. */
export function CtaBanner() {
  return (
    <Section tone="dark" className="py-16">
      <div className="br-avoid-break flex flex-col items-center text-center">
        <BrochureWordmark tone="dark" size="lg" />
        <h2 className="mt-8 max-w-[18ch] font-display text-[30px] leading-[1.08] tracking-[-0.03em] text-paper sm:text-[40px]">
          {CTA.banner} <span className="text-accent">MyFitDesk.</span>
        </h2>
        <p className="mt-5 max-w-[46ch] text-[14px] leading-relaxed text-mute3">{CTA.body}</p>

        <div className="mt-9 flex flex-wrap items-center justify-center gap-3">
          <span className="bg-accent px-7 py-4 font-display text-[15px] leading-none tracking-[-0.01em] text-paper">
            {CTA.action}
          </span>
          <span className="border-[1.5px] border-inkline px-5 py-3.5 text-[11.5px] font-bold uppercase tracking-[0.14em] text-hi">
            {BRAND.trial}
          </span>
        </div>
      </div>
    </Section>
  );
}

// ── Contact ───────────────────────────────────────────────────────────────

export function ContactSection() {
  const rows = [
    CONTACT.phone ? { label: "Contact", value: CONTACT.phone } : null,
    { label: "Website", value: BRAND.website },
    CONTACT.email ? { label: "Email", value: CONTACT.email } : null,
  ].filter((row): row is { label: string; value: string } => row !== null);

  return (
    <Section className="py-14">
      <div className="br-avoid-break flex flex-col items-center gap-9 text-center">
        {rows.map((row) => (
          <div key={row.label}>
            <div className="font-display text-[19px] uppercase leading-none tracking-[0.02em] text-ink sm:text-[22px]">
              {row.label}
            </div>
            <div className="mt-2.5 text-[15px] text-mute sm:text-[16px]">{row.value}</div>
          </div>
        ))}
      </div>

      <div className="mt-12 flex flex-col items-center gap-3 border-t-[1.5px] border-line pt-7">
        <BrochureWordmark size="sm" />
        <span className="text-[10px] font-bold uppercase tracking-[0.18em] text-mute2">
          {BRAND.descriptor}
        </span>
      </div>
    </Section>
  );
}
