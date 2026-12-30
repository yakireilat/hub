import { parse } from "yaml";
import { z } from "zod";

const node = z.object({
  id: z.string(),
  /** Unused since Netdata was removed; kept so older hub.yaml files still parse. */
  netdata: z.string().url().optional(),
  /** The machine's name on the tailnet, when it differs from `id`. */
  tailscale: z.string().optional(),
  /** Prometheus `instance` label of its node-exporter, when its hostname differs from `id`. */
  instance: z.string().optional(),
  /** A Docker socket proxy (list, logs, restart only), for the Containers list. */
  docker: z.string().url().optional(),
  /** Container names left out of the Containers list (e.g. ones that are off most of the time). Updates still sees them. */
  hide_containers: z.array(z.string()).default([]),
  /** Its hub-updater (deploy/updater), which changes image tags in compose files. Token: HUB_UPDATER_TOKEN. */
  updater: z.string().url().optional(),
});

const space = z.object({
  id: z.string(),
  name: z.string(),
  color: z.enum(["blue", "green", "purple", "amber", "red", "gray"]).default("gray"),
});

const service = z.object({
  name: z.string(),
  node: z.string().default("core-01"),
  url: z.string().url(),
  health: z.string().url().optional(),
  space: z.string().optional(),
  /** Response time above this is "slow", ms. */
  slow_ms: z.number().int().positive().default(1500),
});

const field = z.object({ name: z.string(), type: z.enum(["text", "number", "date"]).default("text") });

const action = z.object({
  id: z.string(),
  label: z.string(),
  webhook: z.string().url(),
  fields: z.array(field).default([]),
});

const inboxRule = z.object({
  match: z.record(z.string(), z.string()),
  route: z.enum(["needs_action", "fyi", "snoozed"]),
  push: z.enum(["phone", "none"]).default("none"),
});

export const hubConfigSchema = z.object({
  nodes: z.array(node).default([]),
  /** n8n: `url` is how the hub reaches its API (key in N8N_API_KEY); `public_url` is where links go. */
  n8n: z
    .object({
      url: z.string().url().default("http://n8n:5678"),
      public_url: z.string().url().default("https://n8n.mesh.net"),
    })
    .prefault({}),
  /**
   * Seerr, for the Media screen: `url` is how the hub reaches its API (key in SEERR_API_KEY); `public_url` is where
   * links go. Seerr can't take a decision back, so Approve and Decline wait `undo_seconds` before they are sent.
   */
  seerr: z
    .object({
      url: z.string().url().default("http://seerr:5055"),
      public_url: z.string().url().default("https://request.mesh.net"),
      undo_seconds: z.number().int().min(0).max(60).default(10),
    })
    .prefault({}),
  /** Prometheus with node-exporter metrics, for the node tiles. */
  prometheus: z.string().url().optional(),
  /**
   * The nightly backups' logs, one per node, each with a "YYYY-MM-DD HH:MM:SS ok SIZE" line per good night.
   * A night without one by `due` (server time) shows up under Needs action.
   */
  backup: z
    .array(
      z.object({
        log: z.string(),
        node: z.string(),
        due: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Use HH:MM").default("05:00"),
      }),
    )
    .default([]),
  spaces: z.array(space).default([]),
  services: z.array(service).default([]),
  actions: z.array(action).default([]),
  inbox_rules: z.array(inboxRule).default([]),
  /** The API for system users (Settings → API). */
  api: z
    .object({
      /** Where machines call it; nginx there lets through only requests with a hub token. */
      public_url: z.string().url().default("https://hub-api.mesh.net"),
      /** How long the audit log keeps calls. */
      audit_days: z.number().int().min(1).max(3650).default(90),
    })
    .prefault({}),
  ui: z
    .object({
      theme: z.enum(["dark", "light", "system"]).default("dark"),
      density: z.enum(["comfortable", "compact"]).default("comfortable"),
    })
    .prefault({}),
});

export type HubConfig = z.infer<typeof hubConfigSchema>;
export type InboxRule = HubConfig["inbox_rules"][number];

/** Parse hub.yaml text. Throws a ZodError naming the bad path. */
export function parseHubConfig(text: string): HubConfig {
  return hubConfigSchema.parse(parse(text) ?? {});
}
