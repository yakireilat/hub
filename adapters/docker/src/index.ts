import type { ContainerView, NewerTags } from "@hub/core";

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

/**
 * Is tag a a newer version than b? Compares their runs of digits as numbers: "7.0.10-ls2" > "7.0.9-ls30". A
 * linuxserver build number (-ls123) is left out: it restarts at times, and a rebuild of the same version isn't an update.
 */
export function tagNewer(a: string, b: string): boolean {
  const nums = (t: string) => (t.replace(/-ls\d+$/, "").match(/\d+/g) ?? []).map(Number);
  const x = nums(a);
  const y = nums(b);
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    if ((x[i] ?? -1) !== (y[i] ?? -1)) return (x[i] ?? -1) > (y[i] ?? -1);
  }
  return false;
}

/**
 * Every pinned image the nodes run, once each, with the nodes that run it. Unversioned tags (latest: here,
 * images built on the node) and commit-hash tags (hub-web) are left out: there is no newer version to look for.
 */
export function pinnedImages(containers: Pick<ContainerView, "image" | "node">[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const { image, node } of containers) {
    const { tag } = splitImage(image);
    if (!tagPattern(tag) || /^[0-9a-f]{7,64}$/.test(tag) || image.startsWith("sha256:")) continue;
    out.set(image, [...new Set([...(out.get(image) ?? []), node])]);
  }
  return out;
}

/** "nginx:1.31" → registry-1.docker.io and library/nginx; "lscr.io/linuxserver/radarr" → lscr.io and linuxserver/radarr. */
export function registryOf(repo: string): { host: string; path: string } {
  const [first, ...rest] = repo.split("/");
  if (rest.length && (first!.includes(".") || first!.includes(":") || first === "localhost")) return { host: first!, path: rest.join("/") };
  return { host: "registry-1.docker.io", path: rest.length ? repo : `library/${repo}` };
}

/**
 * The newest tags shaped like the running one in the image's registry: overall, within its major version and within
 * its minor (null where nothing is newer). One tag-list request per page (the Registry v2 API, anonymous token on
 * demand), no request per tag.
 */
export async function newerTags(image: string, fetchFn: typeof fetch = fetch): Promise<NewerTags> {
  const none: NewerTags = { any: null, major: null, minor: null };
  const { repo, tag } = splitImage(image);
  const pattern = tagPattern(tag);
  if (!pattern) return none;
  const lead = (t: string, n: number) => (t.match(/\d+/g) ?? []).slice(0, n).join(".");
  const { host, path } = registryOf(repo);
  let token = "";
  const get = async (url: string): Promise<Response> => {
    const r = await fetchFn(url, { headers: token ? { authorization: `Bearer ${token}` } : {}, signal: AbortSignal.timeout(20_000) });
    const challenge = r.headers.get("www-authenticate");
    if (r.status !== 401 || token || !challenge) return r;
    // Bearer realm="https://auth.docker.io/token",service="registry.docker.io",scope="repository:library/nginx:pull"
    const p = Object.fromEntries([...challenge.matchAll(/(\w+)="([^"]*)"/g)].map((m) => [m[1]!, m[2]!]));
    if (!p.realm) return r;
    const q = new URLSearchParams({ ...(p.service ? { service: p.service } : {}), scope: p.scope ?? `repository:${path}:pull` });
    const t = await fetchFn(`${p.realm}?${q}`, { signal: AbortSignal.timeout(20_000) });
    if (!t.ok) throw new Error(`${host} gave no token (HTTP ${t.status})`);
    const body = (await t.json()) as { token?: string; access_token?: string };
    token = body.token ?? body.access_token ?? "";
    return get(url);
  };

  const re = new RegExp(pattern);
  const best = { ...none };
  const keep = (k: keyof NewerTags, t: string) => {
    if (tagNewer(t, best[k] ?? tag)) best[k] = t;
  };
  let url: string | null = `https://${host}/v2/${path}/tags/list?n=1000`;
  for (let page = 0; url && page < 50; page++) {
    const r = await get(url);
    if (!r.ok) throw new Error(`${host} answered HTTP ${r.status} for ${path}`);
    const { tags } = (await r.json()) as { tags?: string[] | null };
    for (const t of tags ?? []) {
      if (!re.test(t)) continue;
      keep("any", t);
      if (lead(t, 1) === lead(tag, 1)) keep("major", t);
      if (lead(t, 2) === lead(tag, 2)) keep("minor", t);
    }
    const next = /<([^>]+)>;\s*rel="next"/.exec(r.headers.get("link") ?? "")?.[1];
    url = next ? new URL(next, `https://${host}`).toString() : null;
  }
  return best;
}
