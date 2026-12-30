import { describe, expect, it } from "vitest";
import { backupItem, createBackupAdapter, readNights } from "./backup";

// As core-01 wrote it in December 2026, when the internet was gone for two nights.
const LOG = `remote: warning: GH001: Large files detected.
2026-12-18 03:38:27 ok 717M
2026-12-19 03:38:25 ok 705M
ssh: connect to host github.com port 22: Network is unreachable
fatal: Could not read from remote repository.
`;
const cfg = { node: "core-01", due: "05:00" };
const at = (s: string) => new Date(s); // local time, like the log

describe("nightly backup", () => {
  it("counts the good nights of a week, missed ones left out", () => {
    expect(readNights(LOG, cfg, at("2026-12-20T10:00:00"), 7)).toMatchObject({ kept: 2, last: { size: "705 MB" } });
  });

  it("is one quiet line while last night's is there", () => {
    expect(backupItem(LOG, cfg, at("2026-12-19T12:00:00"))).toMatchObject({
      id: "backup:ok", route: "fyi", status: "up", context: "core-01 · 705 MB · 2 of the last 14 nights",
    });
  });

  it("isn't late before it is due, and is right after", () => {
    expect(backupItem(LOG, cfg, at("2026-12-20T04:59:00")).id).toBe("backup:ok");
    expect(backupItem(LOG, cfg, at("2026-12-20T05:00:00"))).toMatchObject({
      id: "backup:missed-2026-12-20",
      route: "needs_action",
      status: "failed",
      context: "core-01 · last good one 19 Dec, 03:38 · ssh: connect to host github.com port 22: Network is unreachable",
    });
  });

  it("asks again for the next missed night, and stops once one worked", () => {
    expect(backupItem(LOG, cfg, at("2026-12-21T09:00:00")).id).toBe("backup:missed-2026-12-21");
    expect(backupItem(`${LOG}2026-12-22 03:38:19 ok 714M\n`, cfg, at("2026-12-22T09:00:00"))).toMatchObject({ id: "backup:ok", context: "core-01 · 714 MB · 3 of the last 14 nights" });
  });

  it("says so when there is no good night, or no log at all", async () => {
    expect(backupItem("", cfg, at("2026-12-20T09:00:00")).context).toContain("last good one not in the log");
    const [item] = await createBackupAdapter({ ...cfg, log: "/no/such.log" }).read();
    expect(item).toMatchObject({ id: "backup:log", route: "needs_action", context: "core-01 · can't read its log: ENOENT" });
  });
});
