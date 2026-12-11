import { createClient } from "@/core/db/browser-client";
type View = {
  p_org: string;
  p_actor: string;
  p_screen: string;
  p_record?: string;
  p_client_event: string;
  p_seen_at: string;
};
const prefix = (org: string, actor: string) => `gym.view.${org}.${actor}.`;
let pending = Promise.resolve();

function send(view: View) {
  return createClient().rpc("record_gym_access", { ...view, p_client: "Web", p_action: "view" });
}

export function flushGymViews(org: string, actor: string) {
  pending = pending.then(async () => {
    const keys = Object.keys(localStorage);
    for (const key of keys.filter(key => key.startsWith(prefix(org, actor)))) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const view = JSON.parse(raw) as View;
      if (view.p_org !== org || view.p_actor !== actor) continue;
      const { error } = await send(view);
      if (error) return;
      localStorage.removeItem(key);
    }
  }).catch(() => { /* The next navigation or reconnect retries persisted views. */ });
  return pending;
}

export async function queueGymView(org: string, actor: string, screen: string, record?: string) {
  const view: View = { p_org: org, p_actor: actor, p_screen: screen, p_record: record,
    p_client_event: crypto.randomUUID(), p_seen_at: new Date().toISOString() };
  try {
    localStorage.setItem(prefix(org, actor) + view.p_client_event, JSON.stringify(view));
  } catch {
    const { error } = await send(view);
    if (error) throw new Error("Gym view could not be recorded");
    return;
  }
  await flushGymViews(org, actor);
}
