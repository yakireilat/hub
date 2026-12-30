import { expect, it } from "vitest";
import { createGone, createJobsAdapter } from "./jobs";

const NOW = Date.UTC(2026, 11, 31, 12);
const H = 3_600_000;
const DAY = 24 * H;

it("lists every job, and puts only the late ones in the Inbox", async () => {
  const jobs = createJobsAdapter(
    async () => ({
      jobs: [
        { name: "Disk check", node: "niflheim", okAt: NOW - 5 * H, everyMs: DAY },
        { name: "Disk check", node: "core-01", okAt: NOW - 38 * H, everyMs: DAY },
        { name: "Practice restore", node: "core-01", okAt: 0, everyMs: 31 * DAY },
      ],
      updates: [
        { node: "core-01", waiting: 3, security: 0, restartSince: null },
        { node: "niflheim", waiting: 35, security: 4, restartSince: NOW - 6 * DAY },
      ],
    }),
    () => NOW,
  );
  expect((await jobs.all()).map((i) => [i.title, i.statusLabel, i.meta?.when])).toEqual([
    ["System updates: niflheim", "Restart needed", ""],
    ["Disk check: core-01", "Late", "daily"],
    ["Disk check: niflheim", "On time", "daily"],
    ["Practice restore: core-01", "Late", "monthly"],
  ]);
  expect((await jobs.read()).map((i) => i.title)).toEqual(["System updates: niflheim", "Disk check: core-01", "Practice restore: core-01"]);
});

it("calls an address gone only after a whole day without an answer, and forgets it once it answers", async () => {
  let t = NOW;
  let up = false;
  let saved: Record<string, number> = {};
  const gone = createGone({ get: () => saved, set: (s) => (saved = s) }, async () => { if (!up) throw new Error("refused"); }, () => t);
  const ask = async () => { await gone(["netdata:19999"]); await new Promise((r) => setTimeout(r)); return gone(["netdata:19999"]); };
  expect(await ask()).toEqual([]);
  t += 23 * H;
  expect(await ask()).toEqual([]);
  t += 2 * H;
  expect(await ask()).toEqual(["netdata:19999"]);
  up = true;
  t += H;
  expect(await ask()).toEqual([]);
});
