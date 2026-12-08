"use client";
import { useEffect, useRef } from "react";
import { useToast } from "@/components/Toast";

export function OwnerEmailReminder({ email }: { email: string }) {
  const { reminder } = useToast();
  const shown = useRef("");
  useEffect(() => {
    if (shown.current === email) return;
    shown.current = email;
    reminder("Verify your email address.", { label: "Verify email", href: "/dashboard/settings#owner-email" });
  }, [email, reminder]);
  return null;
}
