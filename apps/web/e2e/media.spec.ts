import { expect, test } from "@playwright/test";

const fits = () => document.documentElement.scrollWidth <= window.innerWidth;

test("Media: requests waiting, past requests with their outcome, and a filter", async ({ page, isMobile }) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: isMobile ? "Tabs" : "Main" }).getByRole("link", { name: "Media" }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Media" })).toBeVisible();
  await expect(page.getByText(/1 downloading · 350 GB free/)).toBeVisible();

  const past = page.getByRole("region", { name: "Past requests" });
  await expect(past.getByRole("progressbar", { name: /The General/ })).toHaveAttribute("aria-valuenow", "62");
  await expect(past.getByRole("article").filter({ hasText: "Nosferatu" }).getByRole("button", { name: "Retry" })).toBeVisible();
  expect(await page.evaluate(fits)).toBe(true);

  await past.getByRole("button", { name: "Available" }).click();
  await expect(past.getByRole("heading", { level: 3 })).toHaveText(["Safety Last! (1923)", "Sherlock Jr. (1924)"]);
  if (isMobile) expect((await past.getByRole("button", { name: "Declined" }).boundingBox())!.height).toBeGreaterThanOrEqual(44);
});

test("Media: a decision can be undone, on the Media screen and in the Inbox", async ({ page, isMobile }) => {
  // One request per device, so the two runs don't meet.
  const title = isMobile ? "Les Vampires" : "Metropolis";
  await page.goto("/media");
  const waiting = page.getByRole("region", { name: "Waiting for you" });
  const past = page.getByRole("region", { name: "Past requests" });
  const request = waiting.getByRole("article").filter({ hasText: title });

  await request.getByRole("button", { name: "Decline" }).click();
  await expect(page.getByTestId("toast")).toContainText(`Declined ${title}`);
  await expect(request).toHaveCount(0);
  await expect(past.getByRole("article").filter({ hasText: title })).toContainText("Declined");
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(request).toBeVisible();

  await page.goto("/inbox");
  const row = page.getByRole("button", { name: new RegExp(`^${title}`) });
  const detail = page.getByRole("complementary", { name: "Item detail" });
  await row.click();
  await expect(detail).toContainText("needs your yes before it downloads");
  expect(await page.evaluate(fits)).toBe(true);
  await detail.getByRole("button", { name: "Approve" }).click();
  await expect(row).toHaveCount(0);
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(row).toBeVisible();
});

test("Media: approving from the palette offers Undo too", async ({ page, isMobile }) => {
  test.skip(isMobile, "phones have no keyboard shortcut");
  await page.goto("/media");
  await expect(page.getByRole("heading", { level: 1, name: "Media" })).toBeVisible();
  await page.keyboard.press("Control+k");
  await page.keyboard.type("approve metropolis");
  await page.keyboard.press("Enter");
  await page.getByTestId("toast").getByRole("button", { name: "Undo" }).click();
  await expect(page.getByRole("region", { name: "Waiting for you" }).getByRole("article").filter({ hasText: "Metropolis" })).toBeVisible();
});

test("Media requests stay off Today, which the TV reads without signing in", async ({ request }) => {
  expect(await (await request.get("/api/v1/inbox")).text()).toContain("Metropolis");
  const today = await (await request.get("/api/v1/today")).text();
  expect(today).not.toMatch(/Metropolis|Les Vampires|seerr/);
});

test("Posters: only TMDB file names are fetched", async ({ request }) => {
  expect((await request.get("/api/v1/media/posters/..%2F..%2Fsecret.txt")).status()).toBe(404);
  expect((await request.get("/api/v1/media/posters/a.svg")).status()).toBe(404);
});
