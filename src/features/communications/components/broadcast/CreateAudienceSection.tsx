"use client";

import { useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { useToast } from "@/components/Toast";
import { Badge } from "@/components/Badge";
import { ActionMenu } from "@/components/ActionMenu";
import { ConfirmSheet } from "@/components/ConfirmSheet";
import { EmptyState } from "@/components/EmptyState";
import { ButtonLabel } from "@/components/ButtonLabel";
import { BTN_PRIMARY, BTN_SECONDARY, BTN_SECONDARY_SM } from "@/core/ui/button-styles";
import { ConfirmIcon, CopyIcon, DeleteIcon, EditIcon, NextIcon, BackIcon, GroupsIcon } from "@/core/ui/icons";
import { ICON_SIZE } from "@/core/ui/icon-size";
import type { BroadcastMember, CommunicationGroup } from "@/features/communications/queries";
import {
  createCommunicationGroup,
  deleteCommunicationGroup,
  duplicateCommunicationGroup,
  updateCommunicationGroup,
} from "@/features/communications/broadcast-actions";
import { formatUpdated, normalizeAudienceName, pluralize, validateAudienceName } from "@/features/communications/broadcast-ui";
import { AudienceMemberPicker } from "./AudienceMemberPicker";
import { FieldLabel, INPUT_CLASS } from "./WorkspaceSection";

type Step = "name" | "members" | "review";

const STEPS: { id: Step; label: string }[] = [
  { id: "name", label: "Name" },
  { id: "members", label: "Members" },
  { id: "review", label: "Review" },
];

/**
 * Section 1 — a guided audience builder (name → members → review) above the
 * list of saved audiences. Member selection stays locked until the name is
 * valid, so an owner can never start ticking people for an audience that has
 * nothing to be saved as. Editing an existing audience re-enters the same flow
 * at the members step.
 */
export function CreateAudienceSection({
  groups,
  members,
  membersTruncated,
  timezone,
  selectedGroupId,
  onUseAudience,
  onAudienceCreated,
  onAudienceDeleted,
}: {
  groups: CommunicationGroup[];
  members: BroadcastMember[];
  membersTruncated: boolean;
  timezone: string;
  selectedGroupId: string;
  onUseAudience: (groupId: string) => void;
  onAudienceCreated: (groupId: string) => void;
  onAudienceDeleted: (groupId: string) => void;
}) {
  const router = useRouter();
  const toast = useToast();
  const nameId = useId();
  const nameErrorId = useId();
  const nameInputRef = useRef<HTMLInputElement>(null);

  const [step, setStep] = useState<Step>("name");
  const [name, setName] = useState("");
  const [nameError, setNameError] = useState<string | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CommunicationGroup | null>(null);
  const [deleting, setDeleting] = useState(false);
  const savingRef = useRef(false);

  const memberById = useMemo(() => new Map(members.map((m) => [m.id, m])), [members]);
  const selectedNames = useMemo(
    () =>
      [...selected]
        .map((id) => memberById.get(id)?.name)
        .filter((n): n is string => Boolean(n))
        .sort((a, b) => a.localeCompare(b)),
    [selected, memberById],
  );
  const editing = editingId ? groups.find((g) => g.id === editingId) ?? null : null;

  function reset() {
    setStep("name");
    setName("");
    setNameError(null);
    setSelected(new Set());
    setEditingId(null);
  }

  function continueFromName(event: React.FormEvent) {
    event.preventDefault();
    const error = validateAudienceName(name, groups, editingId);
    if (error) {
      setNameError(error);
      nameInputRef.current?.focus();
      return;
    }
    setNameError(null);
    setName(normalizeAudienceName(name));
    setStep("members");
  }

  function startEditing(group: CommunicationGroup) {
    setEditingId(group.id);
    setName(group.name);
    setNameError(null);
    // Only members the selector can offer; anyone no longer active or on this
    // branch drops out of the audience when it is saved.
    setSelected(new Set(group.memberIds.filter((id) => memberById.has(id))));
    setStep("members");
    document.getElementById("create-audience")?.scrollIntoView({ block: "start", behavior: "smooth" });
  }

  async function save() {
    if (savingRef.current) return;
    savingRef.current = true;
    setSaving(true);
    try {
      const memberIds = [...selected];
      const result = editingId
        ? await updateCommunicationGroup({ groupId: editingId, name, memberIds })
        : await createCommunicationGroup({ name, memberIds });
      if (!result.ok) {
        // A name clash found by the server goes back to the name step, where
        // the field it belongs to is.
        if (result.error.toLowerCase().includes("name")) {
          setNameError(result.error);
          setStep("name");
        } else {
          toast.error(result.error);
        }
        return;
      }
      toast.success(editingId ? result.message : `${result.message} It's ready to use below.`);
      const groupId = result.groupId;
      reset();
      router.refresh();
      if (groupId) onAudienceCreated(groupId);
    } catch {
      toast.error("Couldn't save the audience. Check your connection and try again.");
    } finally {
      savingRef.current = false;
      setSaving(false);
    }
  }

  async function duplicate(group: CommunicationGroup) {
    setBusyId(group.id);
    try {
      const result = await duplicateCommunicationGroup(group.id);
      if (!result.ok) return toast.error(result.error);
      toast.success(result.message);
      router.refresh();
    } catch {
      toast.error("Couldn't duplicate the audience. Check your connection and try again.");
    } finally {
      setBusyId(null);
    }
  }

  async function confirmDelete() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      const result = await deleteCommunicationGroup(deleteTarget.id);
      if (!result.ok) return toast.error(result.error);
      toast.success(result.message);
      if (editingId === deleteTarget.id) reset();
      onAudienceDeleted(deleteTarget.id);
      setDeleteTarget(null);
      router.refresh();
    } catch {
      toast.error("Couldn't delete the audience. Check your connection and try again.");
    } finally {
      setDeleting(false);
    }
  }

  const currentIndex = STEPS.findIndex((s) => s.id === step);

  return (
    <div className="flex flex-col gap-8">
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <ol className="flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-[0.12em]" aria-label="Audience steps">
            {STEPS.map((s, index) => (
              <li
                key={s.id}
                aria-current={s.id === step ? "step" : undefined}
                className={`flex items-center gap-2 ${s.id === step ? "text-ink" : index < currentIndex ? "text-accent" : "text-mute3"}`}
              >
                {index > 0 ? <span aria-hidden className="h-px w-5 bg-line" /> : null}
                <span className="flex items-center gap-1.5">
                  {index < currentIndex ? <ConfirmIcon size={ICON_SIZE.badge} aria-hidden /> : <span aria-hidden>{index + 1}</span>}
                  {s.label}
                </span>
              </li>
            ))}
          </ol>
          {editing ? <Badge tone="warning">Editing {editing.name}</Badge> : null}
        </div>

        {step === "name" ? (
          <form onSubmit={continueFromName} noValidate className="flex max-w-md flex-col gap-3">
            <FieldLabel htmlFor={nameId}>Audience name</FieldLabel>
            <input
              id={nameId}
              ref={nameInputRef}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                if (nameError) setNameError(null);
              }}
              placeholder="e.g. Morning batch members"
              maxLength={80}
              autoComplete="off"
              aria-invalid={nameError ? true : undefined}
              aria-describedby={nameError ? nameErrorId : undefined}
              className={`${INPUT_CLASS} ${nameError ? "border-accent" : ""}`}
            />
            {nameError ? (
              <p id={nameErrorId} role="alert" className="text-[11.5px] font-medium text-accent">
                {nameError}
              </p>
            ) : (
              <p className="text-[11.5px] text-mute">Pick a name you&apos;ll recognise later. You choose the members next.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <button type="submit" className={BTN_PRIMARY}>
                <ButtonLabel icon={NextIcon}>Continue</ButtonLabel>
              </button>
              {editingId ? (
                <button type="button" onClick={reset} className={BTN_SECONDARY}>
                  Cancel
                </button>
              ) : null}
            </div>
          </form>
        ) : step === "members" ? (
          <div className="flex flex-col gap-4">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <div className="min-w-0">
                <p className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">Audience</p>
                <p className="truncate font-display text-[17px]">{name}</p>
              </div>
              <button
                type="button"
                onClick={() => setStep("name")}
                className="py-2 text-[12px] font-bold text-accent underline-offset-2 hover:underline focus-visible:underline focus-visible:outline-none"
              >
                Rename
              </button>
            </div>
            <AudienceMemberPicker members={members} truncated={membersTruncated} selected={selected} onChange={setSelected} />
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={() => setStep("name")} className={BTN_SECONDARY}>
                <ButtonLabel icon={BackIcon}>Back</ButtonLabel>
              </button>
              <button type="button" disabled={selected.size === 0} onClick={() => setStep("review")} className={BTN_PRIMARY}>
                <ButtonLabel icon={NextIcon}>Review audience</ButtonLabel>
              </button>
              {selected.size === 0 ? <span className="text-[11.5px] text-mute">Select at least one member.</span> : null}
              {editingId ? (
                <button type="button" onClick={reset} className="ml-auto text-[12px] font-bold text-mute hover:text-ink">
                  Cancel editing
                </button>
              ) : null}
            </div>
          </div>
        ) : (
          <div className="flex max-w-xl flex-col gap-5">
            <dl className="divide-y divide-line border-y-[1.5px] border-line">
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-[12px] text-mute">Audience</dt>
                <dd className="min-w-0 truncate text-[13px] font-bold">{name}</dd>
              </div>
              <div className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-[12px] text-mute">Members selected</dt>
                <dd className="font-display text-[20px] leading-none">{selected.size.toLocaleString("en-IN")}</dd>
              </div>
              <div className="flex flex-col gap-1 py-3">
                <dt className="text-[12px] text-mute">Including</dt>
                <dd className="text-[12.5px] leading-relaxed">
                  {selectedNames.slice(0, 4).join(", ")}
                  {selectedNames.length > 4 ? <span className="text-mute"> +{selectedNames.length - 4} more</span> : null}
                </dd>
              </div>
            </dl>
            <div className="flex flex-wrap gap-2">
              <button type="button" onClick={() => setStep("members")} disabled={saving} className={BTN_SECONDARY}>
                <ButtonLabel icon={BackIcon}>Back</ButtonLabel>
              </button>
              <button type="button" onClick={save} disabled={saving} className={BTN_PRIMARY}>
                <ButtonLabel icon={ConfirmIcon} pending={saving}>
                  {saving ? "Saving…" : editingId ? "Save changes" : "Create audience"}
                </ButtonLabel>
              </button>
            </div>
          </div>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-3">
          <h3 className="text-[10px] font-bold uppercase tracking-[0.14em] text-mute2">Saved audiences</h3>
          {groups.length > 0 ? <span className="text-[11px] text-mute">{pluralize(groups.length, "audience")}</span> : null}
        </div>

        {groups.length === 0 ? (
          <EmptyState
            icon={GroupsIcon}
            padding="md"
            title="No saved audiences"
            body="Create your first audience to start sending targeted broadcasts."
            className="mt-2"
          />
        ) : (
          <ul className="divide-y divide-line border-y-[1.5px] border-line">
            {groups.map((group) => {
              const inUse = group.id === selectedGroupId;
              return (
                <li key={group.id} className="flex flex-wrap items-center gap-x-3 gap-y-2.5 py-3.5">
                  <div className="min-w-0 flex-1 basis-48">
                    <p className="flex items-center gap-2">
                      <span className="truncate text-[13.5px] font-bold">{group.name}</span>
                      {inUse ? <Badge tone="success">Selected</Badge> : null}
                    </p>
                    <p className="mt-0.5 text-[11.5px] text-mute">
                      {pluralize(group.memberCount, "member")} · {formatUpdated(group.updatedAt, timezone)}
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => onUseAudience(group.id)}
                      aria-label={`Use ${group.name} for a broadcast`}
                      className={BTN_SECONDARY_SM}
                    >
                      Use audience
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditing(group)}
                      aria-label={`Edit ${group.name}`}
                      disabled={busyId === group.id}
                      className={BTN_SECONDARY_SM}
                    >
                      <EditIcon size={ICON_SIZE.button} aria-hidden />
                      Edit
                    </button>
                    <ActionMenu
                      label={`More actions for ${group.name}`}
                      disabled={busyId === group.id}
                      items={[
                        { key: "duplicate", label: "Duplicate", icon: CopyIcon, onSelect: () => duplicate(group) },
                        { key: "delete", label: "Delete", icon: DeleteIcon, danger: true, onSelect: () => setDeleteTarget(group) },
                      ]}
                    />
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <ConfirmSheet
        open={deleteTarget !== null}
        onClose={() => (deleting ? undefined : setDeleteTarget(null))}
        eyebrow="Audience"
        title="Delete this audience?"
        confirmLabel="Delete audience"
        pendingLabel="Deleting…"
        icon={DeleteIcon}
        pending={deleting}
        onConfirm={confirmDelete}
      >
        <p>
          <strong className="text-ink">{deleteTarget?.name}</strong> and its member list will be removed. Your members
          aren&apos;t affected. An audience that&apos;s part of a broadcast already sent or scheduled can&apos;t be
          deleted — you&apos;ll be told if that&apos;s the case.
        </p>
      </ConfirmSheet>
    </div>
  );
}
