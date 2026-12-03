import type { ContainerView } from "@hub/core";

/** Container names as Docker allows them; anything else never reaches the proxy. */
export const CONTAINER_NAME = /^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,127}$/;

interface RawContainer {
  Names: string[];
  Image: string;
  State: string;
  Status: string;
}

export function toView(node: string, c: RawContainer): ContainerView {
  const health = /\((healthy|unhealthy|health: starting)\)/.exec(c.Status)?.[1];
  const status: ContainerView["status"] =
    c.State === "running"
      ? health === "unhealthy"
        ? "failed"
        : health === "health: starting"
          ? "slow"
          : "up"
      : c.State === "restarting"
        ? "slow"
        : c.State === "exited" || c.State === "dead"
          ? "failed"
          : "idle";
  return { node, name: (c.Names[0] ?? "").replace(/^\//, ""), image: c.Image.replace(/@sha256:.*$/, ""), status, detail: c.Status };
}

/**
 * Docker's log stream without a TTY is multiplexed: each frame is an 8-byte header (stream, 0, 0, 0, size as
 * a big-endian uint32) and then the payload. With a TTY it is plain text. Returns the text either way.
 */
export function demuxLogs(buf: Uint8Array): string {
  const multiplexed = buf.length >= 8 && buf[0]! <= 2 && buf[1] === 0 && buf[2] === 0 && buf[3] === 0;
  if (!multiplexed) return new TextDecoder().decode(buf);
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const parts: Uint8Array[] = [];
  for (let i = 0; i + 8 <= buf.length; ) {
    const size = view.getUint32(i + 4);
    parts.push(buf.subarray(i + 8, i + 8 + size));
    i += 8 + size;
  }
  return parts.map((p) => new TextDecoder().decode(p)).join("");
}

/** One node's Docker, through a socket proxy that allows listing, logs and restarts only. */
export function createDocker(base: string, node: string, fetchFn: typeof fetch = fetch) {
  const url = (p: string) => `${base.replace(/\/$/, "")}${p}`;
  const named = (name: string) => {
    if (!CONTAINER_NAME.test(name)) throw new Error(`Not a container name: ${name}`);
    return encodeURIComponent(name);
  };
  return {
    async list(): Promise<ContainerView[]> {
      const r = await fetchFn(url("/containers/json?all=1"), { signal: AbortSignal.timeout(5_000) });
      if (!r.ok) throw new Error(`Docker on ${node} answered HTTP ${r.status}`);
      return ((await r.json()) as RawContainer[]).map((c) => toView(node, c)).sort((a, b) => a.name.localeCompare(b.name));
    },
    /** The last `tail` lines, each with Docker's timestamp. */
    async logs(name: string, tail = 300): Promise<string> {
      const r = await fetchFn(url(`/containers/${named(name)}/logs?stdout=1&stderr=1&timestamps=1&tail=${tail}`), {
        signal: AbortSignal.timeout(8_000),
      });
      if (!r.ok) throw new Error(`Docker on ${node} answered HTTP ${r.status}`);
      return demuxLogs(new Uint8Array(await r.arrayBuffer()));
    },
    async restart(name: string): Promise<void> {
      const r = await fetchFn(url(`/containers/${named(name)}/restart?t=10`), { method: "POST", signal: AbortSignal.timeout(40_000) });
      if (r.status !== 204) throw new Error(`Docker on ${node} answered HTTP ${r.status}`);
    },
  };
}

/** "lscr.io/linuxserver/radarr:7.0.3" → repo and tag; no tag means latest. */
export function splitImage(image: string): { repo: string; tag: string } {
  const at = image.lastIndexOf(":");
  return at > image.lastIndexOf("/") ? { repo: image.slice(0, at), tag: image.slice(at + 1) } : { repo: image, tag: "latest" };
}

/**
 * New tags shaped like this one: every run of digits may change, the rest stays. "v1.6.2-ls373" →
 * ^v\d+\.\d+\.\d+-ls\d+$. null for a tag with no version in it (latest, stable…).
 */
export function tagPattern(tag: string): string | null {
  if (!/\d/.test(tag)) return null;
  return `^${tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\d+/g, "\\d+")}$`;
}

/** Is tag a a newer version than b? Compares their runs of digits as numbers: "7.0.10-ls2" > "7.0.9-ls30". */
export function tagNewer(a: string, b: string): boolean {
  const x = (a.match(/\d+/g) ?? []).map(Number);
  const y = (b.match(/\d+/g) ?? []).map(Number);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) > (y[i] ?? -1);
  }
  return false;
}

export interface DiunImage {
  name: string;
  watch_repo?: boolean;
  max_tags?: number;
  include_tags?: string[];
}

/**
 * diun's file-provider list for every pinned image the nodes run, once per image: each watches its repo for
 * tags of the same shape (all of them compared: several don't sort as semver). Unversioned tags (latest:
 * here, images built on the node) and commit-hash tags (hub-web) are left out.
 */
export function diunWatchList(containers: Pick<ContainerView, "image">[]): DiunImage[] {
  const seen = new Map<string, DiunImage>();
  for (const { image } of containers) {
    const { tag } = splitImage(image);
    const p = tagPattern(tag);
    if (!p || seen.has(image) || /^[0-9a-f]{7,64}$/.test(tag) || image.startsWith("sha256:")) continue;
    seen.set(image, { name: image, watch_repo: true, max_tags: 0, include_tags: [p] });
  }
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
}
