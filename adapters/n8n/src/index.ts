import { isLate, type ActResult, type Adapter, type Command, type Item, type RunView, type WorkflowView } from "@hub/core";
import { insideTargets, schedule, type WorkflowNode } from "./stale";

interface Workflow {
  id: string;
  name: string;
  active: boolean;
  isArchived?: boolean;
  updatedAt?: string;
  /** The saved version, and the one that runs. */
  versionId?: string;
  activeVersionId?: string | null;
  nodes?: WorkflowNode[];
}

interface Execution {
  id: string | number;
  workflowId: string;
  status?: string;
  finished?: boolean;
  startedAt: string;
  stoppedAt?: string | null;
  retryOf?: string | null;
  retrySuccessId?: string | null;
}

const DAY = 86_400_000;

/** The n8n public API (/api/v1) with an API key. Reads, retries and activation only. */
export function createN8nClient(opts: { url: string; apiKey: string; fetchFn?: typeof fetch }) {
  const fetchFn = opts.fetchFn ?? fetch;
  const base = `${opts.url.replace(/\/$/, "")}/api/v1`;

  async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
    const res = await fetchFn(`${base}${path}`, {
      ...init,
      headers: { "X-N8N-API-KEY": opts.apiKey, accept: "application/json", ...(init.headers as Record<string, string>) },
      signal: AbortSignal.timeout(10_000),
    });
    if (res.status === 401 || res.status === 403) throw new Error("n8n rejected the API key");
    if (!res.ok) throw new Error(`n8n answered HTTP ${res.status} for ${path.split("?")[0]}`);
    return (await res.json()) as T;
  }

  /** Follows nextCursor until `stop` says the page is far enough back. */
  async function paged<T>(path: string, stop: (page: T[]) => boolean = () => false): Promise<T[]> {
    const out: T[] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 20; i++) {
      const sep = path.includes("?") ? "&" : "?";
      const page = await call<{ data: T[]; nextCursor?: string | null }>(`${path}${sep}limit=250${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ""}`);
      out.push(...page.data);
      if (!page.nextCursor || stop(page.data)) break;
      cursor = page.nextCursor;
    }
    return out;
  }

  return {
    workflows: () => paged<Workflow>("/workflows"),
    /** Executions newest first, back to `since` (epoch ms). */
    executions: async (since: number) =>
      (await paged<Execution>("/executions?includeData=false", (page) => page.some((e) => Date.parse(e.startedAt) < since))).filter(
        (e) => Date.parse(e.startedAt) >= since,
      ),
    /** When a workflow last ended well, epoch ms; null when n8n no longer has such a run (it keeps about 14 days). */
    lastSuccess: async (workflowId: string) => {
      const { data } = await call<{ data: Execution[] }>(`/executions?includeData=false&status=success&limit=1&workflowId=${encodeURIComponent(workflowId)}`);
      return data[0] ? Date.parse(data[0].startedAt) : null;
    },
    retry: (executionId: string) => call<unknown>(`/executions/${encodeURIComponent(executionId)}/retry`, { method: "POST" }),
    setActive: (workflowId: string, active: boolean) =>
      call<unknown>(`/workflows/${encodeURIComponent(workflowId)}/${active ? "activate" : "deactivate"}`, { method: "POST" }),
  };
}

export type N8nClient = ReturnType<typeof createN8nClient>;

function runStatus(e: Execution): RunView["status"] {
  const s = e.status ?? (e.finished ? "success" : "error");
  if (s === "success" || s === "running" || s === "waiting") return s;
  if (s === "canceled") return "canceled";
  return "error"; // error, crashed, failed
}

const fmtAgo = (ms: number) => (ms < 2 * DAY ? `${Math.round(ms / 3_600_000)} h` : `${Math.round(ms / DAY)} days`);
const fmtDuration = (ms: number) => (ms < 60_000 ? `${Math.round(ms / 1000)} s` : `${Math.round(ms / 60_000)} min`);

/** A sign that a workflow is dated. `key` changes when the problem does, so acknowledging one doesn't hide the next. */
interface Warning {
  key: string;
  label: string;
  detail: string;
}

/**
 * The n8n adapter: failed runs from the last day become items that need you (one per workflow,
 * the newest, unless a retry already succeeded); successes collapse into one FYI line. Active workflows that look
 * dated need you too: an edit that was never published, no good run for too long, or an address that `gone` says
 * hasn't answered for a good while.
 */
export function createN8nAdapter(opts: {
  client: N8nClient;
  publicUrl: string;
  now?: () => number;
  /** Which of these host:port addresses are gone. */
  gone?: (targets: string[]) => Promise<string[]>;
}): Adapter & {
  automations(): Promise<{ workflows: WorkflowView[]; sample: false }>;
  setActive(workflowId: string, active: boolean): Promise<ActResult>;
} {
  const now = opts.now ?? Date.now;
  const pub = opts.publicUrl.replace(/\/$/, "");
  const runHref = (e: Execution) => `${pub}/workflow/${e.workflowId}/executions/${e.id}`;
  let cache: { at: number; value: Promise<{ workflows: Workflow[]; executions: Execution[] }> } | undefined;

  function load() {
    if (cache && now() - cache.at < 30_000) return cache.value;
    const value = Promise.all([opts.client.workflows(), opts.client.executions(now() - DAY)]).then(([all, executions]) => {
      const workflows = all.filter((w) => !w.isArchived);
      const kept = new Set(workflows.map((w) => w.id));
      return { workflows, executions: executions.filter((e) => kept.has(e.workflowId)) };
    });
    cache = { at: now(), value };
    value.catch(() => (cache = undefined));
    return value;
  }
  const invalidate = () => (cache = undefined);

  const okCache = new Map<string, { at: number; ok: number | null }>();
  async function lastOk(id: string, executions: Execution[]): Promise<number | null> {
    const today = executions.find((e) => e.workflowId === id && runStatus(e) === "success");
    if (today) return Date.parse(today.startedAt);
    const seen = okCache.get(id);
    if (seen && now() - seen.at < 10 * 60_000) return seen.ok;
    const ok = await opts.client.lastSuccess(id);
    okCache.set(id, { at: now(), ok });
    return ok;
  }

  /** The first sign that each active workflow is dated, by workflow id. */
  async function warnings({ workflows, executions }: { workflows: Workflow[]; executions: Execution[] }): Promise<Map<string, Warning>> {
    const active = workflows.filter((w) => w.active);
    const targets = new Map(active.map((w) => [w.id, insideTargets(w.nodes ?? [])]));
    const gone = new Set(await (opts.gone?.([...new Set([...targets.values()].flat())]) ?? []));
    const out = new Map<string, Warning>();
    for (const w of active) {
      const lost = targets.get(w.id)!.filter((t) => gone.has(t));
      const plan = schedule(w.nodes ?? []);
      if (w.versionId && w.activeVersionId && w.versionId !== w.activeVersionId) {
        out.set(w.id, { key: `edit-${w.versionId}`, label: "Unpublished edit", detail: "the last change is saved but doesn't run until it is published in n8n" });
      } else if (lost.length) {
        out.set(w.id, { key: `gone-${lost.join("-")}`, label: "Points at something gone", detail: `no answer for a day from ${lost.join(", ")}` });
      } else if (plan && plan.everyMs <= 7 * DAY) {
        // Rarer ones than weekly can't be judged: n8n keeps about 14 days of runs. A fresh edit starts the clock again.
        const ok = await lastOk(w.id, executions);
        const since = Math.max(ok ?? 0, Date.parse(w.updatedAt ?? "") || 0);
        if (since && isLate(since, plan.everyMs, now())) {
          out.set(w.id, { key: `late-${ok ?? "never"}`, label: "Late", detail: ok ? `last good run ${fmtAgo(now() - ok)} ago` : "no good run in n8n's records" });
        }
      }
    }
    return out;
  }

  async function read(): Promise<Item[]> {
    const loaded = await load();
    const { workflows, executions } = loaded;
    const names = new Map(workflows.map((w) => [w.id, w.name]));
    const retried = new Set(executions.filter((e) => e.retryOf && runStatus(e) === "success").map((e) => String(e.retryOf)));
    const items: Item[] = [];
    const seen = new Set<string>();
    for (const e of executions) {
      if (runStatus(e) !== "error" || seen.has(e.workflowId) || e.retrySuccessId || retried.has(String(e.id))) continue;
      seen.add(e.workflowId);
      items.push({
        id: `n8n:exec:${e.id}`,
        source: "n8n",
        kind: "run",
        title: names.get(e.workflowId) ?? `Workflow ${e.workflowId}`,
        context: `Run ${e.id} failed${e.stoppedAt ? ` after ${fmtDuration(Date.parse(e.stoppedAt) - Date.parse(e.startedAt))}` : ""}`,
        time: e.startedAt,
        status: "failed",
        route: "needs_action",
        actions: [
          { id: "retry", label: "Retry", primary: true },
          { id: "open", label: "Open run" },
        ],
        href: runHref(e),
        meta: { workflow: e.workflowId },
      });
    }
    const byId = new Map(workflows.map((w) => [w.id, w]));
    for (const [id, w] of await warnings(loaded)) {
      items.push({
        id: `n8n:stale:${id}:${w.key}`,
        source: "n8n",
        kind: "alert",
        title: byId.get(id)!.name,
        context: w.detail,
        time: byId.get(id)!.updatedAt ?? new Date(now()).toISOString(),
        status: "slow",
        statusLabel: w.label,
        route: "needs_action",
        actions: [{ id: "open", label: "Open in n8n" }],
        href: `${pub}/workflow/${id}`,
        meta: { workflow: id },
      });
    }
    const ok = executions.filter((e) => runStatus(e) === "success").length;
    if (ok) {
      items.push({
        id: "n8n:ok",
        source: "n8n",
        kind: "run",
        title: "Workflow runs",
        context: "Last 24 hours",
        time: executions.find((e) => runStatus(e) === "success")!.startedAt,
        status: "up",
        statusLabel: `${ok} succeeded`,
        route: "fyi",
        actions: [],
        href: `${pub}/home/executions`,
        meta: { count: ok },
      });
    }
    return items;
  }

  async function act(itemId: string, actionId: string): Promise<ActResult> {
    const m = /^n8n:exec:(.+)$/.exec(itemId);
    if (!m || actionId !== "retry") return { ok: false, message: "Unknown action" };
    try {
      await opts.client.retry(m[1]!);
      invalidate();
      return { ok: true, message: "Retry started" };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "Retry failed" };
    }
  }

  async function automations(): Promise<{ workflows: WorkflowView[]; sample: false }> {
    const loaded = await load();
    const { workflows, executions } = loaded;
    const dated = await warnings(loaded);
    const byWf = new Map<string, Execution[]>();
    for (const e of executions) byWf.set(e.workflowId, [...(byWf.get(e.workflowId) ?? []), e]);
    const views: WorkflowView[] = workflows.map((w) => {
      const runs = byWf.get(w.id) ?? [];
      return {
        id: w.id,
        name: w.name,
        active: w.active,
        when: schedule(w.nodes ?? [])?.when ?? "when called",
        ...(dated.has(w.id) ? { warning: { label: dated.get(w.id)!.label, detail: dated.get(w.id)!.detail } } : {}),
        recent: runs.slice(0, 5).map((e) => ({
          id: String(e.id),
          status: runStatus(e),
          startedAt: Date.parse(e.startedAt),
          durationMs: e.stoppedAt ? Date.parse(e.stoppedAt) - Date.parse(e.startedAt) : null,
          href: runHref(e),
        })),
        runsToday: runs.length,
        failedToday: runs.filter((e) => runStatus(e) === "error").length,
        href: `${pub}/workflow/${w.id}`,
      };
    });
    // Problems first, then active ones, then by name.
    views.sort((a, b) => b.failedToday - a.failedToday || Number(b.active) - Number(a.active) || a.name.localeCompare(b.name));
    return { workflows: views, sample: false };
  }

  async function setActive(workflowId: string, active: boolean): Promise<ActResult> {
    try {
      await opts.client.setActive(workflowId, active);
      invalidate();
      return { ok: true, message: active ? "Workflow switched on" : "Workflow switched off" };
    } catch (e) {
      return { ok: false, message: e instanceof Error ? e.message : "n8n didn't accept the change" };
    }
  }

  return {
    id: "n8n",
    name: "n8n",
    read,
    act,
    link: (item) => item.href,
    commands: (): Command[] => [
      { id: "n8n:open", label: "Open n8n", keywords: ["automations", "workflows"], scope: "nav", href: pub },
    ],
    automations,
    setActive,
  };
}
