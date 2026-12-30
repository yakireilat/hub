/** What tells whether a workflow still fits the system: read from n8n's own record of it. */
export interface WorkflowNode {
  type: string;
  parameters?: Record<string, unknown>;
  disabled?: boolean;
}

const MIN = 60_000;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const DAYS = ["Sundays", "Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays"];

type Rule = Record<string, unknown>;
const num = (v: unknown, fallback: number) => (typeof v === "number" && v > 0 ? v : fallback);
const at = (r: Rule) => `${String(r.triggerAtHour ?? 0).padStart(2, "0")}:${String(r.triggerAtMinute ?? 0).padStart(2, "0")}`;
const every = (n: number, one: string, unit: string) => (n === 1 ? one : `every ${n} ${unit}`);

/** One rule of a Schedule Trigger. n8n leaves out what is at its default, so {} is every day at midnight. */
function rule(r: Rule): { everyMs: number; when: string } {
  switch (r.field ?? "days") {
    case "seconds": {
      const n = num(r.secondsInterval, 30);
      return { everyMs: n * 1000, when: `every ${n} s` };
    }
    case "minutes": {
      const n = num(r.minutesInterval, 5);
      return { everyMs: n * MIN, when: every(n, "every minute", "min") };
    }
    case "hours": {
      const n = num(r.hoursInterval, 1);
      return { everyMs: n * HOUR, when: every(n, "every hour", "h") };
    }
    case "weeks": {
      const n = num(r.weeksInterval, 1);
      const on = Array.isArray(r.triggerAtDay) && r.triggerAtDay.length ? (r.triggerAtDay as number[]) : [0];
      return { everyMs: n * 7 * DAY, when: `${on.map((d) => DAYS[d] ?? "?").join(", ")} ${at(r)}` };
    }
    case "months":
      return { everyMs: num(r.monthsInterval, 1) * 31 * DAY, when: every(num(r.monthsInterval, 1), "monthly", "months") };
    case "cronExpression": {
      // ponytail: only as fine as "month, week, day or hour", which is enough to notice a missed run.
      const p = String(r.expression ?? "").trim().split(/\s+/).slice(-5);
      const everyMs = /^\d/.test(p[2] ?? "") ? 31 * DAY : p[4] && p[4] !== "*" ? 7 * DAY : /^\d+$/.test(p[1] ?? "") ? DAY : HOUR;
      return { everyMs, when: `on schedule ${String(r.expression ?? "?")}` };
    }
    default: {
      const n = num(r.daysInterval, 1);
      return { everyMs: n * DAY, when: `${every(n, "daily", "days")} ${at(r)}` };
    }
  }
}

/** The most frequent of a workflow's schedules, or null when something else starts it. */
export function schedule(nodes: WorkflowNode[]): { everyMs: number; when: string } | null {
  const rules = nodes
    .filter((n) => n.type.endsWith(".scheduleTrigger") && !n.disabled)
    .flatMap((n) => ((n.parameters?.rule as { interval?: Rule[] } | undefined)?.interval ?? [{}]).map(rule));
  return rules.sort((a, b) => a.everyMs - b.everyMs)[0] ?? null;
}

const INSIDE = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.)/;

/**
 * The machines and containers a workflow calls, as host:port. Never more of an address than that: the rest can hold
 * a key. Left out: localhost (n8n's own), the internet, and names under a domain (links; the proxy answers for all).
 */
export function insideTargets(nodes: WorkflowNode[]): string[] {
  const out = new Set<string>();
  for (const n of nodes) {
    if (n.disabled) continue;
    for (const [, scheme, host, port] of JSON.stringify(n.parameters ?? {}).matchAll(/(https?):\/\/([a-zA-Z0-9][a-zA-Z0-9.-]*)(?::(\d+))?/g)) {
      const h = host!.toLowerCase();
      if (h !== "localhost" && (INSIDE.test(h) || !h.includes("."))) out.add(`${h}:${port ?? (scheme === "https" ? 443 : 80)}`);
    }
  }
  return [...out];
}
