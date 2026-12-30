import type { Item } from "./item";

/** What became of a request. "removed" = it was available, and has been deleted since. */
export type MediaOutcome = "waiting" | "approved" | "available" | "declined" | "failed" | "removed";

export interface MediaPayload {
  /** False until a Seerr key is set; the screen then says how to add one. */
  connected: boolean;
  /** Made-up requests, on a hub where nothing is connected yet. */
  sample: boolean;
  /** Requests that need a yes or no, newest first. */
  waiting: Item[];
  /** Every other request, newest first; `meta.outcome` is a MediaOutcome. */
  history: Item[];
  /** Requests downloading now. */
  downloading: number;
  /** Free space on the disk the media goes to, in bytes; null when Seerr can't say. */
  freeBytes: number | null;
  /** Seerr itself, for the link. */
  url: string;
  /** Set when Seerr didn't answer. */
  error?: string;
}

/** "350 GB", "1.2 TB". */
export function formatBytes(bytes: number): string {
  const gb = bytes / 1024 ** 3;
  return gb >= 1000 ? `${(gb / 1024).toFixed(1)} TB` : `${Math.round(gb)} GB`;
}
