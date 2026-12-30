import { isLate, type Adapter, type Item } from "@hub/core";
import type { JobReport, MachineUpdates } from "@hub/adapter-prometheus";

const DAY = 86_400_000;
const when = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const every = (ms: number) => (ms >= 28 * DAY ? "monthly" : ms >= 7 * DAY ? "weekly" : ms >= DAY ? "daily" : `every ${Math.round(ms / 3_600_000)} h`);

/** One job as one item. A late one needs you, as a new item per missed run, so acknowledging one doesn't hide the next. */
export function jobItem(j: JobReport, now: number): Item {
  const late = isLate(j.okAt, j.everyMs, now);
  return {
    id: `jobs:${j.node}:${j.name}:${late ? `late-${j.okAt}` : "ok"}`,
    source: "jobs",
    kind: "alert",
    title: `${j.name}: ${j.node}`,
    context: j.okAt ? `last good run ${when.format(j.okAt)}` : "it has never reported a good run",
    time: new Date(j.okAt || now).toISOString(),
    status: late ? "slow" : "up",
    statusLabel: late ? "Late" : "On time",
    route: late ? "needs_action" : "fyi",
    actions: [],
    href: "/automations",
    meta: { when: every(j.everyMs) },
  };
}

/** A machine that needs a restart to finish its updates; null when it doesn't. */
function restartItem(m: MachineUpdates): Item | null {
  if (!m.restartSince) return null;
  return {
    id: `jobs:${m.node}:restart-${m.restartSince}`,
    source: "jobs",
    kind: "alert",
    title: `System updates: ${m.node}`,
    context: `since ${when.format(m.restartSince)}, to finish the installed updates${m.waiting ? ` · ${m.waiting} more wait` : ""}`,
    time: new Date(m.restartSince).toISOString(),
    status: "slow",
    statusLabel: "Restart needed",
    route: "needs_action",
    actions: [],
    href: "/automations",
    meta: { when: "" },
  };
}

/** Jobs on the machines (disk checks, updates, practice restores). Only what needs you goes to the Inbox. */
export function createJobsAdapter(
  reports: () => Promise<{ jobs: JobReport[]; updates: MachineUpdates[] }>,
  now: () => number = Date.now,
): Adapter & { all(): Promise<Item[]> } {
  const all = async () => {
    const { jobs, updates } = await reports();
    return [...updates.flatMap((m) => restartItem(m) ?? []), ...jobs.map((j) => jobItem(j, now())).sort((a, b) => a.title.localeCompare(b.title))];
  };
  return {
    id: "jobs",
    name: "Jobs",
    all,
    read: async () => (await all()).filter((i) => i.route === "needs_action"),
    act: async () => ({ ok: false, message: "These jobs run by themselves" }),
    link: (item) => item.href,
  };
}

const RECHECK_MS = 10 * 60_000;

/**
 * Which host:port addresses are gone: nothing accepted a connection there for a whole day, so a restart or a night
 * off doesn't count. The first misses are kept in hub.db. Checks run behind the scenes and never hold up a screen.
 */
export function createGone(
  store: { get(): Record<string, number>; set(since: Record<string, number>): void },
  reach: (target: string) => Promise<unknown>,
  now: () => number = Date.now,
) {
  let checkedAt = 0;
  async function check(targets: string[]) {
    const before = store.get();
    const since: Record<string, number> = {};
    await Promise.all(targets.map((t) => reach(t).catch(() => void (since[t] = before[t] ?? now()))));
    store.set(since);
  }
  return async (targets: string[]): Promise<string[]> => {
    if (now() - checkedAt > RECHECK_MS) {
      checkedAt = now();
      void check(targets).catch((e) => console.error("address check failed", e));
    }
    const since = store.get();
    return targets.filter((t) => t in since && now() - since[t]! > DAY);
  };
}
