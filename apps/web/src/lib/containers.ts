import type { Adapter, ContainersPayload, ContainerView, Item } from "@hub/core";

const ROUNDS = 5;
const plain = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Watches every container Docker lists, so a new one is covered without adding it anywhere. One that is stopped,
 * unhealthy or restarting for five rounds in a row (about five minutes, so an update doesn't count) needs you,
 * unless `checked` says a service check already covers it. `look` runs once per check round; reading never waits.
 */
export function createContainerWatch(list: () => Promise<ContainersPayload>, checked: () => { name: string; node: string }[]): Adapter & { look(): Promise<void> } {
  const bad = new Map<string, number>();
  let last: ContainerView[] = [];
  const key = (c: ContainerView) => `${c.node}:${c.name}`;

  function toItem(c: ContainerView): Item {
    return {
      id: `containers:${key(c)}:${c.status}`,
      source: "containers",
      kind: "alert",
      title: c.name,
      context: `${c.node} · ${c.detail}`,
      time: new Date().toISOString(),
      status: "failed",
      statusLabel: c.detail.startsWith("Restarting") ? "Keeps restarting" : c.detail.includes("unhealthy") ? "Unhealthy" : "Stopped",
      route: "needs_action",
      actions: [],
      href: "/containers",
    };
  }

  return {
    id: "containers",
    name: "Containers",
    async look() {
      const { containers, errors } = await list();
      const unread = new Set(errors.map((e) => e.node));
      last = [...last.filter((c) => unread.has(c.node)), ...containers];
      const seen = new Set(last.map(key));
      for (const k of bad.keys()) if (!seen.has(k)) bad.delete(k);
      for (const c of containers) {
        if (c.status === "failed" || c.detail.startsWith("Restarting")) bad.set(key(c), (bad.get(key(c)) ?? 0) + 1);
        // One that keeps crashing is up for a few seconds at a time; that isn't a recovery.
        else if (!/^Up (Less than|\d+ seconds)/.test(c.detail)) bad.delete(key(c));
      }
    },
    async read() {
      const covered = new Set(checked().map((s) => `${s.node}:${plain(s.name)}`));
      return last.filter((c) => (bad.get(key(c)) ?? 0) >= ROUNDS && !covered.has(`${c.node}:${plain(c.name)}`)).map(toItem);
    },
    act: async () => ({ ok: false, message: "Restart it from the Containers screen" }),
    link: (item) => item.href,
  };
}
