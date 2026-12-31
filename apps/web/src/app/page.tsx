"use client";

import { statusShape, statusWord } from "@hub/core";
import Link from "next/link";
import { Suspense, useEffect, useState } from "react";
import { Item, statusText } from "@/components/item/Item";
import { useHub } from "@/components/shell/HubProvider";
import { Agenda } from "@/components/today/Agenda";
import { Capture } from "@/components/today/Capture";
import { hhmm, longDay } from "@/lib/format";

function useNow() {
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const t = window.setInterval(() => setNow(new Date()), 30_000);
    return () => window.clearInterval(t);
  }, []);
  return now;
}

export default function TodayPage() {
  const { today, error } = useHub();
  const now = useNow();

  if (error && !today) {
    return (
      <p role="alert" className="rounded-[18px] bg-surface p-4">
        <span className="text-st-failed">■ Can&apos;t reach the hub.</span> <span className="text-muted">{error}</span>
      </p>
    );
  }
  if (!today || !now) {
    return (
      <div aria-busy="true" aria-label="Loading Today" className="flex flex-col gap-6">
        <div className="h-9 w-72 animate-pulse rounded-lg bg-surface" />
        <div className="grid gap-5 lg:grid-cols-2">
          <div className="h-64 animate-pulse rounded-[18px] bg-surface" />
          <div className="h-64 animate-pulse rounded-[18px] bg-surface" />
        </div>
      </div>
    );
  }
  const fyiRuns = today.runs.ok;
  // Failed first, then slow, then the rest by name; Today shows ten and links to the full list.
  const serviceRank = { failed: 0, slow: 1, idle: 2, info: 2, up: 3 } as const;
  const sortedServices = [...today.services].sort(
    (a, b) => serviceRank[a.status] - serviceRank[b.status] || a.title.localeCompare(b.title),
  );
  const topServices = sortedServices.slice(0, 10);
  const moreServices = sortedServices.length - topServices.length;

  const servicesUp = today.services.filter((s) => s.status === "up").length;
  const upcoming = today.agenda.filter((e) => new Date(e.time) >= now).length;

  return (
    <div className="flex flex-col gap-7">
      <header className="flex flex-col gap-0.5">
        <span className="text-[13px] font-medium text-muted">
          {longDay(now)} · {hhmm(now)}
        </span>
        <h1 className="text-[34px] font-bold leading-tight tracking-tight">{today.verdict}</h1>
      </header>

      {/* Phones: one card with four slim columns. From tablets up: a card each. */}
      <div className="grid grid-cols-4 divide-x divide-divider rounded-[18px] bg-surface py-2 md:grid-cols-2 md:gap-3 md:divide-x-0 md:rounded-none md:bg-transparent md:py-0 lg:grid-cols-4">
        <Tile href="/inbox" short="Need you" label="Needs you" value={today.needs.length} tone={today.needs.length ? "text-st-failed" : "text-st-up"} />
        <Tile href="/services" short="Services" label="Services up" value={`${servicesUp}/${today.services.length}`} tone={servicesUp < today.services.length ? "text-st-slow" : "text-st-up"} />
        <Tile href="/automations" short="Runs" label={`Runs today · ${today.runs.failed} failed`} value={today.runs.total} tone={today.runs.failed ? "text-st-failed" : "text-fg"} />
        <Tile href="/calendar" short="Events" label="Events left today" value={upcoming} tone="text-accent" />
      </div>

      <div className="grid items-start gap-7 lg:grid-cols-2">
        <section aria-labelledby="needs" className="flex flex-col gap-2">
          <h2 id="needs" className="px-1 text-[20px] font-semibold tracking-tight">
            Needs attention
          </h2>
          {today.needs.length === 0 ? (
            <p className="rounded-[18px] bg-surface p-4 text-muted">
              <span className="text-st-up">● All clear.</span> Nothing is waiting on you.
            </p>
          ) : (
            today.needs.map((item) => <Item key={item.id} item={item} />)
          )}
          <p className="px-1 text-[13px] text-muted">
            {fyiRuns} runs succeeded · {servicesUp} services up
          </p>
          <div className="mt-3">
            <Suspense>
              <Capture />
            </Suspense>
          </div>
        </section>

        <section aria-labelledby="agenda" className="flex flex-col gap-2">
          <h2 id="agenda" className="px-1 text-[20px] font-semibold tracking-tight">
            Up next
          </h2>
          <Agenda events={today.agenda} now={now} />
        </section>
      </div>

      <section aria-labelledby="services" className="flex flex-col gap-2">
        <div className="flex items-baseline justify-between px-1">
          <h2 id="services" className="text-[20px] font-semibold tracking-tight">
            Services
          </h2>
          <Link href="/services" className="inline-flex items-center text-[15px] text-accent hover:text-accent-soft touch:min-h-11">
            {moreServices > 0 ? `Open Services · ${moreServices} more` : "Open Services"}
          </Link>
        </div>
        <ul className="grid overflow-hidden rounded-[18px] bg-surface sm:grid-cols-2">
          {topServices.map((s) => (
            <li key={s.id} className="flex min-h-11 items-center justify-between gap-3 border-b border-divider px-4">
              <span className="truncate">{s.title}</span>
              <span className={`flex-none text-[13px] ${statusText[s.status]}`}>
                {statusShape[s.status]} {statusWord[s.status].toLowerCase()}
                {s.status === "slow" ? ` · ${(Number(s.meta?.ms) / 1000).toFixed(1)} s` : ""}
              </span>
            </li>
          ))}
        </ul>
      </section>

      {/* Hidden until a vault adapter brings real notes. */}
      {today.notes.length > 0 && (
        <section aria-labelledby="notes" className="flex flex-col gap-2">
          <h2 id="notes" className="px-1 text-[20px] font-semibold tracking-tight">
            Recent notes
          </h2>
          <div className="rounded-[18px] bg-surface px-4 py-1">
            {today.notes.slice(0, 3).map((n) => (
              <a key={n.id} href={n.href} className="flex min-h-11 flex-col justify-center text-fg">
                <span className="font-medium">{n.title}</span>
                <span className="text-xs text-muted">{n.context}</span>
              </a>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

/** `short` is what a phone has room for; screen readers get the full label there too. */
function Tile({ href, label, short, value, tone }: { href: string; label: string; short: string; value: number | string; tone: string }) {
  return (
    <Link
      href={href}
      className="flex min-h-12 flex-col-reverse items-center justify-center gap-0.5 whitespace-nowrap md:items-stretch md:justify-start md:whitespace-normal md:rounded-[18px] md:bg-surface md:p-4 md:hover:bg-raised/60"
    >
      <span aria-hidden="true" className="text-[13px] text-muted md:hidden">
        {short}
      </span>
      <span className="text-[13px] text-muted max-md:sr-only">{label}</span>
      <span className={`text-[20px] font-semibold tabular-nums leading-none md:text-[28px] ${tone}`}>{value}</span>
    </Link>
  );
}
