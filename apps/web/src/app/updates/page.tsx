"use client";

import type { ImageUpdateView, UpdatePrefs, UpdateReview, UpdatesPayload, UpdateTrack } from "@hub/core";
import { useCallback, useEffect, useState } from "react";
import { useHub } from "@/components/shell/HubProvider";
import { useToast } from "@/components/shell/Toast";
import { duration } from "@/lib/format";
import { majorOf } from "@/lib/updates";

type Filter = "all" | "updates" | "off";

const TRACKS: { value: UpdateTrack; label: string }[] = [
  { value: "all", label: "All versions" },
  { value: "major", label: "Same major" },
  { value: "minor", label: "Patches only" },
];

const pill = "min-h-8 touch:min-h-11 rounded-full bg-raised px-3 text-[13px] font-medium text-accent-soft hover:bg-divider disabled:opacity-60";

export default function UpdatesPage() {
  const { client } = useHub();
  const toast = useToast();
  const [data, setData] = useState<UpdatesPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await client.updates());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);
  useEffect(() => void reload(), [reload]);
  // While a registry check or an update runs, look again every few seconds until it's done.
  useEffect(() => {
    if (!data?.checking && !data?.images.some((i) => i.updating)) return;
    const t = window.setTimeout(() => void reload(), 3_000);
    return () => window.clearTimeout(t);
  }, [data, reload]);

  async function change(img: ImageUpdateView, prefs: Partial<UpdatePrefs>) {
    setBusy(img.repo);
    toast(await client.setUpdatePrefs(img.repo, prefs));
    await reload();
    setBusy(null);
  }

  if (error && !data) {
    return (
      <p role="alert" className="rounded-[18px] bg-surface p-4">
        <span className="text-st-failed">■ Can&apos;t reach the hub.</span> <span className="text-muted">{error}</span>
      </p>
    );
  }
  if (!data) return <div aria-busy="true" aria-label="Loading updates" className="h-64 animate-pulse rounded-[18px] bg-surface" />;

  const watched = data.images.filter((i) => i.monitor);
  const toUpdate = watched.filter((i) => i.available);
  const off = data.images.length - watched.length;
  const q = query.trim().toLowerCase();
  const shown = data.images
    .filter((i) => (filter === "updates" ? i.monitor && i.available : filter === "off" ? !i.monitor : true))
    .filter((i) => !q || i.image.toLowerCase().includes(q));
  const byNode = new Map<string, ImageUpdateView[]>();
  for (const i of shown) byNode.set(i.nodes.join(", "), [...(byNode.get(i.nodes.join(", ")) ?? []), i]);
  const rank = (i: ImageUpdateView) => (!i.monitor ? 3 : i.error ? 0 : i.available ? 1 : 2);

  return (
    <div className="flex flex-col gap-6">
      <div className="flex flex-wrap items-end gap-x-3.5 gap-y-3">
        <div className="flex flex-col gap-1">
          <h1 className="text-[34px] font-bold leading-tight tracking-tight">Updates</h1>
          <p className="text-[13px] text-muted">
            {toUpdate.length ? <span className="text-accent">{toUpdate.length} to update</span> : "Everything up to date"} · {watched.length} watched
            {" · "}
            {data.checking ? "checking registries…" : data.checkedAt ? `checked ${duration(data.checkedAt)} ago` : "not checked yet"}
          </p>
        </div>
        <div className="ml-auto flex flex-wrap gap-2">
          <button type="button" disabled={data.checking} onClick={async () => setData(await client.checkUpdates())} className={pill}>
            {data.checking ? "Checking…" : "Check now"}
          </button>
          <button
            type="button"
            disabled={busy === "test"}
            onClick={async () => {
              setBusy("test");
              toast(await client.sendUpdatesTest());
              setBusy(null);
            }}
            className={pill}
          >
            {busy === "test" ? "Sending…" : "Send test email"}
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div role="radiogroup" aria-label="Show" className="flex w-fit rounded-[10px] bg-raised p-0.5 text-[13px] font-medium">
          {(
            [
              ["all", "All"],
              ["updates", `To update · ${toUpdate.length}`],
              ["off", `Not watched · ${off}`],
            ] as const
          ).map(([f, label]) => (
            <button
              key={f}
              type="button"
              role="radio"
              aria-checked={filter === f}
              onClick={() => setFilter(f)}
              className={`min-h-8 touch:min-h-11 rounded-[8px] px-4 ${filter === f ? "bg-surface text-fg shadow-sm" : "text-muted"}`}
            >
              {label}
            </button>
          ))}
        </div>
        <input
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Filter"
          aria-label="Filter images"
          className="ml-auto min-h-9 w-full rounded-[10px] border border-edge bg-raised px-3 text-fg outline-none placeholder:text-muted focus-visible:border-accent touch:min-h-11 sm:w-56"
        />
      </div>

      {data.errors.map((e) => (
        <p key={e.node} role="alert" className="rounded-[18px] bg-surface p-4 text-[13px]">
          <span className="text-st-slow">▲ {e.node}:</span> <span className="text-muted">{e.message}</span>
        </p>
      ))}
      {filter === "updates" && toUpdate.length === 0 && (
        <p className="rounded-[18px] bg-surface p-4 text-muted">
          <span className="text-st-up">● Nothing to update.</span> Every watched image runs the newest version its setting allows.
        </p>
      )}

      {[...byNode]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([node, list]) => (
          <section key={node} aria-labelledby={`up-${node}`} className="flex flex-col gap-2">
            <h2 id={`up-${node}`} className="px-1 text-[20px] font-semibold tracking-tight">
              {node}
            </h2>
            <ul className="flex flex-col divide-y divide-divider rounded-[18px] bg-surface px-4">
              {[...list]
                .sort((a, b) => rank(a) - rank(b) || a.name.localeCompare(b.name))
                .map((i) => (
                  <Row key={i.image} img={i} busy={busy === i.repo} onChange={(p) => void change(i, p)} onUpdated={reload} />
                ))}
            </ul>
          </section>
        ))}

      <p className="px-1 text-[13px] text-muted">
        The hub reads each image&apos;s registry every Sunday and emails what can be updated. Review checks an update against its
        settings and the node&apos;s compose file; Update pulls it, changes the tag, restarts what uses it, and goes back to the old
        tag if it doesn&apos;t come up healthy. Auto does that on Sundays for versions whose review has no warning, so never a major
        one.
      </p>
    </div>
  );
}

function Row({
  img: i,
  busy,
  onChange,
  onUpdated,
}: {
  img: ImageUpdateView;
  busy: boolean;
  onChange: (p: Partial<UpdatePrefs>) => void;
  onUpdated: () => Promise<void>;
}) {
  const { client } = useHub();
  const toast = useToast();
  const [review, setReview] = useState<UpdateReview | "loading" | null>(null);
  const isMajor = i.available && majorOf(i.available) !== majorOf(i.current);

  async function openReview() {
    setReview("loading");
    try {
      setReview(await client.reviewUpdate(i.image));
    } catch (e) {
      setReview(null);
      toast({ ok: false, message: e instanceof Error ? e.message : String(e) });
    }
  }
  async function apply() {
    const r = await client.applyUpdate(i.image);
    toast(r);
    if (r.ok) setReview(null);
    await onUpdated();
  }

  return (
    <li className={`flex min-h-16 flex-wrap items-center gap-x-3 gap-y-2 py-3 ${i.monitor ? "" : "text-muted"}`}>
      <span aria-hidden="true" className={`w-4 text-center text-xs ${i.error ? "text-st-failed" : i.available ? "text-accent" : "text-st-up"}`}>
        {i.error ? "■" : i.available ? "▲" : "●"}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate font-medium">{i.name}</span>
        <span className="truncate text-[13px] text-muted">{i.repo}</span>
      </span>

      <span className="flex flex-col items-end gap-0.5 text-right font-mono text-[13px] max-sm:w-full max-sm:items-start max-sm:pl-7">
        <span>
          <span className="text-muted">{i.current}</span>
          {i.available && (
            <>
              <span aria-label="can be updated to" className="px-1.5 text-muted">
                →
              </span>
              <span className="font-semibold text-accent">{i.available}</span>
            </>
          )}
          {isMajor && <span className="ml-2 rounded-full bg-st-slow/15 px-2 py-0.5 font-sans text-[11px] font-semibold text-st-slow">Major</span>}
          {!i.available && !i.error && <span className="ml-2 font-sans text-st-up">Up to date</span>}
        </span>
        {i.hidden && <span className="font-sans text-[12px] text-muted">{i.hidden} is out{i.skip === i.hidden ? " (skipped)" : ""}</span>}
        {i.error && <span className="font-sans text-[12px] text-st-failed">Couldn&apos;t check: {i.error}</span>}
        {i.updating ? (
          <span className="font-sans text-[12px] text-accent">Updating… pulling and restarting, this takes a minute or two.</span>
        ) : (
          i.last &&
          Date.now() - i.last.at < 7 * 86_400_000 && (
            <span className={`max-w-md font-sans text-[12px] ${i.last.ok ? "text-st-up" : "text-st-failed"}`}>
              {i.last.ok ? `Updated ${i.last.from} → ${i.last.to} ${duration(i.last.at)} ago.` : `Update to ${i.last.to} failed ${duration(i.last.at)} ago: ${i.last.message}`}
            </span>
          )
        )}
      </span>

      <span className="flex flex-wrap items-center gap-2 max-sm:w-full max-sm:pl-7 sm:w-full sm:justify-end sm:pl-7">
        <label className="flex min-h-8 items-center touch:min-h-11 gap-2 text-[13px] text-muted">
          <span className="sr-only">Versions that count for {i.name}</span>
          <select
            value={i.track}
            disabled={busy}
            onChange={(e) => onChange({ track: e.target.value as UpdateTrack })}
            className="min-h-8 touch:min-h-11 rounded-full bg-raised px-3 text-[13px] font-medium text-fg outline-none"
          >
            {TRACKS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </label>
        {i.available && !i.updating && (
          <button type="button" disabled={busy || review === "loading"} onClick={() => (review ? setReview(null) : void openReview())} aria-expanded={!!review} className={pill}>
            {review === "loading" ? "Reviewing…" : review ? "Close review" : "Review"}
          </button>
        )}
        {i.skip ? (
          <button type="button" disabled={busy} onClick={() => onChange({ skip: null })} className={pill}>
            Stop skipping {i.skip}
          </button>
        ) : (
          i.available && (
            <button type="button" disabled={busy} onClick={() => onChange({ skip: i.available })} className={pill}>
              Skip {i.available}
            </button>
          )
        )}
        <label className="flex min-h-8 items-center touch:min-h-11 gap-1.5 text-[13px] text-muted">
          <input type="checkbox" checked={i.auto} disabled={busy} onChange={(e) => onChange({ auto: e.target.checked })} className="size-4 accent-accent" />
          Auto
        </label>
        <button
          type="button"
          role="switch"
          aria-checked={i.monitor}
          aria-label={`Watch ${i.name}`}
          disabled={busy}
          onClick={() => onChange({ monitor: !i.monitor })}
          className="flex flex-none items-center rounded-full touch:min-h-11"
        >
          <span aria-hidden="true" className={`relative h-[26px] w-[44px] rounded-full transition-colors ${i.monitor ? "bg-st-up" : "bg-divider"}`}>
            <span
              className={`absolute top-[2px] h-[22px] w-[22px] rounded-full bg-white shadow transition-[left] ${i.monitor ? "left-[20px]" : "left-[2px]"}`}
            />
          </span>
        </button>
      </span>

      {review && review !== "loading" && (
        <div className="flex w-full flex-col gap-2 rounded-[12px] bg-raised p-3 text-[13px] sm:ml-7">
          <ul className="flex flex-col gap-1.5">
            {review.checks.map((c, n) => (
              <li key={n} className="flex gap-2">
                <span aria-hidden="true" className={`w-4 flex-none text-center ${{ ok: "text-st-up", warn: "text-st-slow", block: "text-st-failed" }[c.level]}`}>
                  {{ ok: "●", warn: "▲", block: "■" }[c.level]}
                </span>
                <span className="sr-only">{{ ok: "Passes:", warn: "Warning:", block: "Blocks:" }[c.level]}</span>
                <span className="min-w-0 break-words">{c.text}</span>
              </li>
            ))}
          </ul>
          <div className="flex flex-wrap items-center gap-2 pt-1">
            {review.canUpdate && review.target ? (
              <button type="button" onClick={() => void apply()} className="min-h-8 touch:min-h-11 rounded-full bg-fill px-4 text-[13px] font-semibold text-on-accent hover:bg-fill-hover">
                {review.autoOk ? `Update to ${review.target}` : `Update to ${review.target} anyway`}
              </button>
            ) : (
              <span className="text-st-failed">Can&apos;t update from here until what blocks it is fixed.</span>
            )}
            {review.canUpdate && !review.autoOk && <span className="text-muted">Auto-update skips this one.</span>}
          </div>
        </div>
      )}
    </li>
  );
}
