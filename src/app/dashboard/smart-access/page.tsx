import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext } from "@/core/auth/get-session-context";
import { createClient } from "@/core/db/server-client";
import { resolveBranchParam } from "@/core/navigation/branch-param";
import { PageHeader } from "@/components/PageHeader";
import { SectionHeading } from "@/components/SectionHeading";
import { formatIst } from "@/features/whatsapp/cron-schedule";
import { deriveActivation, type ActivationOutcome } from "@/features/smart-access/activation";
import { getSmartAccessState, listRecentSyncJobs, listUnassignedEnrollmentIds } from "@/features/smart-access/queries";
import { ActivationProgress } from "@/features/smart-access/components/ActivationProgress";
import {
  CancelSmartAccessRequestButton,
  RequestSmartAccessForm,
} from "@/features/smart-access/components/SmartAccessRequestControls";
import { UnassignedEnrollmentIds } from "@/features/smart-access/components/UnassignedEnrollmentIds";
import { LEGAL_CONTACT_EMAIL } from "@/app/(legal)/LegalPage";
import { BiometricIcon, EmailIcon } from "@/core/ui/icons";

const BENEFITS = [
  "Members check in with the eSSL fingerprint or face device you already use.",
  "Each member's attendance calendar and attendance rate appear on their profile.",
  "Link a member to their device enrollment ID when you add or edit them.",
];

const OUTCOME_COPY: Record<ActivationOutcome, { title: string; body: string }> = {
  not_requested: { title: "Not requested yet", body: "Send a request and MyFitDesk will review it and help you connect your device." },
  in_progress: { title: "Activation in progress", body: "We'll move through each step below. Nothing on your device changes until setup is verified." },
  rejected: { title: "Request not approved", body: "See the reason below. You can send a new request once it's resolved." },
  cancelled: { title: "Request cancelled", body: "You can send a new request at any time." },
  configuration_failed: { title: "Device setup needs attention", body: "The connection couldn't be completed. Our team will contact you." },
  needs_plan: { title: "Package doesn't include Smart Access", body: "Your device is set up, but Smart Access stays off until your package includes it." },
  suspended: { title: "Smart Access is paused", body: "MyFitDesk has paused attendance tracking for this gym. Your device keeps working on its own, and your records are kept." },
  active: { title: "Smart Access is active", body: "Attendance is being recorded from your device." },
};

const JOB_STATUS: Record<string, string> = {
  pending: "Waiting",
  running: "Running",
  completed: "Completed",
  partially_failed: "Partly failed",
  failed: "Failed",
};

export default async function SmartAccessPage({ searchParams }: { searchParams: Promise<{ branch?: string }> }) {
  const ctx = await getSessionContext(resolveBranchParam(await searchParams));
  // Same rule as the Subscription page: what the gym buys is the owner's.
  if (ctx.role !== "owner") redirect("/dashboard");

  const supabase = await createClient();
  const state = await getSmartAccessState(supabase, ctx.organization.id);
  const { outcome, steps } = deriveActivation(state);
  const jobs = state.active || state.integration ? await listRecentSyncJobs(supabase, ctx.organization.id) : [];
  const unassigned = state.active && state.integration ? await listUnassignedEnrollmentIds(supabase, ctx.organization.id) : [];
  const copy = OUTCOME_COPY[outcome];
  const request = state.request;
  const canRequest = !request || request.status === "rejected" || request.status === "cancelled";

  return (
    <div className="mx-auto flex w-full max-w-[880px] flex-col gap-6 px-4 pb-24 pt-5 md:px-8 md:pt-8">
      <PageHeader
        eyebrow="Administration"
        title="Smart Access"
        subtitle="Biometric check-in and attendance with your eSSL device."
      />

      {!state.available ? (
        <p className="border-[1.5px] border-line px-4 py-6 text-center text-[12.5px] text-mute">
          Smart Access isn&apos;t available for your account yet.
        </p>
      ) : (
        <>
          <div className={`flex gap-3 border-[1.5px] p-4 ${outcome === "active" ? "border-positive bg-on-positive" : "border-line"}`}>
            <BiometricIcon size={22} aria-hidden className={`mt-0.5 flex-shrink-0 ${outcome === "active" ? "text-positive" : "text-mute"}`} />
            <div className="flex min-w-0 flex-col gap-1">
              <span className="text-[14px] font-bold">{copy.title}</span>
              <span className="text-[12.5px] leading-relaxed text-mute">{copy.body}</span>
              {!state.entitled && outcome !== "needs_plan" ? (
                <span className="text-[12px] leading-relaxed text-mute">
                  Smart Access needs a package that includes it.{" "}
                  <Link href="/dashboard/billing" className="font-bold text-accent hover:text-ink">
                    View packages
                  </Link>
                </span>
              ) : null}
            </div>
          </div>

          {outcome === "not_requested" || outcome === "cancelled" ? (
            <div className="flex flex-col gap-2.5">
              <SectionHeading label="What you get" />
              <ul className="flex flex-col gap-1.5">
                {BENEFITS.map((b) => (
                  <li key={b} className="flex gap-2 text-[13px] leading-relaxed">
                    <span aria-hidden className="mt-2 h-1.5 w-1.5 flex-shrink-0 bg-accent" />
                    {b}
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <div className="flex flex-col gap-2.5">
              <SectionHeading label="Activation progress" />
              <ActivationProgress steps={steps} supportEmail={LEGAL_CONTACT_EMAIL} />
              {request?.status === "pending" ? <CancelSmartAccessRequestButton requestId={request.id} /> : null}
            </div>
          )}

          {canRequest ? (
            <div className="flex flex-col gap-2.5">
              <SectionHeading label={request?.status === "rejected" ? "Send a new request" : "Request access"} />
              <RequestSmartAccessForm />
            </div>
          ) : null}

          {state.integration && (outcome === "active" || outcome === "suspended" || outcome === "needs_plan") ? (
            <div className="flex flex-col gap-2.5">
              <SectionHeading label="Connection" />
              <dl className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
                {[
                  ["Device", state.integration.name],
                  ["Last event received", state.integration.lastEventReceivedAt ? formatIst(state.integration.lastEventReceivedAt) : "None yet"],
                  ["Data complete up to", state.integration.lastSuccessfulSyncAt ? formatIst(state.integration.lastSuccessfulSyncAt) : "Not yet confirmed"],
                ].map(([label, value]) => (
                  <div key={label} className="flex flex-col gap-0.5 border-[1.5px] border-line p-2.5">
                    <dt className="text-[9px] font-bold uppercase tracking-[0.1em] text-mute">{label}</dt>
                    <dd className="text-[12.5px] font-bold break-words">{value}</dd>
                  </div>
                ))}
              </dl>
              {state.integration.lastSyncError ? (
                <p className="text-[12px] text-accent">Last problem reported: {state.integration.lastSyncError}</p>
              ) : null}
              {jobs.length > 0 ? (
                <ul className="flex flex-col border-[1.5px] border-line">
                  {jobs.map((job) => (
                    <li key={job.id} className="flex items-center justify-between gap-3 border-b border-line px-3 py-2.5 last:border-b-0">
                      <span className="flex min-w-0 flex-col">
                        <span className="text-[12.5px] font-bold">
                          {job.sync_type === "attendance_push" ? "Check-ins received" : "Sync"} · {JOB_STATUS[job.status] ?? job.status}
                        </span>
                        <span className="text-[11px] text-mute">
                          {formatIst(job.created_at)} · {job.successful_records} recorded
                          {job.failed_records > 0 ? ` · ${job.failed_records} couldn't be matched` : ""}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          ) : null}

          {state.active && state.integration ? (
            <div className="flex flex-col gap-2.5">
              <SectionHeading label="Device IDs not linked to anyone" badge={unassigned.length > 0 ? String(unassigned.length) : undefined} />
              <UnassignedEnrollmentIds rows={unassigned} timeZone={ctx.currentBranch?.timezone ?? "Asia/Kolkata"} />
            </div>
          ) : null}

          {outcome !== "active" && outcome !== "not_requested" ? (
            <a
              href={`mailto:${LEGAL_CONTACT_EMAIL}?subject=${encodeURIComponent(`Smart Access — ${ctx.organization.name}`)}`}
              className="flex w-fit items-center gap-2 text-[12.5px] font-bold text-accent hover:text-ink"
            >
              <EmailIcon size={14} aria-hidden /> Taking longer than expected? Contact support
            </a>
          ) : null}
        </>
      )}
    </div>
  );
}
