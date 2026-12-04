import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, readPrefs, updateView } from "./updates";

const pg = { any: "19.0-alpine", major: "18.3-alpine", minor: "18.1-alpine" };

describe("updates", () => {
  it("offers the newest version the track allows, and keeps the rest visible as hidden", () => {
    expect(updateView("postgres:18.1-alpine", ["niflheim"], pg, DEFAULT_PREFS)).toMatchObject({ available: "19.0-alpine", hidden: null, current: "18.1-alpine" });
    expect(updateView("postgres:18.1-alpine", ["niflheim"], pg, { ...DEFAULT_PREFS, track: "major" })).toMatchObject({
      available: "18.3-alpine",
      hidden: "19.0-alpine",
    });
  });

  it("stays quiet about a skipped version, but not about a newer one", () => {
    const skipped = updateView("postgres:18.1-alpine", ["niflheim"], pg, { ...DEFAULT_PREFS, skip: "19.0-alpine" });
    expect(skipped).toMatchObject({ available: null, hidden: "19.0-alpine" });
    const newer = updateView("postgres:18.1-alpine", ["niflheim"], { ...pg, any: "19.1-alpine" }, { ...DEFAULT_PREFS, skip: "19.0-alpine" });
    expect(newer.available).toBe("19.1-alpine");
  });

  it("reads stored preferences defensively and names the image", () => {
    expect(readPrefs({ monitor: false, track: "bogus", skip: "" })).toEqual({ monitor: false, track: "all", skip: null });
    expect(updateView("lscr.io/linuxserver/radarr:7.0.3", ["niflheim"], undefined, DEFAULT_PREFS)).toMatchObject({
      name: "radarr",
      repo: "lscr.io/linuxserver/radarr",
      available: null,
    });
  });
});
