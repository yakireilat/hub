import { duration } from "./format";

/** One image a node runs behind the newest version the registry has. */
export interface UpdateRow {
  name: string;
  image: string;
  nodes: string[];
  current: string;
  newest: string;
}

/** The last 7 days. A source that isn't set up is left out; null = it is, but it didn't answer. */
export interface WeekHealth {
  /** `outages`: epoch ms; `end` null = still down. */
  services?: { total: number; down: string[]; outages: { name: string; start: number; end: number | null }[] };
  /** Per node: good and missed nights of the last 7, and the newest good one in the log; null = no log to read. */
  backups?: { node: string; nights: { kept: number; missed: number; last?: { at: Date; size: string } } | null }[];
  /** The fullest disk of all nodes. */
  disk?: { node: string; mount: string; pct: number } | null;
  /** When the certificate runs out. */
  certificate?: { host: string; until: Date } | null;
  /** Each machine's own system updates; `restartSince` epoch ms, when it needs a restart to finish them. */
  machines?: { node: string; waiting: number; security: number; restartSince: number | null }[];
}

export interface Week {
  now: Date;
  health: WeekHealth;
  /** Images that can be updated, out of `watched`. */
  rows: UpdateRow[];
  watched: number;
  /** Images whose registry didn't answer. */
  unchecked?: string[];
  applied?: { name: string; from: string; to: string; ok: boolean; message: string }[];
  /** Movies and series new in the library; null = Seerr didn't answer. */
  added?: { title: string; kind: string }[] | null;
  /** A line at the top (a test send says so). */
  note?: string;
  /** The hub's address. */
  hub: string;
}

type Tone = "up" | "slow" | "failed";
/** `alert` is what the headline says about it, when there is something to say. */
interface HealthRow { label: string; value: string; sub: string; tone: Tone; alert?: string }

const DAY = 86_400_000;
const CERT_DAYS = 60;
const MAX_SAID = 3;
const MAX_OUTAGES = 5;
const MAX_ADDED = 12;
const longDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric" });
const range = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });
const night = new Intl.DateTimeFormat("en-GB", { weekday: "long", hour: "2-digit", minute: "2-digit" });
const count = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;
const more = (n: number) => (n > 0 ? ` and ${n} more` : "");

function healthRows(h: WeekHealth, now: Date): HealthRow[] {
  const out: HealthRow[] = [];
  const silent = (label: string, sub: string) => out.push({ label, value: "Unknown", sub, tone: "slow", alert: `${label.toLowerCase()} unknown` });
  if (h.services) {
    const { total, down, outages } = h.services;
    const lost = new Map<string, number>();
    for (const o of outages) lost.set(o.name, (lost.get(o.name) ?? 0) + (o.end ?? now.getTime()) - o.start);
    const worst = [...lost].sort((a, b) => b[1] - a[1]);
    const list = worst.slice(0, MAX_OUTAGES).map(([name, ms]) => `${name} ${duration(0, ms)}`).join(", ") + more(worst.length - MAX_OUTAGES);
    out.push({
      label: "Services",
      value: `${total - down.length} of ${total} up`,
      sub: [
        ...(down.length ? [`Down now: ${down.slice(0, MAX_OUTAGES).join(", ")}${more(down.length - MAX_OUTAGES)}`] : []),
        outages.length ? `${count(outages.length, "outage")}: ${list}` : "No outages",
      ].join(". "),
      tone: down.length ? "failed" : outages.length ? "slow" : "up",
      alert: down.length ? `${count(down.length, "service")} down` : outages.length ? count(outages.length, "outage") : undefined,
    });
  }
  for (const { node, nights } of h.backups ?? []) {
    const label = `${node} backup`;
    if (!nights) {
      silent(label, "Its log couldn't be read");
      continue;
    }
    const { kept, missed, last } = nights;
    out.push({
      label,
      value: `${kept} of ${count(kept + missed, "night")}`,
      sub: last ? `Last one ${night.format(last.at)}, ${last.size}` : "None in the log",
      tone: missed ? "failed" : "up",
      alert: missed ? `${count(missed, label)} missed` : undefined,
    });
  }
  for (const { node, waiting, security, restartSince } of h.machines ?? []) {
    out.push({
      label: `${node} system`,
      value: restartSince ? "Restart needed" : waiting ? `${count(waiting, "update")} waiting` : "Up to date",
      sub: [
        ...(restartSince ? [`Since ${range.format(restartSince)}, to finish the installed updates`] : []),
        ...(waiting ? [`${restartSince ? `${count(waiting, "more update")} waiting, ${security || "none"}` : security || "None"} for security. To install: sudo apt update && sudo apt upgrade`] : []),
        ...(!restartSince && !waiting ? ["No restart needed"] : []),
      ].join(". "),
      tone: restartSince || security ? "slow" : "up",
      alert: restartSince ? `${node} needs a restart` : security ? `${count(security, "security update")} waiting` : undefined,
    });
  }
  if (h.disk === null) silent("Disks", "Prometheus didn't answer");
  else if (h.disk) {
    // The node tiles turn amber and red at the same shares.
    const pct = Math.round(h.disk.pct);
    const tone = pct >= 90 ? "failed" : pct >= 80 ? "slow" : "up";
    out.push({
      label: "Fullest disk",
      value: `${pct}% full`,
      sub: `${h.disk.node}, ${h.disk.mount === "/" ? "system disk" : h.disk.mount}`,
      tone,
      alert: tone === "up" ? undefined : `disk ${pct}% full`,
    });
  }
  if (h.certificate === null) silent("Certificate", "It couldn't be read");
  else if (h.certificate) {
    const days = Math.floor((h.certificate.until.getTime() - now.getTime()) / DAY);
    if (days < CERT_DAYS)
      out.push({
        label: "Certificate",
        value: days < 0 ? "Expired" : `${count(days, "day")} left`,
        sub: `${h.certificate.host}, until ${longDate.format(h.certificate.until)}`,
        tone: days < 14 ? "failed" : "slow",
        alert: days < 0 ? "certificate expired" : `certificate ends in ${count(days, "day")}`,
      });
  }
  return out;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',SFMono-Regular,Menlo,Consolas,monospace";
const MARK = { up: ["✓", "#248a3d"], slow: ["!", "#8a5300"], failed: ["✗", "#d70015"] } as const;
const mark = (t: Tone) => `<span style="color:${MARK[t][1]};">${MARK[t][0]}</span> `;

/** Rows of a part: a name with a line under it, and something on the right. All three are HTML already. */
const table = (rows: { name: string; sub?: string; right: string }[]) => `
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rows
          .map(({ name, sub, right }, i) => {
            const line = i === rows.length - 1 ? "" : "border-bottom:1px solid #e5e5ea;";
            return `
          <tr>
            <td style="padding:12px 0;${line}">
              <div style="font-size:15px;font-weight:600;color:#1d1d1f;">${name}</div>${
                sub ? `
              <div style="font-size:12px;color:#6e6e73;padding-top:2px;">${sub}</div>` : ""
              }
            </td>
            <td align="right" valign="top" style="padding:12px 0 12px 12px;white-space:nowrap;${line}font-size:13px;">${right}</td>
          </tr>`;
          })
          .join("")}
        </table>`;
const head = (s: string) => `
        <div style="font-size:19px;font-weight:700;color:#1d1d1f;">${s}</div>`;
const group = (s: string) => `
        <div style="font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#86868b;padding-top:14px;">${s}</div>`;
const small = (s: string) => `
        <div style="font-size:13px;color:#6e6e73;padding-top:4px;">${s}</div>`;
const part = (inner: string) => `
      <tr><td style="padding:28px 32px 0;">${inner}
      </td></tr>`;
const versions = (from: string, to: string, style: string) =>
  `<span style="font-family:${MONO};"><span style="color:#86868b;">${esc(from)}</span><span style="color:#c7c7cc;padding:0 6px;">&rarr;</span><span style="font-weight:600;${style}">${esc(to)}</span></span>`;

/**
 * "Your week", the Sunday email: a plain-text body and an HTML one, in up to three parts (Health, Updates, New to
 * watch); a part with nothing to say is left out. Email clients ignore <style>, so every style is inline and the
 * layout is tables.
 */
export function weekEmail({ now, health, rows, watched, unchecked = [], applied = [], added, note, hub }: Week) {
  const checks = healthRows(health, now);
  const failed = applied.filter((a) => !a.ok).length;
  const said = [
    ...checks.flatMap((c) => c.alert ?? []),
    ...(failed ? [`${count(failed, "auto-update")} rolled back`] : []),
    ...(rows.length ? [`${count(rows.length, "update")} ready`] : []),
  ];
  // The worst comes first; a subject line has room for about three.
  const title = said.length ? said.slice(0, MAX_SAID).join(", ") + more(said.length - MAX_SAID) : "All good";
  const days = range.formatRange(new Date(now.getTime() - 7 * DAY), now);

  const byNode = new Map<string, UpdateRow[]>();
  for (const r of [...rows].sort((a, b) => a.name.localeCompare(b.name))) {
    const key = r.nodes.join(", ");
    byNode.set(key, [...(byNode.get(key) ?? []), r]);
  }
  const groups = [...byNode].sort(([a], [b]) => a.localeCompare(b));
  const updates = rows.length || applied.length || unchecked.length;
  const updatesLead = rows.length ? `Newer versions are out for ${rows.length} of ${watched} watched images.` : unchecked.length ? "" : `All ${watched} watched images run their newest version.`;
  const couldnt = unchecked.length ? `Couldn't check: ${unchecked.join(", ")}` : "";

  const shown = added?.slice(0, MAX_ADDED) ?? [];
  const rest = (added?.length ?? 0) - shown.length;
  const noList = "Seerr didn't answer, so this week's list is missing.";

  const text = [
    ...(note ? [note, ""] : []),
    `Your week, ${days}`,
    title,
    ...(checks.length ? ["", "HEALTH", ...checks.map((c) => `  ${MARK[c.tone][0]} ${c.label}: ${c.value}. ${c.sub}`)] : []),
    ...(updates
      ? [
          "",
          "UPDATES",
          ...(updatesLead ? [updatesLead] : []),
          ...(applied.length ? ["", "Auto-update", ...applied.map((a) => `  ${a.ok ? "✓" : "✗"} ${a.name}  ${a.from} → ${a.to}${a.ok ? "" : `: ${a.message}`}`)] : []),
          ...groups.flatMap(([node, rs]) => ["", node, ...rs.map((r) => `  ${r.name}  ${r.current} → ${r.newest}`)]),
          ...(couldnt ? ["", couldnt] : []),
        ]
      : []),
    ...(added === null ? ["", "NEW TO WATCH", noList] : shown.length ? ["", "NEW TO WATCH", ...shown.map((a) => `  ${a.title}, ${a.kind.toLowerCase()}`), ...(rest ? [`  and ${rest} more`] : [])] : []),
    "",
    hub,
  ].join("\n");

  const healthPart = part(
    head("Health") +
      table(checks.map((c) => ({ name: mark(c.tone) + esc(c.label), sub: esc(c.sub), right: `<span style="font-weight:600;color:${c.tone === "up" ? "#1d1d1f" : MARK[c.tone][1]};">${esc(c.value)}</span>` }))),
  );
  const updatesPart = part(
    head("Updates") +
      (updatesLead ? small(updatesLead) : "") +
      (applied.length
        ? group("Auto-update") +
          table(
            applied.map((a) => ({
              name: mark(a.ok ? "up" : "failed") + esc(a.name),
              sub: a.ok ? undefined : `<span style="color:#d70015;">${esc(a.message)}</span>`,
              right: versions(a.from, a.to, a.ok ? "color:#248a3d;" : "color:#86868b;text-decoration:line-through;"),
            })),
          )
        : "") +
      groups
        .map(([node, rs]) => group(esc(node)) + table(rs.map((r) => ({ name: esc(r.name), sub: esc(r.image.replace(/:[^:/]+$/, "")), right: versions(r.current, r.newest, "color:#0071e3;") }))))
        .join("") +
      (couldnt ? small(esc(couldnt)) : ""),
  );
  const watchPart = part(
    head("New to watch") +
      (added === null ? small(noList) : table(shown.map((a) => ({ name: esc(a.title), right: `<span style="color:#6e6e73;">${esc(a.kind)}</span>` }))) + (rest ? small(`and ${rest} more`) : "")),
  );
  const heading = title[0]!.toUpperCase() + title.slice(1);
  const [link, open] = rows.length ? [`${hub}/updates`, "Open Updates"] : [hub, "Open the hub"];

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f5f5f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f7;font-family:${FONT};">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;">
      <tr><td style="padding:32px 32px 0;">
        <div style="font-size:13px;font-weight:600;color:#0071e3;">Hub &middot; Your week</div>
        <div style="font-size:26px;line-height:1.2;font-weight:700;color:#1d1d1f;padding-top:6px;">${esc(heading)}</div>
        <div style="font-size:15px;color:#6e6e73;padding-top:8px;">${esc(days)}</div>${note ? `
        <div style="margin-top:16px;padding:10px 14px;border-radius:10px;background:#fff4e5;color:#8a5300;font-size:13px;">${esc(note)}</div>` : ""}
      </td></tr>${checks.length ? healthPart : ""}${updates ? updatesPart : ""}${added === null || shown.length ? watchPart : ""}
      <tr><td style="padding:28px 32px 32px;">
        <a href="${esc(link)}" style="display:inline-block;background:#0071e3;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:11px 22px;border-radius:980px;">${open}</a>
      </td></tr>
    </table>
    <div style="font-size:12px;color:#86868b;padding-top:16px;">Sent by the hub every Sunday.</div>
  </td></tr>
</table>
</body></html>`;

  return { title: `Your week: ${title.toLowerCase()}`, text, html };
}
