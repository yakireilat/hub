import { expect, test, type Page } from "@playwright/test";

async function open(page: Page, path: string) {
  await page.goto(path);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
}

test("More lists the apps with their address and status, then the other screens", async ({ page, isMobile }) => {
  await open(page, "/more");
  const apps = page.getByRole("region", { name: "Apps" });
  await expect(apps.getByRole("link", { name: "Gitea: Up, gitea.mesh.net" })).toHaveAttribute("href", "https://gitea.mesh.net");
  await expect(apps.getByRole("link", { name: /^Jellyfin: Slow/ })).toContainText("▲");
  // The configured order, not problems first.
  await expect(apps.getByRole("link").first()).toHaveAccessibleName(/^n8n/);

  const mesh = page.getByRole("region", { name: "Mesh" });
  await expect(mesh.getByRole("link")).toHaveText([/Services/, /Containers/, /Updates/, /Automations/, /Settings/]);

  const tabs = page.getByRole("navigation", { name: "Tabs" });
  if (isMobile) await expect(tabs.getByRole("link", { name: "More" })).toHaveAttribute("aria-current", "page");
  await mesh.getByRole("link", { name: "Settings" }).click();
  await expect(page).toHaveURL(/\/settings$/);
  if (isMobile) await expect(tabs.getByRole("link", { name: "More" })).toHaveAttribute("aria-current", "page");
});

test("More leaves out services without a web page", async ({ page }) => {
  await page.route("**/api/v1/today", async (route) => {
    const today = await (await route.fetch()).json();
    today.services.push({ ...today.services[0], id: "checks:redis", title: "Redis", href: "tcp://redis:6379" });
    await route.fulfill({ json: today });
  });
  await open(page, "/more");
  await expect(page.getByRole("link", { name: /^n8n: Up/ })).toBeVisible();
  await expect(page.getByText("Redis")).toHaveCount(0);
});

test.describe("on a phone", () => {
  test.skip(({ isMobile }) => !isMobile, "phone only");

  test("Today's counters are one slim row, with full names for screen readers", async ({ page }) => {
    await page.setViewportSize({ width: 360, height: 740 });
    await open(page, "/");
    const tiles = page.getByRole("main").getByRole("link", { name: /^(Needs you|Services up|Runs today · \d+ failed|Events left today) \d/ });
    await expect(tiles).toHaveCount(4);
    const boxes = await tiles.evaluateAll((all) => all.map((el) => ({ y: el.getBoundingClientRect().y, h: el.clientHeight, clipped: el.scrollWidth > el.clientWidth })));
    expect(new Set(boxes.map((b) => b.y)).size).toBe(1);
    for (const b of boxes) {
      expect(b.h).toBeGreaterThanOrEqual(44);
      expect(b.h).toBeLessThanOrEqual(64);
      expect(b.clipped).toBe(false);
    }
  });

  test("every control is at least 44 px high and no page scrolls sideways", async ({ page }) => {
    await page.route("**/api/v1/containers", (r) =>
      r.fulfill({ json: { containers: [{ node: "core-01", name: "gitea", image: "gitea/gitea:1.24", status: "up", detail: "Up 2 days" }], errors: [] } }),
    );
    const image = { image: "gitea/gitea:1.24", repo: "gitea/gitea", name: "gitea", nodes: ["core-01"], current: "1.24", available: "1.25", hidden: null };
    await page.route("**/api/v1/updates", (r) =>
      r.fulfill({ json: { checkedAt: null, checking: false, errors: [], images: [{ ...image, monitor: true, track: "all", skip: null, auto: false }] } }),
    );
    for (const path of ["/", "/inbox", "/calendar", "/media", "/services", "/containers", "/updates", "/automations", "/settings", "/more"]) {
      await open(page, path);
      const { short, sideways } = await page.evaluate(() => ({
        // A checkbox is tapped through its label.
        short: [...document.querySelectorAll<HTMLElement>("a, button, select, input:not([type=checkbox]), label:has([type=checkbox])")]
          .map((el) => ({ what: el.ariaLabel || el.innerText, h: el.getBoundingClientRect().height }))
          .filter((c) => c.h > 0 && c.h < 43.9),
        sideways: document.documentElement.scrollWidth > innerWidth,
      }));
      expect({ path, short, sideways }).toEqual({ path, short: [], sideways: false });
    }
  });
});
