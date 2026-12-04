/** One image a node runs behind the newest version the registry has. */
export interface UpdateRow {
  name: string;
  image: string;
  nodes: string[];
  current: string;
  newest: string;
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

const FONT = "-apple-system,BlinkMacSystemFont,'SF Pro Text','Segoe UI',Roboto,Helvetica,Arial,sans-serif";
const MONO = "'SF Mono',SFMono-Regular,Menlo,Consolas,monospace";

/**
 * The weekly updates email: a plain-text body and an HTML one. Email clients ignore <style>, so every style is
 * inline and the layout is tables. Rows are grouped by node; `note` is a line above them (a test send says so);
 * `unchecked` names images whose registry didn't answer.
 */
export function updatesEmail(
  rows: UpdateRow[],
  watched: number,
  link: string,
  note?: string,
  unchecked: string[] = [],
  applied: { name: string; from: string; to: string; ok: boolean; message: string }[] = [],
) {
  const done = applied.filter((a) => a.ok).length;
  const failed = applied.length - done;
  const title = failed
    ? `${failed} auto-update${failed === 1 ? "" : "s"} rolled back`
    : rows.length
      ? `${rows.length} image${rows.length === 1 ? "" : "s"} can be updated`
      : done
        ? `${done} image${done === 1 ? "" : "s"} updated automatically`
        : "Every image is up to date";
  const byNode = new Map<string, UpdateRow[]>();
  for (const r of [...rows].sort((a, b) => a.name.localeCompare(b.name))) {
    const key = r.nodes.join(", ");
    byNode.set(key, [...(byNode.get(key) ?? []), r]);
  }
  const groups = [...byNode.entries()].sort(([a], [b]) => a.localeCompare(b));

  const text = [
    note ?? "",
    rows.length ? `${title}, of ${watched} watched.` : `All ${watched} watched images run their newest version.`,
    ...(applied.length
      ? ["", "Auto-update", ...applied.map((a) => `  ${a.ok ? "✓" : "✗"} ${a.name}  ${a.from} → ${a.to}${a.ok ? "" : `: ${a.message}`}`)]
      : []),
    ...groups.flatMap(([node, rs]) => ["", node, ...rs.map((r) => `  ${r.name}  ${r.current} → ${r.newest}`)]),
    ...(unchecked.length ? ["", `Couldn't check: ${unchecked.join(", ")}`] : []),
    "",
    link,
  ]
    .filter((l, i) => l || i > 0)
    .join("\n");

  const row = (r: UpdateRow, last: boolean) => `
          <tr>
            <td style="padding:12px 0;${last ? "" : "border-bottom:1px solid #e5e5ea;"}">
              <div style="font-size:15px;font-weight:600;color:#1d1d1f;">${esc(r.name)}</div>
              <div style="font-size:12px;color:#86868b;padding-top:2px;">${esc(r.image.replace(/:[^:/]+$/, ""))}</div>
            </td>
            <td align="right" style="padding:12px 0;white-space:nowrap;${last ? "" : "border-bottom:1px solid #e5e5ea;"}font-family:${MONO};font-size:13px;">
              <span style="color:#86868b;">${esc(r.current)}</span>
              <span style="color:#c7c7cc;padding:0 6px;">&rarr;</span>
              <span style="color:#0071e3;font-weight:600;">${esc(r.newest)}</span>
            </td>
          </tr>`;

  const section = ([node, rs]: [string, UpdateRow[]]) => `
      <tr><td style="padding:24px 32px 0;">
        <div style="font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#86868b;">${esc(node)}</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${rs
          .map((r, i) => row(r, i === rs.length - 1))
          .join("")}
        </table>
      </td></tr>`;

  const auto = `
      <tr><td style="padding:24px 32px 0;">
        <div style="font-size:12px;font-weight:600;letter-spacing:.06em;text-transform:uppercase;color:#86868b;">Auto-update</div>
        <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:collapse;">${applied
          .map(
            (a, i) => `
          <tr>
            <td style="padding:12px 0;${i === applied.length - 1 ? "" : "border-bottom:1px solid #e5e5ea;"}">
              <div style="font-size:15px;font-weight:600;color:#1d1d1f;"><span style="color:${a.ok ? "#248a3d" : "#d70015"};">${a.ok ? "&#10003;" : "&#10007;"}</span> ${esc(a.name)}</div>${
                a.ok ? "" : `
              <div style="font-size:12px;color:#d70015;padding-top:2px;">${esc(a.message)}</div>`
              }
            </td>
            <td align="right" valign="top" style="padding:12px 0;white-space:nowrap;${i === applied.length - 1 ? "" : "border-bottom:1px solid #e5e5ea;"}font-family:${MONO};font-size:13px;">
              <span style="color:#86868b;">${esc(a.from)}</span>
              <span style="color:#c7c7cc;padding:0 6px;">&rarr;</span>
              <span style="color:${a.ok ? "#248a3d" : "#86868b"};font-weight:600;${a.ok ? "" : "text-decoration:line-through;"}">${esc(a.to)}</span>
            </td>
          </tr>`,
          )
          .join("")}
        </table>
      </td></tr>`;

  const html = `<!doctype html>
<html><body style="margin:0;padding:0;background:#f5f5f7;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f5f5f7;font-family:${FONT};">
  <tr><td align="center" style="padding:32px 16px;">
    <table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:560px;background:#ffffff;border-radius:18px;">
      <tr><td style="padding:32px 32px 0;">
        <div style="font-size:13px;font-weight:600;color:#0071e3;">Hub &middot; Weekly updates</div>
        <div style="font-size:26px;line-height:1.2;font-weight:700;color:#1d1d1f;padding-top:6px;">${esc(title)}</div>
        <div style="font-size:15px;color:#6e6e73;padding-top:8px;">${
          rows.length ? `Newer versions are out for these, across the ${watched} pinned images on your nodes.` : `All ${watched} pinned images on your nodes run their newest version.`
        }</div>${note ? `\n        <div style="margin-top:16px;padding:10px 14px;border-radius:10px;background:#fff4e5;color:#8a5300;font-size:13px;">${esc(note)}</div>` : ""}
      </td></tr>${applied.length ? auto : ""}${groups.map(section).join("")}${
        unchecked.length
          ? `
      <tr><td style="padding:20px 32px 0;font-size:13px;color:#86868b;">Couldn't check: ${unchecked.map(esc).join(", ")}</td></tr>`
          : ""
      }
      <tr><td style="padding:28px 32px 32px;">
        <a href="${esc(link)}" style="display:inline-block;background:#0071e3;color:#ffffff;text-decoration:none;font-size:15px;font-weight:600;padding:11px 22px;border-radius:980px;">Open Updates</a>
      </td></tr>
    </table>
    <div style="font-size:12px;color:#86868b;padding-top:16px;">Sent by the hub every Sunday. Pinned versions change only when you change them.</div>
  </td></tr>
</table>
</body></html>`;

  return { title: `Updates: ${title.toLowerCase()}`, text, html };
}
