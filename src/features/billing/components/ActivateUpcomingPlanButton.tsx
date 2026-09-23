"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { activatePendingPackageNow } from "@/app/dashboard/billing/actions";
import { Sheet } from "@/components/Sheet";
import { useToast } from "@/components/Toast";

export function ActivateUpcomingPlanButton({
  packageName,
  currentPeriodLabel,
}: {
  packageName: string;
  currentPeriodLabel: string;
}) {
  const router = useRouter();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  function activate() {
    if (pending) return;
    setError(null);
    startTransition(async () => {
      try {
        const result = await activatePendingPackageNow();
        if (result.error) {
          setError(result.error);
          router.refresh();
          return;
        }
        setOpen(false);
        toast.success(`${result.packageName ?? packageName} is now active.`);
        router.refresh();
      } catch {
        setError("Couldn't reach the server. Check your connection and try again.");
      }
    });
  }

  return (
    <>
      <button
        type="button"
        onClick={() => {
          setError(null);
          setOpen(true);
        }}
        className="press-scale w-full border-[1.5px] border-ink bg-paper px-5 py-2.5 text-[12.5px] font-bold text-ink transition hover:bg-ink hover:text-paper focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ink sm:w-auto"
      >
        Activate now
      </button>

      <Sheet
        open={open}
        onClose={() => {
          if (!pending) setOpen(false);
        }}
        eyebrow="Confirm activation"
        title={`Activate ${packageName} now?`}
        maxHeightClassName="max-h-[80%]"
      >
        <p className="text-[12.5px] leading-relaxed text-mute">
          Your {currentPeriodLabel} will end immediately. The full {packageName} period will start today,
          and any remaining time in the current period cannot be restored.
        </p>

        {error ? (
          <p role="alert" className="border-[1.5px] border-accent bg-accent/8 px-3 py-2 text-[12px] font-medium text-accent">
            {error}
          </p>
        ) : null}

        <div className="grid gap-2 sm:grid-cols-2">
          <button
            type="button"
            disabled={pending}
            onClick={() => setOpen(false)}
            className="min-h-11 border-[1.5px] border-ink px-4 text-[12.5px] font-bold text-ink transition hover:bg-sand disabled:opacity-50"
          >
            Keep current period
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={activate}
            className="min-h-11 bg-ink px-4 text-[12.5px] font-bold text-paper transition hover:bg-ink2 disabled:opacity-60"
          >
            {pending ? "Activating…" : `Activate ${packageName}`}
          </button>
        </div>
      </Sheet>
    </>
  );
}
