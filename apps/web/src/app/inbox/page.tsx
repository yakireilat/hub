"use client";

import { isCaptured, tomorrowMorning, type InboxEntry, type InboxPayload, type Route } from "@hub/core";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState, useTransition } from "react";
import { Item } from "@/components/item/Item";
import { useHub } from "@/components/shell/HubProvider";
import { useToast } from "@/components/shell/Toast";
import { hhmm, longDay } from "@/lib/format";

type Tab = Route | "notes";
const TABS: { tab: Tab; label: string }[] = [
  { tab: "needs_action", label: "Needs action" },
  { tab: "fyi", label: "FYI" },
  { tab: "notes", label: "Notes" },
  { tab: "snoozed", label: "Snoozed" },
];
/** Captured notes have their own tab instead of FYI. */
const tabOf = ({ item }: InboxEntry): Tab => (item.route === "fyi" && isCaptured(item) ? "notes" : item.route);

const SOURCE_NAME: Record<string, string> = { n8n: "n8n", checks: "Services", calendar: "Calendar", vault: "Notes", notes: "Notes", backup: "Backups", jobs: "Jobs", containers: "Containers", seerr: "Seerr" };
const sourceName = (s: string) => SOURCE_NAME[s] ?? s;

const DEFAULT_ROUTE: Record<Route, string> = {
  needs_action: "Needs action",
  fyi: "FYI",
  snoozed: "Snoozed",
};

function when(ms: number) {
  const d = new Date(ms);
  const sameDay = new Date().toDateString() === d.toDateString();
  return sameDay ? `today ${hhmm(d)}` : `${longDay(d)} ${hhmm(d)}`;
}

function Detail({ entry, onChanged }: { entry: InboxEntry; onChanged: () => void }) {
  const { client, refresh } = useHub();
  const toast = useToast();
  const [pending, start] = useTransition();
  const { item } = entry;

  const run = (fn: () => Promise<{ ok: boolean; message: string }>) =>
    start(async () => {
      toast(await fn());
      onChanged();
      void refresh();
    });

  return (
    <aside aria-label="Item detail" className="flex flex-col gap-4">
      <Item item={item} />
      <div className="flex flex-wrap gap-2">
        {entry.snoozedUntil ? (
          <button
            type="button"
            disabled={pending}
            onClick={() => run(() => client.unsnooze(item.id))}
            className="min-h-11 rounded-full bg-raised font-medium px-3.5 text-sm text-accent-soft hover:bg-divider disabled:opacity-60"
          >
            Unsnooze
          </button>
        ) : (
          <>
            {(entry.acknowledgedAt || item.route === "needs_action") && (
              <button
                type="button"
                disabled={pending}
                onClick={() => run(() => client.act(item.id, entry.acknowledgedAt ? "unacknowledge" : "acknowledge"))}
                className="min-h-11 rounded-full bg-raised font-medium px-3.5 text-sm text-accent-soft hover:bg-divider disabled:opacity-60"
              >
                {entry.acknowledgedAt ? "Back to Needs action" : "Acknowledge"}
              </button>
            )}
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => client.snooze(item.id, Date.now() + 3_600_000))}
              className="min-h-11 rounded-full bg-raised font-medium px-3.5 text-sm text-accent-soft hover:bg-divider disabled:opacity-60"
            >
              Snooze 1 h
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => run(() => client.snooze(item.id, tomorrowMorning(new Date())))}
              className="min-h-11 rounded-full bg-raised font-medium px-3.5 text-sm text-accent-soft hover:bg-divider disabled:opacity-60"
            >
              Until tomorrow 09:00
            </button>
          </>
        )}
        {/* Items that live in the hub itself link nowhere else. */}
        {!item.href.startsWith("/") && (
          <a
            href={item.href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-full bg-raised font-medium px-3.5 text-sm text-accent-soft hover:bg-divider"
          >
            {isCaptured(item) ? "Open link" : `Open in ${sourceName(item.source)}`}
          </a>
        )}
      </div>
      <section aria-labelledby="why" className="flex flex-col gap-1.5 rounded-[18px] bg-surface p-4">
        <h3 id="why" className="label-caps">
          Why it&apos;s here
        </h3>
        {entry.snoozedUntil && <p className="text-sm">◌ Snoozed until {when(entry.snoozedUntil)}.</p>}
        {entry.acknowledgedAt && (
          <p className="text-sm">
            ✓ Acknowledged {when(entry.acknowledgedAt)}, so it moved to FYI.
            {item.kind !== "invite" && item.meta?.outcome !== "waiting" && " If it fails again, it needs you again."}
          </p>
        )}
        {entry.rule ? (
          <p className="font-mono text-[13px] text-fg-soft">{entry.rule}</p>
        ) : isCaptured(item) ? (
          <p className="text-sm text-muted">You captured it {when(Date.parse(item.time))}. It stays until you mark it done.</p>
        ) : item.kind === "request" ? (
          !entry.acknowledgedAt && (
            <p className="text-sm text-muted">
              {item.meta?.outcome === "waiting"
                ? `${item.meta.by} asked for it, and it needs your yes before it downloads.`
                : "Seerr couldn't hand it to Radarr or Sonarr. Retry sends it again."}
            </p>
          )
        ) : (
          !entry.acknowledgedAt && (
            <p className="text-sm text-muted">
              No rule in hub.yaml matched, so it stays where {sourceName(item.source)} puts it
              {entry.snoozedUntil ? "" : `: ${DEFAULT_ROUTE[item.route]}`}.
            </p>
          )
        )}
      </section>
    </aside>
  );
}

function Inbox() {
  const { client, today } = useHub();
  const params = useSearchParams();
  const [data, setData] = useState<InboxPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<Tab>("needs_action");
  const [source, setSource] = useState<string | null>(null);
  const [selected, setSelected] = useState<string | null>(null);

  const reload = useCallback(async () => {
    try {
      setData(await client.inbox());
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }, [client]);
  // Reload on a timer, and whenever Today changes (e.g. after Retry), so both agree.
  useEffect(() => {
    void reload();
    const t = window.setInterval(() => void reload(), 30_000);
    return () => window.clearInterval(t);
  }, [reload, today]);

  // Where the palette's notes lead.
  useEffect(() => {
    if (params.get("tab") === "notes") setTab("notes");
  }, [params]);

  if (error && !data) {
    return (
      <p role="alert" className="rounded-[18px] bg-surface p-4">
        <span className="text-st-failed">■ Can&apos;t reach the hub.</span> <span className="text-muted">{error}</span>
      </p>
    );
  }
  if (!data) return <div aria-busy="true" aria-label="Loading the Inbox" className="h-64 animate-pulse rounded-[18px] bg-surface" />;

  const count = (t: Tab) => data.entries.filter((e) => tabOf(e) === t).length;
  const shown = data.entries.filter((e) => tabOf(e) === tab && (tab === "notes" || !source || e.item.source === source));
  const sources = data.sources.filter((s) => s !== "notes");
  const current = shown.find((e) => e.item.id === selected) ?? shown[0];

  return (
    <div className="flex flex-col gap-5">
      <h1 className="text-[34px] font-bold leading-tight tracking-tight">Inbox</h1>

      <div role="tablist" aria-label="Inbox views" className="flex w-fit flex-wrap gap-0.5 rounded-[10px] bg-raised p-0.5 text-[13px] font-medium">
        {TABS.map((t) => (
          <button
            key={t.tab}
            type="button"
            role="tab"
            aria-selected={tab === t.tab}
            onClick={() => {
              setTab(t.tab);
              setSelected(null);
            }}
            className={`min-h-9 touch:min-h-11 rounded-[8px] px-2.5 sm:px-3.5 ${tab === t.tab ? "bg-surface text-fg shadow-sm" : "text-muted"}`}
          >
            {t.label} <span className="tabular-nums text-muted">{count(t.tab)}</span>
          </button>
        ))}
      </div>

      {sources.length > 1 && tab !== "notes" && (
        <div role="group" aria-label="Sources" className="flex flex-wrap items-center gap-2 text-[13px]">
          <span className="text-muted">Sources</span>
          {[null, ...sources].map((s) => (
            <button
              key={s ?? "all"}
              type="button"
              aria-pressed={source === s}
              onClick={() => setSource(s)}
              className={`min-h-9 touch:min-h-11 min-w-11 rounded-full border px-3 ${source === s ? "border-accent text-accent-soft" : "border-line text-fg-soft"}`}
            >
              {s ? sourceName(s) : "All"}
            </button>
          ))}
        </div>
      )}

      <div className="flex flex-wrap items-start gap-5">
        <section aria-label="Inbox items" className="flex min-w-0 flex-[1_1_420px] flex-col gap-1">
          {shown.length === 0 ? (
            <p className="rounded-[18px] bg-surface p-4 text-muted">
              {tab === "needs_action" ? (
                <>
                  <span className="text-st-up">● All clear.</span> Nothing needs you.
                </>
              ) : tab === "snoozed" ? (
                "Nothing is snoozed."
              ) : tab === "notes" ? (
                "No notes. What you capture on Today waits here until it's done."
              ) : (
                "Nothing here."
              )}
            </p>
          ) : (
            shown.map((e) => (
              <button
                key={e.item.id}
                type="button"
                aria-pressed={current?.item.id === e.item.id}
                aria-label={`${e.item.title}, ${e.item.context}`}
                onClick={() => setSelected(e.item.id)}
                className={`block w-full rounded-[12px] px-3 text-left ${current?.item.id === e.item.id ? "bg-accent/12" : "hover:bg-surface"}`}
              >
                {/* Actions live in the detail pane: no buttons inside this button. */}
                <Item
                  item={{ ...e.item, actions: [], context: e.acknowledgedAt ? `Acknowledged · ${e.item.context}` : e.item.context }}
                  variant="row"
                />
              </button>
            ))
          )}
        </section>
        {current && (
          <div className="min-w-0 flex-[1_1_360px]">
            <Detail entry={current} onChanged={() => void reload()} />
          </div>
        )}
      </div>
    </div>
  );
}

export default function InboxPage() {
  return (
    <Suspense>
      <Inbox />
    </Suspense>
  );
}
