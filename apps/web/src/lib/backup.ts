import { readFile } from "node:fs/promises";
import type { Adapter, HubConfig, Item } from "@hub/core";

type BackupConfig = NonNullable<HubConfig["backup"]>;

const NIGHTS = 14;
const day = (d: Date) => d.toLocaleDateString("sv-SE"); // YYYY-MM-DD in local time, as the log writes it
const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const base: Pick<Item, "source" | "kind" | "title" | "actions" | "href"> = { source: "backup", kind: "alert", title: "Nightly backup", actions: [], href: "/inbox" };

/**
 * Reads the backup's log: a "YYYY-MM-DD HH:MM:SS ok SIZE" line per good night and whatever the tools printed
 * otherwise. `kept` = how many of the last `nights` nights worked, up to the last one `due` by now.
 */
export function readNights(log: string, cfg: Pick<BackupConfig, "due">, now: Date, nights: number) {
  const lines = log.split("\n");
  const good = lines.flatMap((l, line) => {
    const m = /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) ok (\S+)/.exec(l);
    return m ? [{ line, day: m[1]!, at: new Date(`${m[1]}T${m[2]}`), size: m[3]!.replace(/([MG])$/, " $1B") }] : [];
  });

  const [h, m] = cfg.due.split(":").map(Number);
  const due = new Date(now);
  due.setHours(h!, m, 0, 0);
  if (due > now) due.setDate(due.getDate() - 1);

  const days = new Set(good.map((g) => g.day));
  const kept = Array.from({ length: nights }, (_, i) => {
    const d = new Date(due);
    d.setDate(d.getDate() - i);
    return days.has(day(d));
  }).filter(Boolean).length;
  return { lines, due, kept, last: good.at(-1) };
}

/**
 * The nightly backup as one item. A night without a good line by `due` needs you, as a new item each night, so
 * acknowledging one night doesn't hide the next.
 */
export function backupItem(log: string, cfg: Pick<BackupConfig, "node" | "due">, now: Date): Item {
  const { lines, due, kept, last } = readNights(log, cfg, now, NIGHTS);
  if (last && last.day >= day(due)) {
    return { ...base, id: "backup:ok", context: `${cfg.node} · ${last.size} · ${kept} of the last ${NIGHTS} nights`, time: last.at.toISOString(), status: "up", statusLabel: "Done", route: "fyi" };
  }
  const why = lines.slice((last?.line ?? -1) + 1).find((l) => /unreachable|fatal|error|denied|cannot|could not|failed|no space/i.test(l));
  return {
    ...base,
    id: `backup:missed-${day(due)}`,
    context: `${cfg.node} · last good one ${last ? short.format(last.at) : "not in the log"}${why ? ` · ${why.trim().slice(0, 140)}` : ""}`,
    time: due.toISOString(),
    status: "failed",
    statusLabel: "Missed",
    route: "needs_action",
  };
}

export function createBackupAdapter(cfg: BackupConfig): Adapter {
  return {
    id: "backup",
    name: "Backups",
    async read() {
      try {
        return [backupItem(await readFile(cfg.log, "utf8"), cfg, new Date())];
      } catch (e) {
        // Not knowing is a problem too, so it doesn't pass silently.
        const context = `${cfg.node} · can't read its log: ${(e as NodeJS.ErrnoException).code ?? String(e)}`;
        return [{ ...base, id: "backup:log", context, time: new Date().toISOString(), status: "failed", statusLabel: "Unknown", route: "needs_action" }];
      }
    },
    act: async () => ({ ok: false, message: "The backup runs by itself every night" }),
    link: (item) => item.href,
  };
}
