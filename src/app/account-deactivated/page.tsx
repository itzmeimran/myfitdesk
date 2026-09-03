import Link from "next/link";

export default function AccountDeactivatedPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-3 px-6 text-center">
      <span className="font-display text-lg">Account deactivated</span>
      <p className="max-w-sm text-[13px] leading-relaxed text-mute">
        This account&apos;s deletion was requested and it has been deactivated. If this wasn&apos;t
        you, or you&apos;d like to reactivate it, contact support.
      </p>
      <Link
        href="/login"
        className="mt-1 border-[1.5px] border-ink px-4 py-2.5 text-[11.5px] font-bold uppercase tracking-[0.1em] text-ink transition hover:bg-ink hover:text-hi"
      >
        Back to sign in
      </Link>
    </div>
  );
}
