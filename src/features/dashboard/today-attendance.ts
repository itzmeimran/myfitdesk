export type TodayAttendanceEvent = { memberId: string; timestamp: string };
export type TodayAttendanceMember = { id: string; name: string };

/** Accept real calendar dates up to the branch's current day. */
export function resolveAttendanceDate(value: string | string[] | undefined, today: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value > today) return today;
  const date = new Date(`${value}T00:00:00Z`);
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : today;
}

export type TodayAttendanceSummary = {
  uniqueMembers: number;
  hourly: { hour: number; label: string; count: number }[];
  arrivals: { memberId: string; name: string; firstAt: string; timeLabel: string }[];
};

/**
 * One member contributes once: their earliest accepted punch in the branch's
 * local day. Later scans remain in the raw audit table, but cannot inflate the
 * Overview total or any hourly bucket.
 */
export function buildTodayAttendance(
  events: TodayAttendanceEvent[],
  members: TodayAttendanceMember[],
  timeZone: string,
): TodayAttendanceSummary {
  const firstByMember = new Map<string, string>();
  for (const event of events) {
    const current = firstByMember.get(event.memberId);
    if (!current || event.timestamp < current) firstByMember.set(event.memberId, event.timestamp);
  }

  const names = new Map(members.map((member) => [member.id, member.name]));
  const hourFormatter = new Intl.DateTimeFormat("en-GB", { hour: "numeric", hourCycle: "h23", timeZone });
  const timeFormatter = new Intl.DateTimeFormat("en-IN", { hour: "numeric", minute: "2-digit", hour12: true, timeZone });
  const hourlyCounts = Array.from({ length: 24 }, () => 0);

  const arrivals = [...firstByMember.entries()].map(([memberId, firstAt]) => {
    const hour = Number(hourFormatter.format(new Date(firstAt)));
    if (Number.isInteger(hour) && hour >= 0 && hour <= 23) hourlyCounts[hour] += 1;
    return {
      memberId,
      name: names.get(memberId) ?? "Unknown member",
      firstAt,
      timeLabel: timeFormatter.format(new Date(firstAt)),
    };
  }).sort((a, b) => b.firstAt.localeCompare(a.firstAt));

  return {
    uniqueMembers: arrivals.length,
    hourly: hourlyCounts.map((count, hour) => ({
      hour,
      label: `${hour % 12 || 12} ${hour < 12 ? "AM" : "PM"}`,
      count,
    })),
    arrivals,
  };
}
