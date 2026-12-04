import { describe, expect, it } from "vitest";
import { DEFAULT_PREFS, hubChecks, readPrefs, updateView } from "./updates";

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
    expect(readPrefs({ monitor: false, track: "bogus", skip: "" })).toEqual({ monitor: false, track: "all", skip: null, auto: false });
    expect(updateView("lscr.io/linuxserver/radarr:7.0.3", ["niflheim"], undefined, DEFAULT_PREFS)).toMatchObject({
      name: "radarr",
      repo: "lscr.io/linuxserver/radarr",
      available: null,
    });
  });

  it("reviews: a minor bump passes, a major one warns, a database's major one and a node without updater block", () => {
    const levels = (v: ReturnType<typeof updateView>, has = (_: string) => true) => hubChecks(v, has).map((c) => c.level);
    const radarr = updateView("lscr.io/linuxserver/radarr:7.0.3", ["niflheim"], { any: "8.0.1", major: "7.1.0", minor: null }, DEFAULT_PREFS);
    expect(levels(radarr)).toEqual(["ok", "warn"]);
    expect(levels(updateView(radarr.image, ["niflheim"], { any: "8.0.1", major: "7.1.0", minor: null }, { ...DEFAULT_PREFS, track: "major" }))).toEqual(["ok"]);
    expect(levels(updateView("postgres:18.1-alpine", ["niflheim"], pg, DEFAULT_PREFS))).toEqual(["ok", "block"]);
    expect(levels(updateView("postgres:18.1-alpine", ["niflheim"], pg, { ...DEFAULT_PREFS, track: "major" }))).toEqual(["ok"]);
    expect(levels(radarr, (n) => n !== "niflheim")).toEqual(["ok", "warn", "block"]);
    expect(levels(updateView("postgres:18.1-alpine", ["niflheim"], { any: null, major: null, minor: null }, DEFAULT_PREFS))).toEqual(["block"]);
  });
});
