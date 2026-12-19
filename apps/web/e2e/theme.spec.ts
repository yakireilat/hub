import { expect, test } from "@playwright/test";

test("the chosen theme survives a browser extension editing the page before React starts", async ({ page, context, baseURL }) => {
  await page.emulateMedia({ colorScheme: "light" });
  await context.addCookies([{ name: "hub-theme", value: "dark", url: baseURL! }]);
  // What extensions do: add an element of their own as soon as there is a body.
  await page.addInitScript(() => {
    const timer = setInterval(() => {
      if (!document.body) return;
      document.body.prepend(document.createElement("div"));
      clearInterval(timer);
    }, 0);
  });
  const rebuilt = page.waitForEvent("pageerror"); // React reports the mismatch, then rebuilds the document
  await page.goto("/");
  await rebuilt;
  await expect(page.getByRole("button", { name: "Appearance: dark" })).toBeVisible();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
});
