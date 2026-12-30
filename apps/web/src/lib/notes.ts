import type { ActResult, Adapter, Item } from "@hub/core";

export interface Note {
  id: number;
  text: string;
  /** Epoch ms. */
  at: number;
}

/** hub.db on the server, a list in the demo. Done notes are kept, so Done can be undone. */
export interface NoteStore {
  /** Notes that aren't done. */
  notes(): Note[];
  addNote(text: string): void;
  /** False when there is no such note. */
  setNoteDone(id: number, done: boolean): boolean;
}

const MAX_CHARS = 2000;
const TITLE_CHARS = 120;

export function capture(store: NoteStore, text: string): ActResult {
  const t = text.trim();
  if (!t) return { ok: false, message: "Nothing to capture" };
  if (t.length > MAX_CHARS) return { ok: false, message: `Too long: ${t.length} characters, a note holds ${MAX_CHARS}` };
  store.addNote(t);
  return { ok: true, message: "Captured, it's in your Inbox under Notes" };
}

function toItem(n: Note): Item {
  const line = n.text.split("\n")[0]!;
  const title = line.length > TITLE_CHARS ? `${line.slice(0, TITLE_CHARS - 1)}…` : line;
  return {
    id: `notes:${n.id}`,
    source: "notes",
    kind: "note",
    title,
    context: title === n.text ? "Captured" : n.text,
    time: new Date(n.at).toISOString(),
    status: "idle",
    statusLabel: "Note",
    route: "fyi",
    actions: [{ id: "done", label: "Done", primary: true }],
    href: /https?:\/\/[^\s<>"]+/.exec(n.text)?.[0] ?? "/inbox?tab=notes",
  };
}

export function createNotesAdapter(store: NoteStore): Adapter {
  return {
    id: "notes",
    name: "Notes",
    read: async () => store.notes().map(toItem),
    async act(itemId, actionId) {
      const id = Number(/^notes:(\d+)$/.exec(itemId)?.[1]);
      if (!id || (actionId !== "done" && actionId !== "reopen")) return { ok: false, message: "Unknown action" };
      const done = actionId === "done";
      if (!store.setNoteDone(id, done)) return { ok: false, message: "No such note" };
      return done ? { ok: true, message: "Done", undo: "reopen" } : { ok: true, message: "Back in your Inbox" };
    },
    link: (item) => item.href,
  };
}
