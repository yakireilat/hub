import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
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
  it("counts the good and missed nights of a week, not those before the first backup", () => {
    expect(readNights(LOG, cfg, at("2026-12-20T10:00:00"), 7)).toMatchObject({ kept: 2, missed: 1, last: { size: "705 MB" } });
    expect(readNights("", cfg, at("2026-12-20T10:00:00"), 7)).toMatchObject({ kept: 0, missed: 7 });
  });

  it("is one quiet line while last night's is there", () => {
    expect(backupItem(LOG, cfg, at("2026-12-19T12:00:00"))).toMatchObject({
      id: "backup:core-01:ok", route: "fyi", status: "up", context: "705 MB · 2 of the last 14 nights",
    });
  });

  it("isn't late before it is due, and is right after", () => {
    expect(backupItem(LOG, cfg, at("2026-12-20T04:59:00")).id).toBe("backup:core-01:ok");
    expect(backupItem(LOG, cfg, at("2026-12-20T05:00:00"))).toMatchObject({
      id: "backup:core-01:missed-2026-12-20",
      route: "needs_action",
      status: "failed",
      context: "last good one 19 Dec, 03:38 · ssh: connect to host github.com port 22: Network is unreachable",
    });
  });

  it("asks again for the next missed night, and stops once one worked", () => {
    expect(backupItem(LOG, cfg, at("2026-12-21T09:00:00")).id).toBe("backup:core-01:missed-2026-12-21");
    expect(backupItem(`${LOG}2026-12-22 03:38:19 ok 714M\n`, cfg, at("2026-12-22T09:00:00"))).toMatchObject({ id: "backup:core-01:ok", context: "714 MB · 3 of the last 14 nights" });
  });

  it("says so when there is no good night, or no log at all", async () => {
    expect(backupItem("", cfg, at("2026-12-20T09:00:00")).context).toContain("last good one not in the log");
    const [item] = await createBackupAdapter([{ ...cfg, log: "/no/such.log" }]).read();
    expect(item).toMatchObject({ id: "backup:core-01:log", route: "needs_action", context: "can't read its log: ENOENT" });
  });

  describe("of two nodes", () => {
    const dir = mkdtempSync(path.join(tmpdir(), "hub-backup-"));
    afterEach(() => {
      vi.useRealTimers();
      rmSync(dir, { recursive: true, force: true });
    });

    it("shows the missed one under Needs action while the other is fine", async () => {
      vi.useFakeTimers({ toFake: ["Date"], now: at("2026-12-31T09:00:00") });
      const log = (node: string, text: string) => {
        writeFileSync(path.join(dir, node), text);
        return { node, due: "05:00", log: path.join(dir, node) };
      };
      const backups = [log("core-01", "2026-12-31 03:38:19 ok 735M\n"), log("niflheim", "2026-12-30 17:30:08 ok 50M\nssh: connect to host niflheim: No route to host\nerror: niflheim is unreachable\n")];
      const items = await createBackupAdapter(backups).read();
      expect(items).toMatchObject([
        { id: "backup:core-01:ok", title: "Nightly backup: core-01", route: "fyi", status: "up", context: "735 MB · 1 of the last 14 nights" },
        { id: "backup:niflheim:missed-2026-12-31", title: "Nightly backup: niflheim", route: "needs_action", status: "failed", context: "last good one 30 Dec, 17:30 · error: niflheim is unreachable" },
      ]);
    });
  });
});
