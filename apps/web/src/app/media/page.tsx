"use client";

import { formatBytes, type MediaOutcome, type MediaPayload } from "@hub/core";
import { useCallback, useEffect, useState } from "react";
import { Item } from "@/components/item/Item";
import { useHub } from "@/components/shell/HubProvider";

const FILTERS: { outcome: MediaOutcome | null; label: string }[] = [
  { outcome: null, label: "All" },
  { outcome: "approved", label: "Approved" },
  { outcome: "available", label: "Available" },
  { outcome: "declined", label: "Declined" },
  { outcome: "failed", label: "Failed" },
];
const FIRST = 20;

export default function MediaPage() {
  const { client, today } = useHub();
  const [data, setData] = useState<MediaPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<MediaOutcome | null>(null);
  const [all, setAll] = useState(false);

  const reload = useCallback(async () => {
    try {
      setData(await client.media());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);
  // Also whenever Today reloads, e.g. after Approve. Faster while a decision can still be undone, so Undo goes away in time.
  const undoable = data?.history.some((i) => i.actions.some((a) => a.id === "undo")) ?? false;
  useEffect(() => void reload(), [reload, today]);
  useEffect(() => {
    const t = window.setInterval(() => void reload(), undoable ? 2_000 : 30_000);
    return () => window.clearInterval(t);
  }, [reload, undoable]);

  if (error && !data) {
    return (
      <p role="alert" className="rounded-[18px] bg-surface p-4">
        <span className="text-st-failed">■ Can&apos;t reach the hub.</span> <span className="text-muted">{error}</span>
      </p>
    );
  }
  if (!data) return <div aria-busy="true" aria-label="Loading media" className="h-64 animate-pulse rounded-[18px] bg-surface" />;

  const matching = data.history.filter((i) => !filter || i.meta?.outcome === filter);
  const shown = all ? matching : matching.slice(0, FIRST);
  const summary = [
    `${data.waiting.length} waiting`,
    data.downloading > 0 && `${data.downloading} downloading`,
    data.freeBytes !== null && `${formatBytes(data.freeBytes)} free`,
    data.sample && "sample requests",
  ].filter(Boolean);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end justify-between gap-x-3.5 gap-y-1">
        <div className="flex flex-col gap-1">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight">Media</h1>
          {data.connected && !data.error && <p className="text-[13px] text-muted">{summary.join(" · ")}</p>}
        </div>
        <a href={data.url} target="_blank" rel="noreferrer" className="inline-flex min-h-11 items-center text-[15px] text-accent hover:text-accent-soft">
          Open Seerr
        </a>
      </div>

      {!data.connected ? (
        <p className="rounded-[18px] bg-surface p-4 text-muted">
          Seerr isn&apos;t connected yet. Put its API key in the hub&apos;s .env as <code className="font-mono">SEERR_API_KEY</code>, then restart the hub.
        </p>
      ) : data.error ? (
        <p role="alert" className="rounded-[18px] bg-surface p-4">
          <span className="text-st-slow">▲ No requests to show.</span> <span className="text-muted">{data.error}.</span>
        </p>
      ) : (
        <>
          <section aria-labelledby="waiting" className="flex flex-col gap-2">
            <h2 id="waiting" className="px-1 text-[20px] font-semibold tracking-tight">
              Waiting for you
            </h2>
            {data.waiting.length === 0 ? (
              <p className="rounded-[18px] bg-surface p-4 text-muted">
                <span className="text-st-up">● All clear.</span> No request is waiting.
              </p>
            ) : (
              <ul className="flex flex-col divide-y divide-divider rounded-[18px] bg-surface px-4 py-1">
                {data.waiting.map((i) => (
                  <li key={i.id} className="py-1.5">
                    <Item item={i} variant="row" />
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section aria-labelledby="past" className="flex flex-col gap-2">
            <h2 id="past" className="px-1 text-[20px] font-semibold tracking-tight">
              Past requests
            </h2>
            <div role="group" aria-label="Filter by outcome" className="flex flex-wrap gap-2 pb-1 text-[13px]">
              {FILTERS.map((f) => (
                <button
                  key={f.label}
                  type="button"
                  aria-pressed={filter === f.outcome}
                  onClick={() => setFilter(f.outcome)}
                  className={`min-h-9 touch:min-h-11 rounded-full border px-3.5 ${filter === f.outcome ? "border-accent text-accent-soft" : "border-line text-fg-soft"}`}
                >
                  {f.label}
                </button>
              ))}
            </div>
            {shown.length === 0 ? (
              <p className="rounded-[18px] bg-surface p-4 text-muted">Nothing here.</p>
            ) : (
              <ul className="flex flex-col divide-y divide-divider rounded-[18px] bg-surface px-4 py-1">
                {shown.map((i) => (
                  <li key={i.id} className="py-1">
                    <Item item={i} variant="row" />
                  </li>
                ))}
              </ul>
            )}
            {matching.length > shown.length && (
              <button type="button" onClick={() => setAll(true)} className="min-h-11 self-start rounded-full bg-raised px-3.5 text-sm font-medium text-accent-soft hover:bg-divider">
                Show all {matching.length}
              </button>
            )}
          </section>
        </>
      )}
    </div>
  );
}
