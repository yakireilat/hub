"use client";

import type { ItemAction } from "@hub/core";
import { useTransition } from "react";
import { useHub } from "@/components/shell/HubProvider";
import { useToast } from "@/components/shell/Toast";

export function ItemActions({ itemId, actions, href }: { itemId: string; actions: ItemAction[]; href: string }) {
  const [pending, start] = useTransition();
  const toast = useToast();
  const { act } = useHub();
  const run = async (actionId: string) => {
    const r = await act(itemId, actionId);
    toast({ ...r, action: r.undo ? { label: "Undo", run: () => void run(r.undo!) } : undefined });
  };

  return (
    <div className="mt-1.5 flex flex-wrap gap-2">
      {actions.map((a) =>
        a.id === "open" ? (
          <a
            key={a.id}
            href={href}
            target="_blank"
            rel="noreferrer"
            className="inline-flex min-h-11 items-center rounded-full bg-raised font-medium px-3.5 text-sm text-accent hover:bg-divider"
          >
            {a.label}
          </a>
        ) : (
          <button
            key={a.id}
            type="button"
            disabled={pending}
            onClick={() => start(() => run(a.id))}
            className={
              a.primary
                ? "min-h-11 rounded-full bg-accent hover:bg-accent-soft px-3.5 text-sm font-semibold text-on-accent disabled:opacity-60"
                : "min-h-11 rounded-full bg-raised font-medium px-3.5 text-sm text-accent hover:bg-divider disabled:opacity-60"
            }
          >
            {a.label}
          </button>
        ),
      )}
    </div>
  );
}
