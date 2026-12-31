"use client";

import type { ItemAction } from "@hub/core";
import { useTransition } from "react";
import { useAct } from "./useAct";

export function ItemActions({ itemId, actions, href, className = "" }: { itemId: string; actions: ItemAction[]; href: string; className?: string }) {
  const [pending, start] = useTransition();
  const run = useAct();

  return (
    <div className={`mt-1.5 flex flex-wrap gap-2 ${className}`}>
      {actions.map((a) =>
        a.id === "open" ? (
          <a
            key={a.id}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-full bg-raised font-medium px-3.5 text-sm text-accent-soft hover:bg-divider"
          >
            {a.label}
          </a>
        ) : (
          <button
            key={a.id}
            type="button"
            disabled={pending}
            onClick={() => start(() => run(itemId, a.id))}
            className={
              a.primary
                ? "min-h-11 rounded-full bg-fill hover:bg-fill-hover px-3.5 text-sm font-semibold text-on-accent disabled:opacity-60"
                : "min-h-11 rounded-full bg-raised font-medium px-3.5 text-sm text-accent-soft hover:bg-divider disabled:opacity-60"
            }
          >
            {a.label}
          </button>
        ),
      )}
    </div>
  );
}
