import { buildInbox, createHub } from "@hub/core";
import { describe, expect, it, vi } from "vitest";
import { capture, createNotesAdapter } from "./notes";

vi.mock("server-only", () => ({}));
const { openDb } = await import("./db");

describe("captured notes", () => {
  it("are saved, wait in the Inbox but not on Today, and come back when Done is undone", async () => {
    const db = openDb(":memory:");
    const hub = createHub([createNotesAdapter(db)]);
    expect(capture(db, "  call the bank ")).toMatchObject({ ok: true });
    expect(capture(db, "read https://example.net/a tomorrow")).toMatchObject({ ok: true });

    const titles = async () => buildInbox(await hub.items(), []).entries.map((e) => e.item.title).sort();
    expect(await titles()).toEqual(["call the bank", "read https://example.net/a tomorrow"]);
    expect((await hub.items()).map((i) => i.href)).toEqual(["/inbox?tab=notes", "https://example.net/a"]);
    // The TV reads Today without signing in.
    expect(JSON.stringify(await hub.today())).not.toContain("bank");

    const done = await hub.act("notes:1", "done");
    expect(done).toMatchObject({ ok: true, undo: "reopen" });
    expect(await titles()).toEqual(["read https://example.net/a tomorrow"]);
    await hub.act("notes:1", done.undo!);
    expect(await titles()).toHaveLength(2);
    expect((await hub.act("notes:99", "done")).ok).toBe(false);
  });

  it("refuses empty and oversized text instead of dropping any of it, and keeps long notes whole", async () => {
    const db = openDb(":memory:");
    expect(capture(db, "  ").ok).toBe(false);
    expect(capture(db, "x".repeat(2001)).ok).toBe(false);
    expect(db.notes()).toEqual([]);
    const long = "word ".repeat(60).trim();
    capture(db, long);
    const [item] = await createNotesAdapter(db).read();
    expect(item!.title).toHaveLength(120);
    expect(item!.context).toBe(long);
  });
});
