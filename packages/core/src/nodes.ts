/** What node-exporter says about a machine right now. Shares are 0–100. */
export interface NodeMetrics {
  cpu: number | null;
  memory: number | null;
  memoryTotalBytes: number | null;
  /** Root filesystem, % used. */
  disk: number | null;
  /** Every real disk (one per device), % used; the root one first. Absent from older payloads. */
  disks?: { mount: string; pct: number }[];
  /** Hottest sensor, °C. */
  tempC: number | null;
}

/** What the tailnet says about a machine. */
export interface NodePresence {
  online: boolean;
  /** Epoch ms. */
  lastSeen: number | null;
  address?: string;
  os?: string;
}

export interface NodeView {
  id: string;
  /** null when Tailscale isn't configured or the machine isn't on the tailnet. */
  presence: NodePresence | null;
  /** null when Prometheus isn't configured or has no node-exporter for it. */
  metrics: NodeMetrics | null;
  /** How many hub services run on it, and how many of those are failing. */
  services: number;
  failing: number;
}

export interface NodesPayload {
  nodes: NodeView[];
  /** Which sources answered, so the screen can say what is missing. */
  sources: { tailscale: "ok" | "off" | "error"; prometheus: "ok" | "off" | "error" };
  /** node-exporters Prometheus reports that no node matched, so the screen can say what to set. */
  unmatchedExporters: { instance: string; hostname: string | null }[];
  sample: boolean;
}

/** Lower-cased; a host name loses its domain ("core-01.tail1234.ts.net" → "core-01"), an IP address doesn't. */
const norm = (s: string) => {
  const x = s.toLowerCase();
  return /^\d+\.\d+\.\d+\.\d+(:\d+)?$/.test(x) ? x : x.replace(/\..*$/, "");
};

/** Looks a node up by its configured alias, else by its id, ignoring case and any domain suffix. */
export function pick<T>(byName: Map<string, T>, id: string, alias?: string): T | undefined {
  return (alias ? (byName.get(alias.toLowerCase()) ?? byName.get(norm(alias))) : undefined) ?? byName.get(norm(id));
}

export const nodeKey = norm;

/** A Docker container on a node, from that node's socket proxy. */
export interface ContainerView {
  node: string;
  name: string;
  image: string;
  /** up = running (and healthy, if it has a health check); failed = unhealthy, exited or dead. */
  status: "up" | "slow" | "failed" | "idle";
  /** Docker's own words, e.g. "Up 2 days (healthy)", "Exited (1) 3 hours ago". */
  detail: string;
}

export interface ContainersPayload {
  containers: ContainerView[];
  /** Nodes whose proxy didn't answer, with why. */
  errors: { node: string; message: string }[];
}

/** Which newer versions count for an image: any, the same major (18.x stays 18.x), or patches (18.1.x). */
export type UpdateTrack = "all" | "major" | "minor";

/** The newest tag of the same shape in the registry, overall and within the running major and minor version. */
export interface NewerTags {
  any: string | null;
  major: string | null;
  minor: string | null;
}

/** How one image is watched; kept per repository, so it survives a version bump. */
export interface UpdatePrefs {
  monitor: boolean;
  track: UpdateTrack;
  /** A version to stay quiet about; a newer one than it shows again. */
  skip: string | null;
  /** Sunday's check applies a version that passes review with no warnings (never a major one). */
  auto: boolean;
}

/** One finding of an update review: ok, warn (needs a person to decide), block (can't be done here). */
export interface UpdateCheck {
  level: "ok" | "warn" | "block";
  text: string;
}

export interface UpdateReview {
  image: string;
  /** The version the update would move to; null = nothing to move to. */
  target: string | null;
  checks: UpdateCheck[];
  /** No check blocks it. */
  canUpdate: boolean;
  /** No check blocks or warns, so auto-update may take it. */
  autoOk: boolean;
}

/** How the last update of an image went. */
export interface UpdateOutcome {
  at: number;
  from: string;
  to: string;
  ok: boolean;
  message: string;
}

/** One pinned image on the Updates screen. */
export interface ImageUpdateView extends UpdatePrefs {
  image: string;
  repo: string;
  name: string;
  nodes: string[];
  current: string;
  /** What `track` and `skip` allow; null = nothing to do. */
  available: string | null;
  /** The newest of any kind, when `track` or `skip` hides it. */
  hidden: string | null;
  /** The last check couldn't read this image's registry. */
  error?: string;
  /** An update of this image is running now. */
  updating?: boolean;
  /** The last update the hub made to this repository. */
  last?: UpdateOutcome;
}

export interface UpdatesPayload {
  /** When the registries were last read; null = never. */
  checkedAt: number | null;
  checking: boolean;
  images: ImageUpdateView[];
  /** Nodes whose Docker proxy didn't answer. */
  errors: { node: string; message: string }[];
}
