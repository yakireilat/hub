import { splitImage } from "@hub/adapter-docker";
import type { ImageUpdateView, NewerTags, UpdateCheck, UpdatePrefs, UpdateTrack } from "@hub/core";

export const DEFAULT_PREFS: UpdatePrefs = { monitor: true, track: "all", skip: null, auto: false };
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
    auto: typeof p.auto === "boolean" ? p.auto : DEFAULT_PREFS.auto,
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

/** A tag's first number: 18 in 18.1-alpine, 3 in v3.5.2. */
export const majorOf = (tag: string) => tag.match(/\d+/)?.[0];

/** Images whose data changes format between major versions: a major update of them is a migration, not a bump. */
const DATABASES = /(^|\/)(postgres|pgvector|postgis|timescaledb|mariadb|mysql|mongo|influxdb)$/;

/**
 * What the hub itself can say about updating an image, before asking the nodes' updaters: is there a version its
 * settings allow, is it a major jump, and does every node that runs it have an updater.
 */
export function hubChecks(view: ImageUpdateView, withUpdater: (node: string) => boolean): UpdateCheck[] {
  const to = view.available;
  if (!to) {
    return [{ level: "block", text: view.hidden ? `${view.hidden} is out, but this image's settings leave it out.` : "Nothing newer is out." }];
  }
  const track = { all: "any newer version", major: "same major version", minor: "patches only" }[view.track];
  const checks: UpdateCheck[] = [{ level: "ok", text: `${to} fits its settings (${track}).` }];
  if (majorOf(to) !== majorOf(view.current)) {
    checks.push(
      DATABASES.test(view.repo)
        ? { level: "block", text: `${view.current} → ${to} is a new major version of a database: its data must be migrated (dump and restore). Do it by hand.` }
        : { level: "warn", text: `${view.current} → ${to} is a new major version: read its release notes for breaking changes. Auto-update never takes these.` },
    );
  }
  for (const node of view.nodes) if (!withUpdater(node)) checks.push({ level: "block", text: `${node} has no updater, so the hub can't change it.` });
  return checks;
}
