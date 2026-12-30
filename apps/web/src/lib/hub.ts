import "server-only";
import { existsSync, readFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { createMonitor, detectService, type Monitor } from "@hub/adapter-checks";
import { createGoogleCalendar, type GoogleCalendar } from "@hub/adapter-google-calendar";
import { createMockAdapters } from "@hub/adapter-mock";
import { createN8nAdapter, createN8nClient } from "@hub/adapter-n8n";
import { createSampleSeerr, createSeerrAdapter, createSeerrClient } from "@hub/adapter-seerr";
import { jobReports, machineUpdates, nodeMetrics } from "@hub/adapter-prometheus";
import { createTailscaleReader } from "@hub/adapter-tailscale";
import { createDocker, newerTags, pinnedImages, splitImage } from "@hub/adapter-docker";
import { createAlerts, createOutbox, webhookSender, type LateAlert } from "./alerts";
import { createBackupAdapter, readNights } from "./backup";
import { createContainerWatch } from "./containers";
import { createGone, createJobsAdapter } from "./jobs";
import { createNotesAdapter } from "./notes";
import { weekEmail, type UpdateRow, type WeekHealth } from "./updates-email";
import { hubChecks, readPrefs, updateView, type CheckResult } from "./updates";
import {
  createHub,
  mergeServices,
  pick,
  sampleWeek,
  parseHubConfig,
  serviceInputSchema,
  serviceSlug,
  uniqueServiceId,
  type ActResult,
  type ContainersPayload,
  type UpdateCheck,
  type UpdateOutcome,
  type UpdatePrefs,
  type UpdateReview,
  type UpdatesPayload,
  ackAction,
  applyAcks,
  applySnoozes,
  buildInbox,
  type InboxPayload,
  type Item,
  type AutomationsPayload,
  type CalendarPayload,
  type NewEventInput,
  type Adapter,
  type Hub,
  type HubConfig,
  type ManagedService,
  type MediaPayload,
  type NodesPayload,
  type NodeView,
  type ServiceInput,
  type ServiceSuggestion,
  type ServicesPayload,
  type ServiceView,
} from "@hub/core";
import { openDb, type HubDb } from "./db";
import { certificateEnd, probe } from "./probes";

/** hub.yaml from HUB_CONFIG, else HUB_DATA_DIR/hub.yaml. No file means defaults; a bad file throws. */
/** Where the hub is reached from a browser; Google's sign-in comes back here. */
export const PUBLIC_URL = (process.env.HUB_PUBLIC_URL ?? "https://hub.mesh.net").replace(/\/$/, "");

export function loadConfig(): HubConfig {
  const file = process.env.HUB_CONFIG ?? path.join(process.env.HUB_DATA_DIR ?? "./data", "hub.yaml");
  return parseHubConfig(existsSync(file) ? readFileSync(file, "utf8") : "");
}

/** hub.db setting: since when each address an n8n workflow calls hasn't answered. */
const UNANSWERED = "automations.unanswered";

interface State {
  hub: Hub;
  config: HubConfig;
  db: HubDb;
  monitor: Monitor;
  mockChecks: Adapter;
  /** Google Calendar, when GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are set (connected or not). */
  calendar?: GoogleCalendar;
  /** The real n8n adapter, when N8N_API_KEY is set. */
  n8n?: ReturnType<typeof createN8nAdapter>;
  backups: Adapter;
  containers: ReturnType<typeof createContainerWatch>;
  jobs: ReturnType<typeof createJobsAdapter>;
  /** Media requests: real when SEERR_API_KEY is set, samples on a hub with nothing connected, else none. */
  seerr?: ReturnType<typeof createSeerrAdapter>;
  timer?: ReturnType<typeof setInterval>;
}

// One per server process; dev hot reloads keep it on globalThis so state survives.
const g = globalThis as unknown as { __hubState?: State };

function state(): State {
  if (g.__hubState) return g.__hubState;
  const config = loadConfig();
  const db = openDb();
  const services = (): ManagedService[] => mergeServices(config.services, db.services());
  const monitor = createMonitor({ services, store: db, probe });
  // Samples stand in for calendar, n8n and checks until they are configured; the vault has no real
  // adapter yet, so its sample notes stay out of the real hub (Today, the palette and the TV).
  const mocks = createMockAdapters().filter((m) => m.id !== "vault");
  const mockChecks = mocks.find((m) => m.id === "checks")!;
  // Real checks replace the sample ones as soon as there is one real service, from hub.yaml or the UI.
  const checks: Adapter = {
    ...monitor.adapter,
    read: () => (services().length ? monitor.adapter.read() : mockChecks.read()),
  };
  // n8n is real once N8N_API_KEY is set; until then Today keeps the sample runs.
  const apiKey = process.env.N8N_API_KEY;
  const gone = createGone(
    { get: () => JSON.parse(db.getSetting(UNANSWERED) ?? "{}") as Record<string, number>, set: (v) => db.setSetting(UNANSWERED, JSON.stringify(v)) },
    (target) => probe(new URL(`tcp://${target}`), 5_000),
  );
  const n8n = apiKey
    ? createN8nAdapter({ client: createN8nClient({ url: config.n8n.url, apiKey }), publicUrl: config.n8n.public_url, gone })
    : undefined;
  const backups = createBackupAdapter(config.backup);
  const containers = createContainerWatch(() => containersPayload(), () => services());
  const jobs = createJobsAdapter(async () => {
    if (!config.prometheus) return { jobs: [], updates: [] };
    const [reports, updates] = await Promise.all([jobReports(config.prometheus), machineUpdates(config.prometheus)]);
    return { jobs: reports, updates };
  });
  // Seerr is real once SEERR_API_KEY is set. Sample requests only while n8n is a sample too, so a hub in use never shows them.
  const seerrKey = process.env.SEERR_API_KEY;
  const seerrOpts = {
    publicUrl: config.seerr.public_url,
    posterUrl: (file: string) => `/api/v1/media/posters/${encodeURIComponent(file)}`,
    undoMs: config.seerr.undo_seconds * 1000,
  };
  const seerr = seerrKey
    ? createSeerrAdapter({ ...seerrOpts, client: createSeerrClient({ url: config.seerr.url, apiKey: seerrKey }) })
    : n8n
      ? undefined
      : createSeerrAdapter({ ...seerrOpts, client: createSampleSeerr(), sample: true });
  // Google Calendar: configured by env, connected once someone signs in on the Calendar screen.
  const clientId = process.env.GOOGLE_CLIENT_ID;
  const clientSecret = process.env.GOOGLE_CLIENT_SECRET;
  const calendar =
    clientId && clientSecret
      ? createGoogleCalendar({
          clientId,
          clientSecret,
          redirectUri: `${PUBLIC_URL}/api/v1/calendar/callback`,
          tokens: { get: () => db.getSetting("google.refresh_token"), set: (v) => db.setSetting("google.refresh_token", v) },
        })
      : undefined;
  const mockCalendar = mocks.find((m) => m.id === "calendar")!;
  // Sample events until a Google account is connected; then only the real ones.
  const calendarAdapter: Adapter = {
    ...mockCalendar,
    read: () => (calendar?.connected() ? calendar.adapter.read() : mockCalendar.read()),
    act: (id, action, input) => (calendar?.connected() ? calendar.adapter.act(id, action, input) : mockCalendar.act(id, action, input)),
    commands: () => (calendar?.connected() ? (calendar.adapter.commands?.() ?? []) : (mockCalendar.commands?.() ?? [])),
  };
  const replaced = new Set(["checks", "calendar", ...(n8n ? ["n8n"] : [])]);
  const hub = createHub(
    [
      ...mocks.filter((m) => !replaced.has(m.id)),
      checks,
      calendarAdapter,
      createNotesAdapter(db),
      ...(n8n ? [n8n] : []),
      ...(seerr ? [seerr] : []),
      backups,
      jobs,
      containers,
    ],
    config.inbox_rules,
    (items) => applyAcks(applySnoozes(items, db.snoozes(Date.now()), Date.now()), db.acks()),
    ackAction(db),
  );
  g.__hubState = { hub, config, db, monitor, mockChecks, n8n, backups, jobs, containers, seerr, calendar };
  return g.__hubState;
}

export const getHub = (): Hub => state().hub;
export const hubDb = (): HubDb => state().db;
export const apiConfig = () => state().config.api;

const HISTORY_DAYS = Number(process.env.HUB_HISTORY_DAYS) || 7;
const INTERVAL_S = Number(process.env.HUB_CHECK_INTERVAL_S) || 60;

/** Checks every service each minute and keeps HUB_HISTORY_DAYS of results. Called once at server start. */
export function startScheduler() {
  const s = state();
  if (s.timer) return;
  let ticks = 0;
  // Email through n8n when a service fails HUB_ALERT_AFTER checks in a row (default 3) and when it recovers.
  const send = notifySender();
  const outbox = send
    ? createOutbox(send, { get: () => setting<LateAlert[]>(LATE_ALERTS, []), set: (late) => s.db.setSetting(LATE_ALERTS, late.length ? JSON.stringify(late) : null) })
    : null;
  const observe = outbox ? createAlerts(Number(process.env.HUB_ALERT_AFTER) || 3, outbox.send) : null;
  const tick = async () => {
    try {
      if (s.monitor.services().length) {
        await s.monitor.runRound();
        if (observe) {
          const known = new Map(s.monitor.services().map((x) => [x.id, x]));
          observe((await s.monitor.latest()).map((x) => ({ ...x, name: known.get(x.id)?.name ?? x.id, node: known.get(x.id)?.node })), Date.now());
        }
      }
      void s.containers.look().catch((e) => console.error("containers not read", e));
      void outbox?.flush().catch((e) => console.error("late alerts not sent", e));
      // Prune, and maybe send the weekly email, about once an hour.
      if (ticks++ % Math.max(1, Math.round(3600 / INTERVAL_S)) === 0) {
        // Not awaited: checking every registry takes a minute or so, and the service checks shouldn't wait.
        void updatesDigest().catch((e) => console.error("weekly email failed", e));
        s.db.prune(Date.now() - HISTORY_DAYS * 86_400_000);
        s.db.pruneAudit(Date.now() - s.config.api.audit_days * 86_400_000);
      }
    } catch (e) {
      console.error("check round failed", e);
    }
  };
  s.timer = setInterval(tick, INTERVAL_S * 1000);
  s.timer.unref?.();
  void tick();
}

function nodes(s: State): string[] {
  const ids = [...s.config.nodes.map((n) => n.id), ...s.monitor.services().map((x) => x.node)];
  return [...new Set(ids.length ? ids : ["core-01"])];
}

let incidentCache: { at: number; rows: ReturnType<HubDb["incidents"]> } = { at: 0, rows: [] };

export async function servicesPayload(): Promise<ServicesPayload> {
  const s = state();
  const removed = s.db
    .services()
    .filter((r) => r.deleted)
    .map(({ id, name, url, node }) => ({ id, name, url, node }));
  if (s.monitor.services().length) {
    const list = s.monitor.services();
    const byId = new Map(list.map((x) => [x.id, x]));
    // Two missed checks or more: a single failed check is a blip, not an incident.
    // The query scans a week of checks (~0.5 s); results only change once per check round.
    if (Date.now() - incidentCache.at > INTERVAL_S * 1000) {
      incidentCache = { at: Date.now(), rows: s.db.incidents(Date.now() - 7 * 86_400_000, 2 * INTERVAL_S * 1000) };
    }
    const incidents = incidentCache.rows
      .filter((i) => byId.has(i.id))
      .map((i) => ({ ...i, name: byId.get(i.id)!.name, node: byId.get(i.id)!.node }));
    return { services: await s.monitor.views(), incidents, nodes: nodes(s), removed, sample: false };
  }
  // No real services yet: show the sample ones so the screen isn't empty, without history.
  const items = await s.mockChecks.read();
  const services: ServiceView[] = items.map((i) => ({
    id: i.id.replace(/^checks:/, ""),
    name: i.title,
    url: i.href,
    node: String(i.meta?.node ?? "core-01"),
    slow_ms: 1500,
    origin: "yaml",
    status: i.status,
    detail: i.context.split(" · ").slice(1).join(" · "),
    ms: Number(i.meta?.ms ?? 0),
    checkedAt: Date.parse(i.time),
    since: null,
    sinceAtLeast: false,
    history: { buckets: [], uptime24h: null, uptime7d: null, failures24h: 0 },
  }));
  return { services, nodes: nodes(s), removed, sample: true };
}

export async function suggestService(input: string): Promise<ServiceSuggestion> {
  const s = state();
  return detectService(input, s.monitor.services(), nodes(s));
}

type SaveResult = ActResult & { service?: ServiceView; errors?: Record<string, string> };

function parse(input: ServiceInput): { ok: true; data: ReturnType<typeof serviceInputSchema.parse> } | { ok: false; result: SaveResult } {
  const parsed = serviceInputSchema.safeParse(input);
  if (parsed.success) return { ok: true, data: parsed.data };
  const errors = Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));
  return { ok: false, result: { ok: false, message: Object.values(errors)[0] ?? "Check the form", errors } };
}

async function checkNow(s: State, id: string): Promise<ServiceView | undefined> {
  const svc = s.monitor.services().find((x) => x.id === id);
  if (svc) await s.monitor.runRound([svc]);
  return (await s.monitor.views()).find((v) => v.id === id);
}

export async function addService(input: ServiceInput): Promise<SaveResult> {
  const p = parse(input);
  if (!p.ok) return p.result;
  const s = state();
  const taken = [...s.db.services().map((r) => r.id), ...s.config.services.map((y) => serviceSlug(y.name))];
  const id = uniqueServiceId(p.data.name, taken);
  s.db.saveService({ ...p.data, id, origin: "ui", deleted: false });
  return { ok: true, message: `Added ${p.data.name}`, service: await checkNow(s, id) };
}

export async function updateService(id: string, input: ServiceInput): Promise<SaveResult> {
  const p = parse(input);
  if (!p.ok) return p.result;
  const s = state();
  const current = s.monitor.services().find((x) => x.id === id);
  if (!current) return { ok: false, message: "That service no longer exists" };
  // An edited hub.yaml service keeps its id and origin, so removing the edit later is still possible.
  s.db.saveService({ ...p.data, id, origin: current.origin, deleted: false });
  return { ok: true, message: `Saved ${p.data.name}`, service: await checkNow(s, id) };
}

export function removeService(id: string): ActResult {
  const s = state();
  const current = s.monitor.services().find((x) => x.id === id);
  if (!current) return { ok: false, message: "That service no longer exists" };
  // A hub.yaml service needs a row to stay hidden; a UI one already has its row.
  if (current.origin === "yaml" && !s.db.services().some((r) => r.id === id)) {
    s.db.saveService({ ...current, deleted: true });
  } else s.db.setDeleted(id, true);
  return { ok: true, message: `Removed ${current.name}` };
}

export function restoreService(id: string): ActResult {
  const s = state();
  const row = s.db.services().find((r) => r.id === id);
  if (!row?.deleted) return { ok: false, message: "Nothing to restore" };
  s.db.setDeleted(id, false);
  return { ok: true, message: `Restored ${row.name}` };
}

type Presence = Awaited<ReturnType<ReturnType<typeof createTailscaleReader>["presence"]>>;
const NODES_MAX_AGE_MS = 30_000;
const n = globalThis as unknown as { __hubNodes?: { at: number; value: Promise<NodesPayload> }; __hubTs?: ReturnType<typeof createTailscaleReader> };

/** Tailscale is optional: on when TS_API_CLIENT_ID and TS_API_CLIENT_SECRET are set. */
function tailscale() {
  const clientId = process.env.TS_API_CLIENT_ID;
  const clientSecret = process.env.TS_API_CLIENT_SECRET;
  if (!clientId || !clientSecret) return undefined;
  n.__hubTs ??= createTailscaleReader({ clientId, clientSecret });
  return n.__hubTs;
}

/** Node tiles: configured nodes with tailnet presence and node-exporter metrics, cached for 30 s. */
export function nodesPayload(): Promise<NodesPayload> {
  if (n.__hubNodes && Date.now() - n.__hubNodes.at < NODES_MAX_AGE_MS) return n.__hubNodes.value;
  const value = buildNodes();
  n.__hubNodes = { at: Date.now(), value };
  // A failed build shouldn't be served for 30 s.
  value.catch(() => (n.__hubNodes = undefined));
  return value;
}

async function buildNodes(): Promise<NodesPayload> {
  const s = state();
  const ts = tailscale();
  const prom = s.config.prometheus;
  if (!s.monitor.services().length && !s.config.nodes.length && !ts && !prom) return sampleNodes();

  const [presence, metrics, views] = await Promise.all([
    ts ? ts.presence().catch((e: unknown) => e as Error) : undefined,
    prom ? nodeMetrics(prom).catch((e: unknown) => e as Error) : undefined,
    s.monitor.latest(),
  ]);
  if (presence instanceof Error) console.error("tailscale:", presence.message);
  if (metrics instanceof Error) console.error("prometheus:", metrics.message);
  const cfg = new Map(s.config.nodes.map((c) => [c.id, c]));

  const list: NodeView[] = nodes(s).map((id) => {
    const c = cfg.get(id);
    const mine = views.filter((v) => v.node === id);
    return {
      id,
      presence: presence instanceof Map ? (pick(presence as Presence, id, c?.tailscale) ?? null) : null,
      metrics: metrics && !(metrics instanceof Error) ? (pick(metrics.byName, id, c?.instance) ?? null) : null,
      services: mine.length,
      failing: mine.filter((v) => v.status === "failed").length,
    };
  });
  const sourceState = (x: unknown) => (x === undefined ? "off" : x instanceof Error ? "error" : "ok") as "off" | "error" | "ok";
  const used = new Set(list.map((x) => x.metrics));
  const unmatchedExporters =
    metrics && !(metrics instanceof Error)
      ? metrics.exporters.filter((e) => !used.has(e.metrics)).map(({ instance, hostname }) => ({ instance, hostname }))
      : [];
  return {
    nodes: list,
    sources: { tailscale: sourceState(presence), prometheus: sourceState(metrics) },
    unmatchedExporters,
    sample: false,
  };
}

function sampleNodes(): NodesPayload {
  const now = Date.now();
  return {
    sample: true,
    sources: { tailscale: "off", prometheus: "off" },
    unmatchedExporters: [],
    nodes: [
      {
        id: "core-01",
        presence: { online: true, lastSeen: now, address: "100.100.101.1", os: "linux" },
        metrics: { cpu: 34, memory: 71, memoryTotalBytes: 8.2e9, disk: 18, tempC: 52 },
        services: 5,
        failing: 0,
      },
      {
        id: "niflheim",
        presence: { online: false, lastSeen: now - 3 * 3_600_000, address: "100.100.101.100", os: "windows" },
        metrics: null,
        services: 0,
        failing: 0,
      },
    ],
  };
}

/** "Your week" as a line on the Automations screen. */
function weekItem(): Item {
  const sent = hubDb().getSetting(SENT_WEEK);
  const at = sent ? new Date(`${sent}T08:00:00Z`) : null;
  return {
    id: "jobs:week",
    source: "jobs",
    kind: "alert",
    title: "Your week email",
    context: at ? `last one Sunday ${at.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}` : "the first one goes out on Sunday",
    time: (at ?? new Date()).toISOString(),
    status: at ? "up" : "idle",
    statusLabel: at ? "On time" : "Waiting",
    route: "fyi",
    actions: [],
    href: "/updates",
    meta: { when: "Sundays" },
  };
}

/** The Automations screen: n8n workflows with today's runs (sample ones until n8n is connected) and the jobs outside it. */
export async function automationsPayload(): Promise<AutomationsPayload> {
  const { n8n, backups, jobs } = state();
  if (!n8n) return sampleAutomations();
  const reason = (e: unknown) => (e instanceof Error ? e.message : String(e));
  const [flows, nightly, machine] = await Promise.all([
    n8n.automations().catch((e: unknown) => ({ workflows: [], sample: false as const, error: reason(e) })),
    backups.read(),
    jobs.all().then((items) => ({ items, error: undefined }), (e: unknown) => ({ items: [], error: reason(e) })),
  ]);
  return { ...flows, jobs: [...nightly, ...machine.items, weekItem()], ...(machine.error ? { jobsError: machine.error } : {}) };
}

export async function setWorkflowActive(id: string, active: boolean): Promise<ActResult> {
  const { n8n } = state();
  if (!n8n) return { ok: false, message: "n8n isn't connected: set N8N_API_KEY" };
  return n8n.setActive(id, active);
}

function sampleAutomations(): AutomationsPayload {
  const now = Date.now();
  const run = (id: string, status: "success" | "error", minsAgo: number, ms: number) => ({
    id,
    status,
    startedAt: now - minsAgo * 60_000,
    durationMs: ms,
    href: "https://n8n.mesh.net/home/executions",
  });
  return {
    sample: true,
    jobs: [],
    workflows: [
      { id: "1", name: "Nightly backup → B2", active: true, when: "daily 03:30", runsToday: 1, failedToday: 1, href: "https://n8n.mesh.net", recent: [run("88", "error", 450, 300_000)] },
      { id: "2", name: "Hub notify", active: true, when: "when called", runsToday: 6, failedToday: 0, href: "https://n8n.mesh.net", recent: [run("87", "success", 20, 900), run("86", "success", 140, 850)] },
      { id: "3", name: "Pi-hole daily report", active: false, when: "daily 08:00", runsToday: 0, failedToday: 0, href: "https://n8n.mesh.net", recent: [] },
    ],
  };
}

/** The Media screen: requests from Seerr. */
export async function mediaPayload(): Promise<MediaPayload> {
  const { seerr, config } = state();
  return seerr?.media() ?? { connected: false, sample: false, waiting: [], history: [], downloading: 0, freeBytes: null, url: config.seerr.public_url };
}

/** The Inbox: runs, alerts, invites and services in trouble, with the rule that routed each. */
export async function inboxPayload(): Promise<InboxPayload> {
  const s = state();
  return buildInbox(await s.hub.items(), s.config.inbox_rules);
}

export async function snoozeItem(itemId: string, until: number): Promise<ActResult> {
  if (!Number.isFinite(until) || until <= Date.now()) return { ok: false, message: "Pick a time in the future" };
  state().db.snooze(itemId, until);
  return { ok: true, message: "Snoozed" };
}

export async function unsnoozeItem(itemId: string): Promise<ActResult> {
  state().db.unsnooze(itemId);
  return { ok: true, message: "Back in the Inbox" };
}

/** The Calendar screen: the week containing `start` (default this week), or a sample week until Google is connected. */
export async function calendarPayload(start?: string): Promise<CalendarPayload> {
  const { calendar, hub } = state();
  const sample = async () =>
    sampleWeek(await hub.items(), {
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      start,
      now: Date.now(),
      configured: !!calendar,
    });
  if (calendar?.connected()) {
    try {
      return await calendar.week(start);
    } catch (e) {
      const message = e instanceof Error ? e.message : "Google didn't answer";
      return { ...(await sample()), sample: false, connected: calendar.connected(), days: [], error: message };
    }
  }
  return sample();
}

/** Google's consent page, with `nonce` as the OAuth state the callback checks; null when not configured. */
export function calendarConnectUrl(nonce: string): string | null {
  return state().calendar?.authUrl(nonce) ?? null;
}

export async function calendarCallback(code: string): Promise<void> {
  const { calendar } = state();
  if (!calendar) throw new Error("Google Calendar isn't configured: set GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
  await calendar.connect(code);
}

export function calendarDisconnect(): ActResult {
  state().calendar?.disconnect();
  return { ok: true, message: "Google Calendar disconnected" };
}

export async function updateCalendarEvent(id: string, input: NewEventInput): Promise<ActResult> {
  const { calendar } = state();
  if (!calendar?.connected()) return { ok: false, message: "Connect Google Calendar first" };
  return calendar.updateEvent(id, input);
}

export async function deleteCalendarEvent(id: string): Promise<ActResult> {
  const { calendar } = state();
  if (!calendar?.connected()) return { ok: false, message: "Connect Google Calendar first" };
  return calendar.deleteEvent(id);
}

export async function createCalendarEvent(input: NewEventInput): Promise<ActResult> {
  const { calendar } = state();
  if (!calendar?.connected()) return { ok: false, message: "Connect Google Calendar first" };
  return calendar.createEvent(input);
}


/** Nodes with a Docker proxy in hub.yaml. */
function dockerFor(node: string) {
  const n = state().config.nodes.find((x) => x.id === node && x.docker);
  return n?.docker ? createDocker(n.docker, n.id) : null;
}

/** Every container on the nodes; the Containers list leaves out each node's hide_containers, Updates passes all. */
export async function containersPayload({ all = false } = {}): Promise<ContainersPayload> {
  const nodes = state().config.nodes.filter((n) => n.docker);
  const results = await Promise.allSettled(nodes.map((n) => createDocker(n.docker!, n.id).list()));
  const out: ContainersPayload = { containers: [], errors: [] };
  results.forEach((r, i) => {
    const hidden = all ? [] : nodes[i]!.hide_containers;
    if (r.status === "fulfilled") out.containers.push(...r.value.filter((c) => !hidden.includes(c.name)));
    else out.errors.push({ node: nodes[i]!.id, message: r.reason instanceof Error ? r.reason.message : String(r.reason) });
  });
  return out;
}

export async function containerLogs(node: string, name: string): Promise<string | null> {
  const d = dockerFor(node);
  return d ? d.logs(name) : null;
}

export async function restartContainer(node: string, name: string): Promise<ActResult> {
  const d = dockerFor(node);
  if (!d) return { ok: false, message: `No Docker proxy for ${node} in hub.yaml.` };
  try {
    await d.restart(name);
    return { ok: true, message: `Restarted ${name}.` };
  } catch (e) {
    return { ok: false, message: `Couldn't restart ${name}: ${e instanceof Error ? e.message : String(e)}` };
  }
}

/** Rejects while core-01 can't reach the server n8n sends email through. */
const mailServer = () => probe(new URL("tcp://smtp.gmail.com:465"), 5_000);

/** The n8n "hub-notify" webhook from .env (HUB_NOTIFY_WEBHOOK), or null when it isn't set. */
function notifySender() {
  const hook = process.env.HUB_NOTIFY_WEBHOOK;
  return hook ? webhookSender(hook, process.env.HUB_NOTIFY_TOKEN ?? "", mailServer) : null;
}

const LATE_ALERTS = "alerts.late";
const SENT_WEEK = "updates.sent_week";
const LAST_CHECK = "updates.last_check";
const PREFS = "updates.prefs";

function setting<T>(key: string, fallback: T): T {
  try {
    return (JSON.parse(hubDb().getSetting(key) ?? "null") as T) ?? fallback;
  } catch {
    return fallback;
  }
}

/** The last registry check: when, and per image what is newer. */
const lastCheck = () => setting<{ at: number | null; results: Record<string, CheckResult> }>(LAST_CHECK, { at: null, results: {} });
/** Preferences per repository (not per tag), so a version bump keeps them. */
const allPrefs = () => setting<Record<string, unknown>>(PREFS, {});

let checking: Promise<void> | null = null;

/**
 * Reads every pinned image's registry, one image at a time (one tag-list request per page, so a minute or so for
 * all of them), and stores the result. A check already running is joined, not started twice.
 */
export function checkUpdates(): Promise<void> {
  checking ??= (async () => {
    try {
      const { containers } = await containersPayload({ all: true });
      const results: Record<string, CheckResult> = {};
      for (const image of pinnedImages(containers).keys()) {
        try {
          results[image] = await newerTags(image);
        } catch (e) {
          results[image] = { any: null, major: null, minor: null, error: e instanceof Error ? e.message : String(e) };
        }
      }
      hubDb().setSetting(LAST_CHECK, JSON.stringify({ at: Date.now(), results }));
    } finally {
      checking = null;
    }
  })();
  return checking;
}

/** The Updates screen: every pinned image on the nodes, with the last check's findings and its preferences. */
export async function updatesPayload(): Promise<UpdatesPayload> {
  const { containers, errors } = await containersPayload({ all: true });
  const { at, results } = lastCheck();
  const prefs = allPrefs();
  const last = lastUpdates();
  const images = [...pinnedImages(containers)].map(([image, nodes]) => {
    const { repo } = splitImage(image);
    return { ...updateView(image, nodes, results[image], readPrefs(prefs[repo])), updating: updating.has(repo), last: last[repo] };
  });
  return { checkedAt: at, checking: checking !== null, images: images.sort((a, b) => a.name.localeCompare(b.name)), errors };
}

/** Changes how one repository is watched. Only the fields given change. */
export function setUpdatePrefs(input: { repo?: unknown } & Partial<Record<keyof UpdatePrefs, unknown>>): ActResult {
  if (typeof input.repo !== "string" || !/^[\w./:-]{1,200}$/.test(input.repo)) return { ok: false, message: "Send the image's repo, e.g. postgres." };
  const all = allPrefs();
  const next = readPrefs({ ...readPrefs(all[input.repo]), ...input });
  hubDb().setSetting(PREFS, JSON.stringify({ ...all, [input.repo]: next }));
  const name = input.repo.split("/").pop();
  return {
    ok: true,
    message:
      input.skip !== undefined
        ? next.skip
          ? `Skipping ${name} ${next.skip}.`
          : `${name}: no version skipped.`
        : input.monitor !== undefined
          ? `${name} ${next.monitor ? "is watched" : "isn't watched"} now.`
          : input.auto !== undefined
            ? `${name}: ${next.auto ? "updates itself on Sundays when the review passes" : "updates only when you say"}.`
          : `${name}: ${{ all: "every newer version counts", major: "same major version only", minor: "patches only" }[next.track]}.`,
  };
}

const LAST_UPDATE = "updates.last_update";
/** How the hub's last update of each repository went. */
const lastUpdates = () => setting<Record<string, UpdateOutcome>>(LAST_UPDATE, {});
/** Repositories being updated now. */
const updating = new Set<string>();

/** A node's hub-updater (deploy/updater). Its answers: { ok, message, checks? }. */
async function callUpdater(node: string, body: { repo: string; from: string; to: string; dry: boolean }, timeoutMs: number) {
  const url = state().config.nodes.find((n) => n.id === node)?.updater;
  if (!url) throw new Error(`${node} has no updater in hub.yaml`);
  const r = await fetch(`${url}/update`, {
    method: "POST",
    headers: { "content-type": "application/json", authorization: `Bearer ${process.env.HUB_UPDATER_TOKEN ?? ""}` },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const out = (await r.json().catch(() => ({ ok: false, message: `HTTP ${r.status}` }))) as { ok: boolean; message: string; checks?: UpdateCheck[] };
  return out;
}

/**
 * Reviews updating one image to the version its settings allow: the hub's own rules (settings, major versions,
 * databases), then each node's updater, which checks the compose file, the change and the new image's build.
 */
export async function reviewUpdate(image: string): Promise<UpdateReview> {
  const view = (await updatesPayload()).images.find((i) => i.image === image);
  const checks: UpdateCheck[] = view
    ? hubChecks(view, (node) => !!state().config.nodes.find((n) => n.id === node)?.updater)
    : [{ level: "block", text: "No container runs this image now." }];
  if (view?.updating) checks.push({ level: "block", text: "It is being updated now." });
  if (view?.available && !checks.some((c) => c.level === "block")) {
    const { repo, tag } = splitImage(image);
    const answers = await Promise.all(
      view.nodes.map((node) =>
        callUpdater(node, { repo, from: tag, to: view.available!, dry: true }, 120_000).then(
          (r) => (r.checks?.length ? r.checks : [{ level: r.ok ? "ok" : "block", text: r.message } as UpdateCheck]).map((c) => ({ ...c, text: `${node}: ${c.text}` })),
          (e: unknown) => [{ level: "block", text: `${node}: the updater didn't answer (${e instanceof Error ? e.message : String(e)}).` } as UpdateCheck],
        ),
      ),
    );
    checks.push(...answers.flat());
  }
  const canUpdate = !!view?.available && !checks.some((c) => c.level === "block");
  return { image, target: view?.available ?? null, checks, canUpdate, autoOk: canUpdate && !checks.some((c) => c.level === "warn") };
}

/** Updates one reviewed image on every node that runs it, one node at a time; stops at the first that fails. */
async function runUpdate(image: string, to: string, nodes: string[]): Promise<UpdateOutcome> {
  const { repo, tag } = splitImage(image);
  updating.add(repo);
  const said: string[] = [];
  let ok = true;
  try {
    for (const node of nodes) {
      try {
        const r = await callUpdater(node, { repo, from: tag, to, dry: false }, 25 * 60_000);
        said.push(`${node}: ${r.message}`);
        if (!r.ok) {
          ok = false;
          break;
        }
      } catch (e) {
        said.push(`${node}: ${e instanceof Error ? e.message : String(e)}`);
        ok = false;
        break;
      }
    }
    // Read the new version's registry now, so the screen doesn't show it as unchecked until Sunday.
    if (ok) {
      const c = lastCheck();
      const fresh = await newerTags(`${repo}:${to}`).catch((): CheckResult => ({ any: null, major: null, minor: null }));
      hubDb().setSetting(LAST_CHECK, JSON.stringify({ ...c, results: { ...c.results, [`${repo}:${to}`]: fresh } }));
    }
  } finally {
    updating.delete(repo);
  }
  const outcome: UpdateOutcome = { at: Date.now(), from: tag, to, ok, message: said.join(" ") };
  hubDb().setSetting(LAST_UPDATE, JSON.stringify({ ...lastUpdates(), [repo]: outcome }));
  return outcome;
}

/**
 * Starts updating an image after a fresh review, and answers at once: pulling and restarting can take minutes,
 * longer than nginx waits. The Updates screen follows it through `updating` and `last`.
 */
export async function startUpdate(image: unknown): Promise<ActResult> {
  if (typeof image !== "string" || !image.includes(":")) return { ok: false, message: "Send the image, e.g. postgres:18.1-alpine." };
  const review = await reviewUpdate(image);
  if (!review.canUpdate || !review.target) return { ok: false, message: review.checks.find((c) => c.level === "block")?.text ?? "Nothing to update." };
  const view = (await updatesPayload()).images.find((i) => i.image === image)!;
  void runUpdate(image, review.target, view.nodes).catch((e) => console.error("update failed", image, e));
  return { ok: true, message: `Updating ${view.name} to ${review.target}…` };
}

/** For the weekly email: what a source said, or null (and a line in the log) when it didn't answer. */
const orNull = <T>(what: string, p: Promise<T>): Promise<T | null> =>
  p.catch((e: unknown) => {
    console.error(`weekly email, ${what}:`, e instanceof Error ? e.message : e);
    return null;
  });

/** The Health part of the weekly email: the last 7 days of checks and backups, the fullest disk, the certificate. */
async function weekHealth(now: Date): Promise<WeekHealth> {
  const { backup, prometheus } = state().config;
  const { protocol, hostname } = new URL(PUBLIC_URL);
  const [services, nodes, backups, certificate, machines] = await Promise.all([
    servicesPayload(),
    nodesPayload(),
    Promise.all(backup.map(async (b) => ({ node: b.node, nights: await orNull(`${b.node}'s backup log`, readFile(b.log, "utf8").then((log) => readNights(log, b, now, 7))) }))),
    protocol === "https:" ? orNull("certificate", certificateEnd(hostname).then((until) => ({ host: hostname, until }))) : undefined,
    // Prometheus not answering already shows under Disks.
    prometheus ? orNull("system updates", machineUpdates(prometheus)) : null,
  ]);
  const disks = nodes.nodes.flatMap((x) => (x.metrics?.disks ?? []).map((d) => ({ node: x.id, ...d })));
  return {
    services: services.sample
      ? undefined
      : { total: services.services.length, down: services.services.filter((x) => x.status === "failed").map((x) => x.name), outages: services.incidents ?? [] },
    backups,
    disk: nodes.sample || nodes.sources.prometheus === "off" ? undefined : (disks.sort((a, b) => b.pct - a.pct)[0] ?? null),
    certificate,
    machines: machines ?? undefined,
  };
}

/**
 * "Your week", the email that goes out every Sunday after 08:00 UTC: health of the last 7 days, updates (it reads the
 * registries first, and applies the auto-updates), and what is new to watch once Seerr is connected. `test` sends
 * now with the last registry check (reading them first if there is none), whatever the day, and changes nothing else.
 */
export async function updatesDigest({ now = new Date(), test = false } = {}): Promise<ActResult> {
  const week = new Date(now.getTime() - now.getUTCDay() * 86_400_000).toISOString().slice(0, 10);
  if (!test && (now.getUTCDay() !== 0 || now.getUTCHours() < 8 || hubDb().getSetting(SENT_WEEK) === week)) {
    return { ok: true, message: "Not due." };
  }
  // Offline, neither the registries nor the email would work: the next hourly try takes over.
  if (!test && !(await mailServer().then(() => true, () => false))) return { ok: false, message: "No internet; trying again within the hour." };
  // Marked before the check, so a slow or failing round can't run twice in one week.
  if (!test) hubDb().setSetting(SENT_WEEK, week);
  if (!test || lastCheck().at === null) await checkUpdates();
  // Before the auto-updates: the restarts they cause aren't outages.
  const { seerr } = state();
  const [health, added] = await Promise.all([weekHealth(now), seerr ? orNull("Seerr", seerr.added(now.getTime() - 7 * 86_400_000)) : undefined]);
  // Auto-update: images set to it, whose review passes with no warning (so never a major version), one at a time.
  const applied: (UpdateOutcome & { name: string })[] = [];
  if (!test) {
    for (const i of (await updatesPayload()).images.filter((x) => x.monitor && x.auto && x.available)) {
      const review = await reviewUpdate(i.image);
      if (review.autoOk && review.target) applied.push({ ...(await runUpdate(i.image, review.target, i.nodes)), name: i.name });
    }
  }
  const { images, errors } = await updatesPayload();
  const watched = images.filter((i) => i.monitor);
  const rows: UpdateRow[] = watched.flatMap((i) => (i.available ? [{ name: i.name, image: i.image, nodes: i.nodes, current: i.current, newest: i.available }] : []));
  const unchecked = [...errors.map((e) => `${e.node} (no Docker proxy answer)`), ...watched.filter((i) => i.error).map((i) => i.image)];
  const send = notifySender();
  if (!send) return { ok: false, message: "HUB_NOTIFY_WEBHOOK isn't set, so there is nowhere to send it." };
  const note = test ? "Test send. The real one comes every Sunday." : undefined;
  const e = weekEmail({ now, health, rows, watched: watched.length, unchecked, applied, added, note, hub: PUBLIC_URL });
  return (await send(e.title, applied.some((a) => !a.ok) ? "error" : "info", e.text, e.html))
    ? { ok: true, message: `Sent "Your week": ${rows.length} to update of ${watched.length} watched${unchecked.length ? `, ${unchecked.length} not checked` : ""}.` }
    : { ok: false, message: "n8n didn't take it; see hub-web's log." };
}
