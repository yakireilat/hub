"use client";

import { statusWord } from "@hub/core";
import Link from "next/link";
import { Item } from "@/components/item/Item";
import { useHub } from "@/components/shell/HubProvider";
import { Icon } from "@/components/shell/icons";
import { MORE_PAGES } from "@/lib/nav";

// Phones: one card with rows. From tablets up: a card each.
const LIST =
  "grid divide-y divide-divider rounded-[18px] bg-surface px-4 py-1 md:grid-cols-2 md:gap-3 md:divide-y-0 md:rounded-none md:bg-transparent md:p-0 lg:grid-cols-3";
const ROW = "-mx-4 block px-4 text-fg hover:bg-raised/50 md:mx-0 md:rounded-[18px] md:bg-surface md:py-2 md:hover:bg-raised/60";

/** What has no tab on a phone: the apps (every service with a web address), then the hub's own other screens. */
export default function MorePage() {
  const { today, error } = useHub();
  // tcp:// and ping:// services (Redis, a LAN host) have no page to open.
  const apps = today?.services.filter((s) => /^https?:/i.test(s.href));

  return (
    <div className="flex flex-col gap-6">
      <section aria-labelledby="apps" className="flex flex-col gap-3">
        <h1 id="apps" className="text-[34px] font-bold leading-tight tracking-tight">
          Apps
        </h1>
        {apps ? (
          <div className={LIST}>
            {apps.map((s) => {
              const address = s.href.replace(/^https?:\/\/|\/$/gi, "");
              return (
                // The <article> inside gives the link no accessible name, so it needs its own label.
                <a key={s.id} href={s.href} aria-label={`${s.title}: ${statusWord[s.status]}, ${address}`} className={ROW}>
                  <Item item={{ ...s, context: address }} variant="row" timeLabel="" />
                </a>
              );
            })}
          </div>
        ) : error ? (
          <p role="alert" className="rounded-[18px] bg-surface p-4">
            <span className="text-st-failed">■ Can&apos;t reach the hub.</span> <span className="text-muted">{error}</span>
          </p>
        ) : (
          <div aria-busy="true" aria-label="Loading apps" className="h-64 animate-pulse rounded-[18px] bg-surface" />
        )}
      </section>

      <section aria-labelledby="mesh" className="flex flex-col gap-2">
        <h2 id="mesh" className="px-1 text-[20px] font-semibold tracking-tight">
          Mesh
        </h2>
        <div className={LIST}>
          {MORE_PAGES.map((n) => (
            <Link key={n.slug} href={n.href} className={ROW}>
              <span className="flex min-h-13 items-center gap-3">
                <Icon name={n.slug} size={20} className="mx-1.5 text-accent" />
                <span className="flex-1 font-medium">{n.label}</span>
                <span aria-hidden="true" className="text-muted">
                  ›
                </span>
              </span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
