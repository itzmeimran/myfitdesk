import Link from "next/link";
import type { ReactNode } from "react";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { MYFITDESK_SUPPORT_EMAIL } from "@/core/brand/contact";

export const LEGAL_CONTACT_EMAIL = MYFITDESK_SUPPORT_EMAIL;
export const LEGAL_LAST_UPDATED = "8 October 2026";

/**
 * Shared shell for the public legal pages (/privacy, /terms, /data-deletion).
 * These must be reachable signed out — Meta's app review fetches them — so
 * they live outside /dashboard and render nothing session-dependent.
 */
export function LegalPage({ title, intro, children }: { title: string; intro: string; children: ReactNode }) {
  return (
    <div className="flex min-h-screen justify-center px-4 py-10">
      <article className="flex w-full max-w-3xl flex-col overflow-hidden border-[1.5px] border-ink bg-paper">
        <header className="flex flex-col gap-4 bg-ink px-6 py-8 text-paper md:px-10">
          <Link href="/" aria-label="MyFitDesk home">
            <BrandLockup />
          </Link>
          <h1 className="font-display text-[28px] leading-[1.05] tracking-[-0.03em] md:text-[34px]">{title}</h1>
          <p className="max-w-xl text-[13px] leading-relaxed text-mute3">{intro}</p>
          <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute3">
            Last updated {LEGAL_LAST_UPDATED}
          </p>
        </header>

        <div className="flex flex-col gap-8 px-6 py-8 text-[14px] leading-relaxed text-ink md:px-10">{children}</div>

        <footer className="flex flex-wrap gap-x-5 gap-y-2 border-t-[1.5px] border-ink px-6 py-5 text-[11px] font-bold uppercase tracking-[0.12em] text-mute md:px-10">
          <Link href="/privacy" className="hover:text-ink">
            Privacy
          </Link>
          <Link href="/terms" className="hover:text-ink">
            Terms
          </Link>
          <Link href="/data-deletion" className="hover:text-ink">
            Data deletion
          </Link>
          <a href={`mailto:${LEGAL_CONTACT_EMAIL}`} className="hover:text-ink">
            {LEGAL_CONTACT_EMAIL}
          </a>
        </footer>
      </article>
    </div>
  );
}

export function LegalSection({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <h2 className="font-display text-[18px] leading-tight tracking-[-0.01em]">{heading}</h2>
      {children}
    </section>
  );
}

export function LegalList({ items }: { items: ReactNode[] }) {
  return (
    <ul className="flex list-disc flex-col gap-1.5 pl-5">
      {items.map((item, i) => (
        <li key={i}>{item}</li>
      ))}
    </ul>
  );
}
