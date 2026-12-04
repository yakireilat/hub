import { describe, expect, it } from "vitest";
import { createDocker, demuxLogs, toView } from "./index";

const frame = (stream: number, text: string) => {
  const body = new TextEncoder().encode(text);
  const head = new Uint8Array(8);
  head[0] = stream;
  new DataView(head.buffer).setUint32(4, body.length);
  return [...head, ...body];
};

describe("docker", () => {
  it("joins stdout and stderr frames of a multiplexed log stream, and passes TTY logs through", () => {
    expect(demuxLogs(new Uint8Array([...frame(1, "started\n"), ...frame(2, "warn: slow disk\n")]))).toBe("started\nwarn: slow disk\n");
    expect(demuxLogs(new TextEncoder().encode("plain tty line\n"))).toBe("plain tty line\n");
  });

  it("reads status from state and health", () => {
    const v = (State: string, Status: string) => toView("core-01", { Names: ["/x"], Image: "img@sha256:abc", State, Status }).status;
    expect(v("running", "Up 2 days (healthy)")).toBe("up");
    expect(v("running", "Up 2 days")).toBe("up");
    expect(v("running", "Up 5 minutes (unhealthy)")).toBe("failed");
    expect(v("running", "Up 3 seconds (health: starting)")).toBe("slow");
    expect(v("exited", "Exited (1) 3 hours ago")).toBe("failed");
    expect(v("created", "Created")).toBe("idle");
    expect(toView("core-01", { Names: ["/jellyfin"], Image: "jellyfin/jellyfin:latest@sha256:abc", State: "running", Status: "Up" })).toMatchObject({
      name: "jellyfin",
      image: "jellyfin/jellyfin:latest",
    });
  });

  it("refuses names that could reach another proxy path", async () => {
    const d = createDocker("http://proxy:2375", "core-01", async () => new Response(null, { status: 204 }));
    await expect(d.restart("../images/create")).rejects.toThrow("Not a container name");
    await expect(d.restart("jellyfin")).resolves.toBeUndefined();
  });
});

describe("image updates", () => {
  it("orders versions by their numbers, not as text", async () => {
    const { tagNewer } = await import("./index");
    expect(tagNewer("7.0.10.1-ls2", "7.0.9.5-ls30")).toBe(true);
    expect(tagNewer("v6.6.0", "v11.5.0")).toBe(false);
    expect(tagNewer("12.4.1", "12.4")).toBe(true);
    expect(tagNewer("v1.0.1", "v1.0.1")).toBe(false);
    expect(tagNewer("4.0.20.3014-ls329", "4.0.20.3014-ls6")).toBe(false);
    expect(tagNewer("4.0.21.3100-ls1", "4.0.20.3014-ls329")).toBe(true);
  });

  it("lists pinned images with their nodes, skipping unversioned and commit-hash tags", async () => {
    const { pinnedImages, tagPattern, registryOf } = await import("./index");
    expect(new RegExp(tagPattern("5.3.0_v2.1.2-ls487")!).test("5.3.1_v2.1.2-ls490")).toBe(true);
    expect(new RegExp(tagPattern("18.1-alpine")!).test("18.2")).toBe(false);
    expect(tagPattern("latest")).toBeNull();
    expect(
      pinnedImages([
        { image: "postgres:18.1-alpine", node: "niflheim" },
        { image: "postgres:18.1-alpine", node: "core-01" },
        { image: "ghcr.io/yakireilat/hub-web:6788aa786783563ed8a4699c1d52255d4f85623c", node: "core-01" },
        { image: "finance:latest", node: "core-01" },
      ]),
    ).toEqual(new Map([["postgres:18.1-alpine", ["niflheim", "core-01"]]]));
    expect(registryOf("nginx")).toEqual({ host: "registry-1.docker.io", path: "library/nginx" });
    expect(registryOf("lscr.io/linuxserver/radarr")).toEqual({ host: "lscr.io", path: "linuxserver/radarr" });
  });

  it("finds the newest tag of the same shape across pages, after the registry's token challenge", async () => {
    const { newerTags } = await import("./index");
    const calls: string[] = [];
    const fake = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push(url);
      if (url.startsWith("https://auth.example/token")) return Response.json({ token: "t1" });
      const auth = new Headers(init?.headers).get("authorization");
      if (auth !== "Bearer t1") {
        return new Response("", { status: 401, headers: { "www-authenticate": 'Bearer realm="https://auth.example/token",service="reg"' } });
      }
      if (!url.includes("last=")) {
        return Response.json({ tags: ["7.0.3.10918-ls328", "7.0.3.10918-ls330", "7.0.10.1-ls1", "latest"] }, { headers: { link: '</v2/linuxserver/radarr/tags/list?last=x&n=1000>; rel="next"' } });
      }
      return Response.json({ tags: ["7.0.9.9-ls400", "8.0.0-beta", "8.1.0.2-ls3"] });
    }) as typeof fetch;
    expect(await newerTags("lscr.io/linuxserver/radarr:7.0.3.10918-ls328", fake)).toEqual({ any: "8.1.0.2-ls3", major: "7.0.10.1-ls1", minor: "7.0.10.1-ls1" });
    expect(calls.filter((c) => c.includes("/token")).length).toBe(1);
    expect(await newerTags("postgres:18.1-alpine", (async () => Response.json({ tags: ["18.1-alpine"] })) as typeof fetch)).toEqual({ any: null, major: null, minor: null });
    expect(calls.at(-1)).toBe("https://lscr.io/v2/linuxserver/radarr/tags/list?last=x&n=1000");
  });
});
