import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it, vi } from "vitest";
import { createAlerts, createOutbox, webhookSender, type LateAlert } from "./alerts";

describe("alerts", () => {
  it("alerts after N failed checks in a row, once, and again on recovery; blips stay quiet", () => {
    const sent: string[] = [];
    const observe = createAlerts(3, async (title, level, message) => (sent.push(`${level}: ${title} — ${message}`), true));
    const M = 60_000;
    const seq = (statuses: string[]) =>
      statuses.forEach((st, i) => observe([{ id: "j", name: "Jellyfin", status: st as "up" }], i * M));

    seq(["up", "failed", "failed", "up"]); // blip
    expect(sent).toEqual([]);

    seq(["failed", "failed", "failed", "failed", "failed", "up"]);
    expect(sent).toEqual([
      "error: Jellyfin is down — Jellyfin has failed 3 checks in a row.",
      "info: Jellyfin is back — Jellyfin answers again after 5 min down.",
    ]);
  });

  it("sends one email when a whole machine goes away, and one when it is back", () => {
    const sent: string[] = [];
    const observe = createAlerts(3, async (title, level, message) => (sent.push(`${level}: ${title}\n${message}`), true));
    const round = (status: "up" | "failed", at: number, other: "up" | "failed" = "up") =>
      observe([{ id: "s", name: "Sonarr", node: "niflheim", status }, { id: "r", name: "Radarr", node: "niflheim", status }, { id: "g", name: "Gitea", node: "core-01", status: other }], at * 60_000);
    for (const at of [0, 1, 2, 3, 4]) round("failed", at);
    round("up", 5);
    expect(sent).toEqual([
      "error: niflheim: 2 services are down\nThese failed 3 checks in a row:\n\nSonarr\nRadarr",
      "info: niflheim: 2 services are back\nThese answer again:\n\nSonarr, after 5 min down\nRadarr, after 5 min down",
    ]);
    sent.length = 0;
    for (const at of [0, 1, 2]) round("failed", at, "failed"); // two machines: no name in front
    expect(sent.map((s) => s.split("\n")[0])).toEqual(["error: 3 services are down"]);
  });

  it("waits for the last service of an outage before saying they are back, 15 minutes at most", () => {
    const sent: string[] = [];
    const observe = createAlerts(3, async (title, level, message) => (sent.push(`${level}: ${title}\n${message}`), true));
    /** Minute each one answers again. */
    const run = (up: Record<string, number>, until: number) => {
      for (let at = 0; at <= until; at++) observe(Object.entries(up).map(([name, m]) => ({ id: name, name, node: "niflheim", status: at < m ? "failed" : "up" })), at * 60_000);
    };
    // niflheim's restart on 31 December: 10 emails before this.
    run({ Radarr: 6, Sonarr: 7, Dozzle: 10, BookOrbit: 14 }, 20);
    expect(sent).toEqual([
      "error: niflheim: 4 services are down\nThese failed 3 checks in a row:\n\nRadarr\nSonarr\nDozzle\nBookOrbit",
      "info: niflheim: 4 services are back\nThese answer again:\n\nRadarr, after 6 min down\nSonarr, after 7 min down\nDozzle, after 10 min down\nBookOrbit, after 14 min down",
    ]);
    sent.length = 0;
    run({ Radarr: 6, Sonarr: 7, Dozzle: 60 }, 61); // one stays down: it doesn't hold the others' news for long
    expect(sent.slice(1)).toEqual([
      "info: niflheim: 2 services are back\nThese answer again:\n\nRadarr, after 6 min down\nSonarr, after 7 min down\n\nStill down: Dozzle.",
      "info: Dozzle is back\nDozzle answers again after 1 h down.",
    ]);
  });

  it("keeps what can't be sent, and sends it as one email with times once it can", async () => {
    const sent: string[] = [];
    let online = false;
    let late: LateAlert[] = [];
    let now = new Date("2026-12-21T20:25:00").getTime();
    const box = createOutbox(
      async (title, level, message) => (online ? (sent.push(`${level}: ${title}\n${message}`), true) : false),
      { get: () => late, set: (v) => (late = v) },
      () => now,
    );
    // A whole node going away at once, as on 21 December.
    await Promise.all([box.send("Sonarr is down", "error", "Failed 3 checks in a row."), box.send("Radarr is down", "error", "Failed 3 checks in a row.")]);
    now += 5 * 60_000;
    await box.flush(); // still offline
    expect([sent.length, late.length]).toEqual([0, 2]);

    online = true;
    await box.send("Internet is back", "info", "Answers again."); // joins the ones waiting
    await Promise.all([box.flush(), box.flush()]);
    expect(late).toEqual([]);
    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatch(/^error: 3 alerts from while email was down\n/);
    expect(sent[0]).toContain("21 Dec, 20:25 · Sonarr is down. Failed 3 checks in a row.");
    expect(sent[0]).toContain("21 Dec, 20:30 · Internet is back. Answers again.");

    await box.send("Gitea is down", "error", "Failed."); // back to normal: straight out
    expect(sent[1]).toBe("error: Gitea is down\nFailed.");
  });

  it("doesn't hand n8n an email it couldn't send", async () => {
    let posts = 0;
    const server = createServer((_req, res) => (posts++, res.end("ok"))).listen(0);
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await webhookSender(url, "t", async () => { throw new Error("Unreachable"); })("a", "info", "b")).toBe(false);
    expect(posts).toBe(0);
    expect(await webhookSender(url, "t", async () => {})("a", "info", "b")).toBe(true);
    expect(posts).toBe(1);
    quiet.mockRestore();
    server.close();
  });
});
