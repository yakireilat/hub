import type { Status } from "@hub/core";
import { duration } from "./format";

/** html, when given, is the email's HTML body (n8n sends message as the plain-text one). Returns whether n8n took it. */
export type Send = (title: string, level: "error" | "info", message: string, html?: string) => Promise<boolean>;

/**
 * Turns check rounds into alerts: one when a service has failed `after` checks in a row, one when it answers
 * again. A blip of one or two failed checks sends nothing.
 * ponytail: state lives in memory, so a restart mid-outage sends the "down" alert once more; persist if that bothers.
 */
export function createAlerts(after: number, send: Send) {
  const firstFail = new Map<string, number>();
  const fails = new Map<string, number>();
  const alerted = new Set<string>();

  return function observe(round: { id: string; name: string; status: Status }[], now: number) {
    for (const s of round) {
      if (s.status === "failed") {
        const n = (fails.get(s.id) ?? 0) + 1;
        fails.set(s.id, n);
        if (n === 1) firstFail.set(s.id, now);
        if (n === after) {
          alerted.add(s.id);
          void send(`${s.name} is down`, "error", `${s.name} has failed ${after} checks in a row.`);
        }
      } else if (fails.has(s.id)) {
        if (alerted.delete(s.id)) {
          void send(`${s.name} is back`, "info", `${s.name} answers again after ${duration(firstFail.get(s.id)!, now)} down.`);
        }
        fails.delete(s.id);
        firstFail.delete(s.id);
      }
    }
  };
}

/** Posts to the n8n "hub-notify" webhook, the same one deploy.sh uses; n8n sends the email. */
export function webhookSender(url: string, token: string): Send {
  return async (title, level, message, html) => {
    try {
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
