import { describe, expect, it } from "vitest";
import { createAlerts } from "./alerts";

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
});
