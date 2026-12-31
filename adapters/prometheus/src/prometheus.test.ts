import { describe, expect, it } from "vitest";
import { jobReports, machineUpdates, nodeMetrics } from "./index";

const vec = (rows: [Record<string, string>, number][]) =>
  Response.json({ status: "success", data: { resultType: "vector", result: rows.map(([metric, v]) => ({ metric, value: [0, String(v)] })) } });

describe("nodeMetrics", () => {
  it("collects node-exporter values per instance and maps them to hostnames", async () => {
    const fetchFn: typeof fetch = async (input) => {
      const q = decodeURIComponent(String(input).split("query=")[1]!);
      if (q === "node_uname_info") return vec([[{ instance: "node-exporter:9100", nodename: "core-01" }, 1]]);
      if (q.includes("node_cpu_seconds_total")) return vec([[{ instance: "node-exporter:9100" }, 34.2]]);
      if (q.startsWith("100 * (1 - node_memory")) return vec([[{ instance: "node-exporter:9100" }, 71]]);
      if (q === "node_memory_MemTotal_bytes") return vec([[{ instance: "node-exporter:9100" }, 8e9]]);
      if (q.includes('mountpoint="/"')) return vec([[{ instance: "node-exporter:9100" }, 18]]);
      if (q.includes("node_filesystem"))
        return vec([
          [{ instance: "node-exporter:9100", device: "/dev/sda1", mountpoint: "/mnt/media/library" }, 26],
          [{ instance: "node-exporter:9100", device: "/dev/sda1", mountpoint: "/mnt/media" }, 26],
          [{ instance: "node-exporter:9100", device: "/dev/mapper/root", mountpoint: "/" }, 18],
        ]);
      return vec([]); // no temperature sensors
    };
    const { byName: m, exporters } = await nodeMetrics("http://prometheus:9090", fetchFn);
    expect(m.get("core-01")).toEqual({
      cpu: 34.2,
      memory: 71,
      memoryTotalBytes: 8e9,
      disk: 18,
      // One per device (a bind mount folds into its disk), root first.
      disks: [
        { mount: "/", pct: 18 },
        { mount: "/mnt/media", pct: 26 },
      ],
      tempC: null,
    });
    expect(m.get("node-exporter:9100")).toBe(m.get("core-01"));
    expect(exporters).toEqual([{ instance: "node-exporter:9100", hostname: "core-01", metrics: m.get("core-01") }]);
  });

  it("fails loudly when Prometheus is down", async () => {
    await expect(nodeMetrics("http://prometheus:9090", async () => new Response(null, { status: 503 }))).rejects.toThrow("HTTP 503");
  });
});

it("reads what the machines report about their jobs and updates", async () => {
  const values: Record<string, [Record<string, string>, number][]> = {
    mesh_job_ok_seconds: [[{ name: "Disk check", node: "Niflheim" }, 1767160500]],
    mesh_job_every_seconds: [[{ name: "Disk check", node: "Niflheim" }, 86400], [{ name: "Practice restore", node: "core-01" }, 2678400]],
    mesh_updates_waiting: [[{ node: "Niflheim" }, 35], [{ node: "core-01" }, 0]],
    mesh_updates_security: [[{ node: "Niflheim" }, 4]],
    // Niflheim's date moved with a later update; core-01 no longer needs a restart.
    mesh_restart_since_seconds: [[{ node: "Niflheim" }, 1767161226], [{ node: "core-01" }, 0]],
    earliest: [[{ node: "Niflheim" }, 1766642596], [{ node: "core-01" }, 1766600000]],
  };
  const fetchFn: typeof fetch = async (input) => {
    const q = decodeURIComponent(String(input).split("query=")[1]!);
    return vec(values[q.startsWith("min by") ? "earliest" : /last_over_time\((\w+)/.exec(q)![1]!]!);
  };
  expect(await jobReports("http://prometheus:9090", fetchFn)).toEqual([
    { name: "Disk check", node: "niflheim", okAt: 1767160500_000, everyMs: 86_400_000 },
    { name: "Practice restore", node: "core-01", okAt: 0, everyMs: 2_678_400_000 },
  ]);
  expect(await machineUpdates("http://prometheus:9090", fetchFn)).toEqual([
    { node: "core-01", waiting: 0, security: 0, restartSince: null },
    { node: "niflheim", waiting: 35, security: 4, restartSince: 1766642596_000 },
  ]);
});
