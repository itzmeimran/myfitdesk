import { signOut } from "@/features/auth/actions";
import { SubmitButton } from "@/components/SubmitButton";
import { SignOutIcon } from "@/core/ui/icons";

export default function AccessDisabledPage() {
  return (
    <main className="flex min-h-[100dvh] items-center justify-center px-6 text-center">
      <div className="flex max-w-sm flex-col items-center gap-3 border-[1.5px] border-ink bg-paper p-6">
        <h1 className="font-display text-xl">Access disabled</h1>
        <p className="text-[13px] leading-relaxed text-mute">Your gym has disabled this team account. Contact a gym owner if you think this is a mistake.</p>
        <form action={signOut}><SubmitButton icon={SignOutIcon} pendingLabel="Signing out…" className="bg-ink px-4 py-2.5 text-[11px] font-bold uppercase tracking-[0.1em] text-hi">Sign out</SubmitButton></form>
      </div>
    </main>
  );
}
