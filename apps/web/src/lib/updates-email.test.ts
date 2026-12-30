import { describe, expect, it } from "vitest";
import { weekEmail, type Week } from "./updates-email";

const now = new Date("2027-01-03T10:00:00");
const ago = (days: number, minutes = 0) => now.getTime() - days * 86_400_000 + minutes * 60_000;
const quiet: Week = {
  now,
  hub: "https://hub.test",
  health: {
    services: { total: 25, down: [], outages: [] },
    backups: [
      { node: "core-01", nights: { kept: 7, missed: 0, last: { at: new Date("2027-01-03T03:38:00"), size: "735 MB" } } },
      { node: "niflheim", nights: { kept: 5, missed: 0, last: { at: new Date("2027-01-03T03:50:00"), size: "50 MB" } } },
    ],
    disk: { node: "niflheim", mount: "/mnt/media", pct: 23.5 },
    certificate: { host: "hub.test", until: new Date("2028-11-23T16:38:19Z") },
  },
  rows: [],
  watched: 32,
};
const update = { name: "radarr", image: "lscr.io/linuxserver/radarr:7.0.3", nodes: ["niflheim"], current: "7.0.3", newest: "7.0.4" };

describe("the weekly email", () => {
  it("is only Health in a quiet week, without the certificate while it has long to go", () => {
    const e = weekEmail(quiet);
    expect(e.title).toBe("Your week: all good");
    expect(e.text).toContain("✓ Services: 25 of 25 up. No outages");
    expect(e.text).toContain("✓ core-01 backup: 7 of 7 nights. Last one Sunday 03:38, 735 MB");
    expect(e.text).toContain("✓ niflheim backup: 5 of 5 nights. Last one Sunday 03:50, 50 MB");
    expect(e.text).toContain("✓ Fullest disk: 24% full. niflheim, /mnt/media");
    for (const left of ["Certificate", "UPDATES", "NEW TO WATCH"]) expect(e.text).not.toContain(left);
    for (const left of ["Certificate", "Updates", "New to watch"]) expect(e.html).not.toContain(left);
  });

  it("puts what went wrong in the subject", () => {
    const e = weekEmail({
      ...quiet,
      health: {
        services: {
          total: 25,
          down: ["Sonarr"],
          outages: [
            { name: "Radarr", start: ago(2), end: ago(2, 5) },
            { name: "Sonarr", start: ago(0, -90), end: null },
            { name: "Radarr", start: ago(1), end: ago(1, 7) },
          ],
        },
        backups: [quiet.health.backups![0]!, { node: "niflheim", nights: { kept: 5, missed: 2 } }],
        disk: { node: "core-01", mount: "/", pct: 91 },
        certificate: { host: "hub.test", until: new Date(ago(-41)) },
      },
      applied: [{ name: "dozzle", from: "11.6.7", to: "11.6.8", ok: false, message: "It didn't become healthy." }],
    });
    expect(e.title).toBe("Your week: 1 service down, 2 niflheim backups missed, disk 91% full and 2 more");
    expect(e.text).toContain("24 of 25 up. Down now: Sonarr. 3 outages: Sonarr 1 h, Radarr 12 min");
    expect(e.text).toContain("✗ dozzle  11.6.7 → 11.6.8: It didn't become healthy.");
  });

  it("says what the machines themselves wait for", () => {
    const e = weekEmail({
      ...quiet,
      health: {
        machines: [
          { node: "core-01", waiting: 1, security: 0, restartSince: null },
          { node: "niflheim", waiting: 35, security: 4, restartSince: Date.UTC(2026, 11, 25, 6) },
        ],
      },
    });
    expect(e.title).toBe("Your week: niflheim needs a restart");
    expect(e.text).toContain("✓ core-01 system: 1 update waiting. None for security. To install: sudo apt update && sudo apt upgrade");
    expect(e.text).toContain("! niflheim system: Restart needed. Since 25 December, to finish the installed updates. 35 more updates waiting, 4 for security. To install:");
  });

  it("says so when a source didn't answer, and leaves out one that isn't set up", () => {
    const e = weekEmail({ ...quiet, health: { backups: [{ node: "niflheim", nights: null }], disk: null, certificate: null }, added: null });
    expect(e.title).toBe("Your week: niflheim backup unknown, disks unknown, certificate unknown");
    expect(e.text).not.toContain("Services");
    expect(e.text).toContain("NEW TO WATCH\nSeerr didn't answer");
  });

  it("groups updates by node, escapes names, and names images it couldn't check", () => {
    const n8n = { name: "<n8n>", image: "n8nio/n8n:2.46.4", nodes: ["core-01"], current: "2.46.4", newest: "2.47.0" };
    const e = weekEmail({ ...quiet, rows: [update, n8n], unchecked: ["quay.io/x:1.0"] });
    expect(e.title).toBe("Your week: 2 updates ready");
    expect(e.text).toContain("niflheim\n  radarr  7.0.3 → 7.0.4");
    expect(e.html).toContain("&#60;n8n&#62;");
    expect(e.html.indexOf(">core-01<")).toBeLessThan(e.html.indexOf(">niflheim<"));
    expect(e.html).toContain("Couldn't check: quay.io/x:1.0".replace("'", "&#39;"));
  });

  it("lists what is new to watch, up to a dozen", () => {
    const added = Array.from({ length: 14 }, (_, i) => ({ title: `Film ${i + 1} (1927)`, kind: "Movie" }));
    const e = weekEmail({ ...quiet, added });
    expect(e.text).toContain("NEW TO WATCH\n  Film 1 (1927), movie");
    expect(e.text).toContain("  Film 12 (1927), movie\n  and 2 more");
    expect(e.html).not.toContain("Film 13");
    expect(weekEmail({ ...quiet, added: [] }).text).not.toContain("NEW TO WATCH");
  });
});
