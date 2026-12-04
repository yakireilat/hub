import { describe, expect, it } from "vitest";
import { updatesEmail } from "./updates-email";

describe("updates email", () => {
  it("groups rows by node, escapes names, and says when nothing is behind", () => {
    const e = updatesEmail(
      [
        { name: "radarr", image: "lscr.io/linuxserver/radarr:7.0.3", nodes: ["niflheim"], current: "7.0.3", newest: "7.0.4" },
        { name: "<n8n>", image: "n8nio/n8n:2.46.4", nodes: ["core-01"], current: "2.46.4", newest: "2.47.0" },
      ],
      32,
      "https://hub.mesh.net/containers",
    );
    expect(e.title).toBe("Updates: 2 images can be updated");
    expect(e.text).toContain("niflheim\n  radarr  7.0.3 → 7.0.4");
    expect(e.html).toContain("&#60;n8n&#62;");
    expect(e.html.indexOf("core-01")).toBeLessThan(e.html.indexOf("niflheim"));
    expect(updatesEmail([], 32, "https://hub.mesh.net/containers").text).toContain("All 32 watched images");
    expect(updatesEmail([], 32, "https://hub.mesh.net/containers", undefined, ["quay.io/x:1.0"]).html).toContain("Couldn't check: quay.io/x:1.0");
  });
});
