"use client";

import { useActionState, useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Button } from "@/components/Button";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { Select } from "@/components/Select";
import { BiometricIcon, SaveIcon, UnlinkIcon } from "@/core/ui/icons";
import { getStaffDeviceEnrollmentOptions, setStaffEnrollment, unlinkStaffEnrollment, type EnrollmentState } from "../actions";

const initialState: EnrollmentState = { error: null };

/** The eSSL enrollment ID on Edit Member. Its own small form with its own
 * Save, so it never rides along with (or blocks) the member's other details. */
export function StaffEnrollmentField({ membershipId, enrollmentId }: { membershipId: string; enrollmentId: string | null }) {
  const router = useRouter();
  const [current, setCurrent] = useState(enrollmentId);
  const [deviceId, setDeviceId] = useState("");
  const [devices, setDevices] = useState<{ id: string; label: string; enrollmentId: string | null }[]>([]);
  const [state, formAction, pending] = useActionState(async (prev: EnrollmentState, formData: FormData) => {
    const result = await setStaffEnrollment(prev, formData);
    if (result.ok) {
      setCurrent(result.value ?? null);
      setDevices((prev) => prev.map((d) => d.id === deviceId ? { ...d, enrollmentId: result.value ?? null } : d));
    }
    return result;
  }, initialState);
  const [value, setValue] = useState(enrollmentId ?? "");
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [unlinkError, setUnlinkError] = useState<string | null>(null);
  const [unlinking, startUnlink] = useTransition();
  useEffect(() => {
    let active = true;
    void getStaffDeviceEnrollmentOptions(membershipId).then((options) => {
      if (!active) return;
      setDevices(options); setDeviceId(options[0]?.id ?? "");
      setValue(options[0]?.enrollmentId ?? ""); setCurrent(options[0]?.enrollmentId ?? null);
    }).catch(() => { if (active) setUnlinkError("Couldn't read the linked devices. Try again."); });
    return () => { active = false; };
  }, [membershipId]);

  return (
    <div className="flex flex-col gap-1.5 border-t border-line pt-3.5">
      <span className="text-[9.5px] font-bold uppercase tracking-[0.12em] text-mute">eSSL Enrollment ID</span>
      <form action={formAction} className="flex flex-col gap-2">
        <input type="hidden" name="membershipId" value={membershipId} />
        <input type="hidden" name="deviceId" value={deviceId} />
        <Select aria-label="Device for this team member's ID" value={deviceId}
          options={devices.map((d) => ({ value: d.id, label: d.label }))}
          onChange={(id) => {
            setDeviceId(id); setValue(devices.find((d) => d.id === id)?.enrollmentId ?? "");
            setCurrent(devices.find((d) => d.id === id)?.enrollmentId ?? null);
          }} />
        <div className="flex gap-2">
          <input
            name="enrollmentId"
            value={value}
            onChange={(e) => setValue(e.target.value)}
            maxLength={32}
            autoComplete="off"
            placeholder="e.g. 1042"
            aria-invalid={Boolean(state.error)}
            aria-describedby={`enrollment-help-${membershipId}`}
            className={`min-w-0 flex-1 border-[1.5px] bg-paper px-3 py-2.5 text-[13px] text-ink outline-none focus:border-ink ${state.error ? "border-accent" : "border-line"}`}
          />
          <Button
            type="submit"
            variant="secondary"
            icon={SaveIcon}
            pending={pending}
            pendingLabel="Saving…"
            disabled={!deviceId || value.trim() === (current ?? "")}
          >
            Save
          </Button>
        </div>
        <span id={`enrollment-help-${membershipId}`} className="text-[10.5px] text-mute">
          Enter this person&rsquo;s ID on the selected device. The device&rsquo;s users must have been read first.
        </span>
        {state.error ? <p className="text-[11.5px] font-medium text-accent">{state.error}</p> : null}
        {state.ok ? <p className="text-[11.5px] font-medium text-ink">Saved.</p> : null}
      </form>
      {current ? (
        <Button variant="text" size="sm" icon={UnlinkIcon} onClick={() => setConfirmOpen(true)} className="w-fit">
          Unlink all device IDs
        </Button>
      ) : null}
      {unlinkError ? <p className="text-[11.5px] font-medium text-accent">{unlinkError}</p> : null}
      <ConfirmSheet
        open={confirmOpen}
        onClose={() => setConfirmOpen(false)}
        eyebrow="Smart Access"
        title="Unlink all device IDs?"
        confirmLabel="Unlink"
        pendingLabel="Unlinking…"
        tone="danger"
        icon={UnlinkIcon}
        pending={unlinking}
        onConfirm={() =>
          startUnlink(async () => {
            const result = await unlinkStaffEnrollment(membershipId);
            setUnlinkError(result.error);
            if (!result.error) {
              setValue("");
              setCurrent(null);
              setDevices((prev) => prev.map((d) => ({ ...d, enrollmentId: null })));
              setConfirmOpen(false);
              router.refresh();
            }
          })
        }
      >
        <p className="flex gap-2 text-[12.5px] leading-relaxed text-ink">
          <BiometricIcon size={16} aria-hidden className="mt-0.5 flex-shrink-0 text-mute" />
          MyFitDesk will stop matching new check-ins from this team member&rsquo;s device IDs. Their enrollment on the eSSL device itself is
          not deleted, and past check-ins are kept.
        </p>
      </ConfirmSheet>
    </div>
  );
}
