import "server-only";
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import path from "node:path";
import { createMonitor, detectService, type Monitor } from "@hub/adapter-checks";
import { createGoogleCalendar, type GoogleCalendar } from "@hub/adapter-google-calendar";
import { createMockAdapters } from "@hub/adapter-mock";
import { createN8nAdapter, createN8nClient } from "@hub/adapter-n8n";
import { nodeMetrics } from "@hub/adapter-prometheus";
import { createTailscaleReader } from "@hub/adapter-tailscale";
import { createDocker, diunWatchList, splitImage, tagNewer } from "@hub/adapter-docker";
import { createAlerts, webhookSender } from "./alerts";
import { updatesEmail, type UpdateRow } from "./updates-email";
import {
  createHub,
  mergeServices,
  pick,
  publicStatus,
  sampleWeek,
  parseHubConfig,
  serviceInputSchema,
  serviceSlug,
  uniqueServiceId,
  type ActResult,
  type ContainersPayload,
  applySnoozes,
  buildInbox,
  type InboxPayload,
  type AutomationsPayload,
  type CalendarPayload,
  type NewEventInput,
  type Adapter,
  type Hub,
  type HubConfig,
  type ManagedService,
  type NodesPayload,
  type NodeView,
  type ServiceInput,
  type ServiceSuggestion,
  type ServicesPayload,
  type ServiceView,
} from "@hub/core";
import { openDb, type HubDb } from "./db";
import { probe } from "./probes";

/** hub.yaml from HUB_CONFIG, else HUB_DATA_DIR/hub.yaml. No file means defaults; a bad file throws. */
/** Where the hub is reached from a browser; Google's sign-in comes back here. */
export const PUBLIC_URL = (process.env.HUB_PUBLIC_URL ?? "https://hub.mesh.net").replace(/\/$/, "");

export function loadConfig(): HubConfig {
  const file = process.env.HUB_CONFIG ?? path.join(process.env.HUB_DATA_DIR ?? "./data", "hub.yaml");
  return parseHubConfig(existsSync(file) ? readFileSync(file, "utf8") : "");
}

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
  const n8n = apiKey
    ? createN8nAdapter({ client: createN8nClient({ url: config.n8n.url, apiKey }), publicUrl: config.n8n.public_url })
    : undefined;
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
    [...mocks.filter((m) => !replaced.has(m.id)), checks, calendarAdapter, ...(n8n ? [n8n] : [])],
    config.inbox_rules,
    (items) => applySnoozes(items, db.snoozes(Date.now()), Date.now()),
  );
  g.__hubState = { hub, config, db, monitor, mockChecks, n8n, calendar };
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
  const observe = send ? createAlerts(Number(process.env.HUB_ALERT_AFTER) || 3, send) : null;
  const tick = async () => {
    try {
      if (s.monitor.services().length) {
        await s.monitor.runRound();
        if (observe) {
          const names = new Map(s.monitor.services().map((x) => [x.id, x.name]));
          observe((await s.monitor.latest()).map((x) => ({ ...x, name: names.get(x.id) ?? x.id })), Date.now());
        }
      }
      // Prune, refresh diun's watch list and maybe send the weekly updates email, about once an hour.
      if (ticks++ % Math.max(1, Math.round(3600 / INTERVAL_S)) === 0) {
        await writeDiunList();
        await updatesDigest();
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

/** The landing page's summary. Public (no sign-in) through nginx, so it says nothing but counts. */
export async function publicStatusPayload() {
  const s = state();
  // monitor.views() is the live list: hub.yaml plus services added here, minus ones removed here.
  return publicStatus(await s.monitor.latest());
}

/** The Automations screen: n8n workflows with today's runs, or sample ones until n8n is connected. */
export async function automationsPayload(): Promise<AutomationsPayload> {
  const { n8n } = state();
  if (!n8n) return sampleAutomations();
  try {
    return await n8n.automations();
  } catch (e) {
    return { workflows: [], sample: false, error: e instanceof Error ? e.message : "n8n didn't answer" };
  }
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
    workflows: [
      { id: "1", name: "Nightly backup → B2", active: true, runsToday: 1, failedToday: 1, href: "https://n8n.mesh.net", recent: [run("88", "error", 450, 300_000)] },
      { id: "2", name: "Hub notify", active: true, runsToday: 6, failedToday: 0, href: "https://n8n.mesh.net", recent: [run("87", "success", 20, 900), run("86", "success", 140, 850)] },
      { id: "3", name: "Pi-hole daily report", active: false, runsToday: 0, failedToday: 0, href: "https://n8n.mesh.net", recent: [] },
    ],
  };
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

export async function containersPayload(): Promise<ContainersPayload> {
  const nodes = state().config.nodes.filter((n) => n.docker);
  const results = await Promise.allSettled(nodes.map((n) => createDocker(n.docker!, n.id).list()));
  const out: ContainersPayload = { containers: [], errors: [] };
  results.forEach((r, i) => {
    if (r.status === "fulfilled") out.containers.push(...r.value);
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

/** The n8n "hub-notify" webhook from .env (HUB_NOTIFY_WEBHOOK), or null when it isn't set. */
function notifySender() {
  const hook = process.env.HUB_NOTIFY_WEBHOOK;
  return hook ? webhookSender(hook, process.env.HUB_NOTIFY_TOKEN ?? "") : null;
}

/** Which nodes run each image, from the last watch list written: diun's alerts name the image only. */
let imageNodes = new Map<string, string[]>();

/**
 * $HUB_DATA_DIR/diun/images.yml: every image on every node with a Docker proxy, for diun (hub stack)
 * to watch. JSON is YAML, so no YAML writer. Written only when it changes; a node that can't be reached
 * keeps the file as it was, so its images aren't dropped from the watch for a blip.
 */
export async function writeDiunList() {
  const { containers, errors } = await containersPayload();
  if (errors.length || !containers.length) return;
  const nodesOf = new Map<string, string[]>();
  for (const c of containers) nodesOf.set(c.image, [...new Set([...(nodesOf.get(c.image) ?? []), c.node])]);
  imageNodes = nodesOf;
  const dir = path.join(process.env.HUB_DATA_DIR ?? "./data", "diun");
  const file = path.join(dir, "images.yml");
  const text = JSON.stringify(diunWatchList(containers), null, 2) + "\n";
  if (existsSync(file) && readFileSync(file, "utf8") === text) return;
  mkdirSync(dir, { recursive: true });
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
}

const AVAILABLE = "updates.available";
const SENT_WEEK = "updates.sent_week";
const bare = (repo: string) => repo.replace(/^docker\.io\/(library\/)?/, "");

/** Newest tag seen per repo, from diun: { "lscr.io/linuxserver/radarr": "7.0.4.11000-ls330" }. */
function available(): Record<string, string> {
  try {
    return JSON.parse(hubDb().getSetting(AVAILABLE) ?? "{}") as Record<string, string>;
  } catch {
    return {};
  }
}

/**
 * One diun webhook call: a tag diun hasn't seen before. Kept only if it is newer than what a node runs (diun
 * also reports every older tag the first time it reads a repo); nothing is sent here, the weekly email does.
 */
export function imageUpdate(body: { image?: unknown }): ActResult {
  const image = typeof body.image === "string" ? bare(body.image) : "";
  if (!image || !/^[\w./:@-]{1,300}$/.test(image)) return { ok: false, message: "Send diun's webhook body: image is missing." };
  const { repo, tag } = splitImage(image);
  const running = [...imageNodes.keys()].filter((i) => bare(splitImage(i).repo) === repo).map((i) => splitImage(i).tag);
  const all = available();
  if (!running.some((r) => tagNewer(tag, r)) || (all[repo] && !tagNewer(tag, all[repo]))) return { ok: true, message: "Not newer; kept quiet." };
  hubDb().setSetting(AVAILABLE, JSON.stringify({ ...all, [repo]: tag }));
  return { ok: true, message: "Kept for the weekly email." };
}

/** Every image a node runs in an older version than the newest diun has seen, and the list pruned to those. */
function behind() {
  const all = available();
  const rows: UpdateRow[] = [];
  const keep: Record<string, string> = {};
  for (const [image, nodes] of imageNodes) {
    const { repo, tag } = splitImage(image);
    const newest = all[bare(repo)];
    if (newest && tagNewer(newest, tag)) {
      rows.push({ name: bare(repo).split("/").pop()!, image, nodes, current: tag, newest });
      keep[bare(repo)] = newest;
    }
  }
  return { rows, keep };
}

/**
 * The weekly updates email, Sundays after 08:00 UTC (after diun's 09:00 check). Nothing behind, no email. An image
 * updated on its node drops off the list. `test` sends now, whatever the day, and changes nothing.
 */
export async function updatesDigest({ now = new Date(), test = false } = {}): Promise<ActResult> {
  const week = new Date(now.getTime() - now.getUTCDay() * 86_400_000).toISOString().slice(0, 10);
  if (!test && (now.getUTCDay() !== 0 || now.getUTCHours() < 8 || hubDb().getSetting(SENT_WEEK) === week)) {
    return { ok: true, message: "Not due." };
  }
  if (!imageNodes.size) await writeDiunList();
  const { rows, keep } = behind();
  if (!test) {
    hubDb().setSetting(AVAILABLE, JSON.stringify(keep));
    hubDb().setSetting(SENT_WEEK, week);
    if (!rows.length) return { ok: true, message: "Nothing behind; no email." };
  }
  const send = notifySender();
  if (!send) return { ok: false, message: "HUB_NOTIFY_WEBHOOK isn't set, so there is nowhere to send it." };
  const watched = diunWatchList([...imageNodes.keys()].map((image) => ({ image }))).length;
  const note = test ? "Test send. The real one comes on Sundays, and only when something is behind." : undefined;
  const e = updatesEmail(rows, watched, `${PUBLIC_URL}/containers`, note);
  return (await send(e.title, "info", e.text, e.html))
    ? { ok: true, message: `Sent: ${rows.length} behind of ${watched} watched.` }
    : { ok: false, message: "n8n didn't take it; see hub-web's log." };
}
