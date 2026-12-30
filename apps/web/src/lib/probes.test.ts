import net from "node:net";
import { afterAll, describe, expect, it, vi } from "vitest";
import { probe } from "./probes";

const server = net.createServer((s) => s.end());
const port = await new Promise<number>((r) => server.listen(0, "127.0.0.1", () => r((server.address() as net.AddressInfo).port)));
afterAll(() => server.close());

describe("probes", () => {
  it("tcp: connects to an open port and names a refused one", async () => {
    await expect(probe(new URL(`tcp://127.0.0.1:${port}`), 2000)).resolves.toBeUndefined();
    const closed = await new Promise<number>((r) => {
      const s = net.createServer().listen(0, "127.0.0.1", () => {
        const p = (s.address() as net.AddressInfo).port;
        s.close(() => r(p));
      });
    });
    await expect(probe(new URL(`tcp://127.0.0.1:${closed}`), 2000)).rejects.toThrow(`Port ${closed} refused`);
  });
  it("tcp: gives a slow connection time, not Node's 250 ms per address", async () => {
    const connect = vi.spyOn(net, "connect");
    await probe(new URL(`tcp://127.0.0.1:${port}`), 5000);
    expect(connect.mock.calls[0]![0]).toMatchObject({ autoSelectFamilyAttemptTimeout: 2500 });
    connect.mockRestore();
  });
  it("rejects what it can't check", async () => {
    await expect(probe(new URL("tcp://redis"), 1000)).rejects.toThrow("needs a port");
    await expect(probe(new URL("ftp://x"), 1000)).rejects.toThrow("Can't check ftp://");
  });
});
