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
