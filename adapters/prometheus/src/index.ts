import { nodeKey, type NodeMetrics } from "@hub/core";

/** node-exporter queries, one value per instance. Disk is the root filesystem. */
const QUERIES = {
  cpu: '100 * (1 - avg by (instance) (rate(node_cpu_seconds_total{mode="idle"}[5m])))',
  memory: "100 * (1 - node_memory_MemAvailable_bytes / node_memory_MemTotal_bytes)",
  memoryTotalBytes: "node_memory_MemTotal_bytes",
  disk: '100 * (1 - max by (instance) (node_filesystem_avail_bytes{mountpoint="/",fstype!="rootfs"}) / max by (instance) (node_filesystem_size_bytes{mountpoint="/",fstype!="rootfs"}))',
  tempC: "max by (instance) (node_hwmon_temp_celsius) or max by (instance) (node_thermal_zone_temp)",
} as const;

/** % used per real filesystem (not RAM disks such as zram /var/log); bind mounts of one device fold together in code. */
const FS = 'fstype=~"ext[234]|xfs|btrfs|zfs|ntfs|exfat",mountpoint!~"/boot.*",device!~"/dev/zram.*"';
const DISKS = `100 * (1 - node_filesystem_avail_bytes{${FS}} / node_filesystem_size_bytes{${FS}})`;

interface Sample {
  metric: Record<string, string>;
  value: [number, string];
}

/** A job on one of the machines that says when it last went well. */
export interface JobReport {
  name: string;
  node: string;
  /** Epoch ms; 0 when it never did. */
  okAt: number;
  everyMs: number;
}

/**
 * The jobs that report through node-exporter's textfile folder: each writes `mesh_job_ok_seconds{name="Disk check"}`
 * after a good run, and `mesh_job_every_seconds` with how often it should run, so a new job shows up by itself. Looks
 * back 14 days, so one whose report disappears turns late instead of vanishing.
 */
export async function jobReports(base: string, fetchFn: typeof fetch = fetch): Promise<JobReport[]> {
  const [ok, every] = await Promise.all(["mesh_job_ok_seconds", "mesh_job_every_seconds"].map((m) => newest(base, m, fetchFn)));
  const key = (s: Sample) => `${s.metric.node} ${s.metric.name}`;
  const okAt = new Map(ok!.map((s) => [key(s), Number(s.value[1]) * 1000]));
  return every!.map((s) => ({ name: s.metric.name ?? "?", node: nodeOf(s), okAt: okAt.get(key(s)) ?? 0, everyMs: Number(s.value[1]) * 1000 }));
}

/** What a machine says about its own system updates, through the same folder. */
export interface MachineUpdates {
  node: string;
  waiting: number;
  security: number;
  /** Since when a restart is needed to finish them, epoch ms. */
  restartSince: number | null;
}

/** Every update that wants a restart moves the machine's own date forward, so this takes the earliest one since it last started. */
const RESTART_SINCE =
  "min by (node) (min_over_time((mesh_restart_since_seconds > on (node) group_left () max by (node) (last_over_time(node_boot_time_seconds[14d] @ end())))[30d:5m]))";

export async function machineUpdates(base: string, fetchFn: typeof fetch = fetch): Promise<MachineUpdates[]> {
  const metrics = ["mesh_updates_waiting", "mesh_updates_security", "mesh_restart_since_seconds"];
  const answers = await Promise.all([...metrics.map((m) => newest(base, m, fetchFn)), query(base, RESTART_SINCE, fetchFn)]);
  const [waiting, security, restart, since] = answers.map((r) => new Map(r.map((s) => [nodeOf(s), Number(s.value[1])])));
  return [...waiting!]
    .map(([node, n]) => ({ node, waiting: n, security: security!.get(node) ?? 0, restartSince: restart!.get(node) ? (since!.get(node) ?? 0) * 1000 || null : null }))
    .sort((a, b) => a.node.localeCompare(b.node));
}

const nodeOf = (s: Sample) => (s.metric.node ?? "?").toLowerCase();
const newest = (base: string, metric: string, fetchFn: typeof fetch) => query(base, `max by (name, node) (last_over_time(${metric}[14d]))`, fetchFn);

async function query(base: string, q: string, fetchFn: typeof fetch): Promise<Sample[]> {
  const res = await fetchFn(`${base.replace(/\/$/, "")}/api/v1/query?query=${encodeURIComponent(q)}`, {
    signal: AbortSignal.timeout(8_000),
  });
  if (!res.ok) throw new Error(`Prometheus answered HTTP ${res.status}`);
  const body = (await res.json()) as { status: string; data?: { result: Sample[] } };
  if (body.status !== "success") throw new Error("Prometheus query failed");
  return body.data?.result ?? [];
}

/**
 * Current metrics per machine. Keyed both by the node-exporter `instance` label and by the
 * machine's hostname (from node_uname_info), so nodes match by name without configuration.
 */
export interface Exporter {
  instance: string;
  hostname: string | null;
  metrics: NodeMetrics;
}

export async function nodeMetrics(
  base: string,
  fetchFn: typeof fetch = fetch,
): Promise<{ byName: Map<string, NodeMetrics>; exporters: Exporter[] }> {
  const keys = Object.keys(QUERIES) as (keyof typeof QUERIES)[];
  const [uname, disks, ...results] = await Promise.all([
    query(base, "node_uname_info", fetchFn),
    query(base, DISKS, fetchFn),
    ...keys.map((k) => query(base, QUERIES[k], fetchFn)),
  ]);
  const byInstance = new Map<string, NodeMetrics>();
  results.forEach((samples, i) => {
    for (const s of samples) {
      const inst = s.metric.instance;
      if (!inst) continue;
      const m = byInstance.get(inst) ?? { cpu: null, memory: null, memoryTotalBytes: null, disk: null, tempC: null };
      const v = Number(s.value[1]);
      m[keys[i]!] = Number.isFinite(v) ? v : null;
      byInstance.set(inst, m);
    }
  });
  // One entry per device, at its shortest mount point; the root filesystem first.
  const devices = new Map<string, { inst: string; mount: string; pct: number }>();
  for (const s of disks) {
    const { instance: inst, device, mountpoint: mount } = s.metric;
    const pct = Number(s.value[1]);
    if (!inst || !device || !mount || !Number.isFinite(pct)) continue;
    const key = `${inst} ${device}`;
    const seen = devices.get(key);
    if (!seen || mount.length < seen.mount.length) devices.set(key, { inst, mount, pct });
  }
  for (const d of [...devices.values()].sort((a, b) => a.mount.length - b.mount.length || a.mount.localeCompare(b.mount))) {
    const m = byInstance.get(d.inst);
    if (m) (m.disks ??= []).push({ mount: d.mount, pct: d.pct });
  }
  const out = new Map<string, NodeMetrics>();
  for (const [inst, m] of byInstance) {
    out.set(inst.toLowerCase(), m);
    out.set(nodeKey(inst.replace(/:\d+$/, "")), m);
  }
  const hostnames = new Map<string, string>();
  for (const s of uname) {
    const m = s.metric.instance ? byInstance.get(s.metric.instance) : undefined;
    if (m && s.metric.nodename) {
      out.set(nodeKey(s.metric.nodename), m);
      hostnames.set(s.metric.instance!, s.metric.nodename);
    }
  }
  const exporters = [...byInstance].map(([instance, metrics]) => ({ instance, hostname: hostnames.get(instance) ?? null, metrics }));
  return { byName: out, exporters };
}
