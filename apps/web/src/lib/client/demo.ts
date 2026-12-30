import { createMonitor, detectService } from "@hub/adapter-checks";
import { createMockAdapters } from "@hub/adapter-mock";
import { createSampleSeerr, createSeerrAdapter } from "@hub/adapter-seerr";
import {
  ackAction,
  applyAcks,
  applySnoozes,
  buildInbox,
  createHub,
  sampleWeek,
  serviceInputSchema,
  uniqueServiceId,
  validateNewToken,
  type AuditEntry,
  type TokenView,
  type CheckSample,
  type ManagedService,
  type ServiceInput,
  type WorkflowView,
} from "@hub/core";
import { capture, createNotesAdapter, type Note, type NoteStore } from "@/lib/notes";
import { hubChecks, readPrefs, updateView } from "@/lib/updates";
import type { HubClient, SaveResult } from "./types";

const SAMPLE: ManagedService[] = [
  { id: "n8n", name: "n8n", url: "https://n8n.example.net", node: "core-01", slow_ms: 1500, origin: "yaml" },
  { id: "gitea", name: "Gitea", url: "https://git.example.net", node: "core-01", slow_ms: 1500, origin: "yaml" },
  { id: "vaultwarden", name: "Vaultwarden", url: "https://vault.example.net", node: "core-01", slow_ms: 1500, origin: "yaml" },
  { id: "pi-hole", name: "Pi-hole", url: "https://dns.example.net", node: "core-01", slow_ms: 1500, origin: "yaml" },
  { id: "jellyfin", name: "Jellyfin", url: "https://media.example.net", node: "niflheim", slow_ms: 1500, origin: "yaml" },
  { id: "sonarr", name: "Sonarr", url: "https://sonarr.example.net", node: "niflheim", slow_ms: 1500, origin: "yaml" },
];

/** Deterministic pretend results: mostly up, Jellyfin slow, Sonarr with a short outage this morning. */
function fakeStatus(id: string, at: number): Omit<CheckSample, "at"> {
  const hour = new Date(at).getHours();
  if (id === "sonarr" && hour >= 6 && hour < 8) return { status: "failed", ms: 5000 };
  if (id === "jellyfin") return { status: "slow", ms: 2400 };
  return { status: "up", ms: 40 + (id.length * 7) % 60 };
}

const fakeFetch = (services: () => ManagedService[]): typeof fetch => async (input) => {
  const svc = services().find((s) => (s.health ?? s.url) === String(input));
  const r = fakeStatus(svc?.id ?? "", Date.now());
  if (r.status === "failed") throw new TypeError("fetch failed");
  await new Promise((done) => setTimeout(done, Math.min(r.ms, 50)));
  return new Response(null, { status: 200 });
};

/** The public demo: the same core, adapters and monitor, running in the visitor's browser. */
export function createDemoClient(): HubClient {
  let services = [...SAMPLE];
  const removed = new Map<string, ManagedService>();
  // Settings → API: one sample token that Home Assistant uses, with a few calls in the log.
  const t0 = Date.now();
  const updatePrefs: Record<string, unknown> = {};
  let tokens: TokenView[] = [
    { id: "4f1c9a20b7e3", name: "Home Assistant", scopes: ["services:read", "today:read"], createdAt: t0 - 12 * 86_400_000, expiresAt: t0 + 78 * 86_400_000, lastUsedAt: t0 - 4 * 60_000, revokedAt: null },
  ];
  const audit: AuditEntry[] = [
    { at: t0 - 4 * 60_000, tokenId: "4f1c9a20b7e3", tokenName: "Home Assistant", method: "GET", path: "/api/v1/services", access: "services:read", result: "allowed", status: 200 },
    { at: t0 - 9 * 60_000, tokenId: "4f1c9a20b7e3", tokenName: "Home Assistant", method: "POST", path: "/api/v1/services", access: "services:write", result: "missing scope", status: 403 },
    { at: t0 - 64 * 60_000, tokenId: "4f1c9a20b7e3", tokenName: "Home Assistant", method: "GET", path: "/api/v1/today", access: "today:read", result: "allowed", status: 200 },
  ];
  const history = new Map<string, CheckSample[]>();
  // A day of pretend history, one check every 10 minutes.
  for (const s of services) {
    const now = Date.now();
    history.set(
      s.id,
      Array.from({ length: 144 }, (_, i) => {
        const at = now - (144 - i) * 600_000;
        return { at, ...fakeStatus(s.id, at) };
      }),
    );
  }
  const monitor = createMonitor({
    services: () => services,
    fetchFn: fakeFetch(() => services),
    store: {
      record: (samples) => samples.forEach(({ id, ...s }) => history.set(id, [...(history.get(id) ?? []), s])),
      history: (ids, since) => new Map(ids.map((id) => [id, (history.get(id) ?? []).filter((s) => s.at >= since)])),
    },
  });
  const mocks = createMockAdapters().filter((m) => m.id !== "checks");
  const snoozes = new Map<string, number>();
  const acks = new Map<string, number>();
  const notes: (Note & { done?: boolean })[] = [{ id: 1, text: "Renew the domain in January", at: Date.now() - 3 * 3_600_000 }];
  const noteStore: NoteStore = {
    notes: () => notes.filter((n) => !n.done),
    addNote: (text) => void notes.push({ id: notes.length + 1, text, at: Date.now() }),
    setNoteDone(id, done) {
      const n = notes.find((x) => x.id === id);
      if (n) n.done = done;
      return !!n;
    },
  };
  const seerr = createSeerrAdapter({ client: createSampleSeerr(), publicUrl: "https://request.example.net" });
  const hub = createHub(
    [...mocks, monitor.adapter, seerr, createNotesAdapter(noteStore)],
    [],
    (items) => applyAcks(applySnoozes(items, snoozes, Date.now()), acks),
    ackAction({ acknowledge: (id) => acks.set(id, Date.now()), unacknowledge: (id) => acks.delete(id) }),
  );
  const nodes = ["core-01", "niflheim"];
  const run = (id: string, status: "success" | "error", minsAgo: number, ms: number) => ({
    id,
    status,
    startedAt: Date.now() - minsAgo * 60_000,
    durationMs: ms,
    href: "https://n8n.example.net",
  });
  const demoWorkflows: WorkflowView[] = [
    { id: "1", name: "Nightly backup → B2", active: true, when: "daily 03:30", runsToday: 1, failedToday: 1, href: "https://n8n.example.net", recent: [run("88", "error", 450, 300_000)] },
    { id: "2", name: "Hub notify", active: true, when: "when called", runsToday: 6, failedToday: 0, href: "https://n8n.example.net", recent: [run("87", "success", 20, 900), run("86", "success", 140, 850)] },
    { id: "3", name: "Pi-hole daily report", active: false, when: "daily 08:00", runsToday: 0, failedToday: 0, href: "https://n8n.example.net", recent: [] },
  ];

  function save(input: ServiceInput, id?: string): SaveResult {
    const p = serviceInputSchema.safeParse(input);
    if (!p.success) {
      const errors = Object.fromEntries(p.error.issues.map((i) => [String(i.path[0] ?? "form"), i.message]));
      return { ok: false, message: Object.values(errors)[0] ?? "Check the form", errors };
    }
    if (id) {
      services = services.map((s) => (s.id === id ? { ...s, ...p.data, id } : s));
      return { ok: true, message: `Saved ${p.data.name}` };
    }
    const newId = uniqueServiceId(p.data.name, [...services.map((s) => s.id), ...removed.keys()]);
    services = [...services, { ...p.data, id: newId, origin: "ui" }];
    return { ok: true, message: `Added ${p.data.name}` };
  }

  return {
    today: () => hub.today(),
    commands: () => hub.commands(),
    act: (itemId, actionId) => hub.act(itemId, actionId),
    capture: async (text) => capture(noteStore, text),
    services: async () => ({
      services: await monitor.views(),
      nodes,
      removed: [...removed.values()].map(({ id, name, url, node }) => ({ id, name, url, node })),
      sample: false,
    }),
    media: () => seerr.media(),
    inbox: async () => buildInbox(await hub.items(), []),
    calendar: async (start) =>
      sampleWeek(await hub.items(), { timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone, start, now: Date.now(), configured: false }),
    createEvent: async () => ({ ok: false, message: "The demo has no Google Calendar" }),
    updateEvent: async () => ({ ok: false, message: "The demo has no Google Calendar" }),
    deleteEvent: async () => ({ ok: false, message: "The demo has no Google Calendar" }),
    disconnectCalendar: async () => ({ ok: true, message: "Nothing to disconnect in the demo" }),
    calendarConnectHref: null,
    async snooze(itemId, until) {
      snoozes.set(itemId, until);
      acks.delete(itemId);
      return { ok: true, message: "Snoozed" };
    },
    async unsnooze(itemId) {
      snoozes.delete(itemId);
      return { ok: true, message: "Back in the Inbox" };
    },
    async automations() {
      return { sample: false, jobs: [], workflows: demoWorkflows.map((w) => ({ ...w, recent: [...w.recent] })) };
    },
    async setWorkflowActive(id, active) {
      const w = demoWorkflows.find((x) => x.id === id);
      if (!w) return { ok: false, message: "No such workflow" };
      w.active = active;
      return { ok: true, message: active ? "Workflow switched on" : "Workflow switched off" };
    },
    async nodes() {
      const now = Date.now();
      const count = (id: string) => services.filter((s) => s.node === id).length;
      return {
        sample: false,
        sources: { tailscale: "ok", prometheus: "ok" },
        unmatchedExporters: [],
        nodes: [
          { id: "core-01", presence: { online: true, lastSeen: now, address: "100.64.0.1", os: "linux" }, metrics: { cpu: 34, memory: 71, memoryTotalBytes: 8.2e9, disk: 18, tempC: 52 }, services: count("core-01"), failing: 0 },
          { id: "niflheim", presence: { online: true, lastSeen: now, address: "100.64.0.2", os: "windows" }, metrics: { cpu: 12, memory: 44, memoryTotalBytes: 32e9, disk: 83, tempC: null }, services: count("niflheim"), failing: 1 },
        ],
      };
    },
    detectService: (input) => detectService(input, services, nodes, null),
    async addService(input) {
      const r = save(input);
      if (r.ok) await monitor.runRound(services.slice(-1));
      return r;
    },
    async updateService(id, input) {
      const r = save(input, id);
      if (r.ok) await monitor.runRound(services.filter((s) => s.id === id));
      return r;
    },
    async removeService(id) {
      const s = services.find((x) => x.id === id);
      if (!s) return { ok: false, message: "That service no longer exists" };
      removed.set(id, s);
      services = services.filter((x) => x.id !== id);
      return { ok: true, message: `Removed ${s.name}` };
    },
    async restoreService(id) {
      const s = removed.get(id);
      if (!s) return { ok: false, message: "Nothing to restore" };
      removed.delete(id);
      services = [...services, s];
      return { ok: true, message: `Restored ${s.name}` };
    },
    async containers() {
      const c = (node: string, name: string, image: string, status: "up" | "failed" | "slow", detail: string) => ({ node, name, image, status, detail });
      return {
        containers: [
          c("core-01", "gitea", "gitea/gitea:1.24", "up", "Up 6 days (healthy)"),
          c("core-01", "hub-web", "ghcr.io/example/hub-web:latest", "up", "Up 2 hours (healthy)"),
          c("core-01", "n8n", "n8nio/n8n:latest", "up", "Up 6 days"),
          c("niflheim", "jellyfin", "jellyfin/jellyfin:latest", "slow", "Up 3 seconds (health: starting)"),
          c("niflheim", "sonarr", "lscr.io/linuxserver/sonarr:latest", "up", "Up 2 days"),
          c("niflheim", "unpackerr", "golift/unpackerr:latest", "failed", "Exited (1) 3 hours ago"),
        ],
        errors: [],
      };
    },
    async containerLogs(_node, name) {
      const t = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
      return `${t(9)} ${name} starting
${t(8)} listening on :8080
${t(2)} GET /health 200 3ms
${t(1)} GET /health 200 2ms
`;
    },
    async restartContainer(_node, name) {
      return { ok: true, message: `Restarted ${name} (sample)` };
    },
    async updates() {
      const prefs = (repo: string) => readPrefs(updatePrefs[repo]);
      return {
        checkedAt: t0 - 3 * 3_600_000,
        checking: false,
        errors: [],
        images: [
          updateView("gitea/gitea:1.24.2", ["core-01"], { any: "1.25.0", major: "1.25.0", minor: "1.24.6" }, prefs("gitea/gitea")),
          updateView("n8nio/n8n:2.46.4", ["core-01"], { any: "3.5.3", major: "2.48.0", minor: null }, prefs("n8nio/n8n")),
          updateView("postgres:18.1-alpine", ["niflheim"], { any: "19.0-alpine", major: "18.3-alpine", minor: null }, prefs("postgres")),
          updateView("lscr.io/linuxserver/sonarr:4.0.20.3014-ls6", ["niflheim"], { any: null, major: null, minor: null }, prefs("lscr.io/linuxserver/sonarr")),
        ],
      };
    },
    async checkUpdates() {
      return this.updates();
    },
    async setUpdatePrefs(repo, p) {
      updatePrefs[repo] = { ...readPrefs(updatePrefs[repo]), ...p };
      return { ok: true, message: "Saved (sample)" };
    },
    async sendUpdatesTest() {
      return { ok: true, message: "The demo doesn't send email." };
    },
    async reviewUpdate(image) {
      const view = (await this.updates()).images.find((i) => i.image === image);
      const checks = view ? hubChecks(view, () => true) : [];
      if (view?.available && !checks.some((c) => c.level === "block")) {
        checks.push(
          { level: "ok", text: `${view.nodes[0]}: /opt/stacks/sample/docker-compose.yml: ${view.name} (1 line); compose accepts the change.` },
          { level: "ok", text: `${view.nodes[0]}: ${view.repo}:${view.available} is published for this machine.` },
        );
      }
      const canUpdate = !!view?.available && !checks.some((c) => c.level === "block");
      return { image, target: view?.available ?? null, checks, canUpdate, autoOk: canUpdate && !checks.some((c) => c.level === "warn") };
    },
    async applyUpdate() {
      return { ok: false, message: "The demo doesn't change containers." };
    },
    async tokens() {
      return { tokens: tokens.map((t) => ({ ...t })), audit: [...audit], apiUrl: "https://hub-api.example.net" };
    },
    async createToken(input) {
      const v = validateNewToken(input);
      if (!v.ok) return v;
      const now = Date.now();
      const id = Math.random().toString(16).slice(2, 14).padEnd(12, "0");
      const { name, scopes, expiresInDays } = v.value;
      tokens = [{ id, name, scopes, createdAt: now, expiresAt: expiresInDays === null ? null : now + expiresInDays * 86_400_000, lastUsedAt: null, revokedAt: null }, ...tokens];
      return { ok: true, message: `Created “${name}”. Copy the token now: it isn't shown again.`, token: `hub_${id}_demo${"x".repeat(28)}` };
    },
    async revokeToken(id) {
      const t = tokens.find((x) => x.id === id);
      if (!t) return { ok: false, message: "No such token" };
      if (t.revokedAt) return { ok: false, message: `“${t.name}” was already revoked` };
      t.revokedAt = Date.now();
      return { ok: true, message: `Revoked “${t.name}”. Calls with it now get 401.` };
    },
  };
}
