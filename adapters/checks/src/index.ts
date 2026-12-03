import {
  serviceSlug,
  statusSince,
  summarizeUptime,
  type Adapter,
  type CheckSample,
  type Item,
  type ManagedService,
  type ServiceDef,
  type ServiceView,
  type Status,
  type UptimeSummary,
} from "@hub/core";

export { detectService, KNOWN_APPS, toUrl } from "./detect";

type Checkable = Pick<ServiceDef, "url" | "health" | "slow_ms">;

export interface CheckResult {
  status: Exclude<Status, "info" | "idle">;
  ms: number;
  detail: string;
}

const TIMEOUT_MS = 5_000;
/** Today polls every minute; without the scheduler, one check round per 30 s is plenty. */
const MAX_AGE_MS = 30_000;
const HISTORY_MS = 7 * 24 * 3_600_000;

/**
 * Checks for non-HTTP targets (tcp://host:port, ping://host). Resolves when the target answers and
 * rejects with a short reason otherwise. Supplied by the server, so this package stays browser-safe.
 */
export type Probe = (target: URL, timeoutMs: number) => Promise<void>;

/**
 * One check. HTTP: any answer below 400 within slow_ms is up, slower is slow, everything else failed.
 * tcp:// and ping:// targets go to `probe`, with the same up / slow / failed rule.
 */
export async function check(svc: Checkable, fetchFn: typeof fetch = fetch, probe?: Probe): Promise<CheckResult> {
  const start = performance.now();
  const elapsed = () => Math.round(performance.now() - start);
  const target = svc.health ?? svc.url;
  if (!/^https?:/i.test(target)) {
    const scheme = target.split(":")[0];
    if (!probe) return { status: "failed", ms: 0, detail: `No ${scheme} checks here` };
    try {
      await probe(new URL(target), TIMEOUT_MS);
      const ms = elapsed();
      return { status: ms > svc.slow_ms ? "slow" : "up", ms, detail: `${ms.toLocaleString("en")} ms` };
    } catch (e) {
      return { status: "failed", ms: elapsed(), detail: e instanceof Error ? e.message : "Unreachable" };
    }
  }
  try {
    // Redirects count as an answer: a login redirect still proves the service is listening.
    const res = await fetchFn(target, {
      redirect: "manual",
      cache: "no-store",
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const ms = elapsed();
    if (res.status >= 400) return { status: "failed", ms, detail: `HTTP ${res.status}` };
    return { status: ms > svc.slow_ms ? "slow" : "up", ms, detail: `${ms.toLocaleString("en")} ms` };
  } catch (e) {
    const timedOut = e instanceof Error && e.name === "TimeoutError";
    return { status: "failed", ms: elapsed(), detail: timedOut ? `No answer in ${TIMEOUT_MS / 1000} s` : "Unreachable" };
  }
}

export const slug = serviceSlug;

/** Where check results are kept. The web app backs this with SQLite; tests use memory. */
export interface CheckStore {
  record(samples: (CheckSample & { id: string })[]): void;
  /** Samples since `since` (epoch ms), oldest first, per service id. */
  history(ids: string[], since: number): Map<string, CheckSample[]>;
  /**
   * The same answer as summarizeUptime and statusSince over the last 7 days, computed by the store, so
   * a week of samples (~230k rows on core-01) never has to be loaded. Optional: without it, views() loads them.
   */
  summary?(id: string, status: CheckSample["status"], now: number): ServiceSummary;
}

export interface ServiceSummary {
  history: UptimeSummary;
  since: { since: number; whole: boolean } | null;
}

export function memoryCheckStore(): CheckStore {
  const rows = new Map<string, CheckSample[]>();
  return {
    record(samples) {
      for (const { id, ...s } of samples) rows.set(id, [...(rows.get(id) ?? []), s]);
    },
    history(ids, since) {
      return new Map(ids.map((id) => [id, (rows.get(id) ?? []).filter((s) => s.at >= since)]));
    },
  };
}

interface Latest extends CheckResult {
  at: number;
}

export interface Monitor {
  /** Checks the given services (default: all) now and records the results. */
  runRound(only?: ManagedService[]): Promise<void>;
  /** Services with their latest check and uptime history, for the Services screen. */
  views(): Promise<ServiceView[]>;
  /** Latest status only, without history: cheap, for counts (public status, node tiles). */
  latest(): Promise<Pick<ServiceView, "id" | "node" | "status">[]>;
  /** The checks adapter Today and the palette read through. */
  adapter: Adapter;
  services(): ManagedService[];
}

/**
 * Runs HTTP checks for a changing list of services. A scheduler calls runRound every minute; reads in
 * between reuse the latest round, and a round older than 30 s is rerun on demand.
 */
export function createMonitor(opts: {
  services: () => ManagedService[];
  store?: CheckStore;
  fetchFn?: typeof fetch;
  probe?: Probe;
  now?: () => number;
}): Monitor {
  const store = opts.store ?? memoryCheckStore();
  const now = opts.now ?? Date.now;
  const latest = new Map<string, Latest>();
  let round: Promise<void> | undefined;
  let roundAt = 0;

  async function runRound(only?: ManagedService[]) {
    const list = only ?? opts.services();
    const at = now();
    const results = await Promise.all(list.map((s) => check(s, opts.fetchFn, opts.probe)));
    const samples = list.map((s, i) => ({ id: s.id, at, status: results[i]!.status, ms: results[i]!.ms }));
    store.record(samples);
    list.forEach((s, i) => latest.set(s.id, { ...results[i]!, at }));
    if (!only) roundAt = at;
  }

  /** Reuses a recent round; runs one when none is fresh, sharing it between concurrent readers. */
  function fresh(): Promise<void> {
    if (now() - roundAt <= MAX_AGE_MS && opts.services().every((s) => latest.has(s.id))) return Promise.resolve();
    round ??= runRound().finally(() => (round = undefined));
    return round;
  }

  async function items(): Promise<Item[]> {
    await fresh();
    return opts.services().map((svc) => {
      const r = latest.get(svc.id);
      return {
        id: `checks:${svc.id}`,
        source: "checks",
        kind: "service",
        title: svc.name,
        context: `${svc.node} · ${r?.detail ?? "Not checked yet"}`,
        time: new Date(r?.at ?? now()).toISOString(),
        status: r?.status ?? "idle",
        route: "fyi",
        actions: [],
        href: svc.url,
        meta: { ms: r?.ms ?? 0, node: svc.node },
      };
    });
  }

  return {
    runRound,
    services: opts.services,
    async latest() {
      await fresh();
      return opts.services().map((svc) => ({ id: svc.id, node: svc.node, status: latest.get(svc.id)?.status ?? "idle" }));
    },
    async views() {
      await fresh();
      const list = opts.services();
      const t = now();
      const summarize = (id: string, status: CheckSample["status"] | undefined): ServiceSummary => {
        if (store.summary && status) return store.summary(id, status, t);
        const samples = store.history([id], t - HISTORY_MS).get(id) ?? [];
        return { history: summarizeUptime(samples, t), since: status ? statusSince(samples, status) : null };
      };
      return list.map((svc) => {
        const r = latest.get(svc.id);
        const { history, since: run } = summarize(svc.id, r?.status);
        return {
          ...svc,
          status: r?.status ?? "idle",
          detail: r?.detail ?? "Not checked yet",
          ms: r?.ms ?? null,
          checkedAt: r?.at ?? null,
          since: run?.since ?? null,
          // Only "at least" once history is nearly full; a new service's whole history is its real age.
          sinceAtLeast: !!run?.whole && t - run.since > HISTORY_MS - 86_400_000,
          history,
        };
      });
    },
    adapter: {
      id: "checks",
      name: "Checks",
      read: items,
      async act() {
        return { ok: false, message: "Checks have no actions" };
      },
      link: (item) => item.href,
    },
  };
}

/** Checks a fixed list of hub.yaml services, without stored history. */
export function createChecksAdapter(
  services: Omit<ServiceDef, "id">[],
  fetchFn: typeof fetch = fetch,
): Adapter {
  const managed = services.map((s) => ({ ...s, id: serviceSlug(s.name), origin: "yaml" as const }));
  return createMonitor({ services: () => managed, fetchFn }).adapter;
}
