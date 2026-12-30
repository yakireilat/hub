import { formatBytes, type ActResult, type Adapter, type Command, type Item, type MediaOutcome, type MediaPayload } from "@hub/core";

/** The parts of Seerr's answers the hub reads (Seerr 3.5). */
export interface SeerrRequest {
  id: number;
  /** 1 pending, 2 approved, 3 declined, 4 failed, 5 completed. */
  status: number;
  type: "movie" | "tv";
  is4k?: boolean;
  createdAt: string;
  updatedAt: string;
  requestedBy?: { displayName?: string };
  seasons?: { seasonNumber: number }[];
  media: {
    tmdbId: number;
    /** 1 unknown, 2 pending, 3 processing, 4 partly available, 5 available, 7 deleted. */
    status: number;
    status4k?: number;
    downloadStatus?: SeerrDownload[];
    downloadStatus4k?: SeerrDownload[];
  };
}

/** One line of Radarr's or Sonarr's queue, as Seerr passes it on. */
interface SeerrDownload {
  size: number;
  sizeLeft: number;
  /** "00:12:30" or "1.02:03:04". */
  timeLeft?: string;
}

export interface SeerrTitle {
  title: string;
  year: string;
  /** TMDB file name, e.g. "abc.jpg". */
  poster?: string;
}

export interface SeerrClient {
  requests(filter: "pending" | "failed" | "all"): Promise<SeerrRequest[]>;
  title(type: "movie" | "tv", tmdbId: number): Promise<SeerrTitle>;
  /** What the library got last, newest first: movies, and series when their first episodes came. */
  added(): Promise<{ mediaType: "movie" | "tv"; tmdbId: number; mediaAddedAt: string }[]>;
  /** Free bytes on the disk Radarr saves to, or null. */
  freeBytes(): Promise<number | null>;
  send(id: number, action: SeerrAction): Promise<void>;
}

export type SeerrAction = "approve" | "decline" | "retry";

/** The Seerr API (/api/v1) with its API key: reads requests, approves, declines and retries them. */
export function createSeerrClient(opts: { url: string; apiKey: string; fetchFn?: typeof fetch }): SeerrClient {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = `${opts.url.replace(/\/$/, "")}/api/v1`;

  async function call<T>(path: string, method = "GET"): Promise<T> {
    let res: Response;
    try {
      res = await fetchFn(`${base}${path}`, {
        method,
        headers: { "X-Api-Key": opts.apiKey, accept: "application/json" },
        signal: AbortSignal.timeout(8_000),
      });
    } catch {
      throw new Error("Seerr didn't answer");
    }
    if (res.status === 401 || res.status === 403) throw new Error("Seerr rejected the API key");
    if (res.status === 409) throw new Error("Seerr says it was already decided");
    if (res.status === 404) throw new Error("Seerr no longer has it");
    if (!res.ok) throw new Error(`Seerr answered HTTP ${res.status}`);
    return (await res.json()) as T;
  }

  return {
    // ponytail: the newest 100 of each; page through them if anyone needs older history here.
    requests: async (filter) => (await call<{ results: SeerrRequest[] }>(`/request?take=100&sort=added&filter=${filter}`)).results,
    added: async () =>
      (await call<{ results: { mediaType: "movie" | "tv"; tmdbId: number; mediaAddedAt: string }[] }>("/media?take=100&filter=allavailable&sort=mediaAdded")).results,
    async title(type, tmdbId) {
      const d = await call<{ title?: string; name?: string; releaseDate?: string; firstAirDate?: string; posterPath?: string | null }>(`/${type}/${tmdbId}`);
      const poster = d.posterPath?.replace(/^\//, "") ?? "";
      return { title: d.title ?? d.name ?? "", year: (d.releaseDate || d.firstAirDate || "").slice(0, 4), ...(POSTER_FILE.test(poster) ? { poster } : {}) };
    },
    async freeBytes() {
      const servers = await call<{ id: number; isDefault: boolean; activeDirectory: string }[]>("/service/radarr");
      const server = servers.find((s) => s.isDefault) ?? servers[0];
      if (!server) return null;
      const { rootFolders } = await call<{ rootFolders: { path: string; freeSpace?: number }[] }>(`/service/radarr/${server.id}`);
      return (rootFolders.find((f) => f.path === server.activeDirectory) ?? rootFolders[0])?.freeSpace ?? null;
    },
    send: async (id, action) => void (await call(`/request/${id}/${action}`, "POST")),
  };
}

function outcomeOf(r: SeerrRequest): { outcome: MediaOutcome; partly?: boolean } {
  const media = r.is4k ? r.media.status4k : r.media.status;
  if (r.status === 1) return { outcome: "waiting" };
  if (r.status === 3) return { outcome: "declined" };
  if (r.status === 4) return { outcome: "failed" };
  if (media === 7 || (r.status === 5 && media === 1)) return { outcome: "removed" };
  if (media === 5 || r.status === 5) return { outcome: "available" };
  return { outcome: "approved", partly: media === 4 };
}

const LOOK: Record<MediaOutcome, Pick<Item, "status" | "statusLabel">> = {
  waiting: { status: "info", statusLabel: "Waiting" },
  approved: { status: "info", statusLabel: "Approved" },
  available: { status: "up", statusLabel: "Available" },
  declined: { status: "idle", statusLabel: "Declined" },
  failed: { status: "failed", statusLabel: "Failed" },
  removed: { status: "idle", statusLabel: "Removed" },
};

/** "Movie", "Series, season 1", "Series, 4 seasons". */
function kindOf(r: SeerrRequest): string {
  if (r.type === "movie") return "Movie";
  const s = (r.seasons ?? []).map((x) => x.seasonNumber).sort((a, b) => a - b);
  if (!s.length) return "Series";
  if (s.length > 3) return `Series, ${s.length} seasons`;
  return `Series, ${s.length > 1 ? "seasons" : "season"} ${s.join(", ")}`;
}

/** "Metropolis (1927)", or "Movie 123" while its title is unknown. */
function nameWithYear(t: SeerrTitle, type: "movie" | "tv", tmdbId: number): string {
  const name = t.title || `${type === "tv" ? "Series" : "Movie"} ${tmdbId}`;
  return t.year ? `${name} (${t.year})` : name;
}

/** Seerr falls back to the email address for people without a name; the hub shows only the part before the @. */
const nameOf = (r: SeerrRequest) => (r.requestedBy?.displayName || "Someone").split("@")[0]!;

/** Minutes in "00:12:30" or "1.02:03:04"; null when it isn't one, or nothing is left. */
export function minutesLeft(t: string | undefined): number | null {
  const m = /^(?:(\d+)\.)?(\d+):(\d+):(\d+)/.exec(t ?? "");
  if (!m) return null;
  const min = Number(m[1] ?? 0) * 1440 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 60;
  return min > 0 ? Math.max(1, Math.round(min)) : null;
}

/** All of a request's downloads together; the slowest one says how long is left. */
export function progressOf(downloads: SeerrDownload[]): { percent: number; left: string | null } | null {
  const size = downloads.reduce((n, d) => n + d.size, 0);
  if (!size) return null;
  const percent = Math.min(100, Math.max(0, Math.floor((1 - downloads.reduce((n, d) => n + d.sizeLeft, 0) / size) * 100)));
  const min = Math.max(0, ...downloads.map((d) => minutesLeft(d.timeLeft) ?? 0));
  return { percent, left: !min ? null : min < 90 ? `about ${min} min left` : `about ${Math.round(min / 60)} h left` };
}

/** Failed requests older than this stay on the Media screen but no longer ask for you. */
const FAILED_NEEDS_YOU_MS = 14 * 86_400_000;
const FRESH_MS = 20_000;
const FREE_MS = 5 * 60_000;
/** The media machine can be off: the rest of the hub never waits longer than this for it. */
const PATIENCE_MS = 2_000;

/** A poster's file name on TMDB; anything else is not fetched or linked. */
export const POSTER_FILE = /^[\w-]+\.(?:jpg|png|webp)$/;

const DECIDED = { approve: "Approved", decline: "Declined" } as const;
type Decision = keyof typeof DECIDED;

/**
 * Media requests: the waiting ones need you, with Approve and Decline; failed ones offer Retry.
 * Seerr can't take a decision back, so one waits `undoMs` here before it is sent, and Undo drops it.
 * If the hub restarts meanwhile it is simply not sent, and the request is still waiting.
 */
export function createSeerrAdapter(opts: {
  client: SeerrClient;
  publicUrl: string;
  /** Where the hub serves a poster, from its TMDB file name. */
  posterUrl?: (file: string) => string;
  undoMs?: number;
  sample?: boolean;
  now?: () => number;
}): Adapter & {
  media(): Promise<MediaPayload>;
  /** Movies and series new in the library since `since` (epoch ms), newest first. */
  added(since: number): Promise<{ title: string; kind: string }[]>;
} {
  const { client } = opts;
  const now = opts.now ?? Date.now;
  const undoMs = opts.undoMs ?? 10_000;
  const pub = opts.publicUrl.replace(/\/$/, "");
  const titles = new Map<string, SeerrTitle>();
  /** Decisions still waiting to be sent. */
  const held = new Map<number, { action: Decision; name: string; sent: boolean; timer: ReturnType<typeof setTimeout> }>();
  /** Why the last action on a request didn't go through. */
  const problems = new Map<number, string>();
  let lists: { at: number; value: Promise<SeerrRequest[]> } | undefined;
  let free: { at: number; value: Promise<number | null> } | undefined;
  let last: Item[] = [];

  function load(): Promise<SeerrRequest[]> {
    if (lists && now() - lists.at < FRESH_MS) return lists.value;
    // Waiting and failed ones on their own too, so an old one isn't missed behind a hundred newer requests.
    const value = Promise.all([client.requests("all"), client.requests("pending"), client.requests("failed")]).then((all) =>
      [...new Map(all.flat().map((r) => [r.id, r])).values()].sort((a, b) => b.createdAt.localeCompare(a.createdAt)),
    );
    lists = { at: now(), value };
    value.catch(() => {}); // Kept for FRESH_MS even when it failed: a machine that's off isn't asked on every read.
    return value;
  }

  function freeBytes(): Promise<number | null> {
    if (!free || now() - free.at > FREE_MS) free = { at: now(), value: client.freeBytes().catch(() => null) };
    return free.value;
  }

  async function titleOf(r: { type: "movie" | "tv"; media: { tmdbId: number } }): Promise<SeerrTitle> {
    const key = `${r.type}/${r.media.tmdbId}`;
    const known = titles.get(key);
    if (known) return known;
    try {
      const t = await client.title(r.type, r.media.tmdbId);
      titles.set(key, t);
      return t;
    } catch {
      return { title: "", year: "" };
    }
  }

  async function toItem(r: SeerrRequest): Promise<Item> {
    const t = await titleOf(r);
    const hold = held.get(r.id);
    const { outcome, partly } = hold ? { outcome: hold.action === "approve" ? "approved" : "declined" } as const : { ...outcomeOf(r) };
    const problem = outcome === "waiting" || outcome === "failed" ? problems.get(r.id) : undefined;
    const p = outcome === "approved" && !hold ? progressOf((r.is4k ? r.media.downloadStatus4k : r.media.downloadStatus) ?? []) : null;
    const by = nameOf(r);
    const needsYou = outcome === "waiting" || (outcome === "failed" && now() - Date.parse(r.updatedAt) < FAILED_NEEDS_YOU_MS);
    return {
      // A new failure is a new item, so an acknowledged one doesn't hide it.
      id: outcome === "failed" ? `seerr:${r.id}:${Date.parse(r.updatedAt)}` : `seerr:${r.id}`,
      source: "seerr",
      kind: "request",
      title: nameWithYear(t, r.type, r.media.tmdbId),
      context: [problem, p?.left, kindOf(r) + (r.is4k ? " in 4K" : ""), outcome === "waiting" ? `${by} asked` : by].filter(Boolean).join(" · "),
      time: r.createdAt,
      ...LOOK[outcome],
      ...(partly ? { statusLabel: "Partly available" } : {}),
      ...(p ? { statusLabel: `Downloading ${p.percent} %`, progress: p.percent } : {}),
      route: needsYou ? "needs_action" : "fyi",
      actions: hold
        ? [{ id: "undo", label: "Undo" }]
        : outcome === "waiting"
          ? [
              { id: "approve", label: "Approve", primary: true },
              { id: "decline", label: "Decline" },
            ]
          : outcome === "failed"
            ? [{ id: "retry", label: "Retry" }]
            : [],
      href: `${pub}/${r.type}/${r.media.tmdbId}`,
      ...(t.poster && opts.posterUrl ? { image: opts.posterUrl(t.poster) } : {}),
      meta: { outcome, by },
    };
  }

  async function added(since: number) {
    const fresh = (await client.added()).filter((m) => Date.parse(m.mediaAddedAt) >= since);
    return Promise.all(
      fresh.map(async (m) => ({
        title: nameWithYear(await titleOf({ type: m.mediaType, media: m }), m.mediaType, m.tmdbId),
        kind: m.mediaType === "tv" ? "Series" : "Movie",
      })),
    );
  }

  /** What belongs in the Inbox: requests waiting for you, and failed ones. */
  async function inbox(): Promise<Item[]> {
    const [requests, bytes] = await Promise.all([load(), freeBytes()]);
    const items = await Promise.all(requests.filter((r) => !held.has(r.id) && (r.status === 1 || r.status === 4)).map(toItem));
    last = items.map((i) => (i.meta?.outcome === "waiting" && bytes !== null ? { ...i, context: `${i.context} · ${formatBytes(bytes)} free` } : i));
    return last;
  }

  function read(): Promise<Item[]> {
    const items = inbox();
    items.catch(() => {});
    let timer: ReturnType<typeof setTimeout>;
    const patience = new Promise<Item[]>((done) => (timer = setTimeout(() => done(last), PATIENCE_MS)));
    return Promise.race([items, patience]).finally(() => clearTimeout(timer));
  }

  async function media(): Promise<MediaPayload> {
    const base = { connected: true, sample: opts.sample ?? false, url: pub };
    try {
      const [requests, bytes] = await Promise.all([load(), freeBytes()]);
      const items = await Promise.all(requests.map(toItem));
      return {
        ...base,
        waiting: items.filter((i) => i.meta?.outcome === "waiting"),
        history: items.filter((i) => i.meta?.outcome !== "waiting"),
        downloading: items.filter((i) => i.progress !== undefined).length,
        freeBytes: bytes,
      };
    } catch (e) {
      return { ...base, waiting: [], history: [], downloading: 0, freeBytes: null, error: message(e) };
    }
  }

  const message = (e: unknown) => (e instanceof Error ? e.message : "Seerr didn't answer");

  async function send(id: number, action: SeerrAction): Promise<ActResult> {
    try {
      await client.send(id, action);
      return { ok: true, message: "Sent to Seerr" };
    } catch (e) {
      problems.set(id, `${action[0]!.toUpperCase()}${action.slice(1)} didn't go through: ${message(e)}`);
      return { ok: false, message: message(e) };
    } finally {
      lists = undefined;
    }
  }

  async function act(itemId: string, actionId: string): Promise<ActResult> {
    const id = Number(/^seerr:(\d+)(?::\d+)?$/.exec(itemId)?.[1]);
    if (!id) return { ok: false, message: "Unknown request" };

    if (actionId === "undo") {
      const hold = held.get(id);
      if (!hold || hold.sent) return { ok: false, message: "Too late to undo: Seerr already has it" };
      clearTimeout(hold.timer);
      held.delete(id);
      return { ok: true, message: "Undone, the request is waiting again" };
    }
    if (actionId !== "approve" && actionId !== "decline" && actionId !== "retry") return { ok: false, message: "Unknown action" };

    let request: SeerrRequest | undefined;
    try {
      request = (await load()).find((r) => r.id === id);
    } catch (e) {
      return { ok: false, message: message(e) };
    }
    if (!request) return { ok: false, message: "Seerr no longer has that request" };
    const { title } = await titleOf(request);
    const name = title || "the request";

    if (actionId === "retry") {
      if (request.status !== 4) return { ok: false, message: "Only a failed request can be retried" };
      problems.delete(id);
      const r = await send(id, "retry");
      return r.ok ? { ok: true, message: `Trying ${name} again` } : r;
    }
    if (request.status !== 1 || held.has(id)) return { ok: false, message: "That request was already decided" };
    problems.delete(id);
    const timer = setTimeout(() => {
      held.get(id)!.sent = true;
      void send(id, actionId).finally(() => held.delete(id));
    }, undoMs);
    held.set(id, { action: actionId, name, sent: false, timer });
    return { ok: true, message: `${DECIDED[actionId]} ${name}`, undo: "undo" };
  }

  return {
    id: "seerr",
    name: "Seerr",
    read,
    act,
    link: (item) => item.href,
    commands: (): Command[] => [
      ...[...held].map(([id, h]) => ({
        id: `seerr:${id}#undo`,
        label: `Undo: ${DECIDED[h.action]} ${h.name}`,
        keywords: ["media"],
        scope: "action" as const,
        action: { itemId: `seerr:${id}`, actionId: "undo" },
      })),
      { id: "seerr:open", label: "Open Seerr", keywords: ["media", "requests", "jellyseerr"], scope: "nav", href: pub },
    ],
    media,
    added,
  };
}

/** Made-up requests, for the public demo and a hub with nothing connected. Decisions change them in memory. */
export function createSampleSeerr(now: () => number = Date.now): SeerrClient {
  const ago = (days: number, hours = 0) => new Date(now() - days * 86_400_000 - hours * 3_600_000).toISOString();
  const titles: [type: "movie" | "tv", title: string, year: string][] = [
    ["movie", "Metropolis", "1927"],
    ["tv", "Les Vampires", "1915"],
    ["movie", "The General", "1926"],
    ["movie", "Nosferatu", "1922"],
    ["movie", "Safety Last!", "1923"],
    ["tv", "Judex", "1916"],
    ["movie", "Sherlock Jr.", "1924"],
  ];
  const row = (n: number, by: string, at: string, status: number, media: number, more: Partial<SeerrRequest["media"]> = {}): SeerrRequest => ({
    id: n,
    status,
    type: titles[n - 1]![0],
    createdAt: at,
    updatedAt: at,
    requestedBy: { displayName: by },
    seasons: titles[n - 1]![0] === "tv" ? [{ seasonNumber: 1 }] : [],
    media: { tmdbId: n, status: media, ...more },
  });
  const requests = [
    row(1, "Alex", ago(0, 1), 1, 2),
    row(2, "Robin", ago(1), 1, 2),
    row(3, "Sam", ago(2), 2, 3, { downloadStatus: [{ size: 8e9, sizeLeft: 3e9, timeLeft: "00:12:00" }] }),
    row(4, "Alex", ago(3), 4, 3),
    row(5, "Robin", ago(5), 5, 5),
    row(6, "Sam", ago(9), 3, 1),
    row(7, "Alex", ago(12), 5, 5),
  ];
  return {
    requests: async (filter) => structuredClone(requests.filter((r) => filter === "all" || r.status === (filter === "pending" ? 1 : 4))),
    title: async (_type, id) => ({ title: titles[id - 1]![1], year: titles[id - 1]![2] }),
    added: async () => [],
    freeBytes: async () => 350 * 1024 ** 3,
    async send(id, action) {
      const r = requests.find((x) => x.id === id);
      if (r) r.status = action === "decline" ? 3 : 2;
    },
  };
}
