import { readFile } from "node:fs/promises";
import type { Adapter, HubConfig, Item } from "@hub/core";

type BackupConfig = HubConfig["backup"][number];

const NIGHTS = 14;
const day = (d: Date) => d.toLocaleDateString("sv-SE"); // YYYY-MM-DD in local time, as the log writes it
const short = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

const base = (node: string): Pick<Item, "source" | "kind" | "title" | "actions" | "href"> => ({
  source: "backup",
  kind: "alert",
  title: `Nightly backup: ${node}`,
  actions: [],
  href: "/inbox",
});

/**
 * Reads the backup's log: a "YYYY-MM-DD HH:MM:SS ok SIZE" line per good night and whatever the tools printed
 * otherwise. `kept` = how many of the last `nights` nights worked, up to the last one `due` by now; `missed` = how
 * many didn't, leaving out those before the log's first good night, when there was no backup yet.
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
  const wanted = Array.from({ length: nights }, (_, i) => {
    const d = new Date(due);
    d.setDate(d.getDate() - i);
    return day(d);
  });
  const kept = wanted.filter((d) => days.has(d)).length;
  const missed = wanted.filter((d) => !days.has(d) && d >= (good[0]?.day ?? "")).length;
  return { lines, due, kept, missed, last: good.at(-1) };
}

/**
 * One node's nightly backup as one item. A night without a good line by `due` needs you, as a new item each night, so
 * acknowledging one night doesn't hide the next.
 */
export function backupItem(log: string, cfg: Pick<BackupConfig, "node" | "due">, now: Date): Item {
  const { lines, due, kept, last } = readNights(log, cfg, now, NIGHTS);
  if (last && last.day >= day(due)) {
    return { ...base(cfg.node), id: `backup:${cfg.node}:ok`, context: `${last.size} · ${kept} of the last ${NIGHTS} nights`, time: last.at.toISOString(), status: "up", statusLabel: "Done", route: "fyi" };
  }
  const why = lines.slice((last?.line ?? -1) + 1).find((l) => /unreachable|fatal|error|denied|cannot|could not|failed|no space/i.test(l));
  return {
    ...base(cfg.node),
    id: `backup:${cfg.node}:missed-${day(due)}`,
    context: `last good one ${last ? short.format(last.at) : "not in the log"}${why ? ` · ${why.trim().slice(0, 140)}` : ""}`,
    time: due.toISOString(),
    status: "failed",
    statusLabel: "Missed",
    route: "needs_action",
  };
}

async function readBackup(cfg: BackupConfig): Promise<Item> {
  try {
    return backupItem(await readFile(cfg.log, "utf8"), cfg, new Date());
  } catch (e) {
    // Not knowing is a problem too, so it doesn't pass silently.
    const context = `can't read its log: ${(e as NodeJS.ErrnoException).code ?? String(e)}`;
    return { ...base(cfg.node), id: `backup:${cfg.node}:log`, context, time: new Date().toISOString(), status: "failed", statusLabel: "Unknown", route: "needs_action" };
  }
}

export function createBackupAdapter(backups: BackupConfig[]): Adapter {
  return {
    id: "backup",
    name: "Backups",
    read: () => Promise.all(backups.map(async (b) => ({ ...(await readBackup(b)), meta: { when: `nightly, by ${b.due}` } }))),
    act: async () => ({ ok: false, message: "The backups run by themselves every night" }),
    link: (item) => item.href,
  };
}
