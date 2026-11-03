"use server";

import { revalidatePath } from "next/cache";
import { after } from "next/server";
import { z } from "zod";
import { getSessionContext } from "@/core/auth/get-session-context";
import { billingWriteError } from "@/core/auth/billing-guard";
import { createClient } from "@/core/db/server-client";
import { checkRateLimit } from "@/core/rate-limit";
import { DEVICE_OFFLINE_MESSAGE } from "./enrollment-panel";
import { signalRelayDesk } from "./signal-relay-desk";
import { staffEnrollmentErrorMessage, type StaffCredentialKey, type StaffDeviceRow } from "./staff-door";

export type StaffDoorResult = {
  error: string | null;
  devices?: StaffDeviceRow[];
  /** Not a failure: waiting on MyFitDesk reading the device's users first. */
  notice?: string;
};

const idSchema = z.string().uuid();

async function loadDevices(
  supabase: Awaited<ReturnType<typeof createClient>>,
  membershipId: string,
): Promise<StaffDeviceRow[] | null> {
  const { data, error } = await supabase.rpc("list_staff_devices", { p_staff_membership_id: membershipId });
  if (error) return null;
  return (data ?? []).map((d) => ({
    deviceId: d.device_id,
    label: d.label,
    branchName: d.branch_name,
    online: d.online,
    enrollmentId: d.enrollment_id,
    enabled: d.enabled,
    isPresent: d.is_present,
    faceStatus: d.face_status,
    fingerprintStatus: d.fingerprint_status,
    removalPending: d.removal_pending,
  }));
}

/** The devices a team member can be enrolled on and what each holds. Owner only (the database checks too). */
export async function getStaffDoorAccess(membershipId: string): Promise<StaffDoorResult> {
  if (!idSchema.safeParse(membershipId).success) return { error: "Team member not found." };
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can set up door access for the team." };
  const supabase = await createClient();
  const devices = await loadDevices(supabase, membershipId);
  if (!devices) return { error: "Couldn't read the devices. Try again in a moment." };
  return { error: null, devices };
}

/**
 * Asks one device to enrol a team member's face or fingerprint. The database builds the device command
 * (nothing here supplies one), gives the person their own ID on that device the first time, and creates
 * them on the device first. No dates are involved: a team member's access has no expiry.
 */
export async function requestStaffEnrollment(
  membershipId: string,
  credential: StaffCredentialKey,
  deviceId: string,
): Promise<StaffDoorResult> {
  if (!idSchema.safeParse(membershipId).success || !idSchema.safeParse(deviceId).success || !["face", "fingerprint"].includes(credential)) {
    return { error: "Choose a device and try again." };
  }
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can set up door access for the team." };
  const billingError = billingWriteError(ctx);
  if (billingError) return { error: billingError };
  if (!(await checkRateLimit(`staff-enroll:${ctx.organization.id}`, 30, 60_000))) {
    return { error: "That's a lot of requests. Wait a minute and try again." };
  }

  const supabase = await createClient();
  // A scan needs the person at the device, so refuse a device that is not connected before saving anything.
  const before = await loadDevices(supabase, membershipId);
  const target = before?.find((d) => d.deviceId === deviceId);
  if (target && !target.online) return { error: DEVICE_OFFLINE_MESSAGE };

  const [queued, device] = await Promise.all([
    supabase.rpc("queue_staff_biometric_command", {
      p_kind: credential === "face" ? "enroll_face" : "enroll_fingerprint",
      p_device_id: deviceId,
      p_staff_membership_id: membershipId,
      p_finger_id: 0,
    }),
    supabase.from("biometric_devices").select("serial").eq("id", deviceId).maybeSingle(),
  ]);

  if (queued.error?.code === "55000") {
    // MyFitDesk has not read this device's users yet, so it cannot pick an ID nobody else holds. Read them
    // now (read-only); the owner tries again in a moment.
    const sync = await supabase.rpc("queue_biometric_command", { p_kind: "sync_users", p_device_id: deviceId });
    const serial = device.data?.serial;
    if (!sync.error && serial) after(() => signalRelayDesk(serial));
    return {
      error: null,
      notice: "MyFitDesk is reading the existing users so this person gets an ID nobody else has. This can take about a minute. When it finishes, choose Enrol again.",
      devices: (await loadDevices(supabase, membershipId)) ?? undefined,
    };
  }
  if (queued.error) return { error: staffEnrollmentErrorMessage(queued.error) };

  const serial = device.data?.serial;
  if (serial) after(() => signalRelayDesk(serial));
  return { error: null, devices: (await loadDevices(supabase, membershipId)) ?? undefined };
}

/**
 * Takes a team member off one device, or every device, without disabling them. The guarded removal from
 * migration 0160: the device deletes only their ID, and MyFitDesk checks the rest of the list is unchanged.
 */
export async function removeStaffDoorAccess(membershipId: string, deviceId?: string): Promise<StaffDoorResult> {
  if (!idSchema.safeParse(membershipId).success || (deviceId && !idSchema.safeParse(deviceId).success)) {
    return { error: "Team member not found." };
  }
  const ctx = await getSessionContext();
  if (ctx.role !== "owner") return { error: "Only an owner can change door access." };
  // Taking access away is an account-security action, so it stays available on a lapsed subscription
  // (the same rule as disabling someone).
  const supabase = await createClient();
  const { error } = await supabase.rpc("remove_staff_door_access", {
    p_staff_membership_id: membershipId,
    p_device_id: deviceId ?? null,
  });
  if (error) return { error: staffEnrollmentErrorMessage(error) };
  revalidatePath("/dashboard/staff");
  return { error: null, devices: (await loadDevices(supabase, membershipId)) ?? undefined };
}
