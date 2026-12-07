"use client";

import { useState } from "react";
import type { BulkReminderCategory } from "@/core/membership/status";
import type {
  BroadcastMember,
  BulkCategoryCounts,
  BulkMessageTemplates,
  BulkRunRow,
  ChannelAvailability,
  CommunicationGroup,
} from "@/features/communications/queries";
import type { LiveWhatsAppTemplate } from "@/features/whatsapp/live-templates";
import { BroadcastActivitySection, type ActivityTab } from "./BroadcastActivitySection";
import { CreateAudienceSection } from "./CreateAudienceSection";
import { QuickReminders } from "./QuickReminders";
import { SendBroadcastSection } from "./SendBroadcastSection";
import { WorkspaceSection } from "./WorkspaceSection";

function scrollToSection(id: string) {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document.getElementById(id)?.scrollIntoView({ block: "start", behavior: reduce ? "auto" : "smooth" });
}

/**
 * The whole Broadcast tab as one communication workspace: build an audience,
 * send it a message, then watch what happened. The only state shared between
 * the three sections is which audience is selected and which activity tab is
 * showing, so "Use audience" and "I just sent something" can move the page
 * along without the sections knowing about each other.
 */
export function BroadcastWorkspace({
  groups,
  members,
  membersTruncated,
  templates,
  templateError,
  upcoming,
  history,
  gymName,
  branchName,
  timezone,
  reminders,
}: {
  groups: CommunicationGroup[];
  members: BroadcastMember[];
  membersTruncated: boolean;
  templates: LiveWhatsAppTemplate[];
  templateError: string | null;
  upcoming: BulkRunRow[];
  history: BulkRunRow[];
  gymName: string;
  branchName: string;
  timezone: string;
  reminders: {
    counts: Record<BulkReminderCategory, BulkCategoryCounts>;
    availability: ChannelAvailability;
    templates: BulkMessageTemplates;
    whatsappCredits: { balance: number; rate: number };
  };
}) {
  const [selectedGroupId, setSelectedGroupId] = useState("");
  const [activityTab, setActivityTab] = useState<ActivityTab>(upcoming.length > 0 ? "upcoming" : "history");

  return (
    <div className="flex flex-col gap-10">
      <WorkspaceSection
        id="create-audience"
        step={1}
        title="Create audience"
        description="Group the members you want to reach. Save it once and reuse it for every broadcast."
      >
        <CreateAudienceSection
          groups={groups}
          members={members}
          membersTruncated={membersTruncated}
          timezone={timezone}
          selectedGroupId={selectedGroupId}
          onUseAudience={(id) => {
            setSelectedGroupId(id);
            scrollToSection("send-broadcast");
          }}
          onAudienceCreated={(id) => setSelectedGroupId(id)}
          onAudienceDeleted={(id) => setSelectedGroupId((current) => (current === id ? "" : current))}
        />
      </WorkspaceSection>

      <WorkspaceSection
        id="send-broadcast"
        step={2}
        title="Send a broadcast"
        description="Choose an audience, select a message, and review before sending."
      >
        <SendBroadcastSection
          groups={groups}
          members={members}
          templates={templates}
          templateError={templateError}
          gymName={gymName}
          branchName={branchName}
          timezone={timezone}
          selectedGroupId={groups.some((g) => g.id === selectedGroupId) ? selectedGroupId : ""}
          onSelectGroup={setSelectedGroupId}
          onSent={(kind) => {
            setActivityTab(kind === "schedule" ? "upcoming" : "history");
            scrollToSection("broadcast-activity");
          }}
          quickReminders={
            <QuickReminders
              counts={reminders.counts}
              availability={reminders.availability}
              templates={reminders.templates}
              whatsappTemplates={templates}
              gymName={gymName}
              branchName={branchName}
              whatsappCredits={reminders.whatsappCredits}
            />
          }
        />
      </WorkspaceSection>

      <WorkspaceSection
        id="broadcast-activity"
        step={3}
        title="Broadcast activity"
        description="What's scheduled to go out, and how past broadcasts performed."
      >
        <BroadcastActivitySection upcoming={upcoming} history={history} groups={groups} tab={activityTab} onTabChange={setActivityTab} />
      </WorkspaceSection>
    </div>
  );
}
