"use client";

import { STATUSES, statusShape, statusWord, type Item as ItemModel, type NodesPayload, type ServicesPayload, type ServiceView } from "@hub/core";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Item, statusText } from "@/components/item/Item";
import { AddService } from "@/components/services/AddService";
import { Incidents } from "@/components/services/Incidents";
import { NodeTiles } from "@/components/services/NodeTiles";
import { ServiceForm } from "@/components/services/ServiceForm";
import { pct, UptimeStrip } from "@/components/services/UptimeStrip";
import { useHub } from "@/components/shell/HubProvider";
import { useToast } from "@/components/shell/Toast";
import { duration, hhmm } from "@/lib/format";

function toItem(s: ServiceView, editing: boolean): ItemModel {
  const origin = editing ? (s.origin === "yaml" ? " · from hub.yaml" : " · added here") : "";
  return {
    id: `checks:${s.id}`,
    source: "checks",
    kind: "service",
    title: s.name,
    context: `${s.node} · ${s.detail}${origin}`,
    time: new Date(s.checkedAt ?? Date.now()).toISOString(),
    status: s.status,
    route: "fyi",
    actions: [],
    href: s.url,
  };
}

const STATE_WORD: Record<string, string> = { up: "up", slow: "slow", failed: "down" };

/** "up 3 d", "down 12 min", "up 7 d+": how long the service has been in its current state. */
function sinceLabel(s: ServiceView): string | undefined {
  if (s.since === null || !STATE_WORD[s.status]) return undefined;
  return `${STATE_WORD[s.status]} ${duration(s.since)}${s.sinceAtLeast ? "+" : ""}`;
}

function useServices() {
  const { client } = useHub();
  const [data, setData] = useState<ServicesPayload | null>(null);
  const [nodes, setNodes] = useState<NodesPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(async () => {
    try {
      // Node tiles are extra: if they fail, the service list still shows.
      const [services, n] = await Promise.all([client.services(), client.nodes().catch(() => null)]);
      setData(services);
      setNodes(n);
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);
  useEffect(() => {
    void reload();
    const t = window.setInterval(() => void reload(), 60_000);
    return () => window.clearInterval(t);
  }, [reload]);
  return { data, nodes, error, reload };
}

export default function ServicesPage() {
  return (
    <Suspense>
      <Services />
    </Suspense>
  );
}

function Services() {
  const { client, refresh } = useHub();
  const toast = useToast();
  const { data, nodes, error, reload } = useServices();
  const params = useSearchParams();
  const router = useRouter();
  const editing = params.has("edit") || params.has("add");
  const [editId, setEditId] = useState<string | null>(null);
  const [filter, setFilter] = useState<"all" | "issues">("all");

  const setEditing = (on: boolean) => {
    setEditId(null);
    router.replace(on ? "/services?edit=1" : "/services", { scroll: false });
  };

  if (error && !data) {
    return (
      <p role="alert" className="rounded-[18px] bg-surface p-4">
        <span className="text-st-failed">■ Can&apos;t reach the hub.</span> <span className="text-muted">{error}</span>
      </p>
    );
  }
  if (!data) return <div aria-busy="true" aria-label="Loading services" className="h-64 animate-pulse rounded-[18px] bg-surface" />;

  const services = data.services;
  const byNode = new Map<string, ServiceView[]>();
  for (const s of services) byNode.set(s.node, [...(byNode.get(s.node) ?? []), s]);
  // Problems first inside each node, so the eye lands on what is wrong.
  const rank = (s: ServiceView) => ["failed", "slow"].indexOf(s.status) + 1 || 3;
  const issues = services.filter((s) => rank(s) < 3).length;
  const withData = services.filter((s) => s.history.uptime24h !== null);
  const checked = services.map((s) => s.checkedAt).filter((t): t is number => t !== null);
  const lastCheck = checked.length && !data.sample ? Math.max(...checked) : null;
  const overall = withData.length ? withData.reduce((n, s) => n + s.history.uptime24h!, 0) / withData.length : null;

  async function remove(s: ServiceView) {
    const r = await client.removeService(s.id);
    toast({
      ...r,
      action: r.ok
        ? {
            label: "Undo",
            run: () =>
              void client.restoreService(s.id).then((u) => {
                toast(u);
                void reload();
                void refresh();
              }),
          }
        : undefined,
    });
    void reload();
    void refresh();
  }

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-x-3.5 gap-y-2">
        <div className="flex flex-col gap-1">
        <h1 className="text-[34px] font-bold leading-tight tracking-tight">Services</h1>
        <p className="text-[13px] text-muted">
          {STATUSES.filter((st) => services.some((s) => s.status === st))
            .map((st) => (
              <span key={st} className={statusText[st]}>
                {statusShape[st]} {services.filter((s) => s.status === st).length} {statusWord[st].toLowerCase()}
              </span>
            ))
            .flatMap((el, i) => (i ? [" · ", el] : [el]))}
          {overall !== null && <> · {pct(overall)} up in 24 h</>}
          {lastCheck !== null && (
            <>
              {" · "}Checked <time dateTime={new Date(lastCheck).toISOString()}>{hhmm(new Date(lastCheck))}</time>
            </>
          )}
        </p>
        </div>
        <Link href="/containers" className="ml-auto inline-flex min-h-11 items-center rounded-full bg-raised px-4 font-medium text-accent-soft hover:bg-divider">
          Containers
        </Link>
        {!data.sample && !editing && (
          <button
            type="button"
            onClick={() => setEditing(true)}
            className="min-h-11 rounded-full bg-raised px-4 font-medium text-accent-soft hover:bg-divider"
          >
            Edit services
          </button>
        )}
      </div>

      {data.sample && (
        <p className="rounded-[18px] bg-surface p-4 text-[13px] text-muted">
          These are sample services. Add a real one below, or list them in <code className="font-mono">hub.yaml</code>, and the
          hub starts checking every minute and keeping 7 days of history.
        </p>
      )}

      {editing && (
        <div role="status" className="flex flex-wrap items-center gap-3 rounded-[14px] bg-accent/12 px-4 py-2.5 text-[13px] text-accent-soft">
          <span className="flex-1">
            Editing. Changes save right away; removing a hub.yaml service only hides it here.
          </span>
          <button type="button" onClick={() => setEditing(false)} className="min-h-9 touch:min-h-11 rounded-full bg-fill hover:bg-fill-hover px-3 font-semibold text-on-accent">
            Done
          </button>
        </div>
      )}

      {nodes && !editing && <NodeTiles data={nodes} />}

      {data.incidents && !editing && <Incidents incidents={data.incidents} />}

      {(editing || data.sample) && <AddService nodes={data.nodes} removed={data.removed} onAdded={() => void reload()} />}

      {!editing && byNode.size > 0 ? (
        <div role="radiogroup" aria-label="Show" className="flex w-fit rounded-[10px] bg-raised p-0.5 text-[13px] font-medium">
          {(["all", "issues"] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
              className={`min-h-8 touch:min-h-11 rounded-[8px] px-4 ${filter === f ? "bg-surface text-fg shadow-sm" : "text-muted"}`}
            >
              {f === "all" ? "All" : `Issues · ${issues}`}
            </button>
          ))}
        </div>
      ) : null}

      {filter === "issues" && issues === 0 && (
        <p className="rounded-[18px] bg-surface p-4 text-muted">
          <span className="text-st-up">● All clear.</span> Every service is up.
        </p>
      )}

      {[...byNode].map(([node, all]) => [node, filter === "issues" ? all.filter((s) => rank(s) < 3) : all] as const).filter(([, list]) => list.length > 0).map(([node, list]) => (
        <section key={node} aria-labelledby={`node-${node}`} className="flex flex-col gap-2">
          <h2 id={`node-${node}`} className="px-1 text-[20px] font-semibold tracking-tight">
            {node}
          </h2>
          <div className="flex flex-col divide-y divide-divider rounded-[18px] bg-surface px-4 py-1">
          {list
            .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
            .map((s) => {
              const item = toItem(s, editing);
              if (editing && editId === s.id) {
                return (
                  <div key={s.id} className="py-2">
                    <ServiceForm
                      initial={s}
                      nodes={data.nodes}
                      submitLabel={`Save ${s.name}`}
                      onCancel={() => setEditId(null)}
                      onSubmit={async (input) => {
                        const r = await client.updateService(s.id, input);
                        if (r.ok) {
                          toast(r);
                          setEditId(null);
                          void reload();
                          void refresh();
                        }
                        return r;
                      }}
                    />
                  </div>
                );
              }
              if (editing) {
                return (
                  <div key={s.id} className="rounded-lg">
                    <Item
                      item={item}
                      variant="row"
                      timeLabel={sinceLabel(s)}
                      aside={
                        <>
                          <UptimeStrip history={s.history} />
                          <button
                            type="button"
                            onClick={() => setEditId(s.id)}
                            aria-label={`Edit ${s.name}`}
                            className="min-h-11 rounded-full bg-raised font-medium px-3 text-[13px] text-accent-soft hover:bg-divider"
                          >
                            Edit
                          </button>
                          <button
                            type="button"
                            onClick={() => void remove(s)}
                            aria-label={`Remove ${s.name}`}
                            className="min-h-11 rounded-full bg-raised font-medium px-3 text-[13px] text-st-failed hover:bg-divider"
                          >
                            Remove
                          </button>
                        </>
                      }
                    />
                  </div>
                );
              }
              const label = `${s.name}: ${statusWord[s.status]}, ${item.context}${sinceLabel(s) ? `, ${sinceLabel(s)}` : ""}${s.history.uptime24h !== null ? `, ${pct(s.history.uptime24h)} up in 24 hours` : ""}`;
              const row = <Item item={item} variant="row" timeLabel={sinceLabel(s)} aside={<UptimeStrip history={s.history} />} />;
              // tcp:// and ping:// services (Redis, a LAN host) have no page to open.
              if (!/^https?:/i.test(s.url)) {
                return (
                  <div key={s.id} role="group" aria-label={label} className="rounded-lg">
                    {row}
                  </div>
                );
              }
              return (
                // The <article> inside gives the link no accessible name, so it needs its own label.
                <a key={s.id} href={s.url} aria-label={label} className="-mx-4 block px-4 text-fg hover:bg-raised/50">
                  {row}
                </a>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
