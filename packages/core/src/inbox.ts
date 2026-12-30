import type { ActResult } from "./adapter";
import type { InboxRule } from "./config";
import type { Item } from "./item";
import { describeRule } from "./rules";

/** A note captured in the hub. */
export const isCaptured = (i: Item) => i.source === "notes";

/**
 * The Inbox holds things that happened, not things that just are: runs, alerts, invites, media
 * requests, services in trouble. Captured notes wait there too, until they're done.
 */
export function isInboxItem(i: Item): boolean {
  if (isCaptured(i)) return true;
  if (i.kind === "run" || i.kind === "alert" || i.kind === "invite" || i.kind === "request") return true;
  return i.kind === "service" && (i.status === "failed" || i.status === "slow");
}

/** Snoozed items move to the Snoozed tab until `until` (epoch ms), then come back by themselves. */
export function applySnoozes(items: Item[], snoozes: Map<string, number>, now: number): Item[] {
  return items.map((item) => {
    const until = snoozes.get(item.id);
    return until && until > now ? { ...item, route: "snoozed", meta: { ...item.meta, snoozedUntil: until } } : item;
  });
}

/** Acknowledged items (id → when, epoch ms) no longer need you: they move to FYI, marked. A new failure is a new item. */
export function applyAcks(items: Item[], acks: Map<string, number>): Item[] {
  return items.map((item) => {
    const at = acks.get(item.id);
    return at && item.route === "needs_action" ? { ...item, route: "fyi", meta: { ...item.meta, acknowledgedAt: at } } : item;
  });
}

/** The actions the hub answers itself, on any item; null leaves the action to the item's adapter. */
export function ackAction(store: { acknowledge(itemId: string): void; unacknowledge(itemId: string): void }) {
  return (itemId: string, actionId: string): ActResult | null => {
    if (actionId === "acknowledge") {
      store.acknowledge(itemId);
      return { ok: true, message: "Acknowledged, moved to FYI" };
    }
    if (actionId === "unacknowledge") {
      store.unacknowledge(itemId);
      return { ok: true, message: "Back in Needs action" };
    }
    return null;
  };
}

export interface InboxEntry {
  item: Item;
  /** The hub.yaml rule that routed it, in words; null when the adapter's own default applies. */
  rule: string | null;
  /** Epoch ms; null unless snoozed. */
  snoozedUntil: number | null;
  /** Epoch ms; null unless acknowledged. */
  acknowledgedAt: number | null;
}

export interface InboxPayload {
  entries: InboxEntry[];
  /** Every source with something in the Inbox, for the filter chips. */
  sources: string[];
}

const newestFirst = (a: InboxEntry, b: InboxEntry) => b.item.time.localeCompare(a.item.time);

export function buildInbox(items: Item[], rules: InboxRule[]): InboxPayload {
  const entries = items.filter(isInboxItem).map((item) => {
    const r = typeof item.meta?.rule === "number" ? rules[item.meta.rule] : undefined;
    const until = item.meta?.snoozedUntil;
    const acked = item.meta?.acknowledgedAt;
    return {
      item,
      rule: r ? describeRule(r) : null,
      snoozedUntil: typeof until === "number" ? until : null,
      acknowledgedAt: typeof acked === "number" ? acked : null,
    };
  });
  return { entries: entries.sort(newestFirst), sources: [...new Set(entries.map((e) => e.item.source))].sort() };
}

/** Tomorrow at 09:00 local time, the default "later" for a snooze. */
export function tomorrowMorning(now: Date): number {
  const d = new Date(now);
  d.setDate(d.getDate() + 1);
  d.setHours(9, 0, 0, 0);
  return d.getTime();
}
