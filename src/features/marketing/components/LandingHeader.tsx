import Link from "next/link";
import { Button } from "@/components/Button";
import { BrandLockup } from "@/core/brand/BrandLockup";
import { CalendarIcon, SignInIcon } from "@/core/ui/icons";
import { BOOK_DEMO_HREF, NAV_LINKS } from "../content";
import { CONTAINER } from "./primitives";

/** Sticky top bar: logo, section anchors (from `lg`), Log in and Book a demo. */
export function LandingHeader() {
  return (
    <header className="sticky top-0 z-10 border-b-[1.5px] border-ink bg-paper">
      <div className={`${CONTAINER} flex min-h-[68px] items-center gap-7`}>
        <Link href="/" aria-label="MyFitDesk home" className="mr-auto text-ink">
          <BrandLockup surface="light" />
        </Link>
        <nav aria-label="Primary" className="hidden items-center gap-[26px] lg:flex">
          {NAV_LINKS.map((link) => (
            <a
              key={link.href}
              href={link.href}
              className="text-sm font-medium text-ink transition-colors hover:text-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-accent"
            >
              {link.label}
            </a>
          ))}
        </nav>
        <div className="flex items-center gap-2.5">
          <Button href="/login" variant="outline" size="nav" icon={SignInIcon}>
            Log in
          </Button>
          <div className="hidden sm:block">
            <Button href={BOOK_DEMO_HREF} variant="ink" size="nav" icon={CalendarIcon}>
              Book a demo
            </Button>
          </div>
        </div>
      </div>
    </header>
  );
}
