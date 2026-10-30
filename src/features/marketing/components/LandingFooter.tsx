import Link from "next/link";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { FOOTER_LINKS } from "../content";
import { CONTAINER } from "./primitives";

const LINK_CLASS =
  "inline-block py-2 text-on-ink-mute transition-colors hover:text-hi focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-hi";

export function LandingFooter() {
  return (
    <footer className="border-t-[1.5px] border-ink bg-ink text-on-ink-mute">
      <div className={`${CONTAINER} flex flex-wrap items-center justify-between gap-x-10 gap-y-5 py-9`}>
        <BrandLockup />
        <nav aria-label="Footer" className="flex flex-wrap gap-x-6 gap-y-0 text-[13.5px]">
          {FOOTER_LINKS.map((link) =>
            link.href.startsWith("/") ? (
              <Link key={link.label} href={link.href} className={LINK_CLASS}>
                {link.label}
              </Link>
            ) : (
              <a key={link.label} href={link.href} className={LINK_CLASS}>
                {link.label}
              </a>
            ),
          )}
        </nav>
        <span className="text-[12.5px] text-mute2">© 2026 MyFitDesk</span>
      </div>
    </footer>
  );
}
