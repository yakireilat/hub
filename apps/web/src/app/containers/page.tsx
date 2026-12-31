"use client";

import { statusShape, type ContainersPayload, type ContainerView } from "@hub/core";
import { useCallback, useEffect, useState } from "react";
import { statusText } from "@/components/item/Item";
import { LogSheet } from "@/components/containers/LogSheet";
import { useHub } from "@/components/shell/HubProvider";
import { useToast } from "@/components/shell/Toast";

const RANK = { failed: 0, slow: 1, idle: 2, up: 3 } as const;

export default function ContainersPage() {
  const { client } = useHub();
  const toast = useToast();
  const [data, setData] = useState<ContainersPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [logs, setLogs] = useState<ContainerView | null>(null);
  const [confirm, setConfirm] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await client.containers());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);
  useEffect(() => {
    void reload();
    const t = window.setInterval(() => void reload(), 15_000);
    return () => window.clearInterval(t);
  }, [reload]);

  async function restart(c: ContainerView) {
    const key = `${c.node}/${c.name}`;
    setConfirm(null);
    setBusy(key);
    toast(await client.restartContainer(c.node, c.name));
    setBusy(null);
    void reload();
  }

  if (error && !data) {
    return (
      <p role="alert" className="rounded-[18px] bg-surface p-4">
        <span className="text-st-failed">■ Can&apos;t reach the hub.</span> <span className="text-muted">{error}</span>
      </p>
    );
  }
  if (!data) return <div aria-busy="true" aria-label="Loading containers" className="h-64 animate-pulse rounded-[18px] bg-surface" />;

  const q = query.trim().toLowerCase();
  const shown = data.containers.filter((c) => !q || c.name.toLowerCase().includes(q) || c.image.toLowerCase().includes(q));
  const byNode = new Map<string, ContainerView[]>();
  for (const c of shown) byNode.set(c.node, [...(byNode.get(c.node) ?? []), c]);
  const running = data.containers.filter((c) => c.status === "up").length;
  const problems = data.containers.filter((c) => c.status === "failed").length;

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-x-3.5 gap-y-2">
        <div className="flex flex-col gap-1">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight">Containers</h1>
          <p className="text-[13px] text-muted">
            {running} of {data.containers.length} running
            {problems > 0 && <span className="text-st-failed"> · ■ {problems} stopped or unhealthy</span>}
          </p>
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter"
          aria-label="Filter containers"
          className="ml-auto min-h-9 w-full rounded-[10px] border border-edge bg-raised px-3 text-fg outline-none placeholder:text-muted focus-visible:border-accent touch:min-h-11 sm:w-56"
        />
      </div>

      {data.errors.map((e) => (
        <p key={e.node} role="alert" className="rounded-[18px] bg-surface p-4 text-[13px]">
          <span className="text-st-slow">▲ {e.node}:</span> <span className="text-muted">{e.message}</span>
        </p>
      ))}
      {data.containers.length === 0 && data.errors.length === 0 && (
        <p className="rounded-[18px] bg-surface p-4 text-muted">
          No node has a Docker proxy yet. Add <code className="font-mono">docker:</code> to a node in hub.yaml.
        </p>
      )}

      {[...byNode].map(([node, list]) => (
        <section key={node} aria-labelledby={`ct-${node}`} className="flex flex-col gap-2">
          <h2 id={`ct-${node}`} className="px-1 text-[20px] font-semibold tracking-tight">
            {node}
          </h2>
          <ul className="flex flex-col divide-y divide-divider rounded-[18px] bg-surface px-4">
            {[...list]
              .sort((a, b) => RANK[a.status] - RANK[b.status] || a.name.localeCompare(b.name))
              .map((c) => {
                const key = `${c.node}/${c.name}`;
                return (
                  <li key={key} className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-1 py-2">
                    <span aria-hidden="true" className={`w-4 text-center text-xs ${statusText[c.status]}`}>
                      {statusShape[c.status]}
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="truncate font-medium">{c.name}</span>
                      <span className="truncate text-[13px] text-muted">
                        <span className={c.status === "up" ? "" : statusText[c.status]}>{c.detail}</span> · {c.image}
                      </span>
                    </span>
                    <span className="flex gap-2 max-sm:w-full max-sm:pl-7">
                      <button
                        type="button"
                        onClick={() => setLogs(c)}
                        aria-label={`Logs of ${c.name}`}
                        className="min-h-9 touch:min-h-11 rounded-full bg-raised px-3.5 text-[13px] font-medium text-accent-soft hover:bg-divider"
                      >
                        Logs
                      </button>
                      {confirm === key ? (
                        <button
                          type="button"
                          onClick={() => void restart(c)}
                          className="min-h-9 touch:min-h-11 rounded-full bg-st-failed px-3.5 text-[13px] font-semibold text-white"
                        >
                          Restart {c.name}?
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={busy === key}
                          onClick={() => setConfirm(key)}
                          aria-label={`Restart ${c.name}`}
                          className="min-h-9 touch:min-h-11 rounded-full bg-raised px-3.5 text-[13px] font-medium text-accent-soft hover:bg-divider disabled:opacity-60"
                        >
                          {busy === key ? "Restarting…" : "Restart"}
                        </button>
                      )}
                    </span>
                  </li>
                );
              })}
          </ul>
        </section>
      ))}

      {logs && <LogSheet container={logs} onClose={() => setLogs(null)} />}
    </div>
  );
}
