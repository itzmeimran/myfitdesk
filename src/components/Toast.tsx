"use client";

import { createContext, useCallback, useContext, useRef, useState } from "react";
import Link from "next/link";
import { Button } from "@/components/Button";
import { CancelIcon } from "@/core/ui/icons";

type ToastVariant = "success" | "error" | "reminder";
type ToastAction = { label: string; href: string };
type ToastItem = { id: number; message: string; variant: ToastVariant; action?: ToastAction };

type ToastContextValue = {
  success: (message: string) => void;
  error: (message: string) => void;
  reminder: (message: string, action?: ToastAction) => void;
};

const ToastContext = createContext<ToastContextValue | null>(null);

const AUTO_DISMISS_MS = 4000;

/**
 * Minimal toast system — this app had no success/error feedback surface
 * beyond inline form errors and full re-renders (see CLAUDE.md's
 * performance audit). Same hand-rolled-primitive spirit as Sheet.tsx: a
 * context + a fixed stack, not a dependency. Mount once at the dashboard
 * layout root; call `useToast()` anywhere beneath it.
 */
export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const nextId = useRef(0);

  const dismiss = useCallback((id: number) => {
    setToasts((current) => current.filter((t) => t.id !== id));
  }, []);

  const push = useCallback(
    (message: string, variant: ToastVariant, action?: ToastAction) => {
      const id = nextId.current++;
      setToasts((current) => [...current, { id, message, variant, action }]);
      window.setTimeout(() => dismiss(id), variant === "reminder" ? 12000 : AUTO_DISMISS_MS);
    },
    [dismiss],
  );

  const value: ToastContextValue = {
    success: useCallback((message: string) => push(message, "success"), [push]),
    error: useCallback((message: string) => push(message, "error"), [push]),
    reminder: useCallback((message: string, action?: ToastAction) => push(message, "reminder", action), [push]),
  };

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 bottom-20 z-50 flex flex-col items-center gap-2 px-4 md:bottom-6"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role="status"
            onClick={t.variant === "reminder" ? undefined : () => dismiss(t.id)}
            className={`toast-in pointer-events-auto border-[1.5px] px-4 py-3 text-[12.5px] font-bold shadow-lg ${
              t.variant === "success"
                ? "w-fit max-w-[min(100%,var(--container-sm))] cursor-pointer wrap-break-word border-ink bg-ink text-hi"
                : t.variant === "reminder"
                  ? "w-full max-w-sm border-line bg-paper text-ink"
                  : "w-full max-w-sm cursor-pointer border-accent bg-accent/8 text-accent"
            }`}
          >
            {t.message}
            {t.action ? (
              <Link href={t.action.href} prefetch={false} onClick={() => dismiss(t.id)} className="mt-2 block w-fit text-accent underline underline-offset-2">
                {t.action.label} →
              </Link>
            ) : null}
            {t.variant === "reminder" ? (
              <Button variant="text" size="sm" icon={CancelIcon} onClick={() => dismiss(t.id)} className="mt-2">Dismiss reminder</Button>
            ) : null}
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

/** Throws outside a ToastProvider on purpose — same "fail loud, not silent"
 * pattern as every other required-context hook in this app. */
export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within a ToastProvider");
  }
  return ctx;
}
