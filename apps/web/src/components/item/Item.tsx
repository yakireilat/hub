"use client";

import { statusShape, statusWord, type Item as ItemModel, type Status } from "@hub/core";
import type { ReactNode } from "react";
import { hhmm, timeOrDay } from "@/lib/format";
import { ItemActions } from "./ItemActions";
import { Poster } from "./Poster";

export const statusText: Record<Status, string> = {
  up: "text-st-up",
  slow: "text-st-slow",
  failed: "text-st-failed",
  info: "text-st-info",
  idle: "text-st-idle",
};

/**
 * Every visible record renders through this: shape + word status, title, one context line, time, ≤2 actions.
 * A media request shows its poster in the shape's place, large while it waits for a decision.
 */
export function Item({
  item,
  variant = "card",
  aside,
  timeLabel,
}: {
  item: ItemModel;
  variant?: "card" | "row";
  /** Extra content on the right of a row, such as an uptime strip or edit buttons. */
  aside?: ReactNode;
  /** Replaces the clock time, e.g. "up 3 d" on Services; the machine-readable time stays. */
  timeLabel?: string;
}) {
  const pictured = item.kind === "request";
  const beside = pictured && variant === "row"; // Buttons sit beside the text where there is room.
  const word = item.statusLabel ?? statusWord[item.status];
  const shell =
    variant === "card"
      ? "flex gap-3 rounded-[18px] bg-surface p-3.5"
      : "flex min-h-11 flex-wrap items-center gap-3 py-1.5";

  return (
    <article className={shell} data-testid="item" data-item-id={item.id}>
      {pictured ? (
        <Poster src={item.image} large={item.actions.some((a) => a.primary)} />
      ) : (
        <span
          aria-hidden="true"
          className={`flex size-8 flex-none items-center justify-center rounded-full bg-raised text-xs ${statusText[item.status]}`}
        >
          {statusShape[item.status]}
        </span>
      )}
      <div className={`flex min-w-0 flex-1 flex-col gap-1 ${beside ? "sm:flex-row sm:items-center sm:gap-4" : ""}`}>
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <div className="flex justify-between gap-2">
            <h3 className="min-w-0 font-medium [overflow-wrap:anywhere]">{item.title}</h3>
            <time dateTime={item.time} className="flex-none text-[13px] tabular-nums text-muted">
              {timeLabel ?? (pictured ? timeOrDay(item.time) : hhmm(item.time))}
            </time>
          </div>
          <p className="text-[13px] text-muted">
            <span className={statusText[item.status]}>
              {pictured && <span aria-hidden="true">{statusShape[item.status]} </span>}
              {word}
            </span>{" "}
            · {item.context}
          </p>
          {item.progress !== undefined && (
            <div role="progressbar" aria-label={`${item.title}, downloaded`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={item.progress} className="mt-1 h-1 rounded-full bg-raised">
              <div className="h-1 rounded-full bg-accent" style={{ width: `${item.progress}%` }} />
            </div>
          )}
        </div>
        {item.actions.length > 0 && <ItemActions itemId={item.id} actions={item.actions} href={item.href} className={beside ? "sm:mt-0 sm:flex-none" : ""} />}
      </div>
      {aside && <div className="flex flex-none items-center gap-2 max-sm:w-full max-sm:pl-11">{aside}</div>}
    </article>
  );
}
