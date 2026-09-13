/**
 * Product visuals for the brochure.
 *
 * These are not screenshots. This session has no network access to the live
 * Supabase project or the deployed app, so no real capture was possible — and
 * a stretched or stale screenshot would look worse in print than a clean one.
 * Instead these are drawn with the application's own vocabulary: the same
 * tokens, the same 1.5px hairlines, square corners, no shadows, the same
 * Lucide icons, the same tracked-uppercase labels and Archivo Black figures
 * that `KpiBand`, `SectionHeading` and the dashboard itself render. They read
 * as the product because they are built the way the product is built.
 *
 * The figures are illustrative — a representative gym, not any customer's
 * data. They are kept plausible and rounded rather than precise, so nothing
 * here reads as a real reported result.
 *
 * If real screenshots are captured later, these components are the seams to
 * replace: each is self-contained and used in exactly one place.
 */

import {
  BranchesIcon,
  ExpensesIcon,
  InventoryIcon,
  MembersIcon,
  NotificationsIcon,
  OverviewIcon,
  PaymentsIcon,
  PlansIcon,
  ReceiptIcon,
  ReportsIcon,
} from "@/core/ui/icons";

const RAIL_ICONS = [
  OverviewIcon,
  MembersIcon,
  PaymentsIcon,
  PlansIcon,
  ReportsIcon,
  InventoryIcon,
  ExpensesIcon,
  BranchesIcon,
] as const;

/**
 * The app shell: the dark navigation rail and the branch header the product
 * actually shows above every screen.
 */
function AppFrame({ children }: { children: React.ReactNode }) {
  return (
    /* `text-ink` is load-bearing, not decoration: these visuals sit on the
       ink-toned cover page, so anything that does not state its own colour
       inherits `text-paper` and paints cream on a cream cell. Pinning the tone
       at the frame keeps the visual identical wherever it is placed. */
    <div className="flex overflow-hidden border-[1.5px] border-line bg-paper text-ink">
      <nav aria-hidden className="hidden w-11 shrink-0 flex-col items-center gap-3.5 bg-ink py-3.5 sm:flex">
        {RAIL_ICONS.map((Icon, i) => (
          <span
            key={i}
            className={`flex h-6 w-6 items-center justify-center ${i === 0 ? "text-accent" : "text-mute2"}`}
          >
            <Icon size={14} />
          </span>
        ))}
      </nav>

      {/*
        A container query, not viewport breakpoints. This visual is rendered at
        two very different widths — full reading width in the hero, and a
        narrow column beside the phone in the devices band — so `sm:` would be
        wrong in one of them whatever it was set to. Measured: with four
        viewport-driven columns, "₹2,84,500" needed 86px in a 63px cell and
        spilled its cell in the devices band. Sized against the container, the
        same component drops to two columns exactly when it needs to.
      */}
      <div className="@container min-w-0 flex-1">
        <div className="flex items-center gap-2.5 border-b-[1.5px] border-line bg-paper px-3.5 py-2.5">
          <span
            aria-hidden
            className="flex h-6 w-6 shrink-0 items-center justify-center bg-ink font-display text-[9px] leading-none text-paper"
          >
            IY
          </span>
          <div className="min-w-0 leading-tight">
            <div className="truncate text-[10.5px] font-bold text-ink">Iron Yard Fitness</div>
            <div className="truncate text-[9.5px] uppercase tracking-[0.12em] text-mute2">Main Branch</div>
          </div>
          <span aria-hidden className="ml-auto flex items-center gap-2 text-mute2">
            <NotificationsIcon size={13} />
            <Initials name="Imran K" className="h-5 w-5" />
          </span>
        </div>
        {children}
      </div>
    </div>
  );
}

function Kpi({
  label,
  value,
  note,
  hero = false,
}: {
  label: string;
  value: string;
  note?: string;
  hero?: boolean;
}) {
  return (
    <div
      className={`flex flex-col gap-1.5 border-l-[1.5px] border-t-[1.5px] border-line p-3 ${
        hero ? "bg-accent text-paper" : ""
      }`}
    >
      <span
        className={`text-[9px] font-bold uppercase leading-tight tracking-[0.16em] ${
          hero ? "text-on-accent" : "text-mute2"
        }`}
      >
        {label}
      </span>
      <span className="font-display text-[17px] leading-none tracking-[-0.025em]">{value}</span>
      {note ? (
        <span className={`text-[9.5px] leading-tight ${hero ? "text-on-accent" : "text-mute"}`}>{note}</span>
      ) : null}
    </div>
  );
}

const EXPIRING = [
  { name: "Priya Sharma", plan: "Quarterly · ends in 2 days" },
  { name: "Rahul Menon", plan: "Monthly · ends in 4 days" },
  { name: "Aisha Khan", plan: "Annual · ends in 6 days" },
] as const;

/**
 * The initials the product falls back to when a member has no photo. Drawn
 * rather than left as an empty tint: a bare grey square at this size reads as
 * a broken image, which is the last thing a brochure should suggest.
 */
function Initials({ name, className = "" }: { name: string; className?: string }) {
  const initials = name
    .split(" ")
    .map((part) => part[0])
    .slice(0, 2)
    .join("");
  return (
    <span
      aria-hidden
      className={`flex shrink-0 items-center justify-center bg-sand text-[9.5px] font-bold text-mute ${className}`}
    >
      {initials}
    </span>
  );
}

/** The cover's hero: the dashboard as an owner sees it on opening the app. */
export function DashboardVisual() {
  return (
    <AppFrame>
      <div className="overflow-hidden">
        <div className="-ml-[1.5px] -mt-[1.5px] grid grid-cols-2 @lg:grid-cols-4">
          <Kpi hero label="Collected this month" value="₹2,84,500" note="Across 168 payments" />
          <Kpi label="Active members" value="312" />
          <Kpi label="Expiring in 7 days" value="18" />
          <Kpi label="Expired" value="24" />
        </div>
      </div>

      <div className="p-3.5">
        <div className="flex items-center gap-2.5">
          <span className="whitespace-nowrap text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute2">
            Expiring this week
          </span>
          <span className="h-px flex-1 bg-line" aria-hidden />
          <span className="bg-hi px-1.5 py-[2px] text-[9px] font-bold text-on-hi">18 to chase</span>
        </div>

        <ul className="mt-2.5 flex flex-col">
          {EXPIRING.map((m) => (
            <li
              key={m.name}
              className="flex items-center gap-2.5 border-t-[1.5px] border-line py-2 first:border-t-0"
            >
              <Initials name={m.name} className="h-6 w-6" />
              <div className="min-w-0 leading-tight">
                <div className="truncate text-[10.5px] font-bold text-ink">{m.name}</div>
                <div className="truncate text-[9.5px] text-mute">{m.plan}</div>
              </div>
              <span className="ml-auto whitespace-nowrap bg-ink px-2 py-1 text-[9.5px] font-bold text-paper">
                Renew
              </span>
            </li>
          ))}
        </ul>
      </div>
    </AppFrame>
  );
}

/**
 * A compact revenue-vs-expenses read, for the benefits page. Bars are drawn
 * from the same figures they label, so the picture and the numbers agree.
 */
const MONTHS = [
  { m: "Apr", in: 62, out: 34 },
  { m: "May", in: 71, out: 38 },
  { m: "Jun", in: 58, out: 31 },
  { m: "Jul", in: 84, out: 41 },
  { m: "Aug", in: 79, out: 36 },
  { m: "Sep", in: 92, out: 44 },
] as const;

export function FinanceVisual() {
  const peak = Math.max(...MONTHS.map((d) => d.in));

  return (
    <div className="br-avoid-break border-[1.5px] border-line bg-paper p-4 text-ink">
      <div className="flex items-center gap-2.5">
        <span className="whitespace-nowrap text-[9px] font-bold uppercase tracking-[0.14em] text-mute2">
          Collections vs expenses
        </span>
        <span className="h-px flex-1 bg-line" aria-hidden />
        <span className="flex items-center gap-2.5 text-[9.5px] font-bold text-mute">
          <span className="flex items-center gap-1">
            <span aria-hidden className="h-2 w-2 bg-accent" /> In
          </span>
          <span className="flex items-center gap-1">
            <span aria-hidden className="h-2 w-2 bg-mute3" /> Out
          </span>
        </span>
      </div>

      <div className="mt-4 flex h-[74px] items-end gap-2.5">
        {MONTHS.map((d) => (
          <div key={d.m} className="flex flex-1 flex-col items-center gap-1.5">
            <div className="flex h-[74px] w-full items-end justify-center gap-[3px]">
              <span
                aria-hidden
                className="w-1/3 bg-accent"
                style={{ height: `${Math.round((d.in / peak) * 100)}%` }}
              />
              <span
                aria-hidden
                className="w-1/3 bg-mute3"
                style={{ height: `${Math.round((d.out / peak) * 100)}%` }}
              />
            </div>
            <span className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute2">{d.m}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * The same dashboard as it appears on a phone — the app's five-tab bottom bar
 * (Overview / Members / New Payment / Transactions / Plans) over stacked KPI
 * tiles. Drawn as a plain squared-off device outline rather than a photoreal
 * handset: a glossy 3D phone render would be the one rounded, shadowed object
 * in a brochure that has neither anywhere else.
 */
export function PhoneVisual() {
  return (
    /* `data-mock="phone"` marks this as a scaled device representation. Its
       labels sit below the 9px floor the rest of the brochure holds to, which
       is correct for a 240px-wide handset — type at brochure scale inside it
       would look like a cartoon, not a phone — and the verification script
       exempts this subtree for that reason. Nothing a reader must actually
       read lives in here. */
    <div data-mock="phone" className="mx-auto w-[240px] border-[1.5px] border-ink bg-ink p-1.5 text-ink">
      <div className="bg-paper">
        <div className="flex items-center justify-between border-b-[1.5px] border-line px-2.5 py-2">
          <span className="flex items-center gap-1.5">
            <span
              aria-hidden
              className="flex h-4 w-4 items-center justify-center bg-ink font-display text-[7px] leading-none text-paper"
            >
              IY
            </span>
            <span className="text-[8px] font-bold">Iron Yard</span>
          </span>
          <NotificationsIcon size={10} className="text-mute2" />
        </div>

        <div className="overflow-hidden">
          <div className="-ml-[1.5px] -mt-[1.5px] grid grid-cols-2">
            {[
              { l: "Collected", v: "₹2.84L", hero: true },
              { l: "Active", v: "312" },
              { l: "Expiring", v: "18" },
              { l: "Expired", v: "24" },
            ].map((k) => (
              <div
                key={k.l}
                className={`flex flex-col gap-1 border-l-[1.5px] border-t-[1.5px] border-line p-2 ${
                  k.hero ? "bg-accent text-paper" : ""
                }`}
              >
                <span
                  className={`text-[6.5px] font-bold uppercase tracking-[0.14em] ${
                    k.hero ? "text-on-accent" : "text-mute2"
                  }`}
                >
                  {k.l}
                </span>
                <span className="font-display text-[13px] leading-none tracking-[-0.02em]">{k.v}</span>
              </div>
            ))}
          </div>
        </div>

        <div className="p-2.5">
          {EXPIRING.slice(0, 2).map((m) => (
            <div key={m.name} className="flex items-center gap-2 border-t-[1.5px] border-line py-1.5 first:border-t-0">
              <Initials name={m.name} className="h-4 w-4 text-[6px]" />
              <span className="truncate text-[8px] font-bold">{m.name}</span>
              <span className="ml-auto bg-ink px-1.5 py-[2px] text-[6.5px] font-bold text-paper">Renew</span>
            </div>
          ))}
        </div>

        <div className="flex items-center justify-between border-t-[1.5px] border-line px-2 py-1.5">
          {[OverviewIcon, MembersIcon, PaymentsIcon, ReceiptIcon, PlansIcon].map((Icon, i) => (
            <span key={i} className={i === 0 ? "text-accent" : "text-mute3"}>
              <Icon size={11} />
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

/** A payment receipt as the member receives it — the product's own layout. */
export function ReceiptVisual() {
  return (
    <div className="br-avoid-break overflow-hidden border-[1.5px] border-line bg-paper text-ink">
      <div className="flex items-start justify-between gap-3 bg-ink px-4 py-3">
        <div className="flex items-center gap-2.5">
          <span
            aria-hidden
            className="flex h-7 w-7 shrink-0 items-center justify-center bg-paper font-display text-[10px] leading-none text-ink"
          >
            IY
          </span>
          <div className="leading-tight">
            <div className="text-[11px] font-bold text-paper">Iron Yard Fitness</div>
            <div className="text-[9.5px] uppercase tracking-[0.12em] text-mute3">Main Branch</div>
          </div>
        </div>
        <div className="text-right leading-tight">
          <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute3">Receipt no</div>
          <div className="text-[10px] font-bold text-paper">IY-2026-0412</div>
        </div>
      </div>

      <div className="p-4">
        <div className="grid grid-cols-2 gap-y-2.5">
          {[
            ["Member", "Priya Sharma"],
            ["Date", "12 Sep 2026"],
            ["Plan", "Quarterly membership"],
            ["Method", "UPI"],
          ].map(([k, v]) => (
            <div key={k} className="leading-tight">
              <div className="text-[9px] font-bold uppercase tracking-[0.14em] text-mute2">{k}</div>
              <div className="mt-1 text-[10.5px] font-bold text-ink">{v}</div>
            </div>
          ))}
        </div>

        <div className="mt-3.5 flex items-center justify-between gap-3 bg-ink px-3.5 py-2.5">
          <span className="text-[9.5px] font-bold uppercase tracking-[0.14em] text-mute3">Total paid</span>
          <span className="flex items-center gap-2.5">
            <span className="bg-hi px-2 py-[3px] text-[9.5px] font-bold text-on-hi">PAID</span>
            <span className="font-display text-[16px] leading-none tracking-[-0.02em] text-paper">
              ₹7,500.00
            </span>
          </span>
        </div>
      </div>
    </div>
  );
}
