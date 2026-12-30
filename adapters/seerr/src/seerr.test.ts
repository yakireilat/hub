import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createSampleSeerr, createSeerrAdapter, createSeerrClient, minutesLeft, progressOf, type SeerrRequest } from "./index";

const NOW = Date.UTC(2026, 11, 30, 12, 0);
const iso = (daysAgo: number) => new Date(NOW - daysAgo * 86_400_000).toISOString();

const req = (id: number, status: number, media: Partial<SeerrRequest["media"]> = {}, over: Partial<SeerrRequest> = {}): SeerrRequest => ({
  id, status, type: "movie", createdAt: iso(id), updatedAt: iso(id), requestedBy: { displayName: "alex@example.test" }, media: { tmdbId: 100 + id, status: 3, ...media }, ...over,
});

function fakeSeerr(requests: SeerrRequest[], down = false) {
  const calls: string[] = [];
  const fetchFn: typeof fetch = async (input, init) => {
    const path = String(input).replace("http://seerr:5055/api/v1", "");
    calls.push(`${init?.method ?? "GET"} ${path}`);
    expect((init?.headers as Record<string, string>)["X-Api-Key"]).toBe("key");
    if (down) throw new TypeError("fetch failed");
    const want = { pending: [1], failed: [4], all: [1, 2, 3, 4, 5] }[/filter=(\w+)/.exec(path)?.[1] ?? "all"]!;
    if (path.startsWith("/request?")) return Response.json({ results: requests.filter((r) => want.includes(r.status)) });
    const decide = /^\/request\/(\d+)\/(approve|decline|retry)$/.exec(path);
    if (decide) {
      const r = requests.find((x) => x.id === Number(decide[1]))!;
      if (r.status !== (decide[2] === "retry" ? 4 : 1)) return Response.json({}, { status: 409 });
      r.status = decide[2] === "decline" ? 3 : 2;
      return Response.json(r);
    }
    if (path.startsWith("/media?"))
      return Response.json({ results: [{ mediaType: "tv", tmdbId: 9, mediaAddedAt: iso(1) }, { mediaType: "movie", tmdbId: 8, mediaAddedAt: iso(6) }, { mediaType: "movie", tmdbId: 7, mediaAddedAt: iso(8) }] });
    if (path.startsWith("/movie/")) return Response.json({ title: `Film ${path.slice(7)}`, releaseDate: "1927-01-10", posterPath: "/poster1.jpg" });
    if (path.startsWith("/tv/")) return Response.json({ name: "Show", firstAirDate: "1915-11-13", posterPath: "https://elsewhere.test/x.jpg" });
    if (path === "/service/radarr") return Response.json([{ id: 0, isDefault: true, activeDirectory: "/movies" }]);
    if (path === "/service/radarr/0") return Response.json({ rootFolders: [{ path: "/other", freeSpace: 1 }, { path: "/movies", freeSpace: 350 * 1024 ** 3 }] });
    return new Response(null, { status: 404 });
  };
  const adapter = createSeerrAdapter({
    client: createSeerrClient({ url: "http://seerr:5055/", apiKey: "key", fetchFn }),
    publicUrl: "https://request.test",
    posterUrl: (f) => `/posters/${f}`,
    now: Date.now,
  });
  return { calls, adapter, sent: () => calls.filter((c) => c.startsWith("POST")) };
}

beforeEach(() => void vi.useFakeTimers({ now: NOW }));
afterEach(() => void vi.useRealTimers());

describe("Seerr adapter", () => {
  it("lists what is new in the library since a moment, and says when Seerr doesn't answer", async () => {
    expect(await fakeSeerr([]).adapter.added(NOW - 7 * 86_400_000)).toEqual([{ title: "Show (1915)", kind: "Series" }, { title: "Film 8 (1927)", kind: "Movie" }]);
    await expect(fakeSeerr([], true).adapter.added(0)).rejects.toThrow("Seerr didn't answer");
  });

  it("asks for a yes or no on waiting requests, with who asked, a poster and the free space", async () => {
    const { adapter } = fakeSeerr([req(1, 1), req(2, 5, { status: 5 })]);
    const items = await adapter.read();
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: "seerr:1", kind: "request", route: "needs_action", title: "Film 101 (1927)", statusLabel: "Waiting",
      context: "Movie · alex asked · 350 GB free", image: "/posters/poster1.jpg", href: "https://request.test/movie/101",
    });
    expect(items[0]!.actions.map((a) => a.id)).toEqual(["approve", "decline"]);
  });

  it("tells what became of every request", async () => {
    const { adapter } = fakeSeerr([
      req(1, 1),
      req(2, 2, { downloadStatus: [{ size: 100, sizeLeft: 38, timeLeft: "00:12:10" }] }),
      req(3, 3),
      req(4, 4),
      req(5, 5, { status: 5 }),
      req(6, 5, { status: 7 }),
      req(7, 2, { status: 4 }, { type: "tv", seasons: [{ seasonNumber: 2 }, { seasonNumber: 1 }] }),
    ]);
    const m = await adapter.media();
    expect(m).toMatchObject({ connected: true, sample: false, downloading: 1, freeBytes: 350 * 1024 ** 3 });
    expect(m.waiting.map((i) => i.id)).toEqual(["seerr:1"]);
    expect(m.history.map((i) => [i.meta?.outcome, i.statusLabel, i.context])).toEqual([
      ["approved", "Downloading 62 %", "about 12 min left · Movie · alex"],
      ["declined", "Declined", "Movie · alex"],
      ["failed", "Failed", "Movie · alex"],
      ["available", "Available", "Movie · alex"],
      ["removed", "Removed", "Movie · alex"],
      ["approved", "Partly available", "Series, seasons 1, 2 · alex"],
    ]);
    // A picture address from anywhere but TMDB is left out.
    expect(m.history.at(-1)!.image).toBeUndefined();
  });

  it("holds a decision so it can be undone, then sends it once", async () => {
    const { adapter, sent } = fakeSeerr([req(1, 1)]);
    await adapter.read();
    expect(await adapter.act("seerr:1", "decline")).toEqual({ ok: true, message: "Declined Film 101", undo: "undo" });
    expect(await adapter.read()).toEqual([]);
    expect((await adapter.media()).history[0]).toMatchObject({ statusLabel: "Declined", actions: [{ id: "undo" }] });
    expect(adapter.commands!().map((c) => c.label)).toContain("Undo: Declined Film 101");
    expect(await adapter.act("seerr:1", "approve")).toMatchObject({ ok: false });

    await vi.advanceTimersByTimeAsync(9_000);
    expect(await adapter.act("seerr:1", "undo")).toMatchObject({ ok: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(sent()).toEqual([]);
    expect((await adapter.read())[0]?.id).toBe("seerr:1");

    await adapter.act("seerr:1", "approve");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(sent()).toEqual(["POST /request/1/approve"]);
    expect(await adapter.act("seerr:1", "undo")).toMatchObject({ ok: false });
    expect((await adapter.media()).history[0]).toMatchObject({ statusLabel: "Approved", actions: [] });
  });

  it("says so when a decision didn't go through", async () => {
    const list = [req(1, 1)];
    const { adapter } = fakeSeerr(list);
    await adapter.act("seerr:1", "approve");
    list[0]!.status = 3; // Declined in Seerr meanwhile.
    await vi.advanceTimersByTimeAsync(10_000);
    expect((await adapter.media()).history[0]?.context).toBe("Movie · alex");
    list[0]!.status = 1;
    await vi.advanceTimersByTimeAsync(30_000);
    expect((await adapter.read())[0]?.context).toContain("Approve didn't go through: Seerr says it was already decided");
  });

  it("retries a failed request; an old failure no longer needs you", async () => {
    const { adapter, sent } = fakeSeerr([req(3, 4), req(20, 4)]);
    const items = await adapter.read();
    expect(items.map((i) => i.route)).toEqual(["needs_action", "fyi"]);
    expect(items[0]!.id).toBe(`seerr:3:${Date.parse(iso(3))}`);
    expect(await adapter.act(items[0]!.id, "retry")).toEqual({ ok: true, message: "Trying Film 103 again" });
    expect(sent()).toEqual(["POST /request/3/retry"]);
  });

  it("asks a machine that's off once in a while, not on every read", async () => {
    const { adapter, calls } = fakeSeerr([], true);
    expect(await adapter.media()).toMatchObject({ error: "Seerr didn't answer", waiting: [] });
    await expect(adapter.read()).rejects.toThrow("Seerr didn't answer");
    expect(calls.filter((c) => c.includes("filter=all"))).toHaveLength(1);
  });

  it("never holds up the rest of the hub", async () => {
    const client = { ...createSampleSeerr(), requests: () => new Promise<SeerrRequest[]>(() => {}) };
    const items = createSeerrAdapter({ client, publicUrl: "https://request.test" }).read();
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await items).toEqual([]);
  });

  it("reads Radarr's and Sonarr's queue times", () => {
    expect([minutesLeft("00:12:10"), minutesLeft("1.02:00:00"), minutesLeft("00:00:10"), minutesLeft("00:00:00"), minutesLeft(undefined)]).toEqual([12, 1560, 1, null, null]);
    expect(progressOf([{ size: 100, sizeLeft: 100 }, { size: 100, sizeLeft: 0, timeLeft: "03:00:00" }])).toEqual({ percent: 50, left: "about 3 h left" });
    expect(progressOf([])).toBeNull();
  });
});
