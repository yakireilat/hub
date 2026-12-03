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

describe("diun watch list", () => {
  it("orders versions by their numbers, not as text", async () => {
    const { tagNewer } = await import("./index");
    expect(tagNewer("7.0.10.1-ls2", "7.0.9.5-ls30")).toBe(true);
    expect(tagNewer("v6.6.0", "v11.5.0")).toBe(false);
    expect(tagNewer("12.4.1", "12.4")).toBe(true);
    expect(tagNewer("v1.0.1", "v1.0.1")).toBe(false);
  });

  it("watches newer tags of the same shape, and skips unversioned and commit-hash tags", async () => {
    const { diunWatchList, tagPattern } = await import("./index");
    expect(tagPattern("v1.6.2-ls373")).toBe(String.raw`^v\d+\.\d+\.\d+-ls\d+$`);
    expect(new RegExp(tagPattern("5.3.0_v2.1.2-ls487")!).test("5.3.1_v2.1.2-ls490")).toBe(true);
    expect(new RegExp(tagPattern("18.1-alpine")!).test("18.2")).toBe(false);
    expect(tagPattern("latest")).toBeNull();
    expect(
      diunWatchList([
        { image: "postgres:18.1-alpine" },
        { image: "postgres:18.1-alpine" },
        { image: "ghcr.io/yakireilat/hub-web:6788aa786783563ed8a4699c1d52255d4f85623c" },
        { image: "localhost:5000/tool" },
      ]),
    ).toEqual([
      { name: "postgres:18.1-alpine", watch_repo: true, max_tags: 0, include_tags: [String.raw`^\d+\.\d+-alpine$`] },
    ]);
  });
});
