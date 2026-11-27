"use client";

import { useCallback, useEffect, useRef, useState, useTransition } from "react";
import { createClient } from "@/core/db/browser-client";
import {
  cancelMemberEnrollment,
  getMemberDeviceStatusAction,
  getMemberEnrollmentPanelAction,
  linkDeviceIdToMember,
  prepareDeviceForEnrollment,
  removeMemberDeviceEnrollment,
  requestMemberEnrollment,
  syncMemberDoorAccess,
  type EnrollmentPanelResult,
} from "./actions";
import {
  AUTO_RETRY_MAX,
  AUTO_RETRY_MS,
  DEVICE_OFFLINE_MESSAGE,
  canEnrollCredential,
  credentialView,
  deviceCredentials,
  needsPolling,
  panelForDevice,
  pickDevice,
  withDeviceStatus,
  type CredentialAction,
  type CredentialKey,
  type CredentialView,
  type EnrollmentPanelData,
} from "./enrollment-panel";

/** The calls enrollment makes. Real ones by default; a preview or test can supply its own. */
export type EnrollmentApi = {
  poll(memberId: string): Promise<EnrollmentPanelResult>;
  request(memberId: string, credential: CredentialKey, deviceId: string): Promise<EnrollmentPanelResult>;
  cancel(memberId: string, commandId: string): Promise<EnrollmentPanelResult>;
  link(memberId: string, enrollmentId: string, deviceId?: string): Promise<EnrollmentPanelResult>;
  remove?(memberId: string, deviceId: string): Promise<EnrollmentPanelResult>;
  /** Optional: ask for the device's users to be read ahead of time. */
  prepare?(deviceId: string): Promise<void>;
  syncAccess?(memberId: string, deviceId: string): Promise<EnrollmentPanelResult>;
  /** Optional: just which devices are connected, asked often so the status stays live. Null when it could not be read. */
  deviceStatus?(memberId: string): Promise<Array<{ id: string; online: boolean }> | null>;
};

/** Where the screen speaks up: a toast in the app, left out in a preview (the message then shows as the screen's error). */
export type EnrollmentNotify = {
  offline(message: string): void;
  backOnline(deviceLabel: string): void;
};

export const realEnrollmentApi: EnrollmentApi = {
  deviceStatus: getMemberDeviceStatusAction,
  poll: getMemberEnrollmentPanelAction,
  request: requestMemberEnrollment,
  cancel: cancelMemberEnrollment,
  link: linkDeviceIdToMember,
  remove: removeMemberDeviceEnrollment,
  prepare: prepareDeviceForEnrollment,
  syncAccess: syncMemberDoorAccess,
};

// Realtime handles normal device replies; this covers a missed socket event.
const POLL_MS = 15_000;

// Whether the device is connected is not in any table a staff member can subscribe to, so it is asked.
// Quickly while it is down, so "back online" shows within seconds; more gently while it is up.
const STATUS_POLL_OFFLINE_MS = 2_000;
const STATUS_POLL_ONLINE_MS = 10_000;

/** A credential whose request is waiting for MyFitDesk to finish reading the device's users. */
const READING_VIEW: CredentialView = {
  headline: "Reading device",
  detail: "Checking the device first",
  tone: "busy",
  busy: true,
  action: null,
  cancelCommandId: null,
};

const QUEUED_VIEW: CredentialView = {
  headline: "Sending to device",
  detail: "The request is saved. The device will ask for the scan as soon as it collects the command.",
  tone: "busy", busy: true, action: null, cancelCommandId: null,
};

/**
 * Everything device enrollment needs to stay live for one member: the panel data, the realtime
 * and polling refresh, the "reading the device first" retry loop, and the requests themselves.
 * Shared by the profile's Device enrollment panel and the Enroll screen, so the two can never
 * disagree about where a credential stands.
 *
 * The first enrollment on a device whose users MyFitDesk has not read yet is not refused: the
 * server starts reading them, and this tries again every few seconds until the device has
 * answered (`autoRequest` starts that for credentials already asked for).
 */
export function useMemberEnrollment({
  memberId,
  initial,
  initialDeviceId,
  canAct,
  timeZone,
  autoRequest = [],
  api = realEnrollmentApi,
  notify,
}: {
  memberId: string;
  initial: EnrollmentPanelData;
  initialDeviceId?: string;
  /** False for a trainer: they can see where enrollment stands, not change it. */
  canAct: boolean;
  timeZone: string;
  /** Credentials already asked for, waiting on the device's users being read. */
  autoRequest?: CredentialKey[];
  api?: EnrollmentApi;
  notify?: EnrollmentNotify;
}) {
  const [panel, setPanel] = useState(initial);
  const [deviceId, setDeviceId] = useState<string | null>(initialDeviceId ?? null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(autoRequest.length > 0 ? "Reading the users on the device first. This starts by itself." : null);
  const [waiting, setWaiting] = useState<CredentialKey[]>(autoRequest);
  const [attempt, setAttempt] = useState(0);
  const [confirming, setConfirming] = useState<CredentialKey | null>(null);
  const [candidateId, setCandidateId] = useState("");
  const [working, startWork] = useTransition();
  const [localQueued, setLocalQueued] = useState<Array<{ deviceId: string; credential: CredentialKey; commandId: string; startedAt: number }>>([]);
  const [clock, setClock] = useState(() => Date.now());
  const inFlight = useRef(false);
  const refreshAgain = useRef(false);

  const device = pickDevice(panel.devices, deviceId);
  const supported = deviceCredentials(device);
  const selectedPanel = panelForDevice(panel, device?.id ?? null);
  const hasId = Boolean(selectedPanel.enrollmentId);
  const removalPending = Boolean(selectedPanel.removalPending);
  const polling = needsPolling(panel) || localQueued.length > 0;

  const notifyRef = useRef(notify);
  useEffect(() => {
    notifyRef.current = notify;
  }, [notify]);

  // Keep "connected" live without a refresh: ask for just the device list on a short timer, and only
  // while this tab is showing. An unreadable answer (null) leaves what is on screen alone.
  const hasDevices = panel.devices.length > 0;
  const statusEvery = device && !device.online ? STATUS_POLL_OFFLINE_MS : STATUS_POLL_ONLINE_MS;
  useEffect(() => {
    if (!api.deviceStatus || !hasDevices) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const tick = async () => {
      if (document.visibilityState === "visible") {
        try {
          const status = await api.deviceStatus!(memberId);
          if (!cancelled && status) setPanel((prev) => withDeviceStatus(prev, status));
        } catch {
          // The next tick tries again.
        }
      }
      if (!cancelled) timer = setTimeout(tick, statusEvery);
    };
    timer = setTimeout(tick, statusEvery);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [api, memberId, hasDevices, statusEvery]);

  // Say so once when the device being used comes back, from whichever read noticed it first.
  const seenOnline = useRef<Record<string, boolean>>({});
  useEffect(() => {
    for (const d of panel.devices) {
      const before = seenOnline.current[d.id];
      seenOnline.current[d.id] = d.online;
      if (before === false && d.online && d.id === device?.id) notifyRef.current?.backOnline(d.label);
    }
  }, [panel.devices, device?.id]);

  /** False, after telling the person, when the device is not connected: a scan needs it. */
  const requireOnline = () => {
    if (!device || device.online) return true;
    if (notifyRef.current) notifyRef.current.offline(DEVICE_OFFLINE_MESSAGE);
    else setError(DEVICE_OFFLINE_MESSAGE);
    return false;
  };

  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => setClock(Date.now()), 5_000);
    return () => clearInterval(timer);
  }, [polling]);

  useEffect(() => {
    if (localQueued.length === 0) return;
    const timer = setTimeout(() => {
      setError("Couldn't confirm the device status. Refresh the page before trying again.");
      setLocalQueued((prev) => prev.filter((item) => Date.now() - item.startedAt < 20_000));
    }, Math.max(0, Math.min(...localQueued.map((item) => item.startedAt + 20_000)) - Date.now()));
    return () => clearTimeout(timer);
  }, [localQueued]);

  // A member with no number yet will need the device's users read before the first enrollment.
  // Ask for that now, once, so it is done by the time someone presses enroll.
  const preparedFor = useRef<string | null>(null);
  // A confirmed member/device ID can be retried directly. The full user read is
  // only needed before assigning an ID to a new member.
  const deviceToPrepare = canAct && !hasId ? (device?.id ?? null) : null;
  useEffect(() => {
    if (!deviceToPrepare || preparedFor.current === deviceToPrepare) return;
    preparedFor.current = deviceToPrepare;
    void api.prepare?.(deviceToPrepare)?.catch(() => {});
  }, [deviceToPrepare, api]);

  const refresh = useCallback(async () => {
    if (inFlight.current) {
      refreshAgain.current = true;
      return;
    }
    inFlight.current = true;
    try {
      do {
        refreshAgain.current = false;
        const result = await api.poll(memberId);
        if (result.panel) {
          setPanel(result.panel);
          setLocalQueued((prev) => {
            const remaining = prev.filter((item) => {
              const state = panelForDevice(result.panel!, item.deviceId);
              const credential = state.credentials[item.credential];
              return !state.commands.some((command) => command.id === item.commandId)
                && credential.status !== "failed"
                && !credential.lastAttemptFailed
                && credential.status !== "enrolled";
            });
            return remaining.length === prev.length ? prev : remaining;
          });
        }
      } while (refreshAgain.current);
    } catch {
      // The next tick tries again.
    } finally {
      inFlight.current = false;
    }
  }, [api, memberId]);

  // Another copy of this panel may have moved on since this one's data was read, so ask once as it opens.
  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => clearTimeout(timer);
  }, [refresh]);

  // The device writes credential results to biometric_device_enrollments. Listen
  // for this member only, then fetch the complete RLS-scoped panel so command
  // and credential state arrive together. A quiet poll remains as a fallback.
  useEffect(() => {
    const supabase = createClient();
    let channel: ReturnType<typeof supabase.channel> | null = null;
    let cancelled = false;
    let debounce: ReturnType<typeof setTimeout> | null = null;
    const onChange = () => {
      if (cancelled || document.visibilityState !== "visible") return;
      if (debounce) clearTimeout(debounce);
      debounce = setTimeout(() => void refresh(), 250);
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void refresh();
    };
    document.addEventListener("visibilitychange", onVisible);
    void supabase.realtime.setAuth().then(() => {
      if (cancelled) return;
      channel = supabase.channel(`rt:member-enrollment:${memberId}`)
        .on("postgres_changes", {
          event: "INSERT", schema: "public", table: "biometric_device_enrollments",
          filter: `member_id=eq.${memberId}`,
        }, onChange)
        .on("postgres_changes", {
          event: "UPDATE", schema: "public", table: "biometric_device_enrollments",
          filter: `member_id=eq.${memberId}`,
        }, onChange)
        .subscribe((status) => {
          // Close the gap between the first panel read and the socket joining.
          if (status === "SUBSCRIBED") void refresh();
        });
    }).catch(() => {});
    return () => {
      cancelled = true;
      if (debounce) clearTimeout(debounce);
      document.removeEventListener("visibilitychange", onVisible);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [memberId, refresh]);

  useEffect(() => {
    if (!polling) return;
    const timer = setInterval(() => {
      if (document.visibilityState === "visible") void refresh();
    }, POLL_MS);
    return () => clearInterval(timer);
  }, [polling, refresh]);

  const apply = useCallback((result: EnrollmentPanelResult) => {
    setError(result.error);
    if (result.panel) setPanel(result.panel);
  }, []);

  // Take what a request answered: a notice means "reading the device, ask again", anything else ends the wait.
  const settle = useCallback(
    (credential: CredentialKey, result: EnrollmentPanelResult, targetDeviceId: string) => {
      apply(result);
      if (result.queuedCommandId) {
        setLocalQueued((prev) => [...prev.filter((item) => item.deviceId !== targetDeviceId || item.credential !== credential),
          { deviceId: targetDeviceId, credential, commandId: result.queuedCommandId!, startedAt: Date.now() }]);
      }
      if (result.notice) {
        setNotice(result.notice);
        setWaiting((prev) => (prev.includes(credential) ? prev : [...prev, credential]));
      } else {
        setNotice(null);
        setWaiting((prev) => prev.filter((c) => c !== credential));
      }
    },
    [apply],
  );

  // While something is waiting on the device's users being read, try the first one again every few
  // seconds, a limited number of times.
  const deviceIdForRetry = device?.id ?? null;
  const retryCredential = waiting.find((key) => canEnrollCredential(device, key));
  useEffect(() => {
    if (!retryCredential || !deviceIdForRetry) return;
    const credential = retryCredential;
    const timer = setTimeout(async () => {
      let stillReading = false;
      try {
        const result = await api.request(memberId, credential, deviceIdForRetry);
        settle(credential, result, deviceIdForRetry);
        stillReading = Boolean(result.notice);
      } catch {
        stillReading = true; // a network blip: try again on the next round
      }
      const next = attempt + 1;
      if (stillReading && next >= AUTO_RETRY_MAX) {
        setError("The device did not finish its ID check within a minute. Try the enrollment again.");
        setNotice(null);
        setWaiting([]);
        setAttempt(0);
      } else {
        setAttempt(stillReading ? next : 0);
      }
    }, AUTO_RETRY_MS);
    return () => clearTimeout(timer);
  }, [retryCredential, attempt, deviceIdForRetry, api, memberId, settle]);

  const enroll = (credential: CredentialKey) => {
    if (!device || !canEnrollCredential(device, credential) || !requireOnline()) return;
    setError(null);
    setAttempt(0);
    startWork(async () => {
      try {
        settle(credential, await api.request(memberId, credential, device.id), device.id);
        void refresh();
      } catch {
        setError("Couldn't reach MyFitDesk. Check your connection and try again.");
      }
      setConfirming(null);
    });
  };

  /** Ask the device for several credentials one after another; it works through them in order. */
  const enrollMany = (credentials: readonly CredentialKey[], onSettled?: () => void) => {
    const supportedRequests = credentials.filter((key) => canEnrollCredential(device, key));
    if (!device || supportedRequests.length === 0 || !requireOnline()) return;
    setError(null);
    setAttempt(0);
    startWork(async () => {
      for (const credential of supportedRequests) {
        try {
          settle(credential, await api.request(memberId, credential, device.id), device.id);
        } catch {
          setError("Couldn't reach MyFitDesk. Check your connection and try again.");
          break;
        }
      }
      void refresh();
      onSettled?.();
    });
  };

  const cancel = (commandId: string) => {
    setError(null);
    startWork(async () => {
      try {
        apply(await api.cancel(memberId, commandId));
      } catch {
        setError("Couldn't reach MyFitDesk. Check your connection and try again.");
      }
    });
  };

  /** Withdraw several waiting requests, one after another. */
  const cancelMany = (commandIds: readonly string[], onSettled?: () => void) => {
    setError(null);
    startWork(async () => {
      for (const commandId of commandIds) {
        try {
          apply(await api.cancel(memberId, commandId));
        } catch {
          setError("Couldn't reach MyFitDesk. Check your connection and try again.");
          break;
        }
      }
      onSettled?.();
    });
  };

  const onAction = (credential: CredentialKey, action: CredentialAction) => {
    if (action.kind === "reenroll") setConfirming(credential);
    else enroll(credential);
  };

  const linkExisting = () => {
    if (!device || !selectedPanel.candidates.some((c) => c.enrollmentId === candidateId)) return;
    startWork(async () => {
      try { apply(await api.link(memberId, candidateId, device.id)); }
      catch { setError("Couldn't link the device ID. Try again."); }
    });
  };

  const syncAccess = api.syncAccess
    ? () => {
        if (!device) return;
        startWork(async () => {
          try { apply(await api.syncAccess!(memberId, device.id)); }
          catch { setError("Could not request the access update. Try again."); }
        });
      }
    : null;

  const removeFromDevice = api.remove
    ? () => {
        if (!device || removalPending) return;
        setError(null);
        startWork(async () => {
          try {
            apply(await api.remove!(memberId, device.id));
            void refresh();
          } catch {
            setError("Couldn't remove the old device ID. Try again.");
          }
        });
      }
    : null;

  const selectDevice = (id: string) => {
    setDeviceId(id);
    setCandidateId("");
    setWaiting([]);
    setNotice(null);
    setConfirming(null);
    setError(null);
  };

  const readingView = hasId ? { ...READING_VIEW, detail: "Checking device users" } : READING_VIEW;
  const credentialViews = supported.map((key) => ({
    key,
    canEnroll: canEnrollCredential(device, key),
    view: key === "card" && device?.remoteCardEnrollment === false && selectedPanel.credentials.card.status !== "enrolled"
      ? { headline: "Enroll at terminal", detail: "Add the RFID card from the terminal’s User Management menu.",
          tone: "idle" as const, busy: false, action: null, cancelCommandId: null }
      : waiting.includes(key)
      ? readingView
      : localQueued.some((item) => item.deviceId === device?.id && item.credential === key)
        ? QUEUED_VIEW
      : credentialView(key, selectedPanel.credentials[key], {
          canAct: canAct && canEnrollCredential(device, key) && !removalPending,
          timeZone,
          commands: selectedPanel.commands,
          now: new Date(clock),
        }),
  }));
  const noDevice = panel.devices.length === 0;
  const deviceOptions = panel.devices.map((d) => ({ value: d.id, label: `${d.label} (${d.branchName})` }));

  return {
    panel, device, selectedPanel, hasId, removalPending, credentialViews, noDevice, deviceOptions,
    error, notice, waiting, working, confirming, setConfirming, candidateId, setCandidateId,
    enroll, enrollMany, cancel, cancelMany, onAction, linkExisting, syncAccess, removeFromDevice, selectDevice, requireOnline,
  };
}
