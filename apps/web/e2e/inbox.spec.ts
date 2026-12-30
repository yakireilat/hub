import { expect, test } from "@playwright/test";

test("Inbox: snoozing moves an item out of Needs action (and off Today) until it's unsnoozed", async ({ page, isMobile }) => {
  test.skip(isMobile, "one run is enough; the flow is the same on phones");
  await page.goto("/inbox");
  await expect(page.getByRole("heading", { level: 1, name: "Inbox" })).toBeVisible();

  const needs = page.getByRole("tab", { name: /Needs action/ });
  await expect(needs).toHaveAttribute("aria-selected", "true");
  const invite = page.getByRole("button", { name: /^Dentist check-up/ });
  await invite.click();

  const detail = page.getByRole("complementary", { name: "Item detail" });
  await expect(detail.getByRole("heading", { name: "Dentist check-up" })).toBeVisible();
  await expect(detail).toContainText("No rule in hub.yaml matched");
  await detail.getByRole("button", { name: "Snooze 1 h" }).click();
  await expect(page.getByRole("button", { name: /^Dentist check-up/ })).toHaveCount(0);

  await page.getByRole("tab", { name: /Snoozed/ }).click();
  await page.getByRole("button", { name: /^Dentist check-up/ }).click();
  await expect(detail).toContainText("Snoozed until today");

  // Today agrees: the snoozed invite no longer needs you.
  await page.goto("/");
  await expect(page.locator('[data-item-id="calendar:dentist"]')).toHaveCount(0);

  // Leave things as they were for the other specs.
  await page.goto("/inbox");
  await page.getByRole("tab", { name: /Snoozed/ }).click();
  await page.getByRole("button", { name: /^Dentist check-up/ }).click();
  await detail.getByRole("button", { name: "Unsnooze" }).click();
  await page.getByRole("tab", { name: /Needs action/ }).click();
  await expect(page.getByRole("button", { name: /^Dentist check-up/ })).toBeVisible();
});

test("Inbox: acknowledging moves an item to FYI, off Today, and back", async ({ page }) => {
  await page.goto("/inbox");
  const invite = page.getByRole("button", { name: /^Dentist check-up/ });
  const detail = page.getByRole("complementary", { name: "Item detail" });
  await invite.click();
  await detail.getByRole("button", { name: "Acknowledge" }).click();
  await expect(invite).toHaveCount(0);

  await page.goto("/");
  await expect(page.getByRole("heading", { name: "Needs attention" })).toBeVisible();
  await expect(page.locator('[data-item-id="calendar:dentist"]')).toHaveCount(0);

  await page.goto("/inbox");
  await page.getByRole("tab", { name: /FYI/ }).click();
  await expect(invite).toContainText("Acknowledged");
  await invite.click();
  await expect(detail).toContainText("Acknowledged today");
  await expect(detail).not.toContainText("so it stays where");
  // It fits: no sideways scrolling on a phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  // Leaves things as they were for the other specs.
  await detail.getByRole("button", { name: "Back to Needs action" }).click();
  await expect(invite).toHaveCount(0);
  await page.getByRole("tab", { name: /Needs action/ }).click();
  await expect(invite).toBeVisible();
});

test("Capture saves a note that waits in the Inbox until it's done, and Done can be undone", async ({ page, isMobile }) => {
  const text = `water the plants ${isMobile ? "phone" : "desktop"} ${Date.now()}`;
  await page.goto("/");
  await page.locator("#capture").fill(text);
  await page.getByRole("button", { name: "Save capture" }).click();
  await expect(page.getByTestId("toast")).toContainText("Captured");
  await expect(page.locator("#capture")).toHaveValue("");

  // Saved on the server: still there on a fresh load.
  await page.goto("/inbox?tab=notes");
  await expect(page.getByRole("tab", { name: /Notes/ })).toHaveAttribute("aria-selected", "true");
  const note = page.getByRole("button", { name: new RegExp(`^${text}`) });
  const detail = page.getByRole("complementary", { name: "Item detail" });
  await note.click();
  await expect(detail).toContainText("You captured it today");
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);

  await detail.getByRole("button", { name: "Done" }).click();
  await expect(note).toHaveCount(0);
  await page.getByRole("button", { name: "Undo" }).click();
  await expect(note).toBeVisible();
  await note.click();
  await detail.getByRole("button", { name: "Done" }).click();
  await expect(note).toHaveCount(0);
});

test("Capture keeps the text when it can't be saved", async ({ page }) => {
  await page.goto("/");
  await page.route("**/api/v1/capture", (r) => r.abort());
  await page.locator("#capture").fill("don't lose me");
  await page.getByRole("button", { name: "Save capture" }).click();
  await expect(page.getByTestId("toast")).toContainText("Not saved");
  await expect(page.locator("#capture")).toHaveValue("don't lose me");
});
