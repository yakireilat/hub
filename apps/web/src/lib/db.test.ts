import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
const { openDb } = await import("./db");
const { statusSince, summarizeUptime } = await import("@hub/core");

const dir = mkdtempSync(path.join(tmpdir(), "hub-db-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

describe("hub.db", () => {
  it("finds incidents: stretches of failed checks, blips dropped, an ongoing one open", () => {
    const db = openDb(":memory:");
    const M = 60_000;
    const run = (id: string, statuses: string) =>
      db.record([...statuses].map((c, i) => ({ id, at: i * M, status: ({ u: "up", f: "failed", s: "slow" } as const)[c as "u"], ms: 1 })));
    run("jellyfin", "uufffuuuuu"); // down 3 min, from 2 to 5
    run("sonarr", "uuuufuuuuu"); // a one-check blip
    run("radarr", "uuuuuuuuff"); // still down
    expect(db.incidents(0, 2 * M)).toEqual([
      { id: "radarr", start: 8 * M, end: null },
      { id: "jellyfin", start: 2 * M, end: 5 * M },
    ]);
    db.close();
  });

  it("saves, hides and restores services, and survives reopening", () => {
    const file = path.join(dir, "hub.db");
    const db = openDb(file);
    db.saveService({ id: "jellyfin", name: "Jellyfin", url: "https://media.mesh.net", health: "https://media.mesh.net/health", node: "niflheim", slow_ms: 2000, origin: "ui", deleted: false });
    db.saveService({ id: "gitea", name: "Gitea", url: "https://git.mesh.net", node: "core-01", slow_ms: 1500, origin: "yaml", deleted: true });
    db.setDeleted("gitea", false);
    const again = openDb(file);
    expect(again.services()).toEqual([
      { id: "jellyfin", name: "Jellyfin", url: "https://media.mesh.net", health: "https://media.mesh.net/health", node: "niflheim", slow_ms: 2000, origin: "ui", deleted: false },
      { id: "gitea", name: "Gitea", url: "https://git.mesh.net", node: "core-01", slow_ms: 1500, origin: "yaml", deleted: false },
    ]);
    // Windows can't delete the temp folder while the file is open.
    db.close();
    again.close();
  });

  it("keeps and clears settings", () => {
    const db = openDb(":memory:");
    expect(db.getSetting("google.refresh_token")).toBeNull();
    db.setSetting("google.refresh_token", "rt");
    db.setSetting("google.refresh_token", "rt2");
    expect(db.getSetting("google.refresh_token")).toBe("rt2");
    db.setSetting("google.refresh_token", null);
    expect(db.getSetting("google.refresh_token")).toBeNull();
  });

  it("snoozes until a time and forgets expired snoozes", () => {
    const db = openDb(":memory:");
    db.snooze("n8n:exec:105", 5_000);
    db.snooze("checks:gitea", 1_000);
    expect(db.snoozes(2_000)).toEqual(new Map([["n8n:exec:105", 5_000]]));
    db.unsnooze("n8n:exec:105");
    expect(db.snoozes(0)).toEqual(new Map([["checks:gitea", 1_000]]));
  });

  it("keeps an acknowledgement through the outage, and ends it once the service was up again", () => {
    const db = openDb(":memory:");
    const t = Date.now();
    const check = (id: string, inMs: number, status: "up" | "slow" | "failed") => db.record([{ id, at: t + inMs, status, ms: 1 }]);
    check("gitea", -2_000, "up");
    check("gitea", -1_000, "failed");
    db.acknowledge("checks:gitea");
    db.acknowledge("n8n:exec:105");
    check("gitea", 60_000, "failed");
    check("gitea", 120_000, "slow");
    check("other", 120_000, "up");
    expect([...db.acks().keys()]).toEqual(["checks:gitea", "n8n:exec:105"]);

    check("gitea", 180_000, "up");
    check("gitea", 240_000, "failed"); // a new outage
    expect([...db.acks().keys()]).toEqual(["n8n:exec:105"]);
    db.prune(t + 200_000); // still over once the check that ended it is gone
    expect([...db.acks().keys()]).toEqual(["n8n:exec:105"]);
  });

  it("acknowledging replaces a snooze and the other way round", () => {
    const db = openDb(":memory:");
    db.snooze("n8n:exec:105", 5_000);
    db.acknowledge("n8n:exec:105");
    expect([db.snoozes(0).size, db.acks().size]).toEqual([0, 1]);
    db.snooze("n8n:exec:105", 5_000);
    expect([db.snoozes(0).size, db.acks().size]).toEqual([1, 0]);
    db.acknowledge("n8n:exec:105");
    db.unacknowledge("n8n:exec:105");
    expect([db.snoozes(0).size, db.acks().size]).toEqual([0, 0]);
  });

  it("keeps check history per service and prunes old results", () => {
    const db = openDb(":memory:");
    db.record([
      { id: "a", at: 1_000, status: "up", ms: 10 },
      { id: "a", at: 2_000, status: "failed", ms: 5000 },
      { id: "b", at: 2_000, status: "slow", ms: 1800 },
    ]);
    expect(db.history(["a", "b", "c"], 1_500)).toEqual(
      new Map([
        ["a", [{ at: 2_000, status: "failed", ms: 5000 }]],
        ["b", [{ at: 2_000, status: "slow", ms: 1800 }]],
        ["c", []],
      ]),
    );
    db.prune(1_500);
    expect(db.history(["a"], 0).get("a")).toHaveLength(1);
  });
});

describe("hub.db summary", () => {
  it("matches summarizeUptime and statusSince without loading the samples", () => {
    const now = Date.UTC(2026, 11, 3, 13, 37, 12);
    const week = now - 7 * 86_400_000;
    let seed = 7;
    const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
    const cases: Record<string, ("up" | "slow" | "failed")[]> = { mixed: [], allUp: [], endsSlow: [] };
    for (const [id, pick] of [["mixed", () => (rand() < 0.8 ? "up" : rand() < 0.5 ? "slow" : "failed")], ["allUp", () => "up"], ["endsSlow", () => (rand() < 0.9 ? "up" : "failed")]] as const) {
      const db = openDb(":memory:");
      // 8 days at one sample every 7 minutes, so some fall outside the 7-day window.
      const samples = Array.from({ length: (8 * 1440) / 7 }, (_, i) => ({ at: now - 8 * 86_400_000 + i * 7 * 60_000, status: pick() as "up" | "slow" | "failed", ms: 10 }));
      if (id === "endsSlow") samples.push({ at: now - 60_000, status: "slow", ms: 10 }, { at: now - 1000, status: "slow", ms: 10 });
      db.record(samples.map((x) => ({ ...x, id })));
      const kept = samples.filter((x) => x.at >= week);
      const last = kept.at(-1)!.status;
      for (const status of [last, last === "up" ? "failed" : "up"] as const) {
        expect(db.summary(id, status, now)).toEqual({ history: summarizeUptime(kept, now), since: statusSince(kept, status) });
      }
      cases[id] = kept.map((x) => x.status);
    }
    expect(cases.allUp!.every((x) => x === "up")).toBe(true);
  });
});
