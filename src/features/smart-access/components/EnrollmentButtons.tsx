"use client";

import { BiometricIcon, FaceScanIcon, SpinnerIcon } from "@/core/ui/icons";
import type { IconType } from "@/core/ui/icons";
import type { CredentialKey } from "../enrollment-panel";

const ICON: Record<CredentialKey, IconType> = { face: FaceScanIcon, fingerprint: BiometricIcon };

export type EnrollmentButtonItem = {
  key: CredentialKey;
  /** The accessible name and tooltip: what pressing it does. */
  label: string;
  /** Already on the device: a green tick sits on the icon. */
  enrolled?: boolean;
  /** The device is, or is about to be, working on it. */
  busy?: boolean;
  /** Add member: this is one of the things to start once the member is saved. */
  selected?: boolean;
  /** Offers a choice (aria-pressed) instead of an action. */
  toggle?: boolean;
  disabled?: boolean;
  onClick?: () => void;
};

/**
 * The check-in method buttons: one bordered group, a hairline between the buttons, light 1.5px
 * icons, rust on hover (design 2a, "Inset hairlines"). Used for the face and fingerprint
 * controls on Add member, Edit member and Member Details so they look and behave the same
 * everywhere. A membership card button is in the design but there is no card enrollment in
 * MyFitDesk, so it is not drawn.
 */
export function EnrollmentButtons({ items, ariaLabel = "Device enrollment" }: { items: EnrollmentButtonItem[]; ariaLabel?: string }) {
  return (
    <div role="group" aria-label={ariaLabel} className="inline-flex h-14 w-fit items-center border-[1.5px] border-accent">
      {items.map((item, index) => {
        const Icon = ICON[item.key];
        return (
          <div key={item.key} className="flex h-full items-center">
            {index > 0 ? <span aria-hidden className="h-6 w-px bg-ink" /> : null}
            <button
              type="button"
              title={item.label}
              aria-label={item.label}
              aria-pressed={item.toggle ? Boolean(item.selected) : undefined}
              aria-busy={item.busy || undefined}
              disabled={item.disabled}
              onClick={item.onClick}
              className={`relative flex h-full w-[68px] items-center justify-center transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-ink enabled:hover:text-accent enabled:active:text-[#a8320f] ${
                item.busy ? "disabled:cursor-wait" : "disabled:cursor-not-allowed disabled:opacity-45"
              } ${
                item.selected ? "bg-accent/10 text-accent" : "text-ink"
              }`}
            >
              <Icon size={22} strokeWidth={1.5} aria-hidden />
              {item.busy ? (
                <span aria-hidden className="absolute right-[14px] top-[9px] flex h-[13px] w-[13px] items-center justify-center rounded-full bg-paper text-accent">
                  <SpinnerIcon size={13} className="animate-spin" />
                </span>
              ) : item.enrolled || (item.toggle && item.selected) ? (
                <span
                  aria-hidden
                  className={`absolute right-[14px] top-[9px] flex h-[13px] w-[13px] items-center justify-center rounded-full ${
                    item.enrolled ? "bg-[#2f6b3a]" : "bg-accent"
                  }`}
                >
                  <svg viewBox="0 0 12 12" width="9" height="9" fill="none" stroke="#ffffff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                    <path d="M2.5 6.2l2.3 2.3 4.7-4.9" />
                  </svg>
                </span>
              ) : null}
            </button>
          </div>
        );
      })}
    </div>
  );
}
