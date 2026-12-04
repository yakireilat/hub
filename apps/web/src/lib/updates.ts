import { splitImage } from "@hub/adapter-docker";
import type { ImageUpdateView, NewerTags, UpdatePrefs, UpdateTrack } from "@hub/core";

export const DEFAULT_PREFS: UpdatePrefs = { monitor: true, track: "all", skip: null };
const TRACKS: UpdateTrack[] = ["all", "major", "minor"];

/** One registry read of an image, as stored after a check. */
export interface CheckResult extends NewerTags {
  error?: string;
}

/** Stored preferences, cleaned: anything unreadable falls back to the defaults. */
export function readPrefs(raw: unknown): UpdatePrefs {
  const p = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
  return {
    monitor: typeof p.monitor === "boolean" ? p.monitor : DEFAULT_PREFS.monitor,
    track: TRACKS.includes(p.track as UpdateTrack) ? (p.track as UpdateTrack) : DEFAULT_PREFS.track,
    skip: typeof p.skip === "string" && p.skip ? p.skip : null,
  };
}

/**
 * What the Updates screen shows for one image: the newest version its track allows, unless that is the skipped one.
 * `hidden` is the newest of any kind when the track or the skip keeps it out of `available`.
 */
export function updateView(image: string, nodes: string[], result: CheckResult | undefined, prefs: UpdatePrefs): ImageUpdateView {
  const { repo, tag } = splitImage(image);
  const allowed = result ? result[prefs.track === "all" ? "any" : prefs.track] : null;
  const available = allowed && allowed !== prefs.skip ? allowed : null;
  const any = result?.any ?? null;
  return {
    image,
    repo,
    name: repo.split("/").pop()!,
    nodes,
    current: tag,
    ...prefs,
    available,
    hidden: any && any !== available ? any : null,
    ...(result?.error ? { error: result.error } : {}),
  };
}
