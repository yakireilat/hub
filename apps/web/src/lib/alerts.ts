import type { Status } from "@hub/core";
import { duration } from "./format";

/** html, when given, is the email's HTML body (n8n sends message as the plain-text one). Returns whether n8n took it. */
export type Send = (title: string, level: "error" | "info", message: string, html?: string) => Promise<boolean>;

const BACK_WAIT = 15 * 60_000;

/**
 * Turns check rounds into alerts: one email for everything that has failed `after` checks in a row by this round, one
 * once everything answers again. A machine that goes away takes all its services with it, and that is one email, not
 * one each. Its services return one by one (niflheim's took 10 minutes), so "back" waits for the last of them, for
 * BACK_WAIT at most. A blip of one or two failed checks sends nothing.
 * ponytail: state lives in memory, so a restart mid-outage sends the "down" alert once more; persist if that bothers.
 * ponytail: services that go down in different rounds still send an email each; "down" shouldn't wait.
 */
export function createAlerts(after: number, send: Send) {
  const firstFail = new Map<string, number>();
  const fails = new Map<string, number>();
  /** Down and emailed about: id to name. */
  const alerted = new Map<string, string>();
  /** Answering again, not emailed about yet. */
  const back = new Map<string, { name: string; node?: string; at: number; ms: number }>();

  return function observe(round: { id: string; name: string; node?: string; status: Status }[], now: number) {
    const down: typeof round = [];
    for (const s of round) {
      if (s.status === "failed") {
        const n = (fails.get(s.id) ?? 0) + 1;
        fails.set(s.id, n);
        if (n === 1) firstFail.set(s.id, now);
        if (n === after) {
          alerted.set(s.id, s.name);
          back.delete(s.id);
          down.push(s);
        }
      } else if (fails.has(s.id)) {
        if (alerted.delete(s.id)) back.set(s.id, { name: s.name, node: s.node, at: now, ms: now - firstFail.get(s.id)! });
        fails.delete(s.id);
        firstFail.delete(s.id);
      }
    }
    if (down.length === 1) void send(`${down[0]!.name} is down`, "error", `${down[0]!.name} has failed ${after} checks in a row.`);
    else if (down.length) void send(`${where(down)}${down.length} services are down`, "error", [`These failed ${after} checks in a row:`, "", ...down.map((s) => s.name)].join("\n"));
    const list = [...back.values()];
    if (!list.length || (alerted.size && now - Math.min(...list.map((s) => s.at)) < BACK_WAIT)) return;
    back.clear();
    const still = alerted.size ? `\n\nStill down: ${[...alerted.values()].join(", ")}.` : "";
    if (list.length === 1) void send(`${list[0]!.name} is back`, "info", `${list[0]!.name} answers again after ${duration(0, list[0]!.ms)} down.${still}`);
    else void send(`${where(list)}${list.length} services are back`, "info", ["These answer again:", "", ...list.map((s) => `${s.name}, after ${duration(0, s.ms)} down`)].join("\n") + still);
  };
}

/** "niflheim: " when all of them run on one machine, else nothing. */
const where = (list: { node?: string }[]) => (list[0]?.node && list.every((s) => s.node === list[0]!.node) ? `${list[0].node}: ` : "");

export interface LateAlert {
  /** When it happened, epoch ms. */
  at: number;
  title: string;
  level: "error" | "info";
  message: string;
}

const stamp = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** Keeps alerts that couldn't go out. `flush`, called every check round, sends them as one email once it can. */
export function createOutbox(send: Send, store: { get(): LateAlert[]; set(late: LateAlert[]): void }, now = Date.now) {
  let flushing = false;
  const outbox: Send = async (title, level, message) => {
    const at = now();
    // While older ones wait, new ones join them, so they arrive in order and together.
    if (!store.get().length && (await send(title, level, message))) return true;
    store.set([...store.get(), { at, title, level, message }]);
    return false;
  };
  async function flush() {
    const late = store.get();
    if (flushing || !late.length) return;
    flushing = true;
    try {
      const title = late.length === 1 ? `${late[0]!.title} (sent late)` : `${late.length} alerts from while email was down`;
      const lines = late.map((l) => `${stamp.format(l.at)} · ${l.title}. ${l.message}`);
      const level = late.some((l) => l.level === "error") ? "error" : "info";
      // Alerts that came in meanwhile stay for the next round.
      if (await send(title, level, ["This couldn't be sent when it happened.", "", ...lines].join("\n"))) store.set(store.get().slice(late.length));
    } finally {
      flushing = false;
    }
  }
  return { send: outbox, flush };
}

/**
 * Posts to the n8n "hub-notify" webhook, the same one deploy.sh uses; n8n sends the email. n8n accepts the
 * message before it sends it, so `mailServer` first checks that an email can leave at all.
 */
export function webhookSender(url: string, token: string, mailServer: () => Promise<void>): Send {
  return async (title, level, message, html) => {
    try {
      await mailServer();
      const r = await fetch(url, {
        method: "POST",
        headers: { "content-type": "application/json", "x-hub-token": token },
        body: JSON.stringify({ title, level, message, ...(html ? { html } : {}), source: "alerts" }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!r.ok) console.error(`alert not sent: webhook answered HTTP ${r.status}`);
      return r.ok;
    } catch (e) {
      console.error("alert not sent", e);
      return false;
    }
  };
}
