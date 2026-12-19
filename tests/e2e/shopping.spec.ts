import { expect, test, type BrowserContext, type Page } from "@playwright/test";
import type { State } from "../../src/model";

function backend() {
  let id: string | undefined;
  const control = async (data?: object) => {
    const res = await fetch(`http://127.0.0.1:8788/__test/${id || "new"}`, {
      method: data ? "POST" : "GET",
      headers: { "Content-Type": "application/json" },
      body: data ? JSON.stringify(data) : undefined,
    });
    return (await res.json()) as any;
  };
  return {
    connect: async (context: BrowserContext) => {
      if (!id) id = (await control()).id;
      await context.addCookies([
        { name: "rnd-test", value: id!, url: "http://127.0.0.1:4173" },
      ]);
    },
    state: async () => (await control()).state as State,
    loseResponse: async () => {
      await control({ action: "lose" });
    },
    manualEdit: async (name: string) => {
      await control({ action: "manual", name });
    },
  };
}
async function add(page: Page, name: string, quantity = "") {
  await page
    .getByRole("textbox", { name: "Item name", exact: true })
    .fill(name);
  if (quantity)
    await page
      .getByRole("textbox", { name: "Quantity", exact: true })
      .fill(quantity);
  await page.getByRole("button", { name: "Add item", exact: true }).click();
  await expect(page.locator(".item-name", { hasText: name })).toBeVisible();
}
test("compact shopping flow, clear/undo, history, categories, lists and theme", async ({
  page,
  context,
}) => {
  const server = backend();
  await server.connect(context);
  await page.goto("/");
  await expect(
    page.getByText("All changes synced", { exact: true }),
  ).toBeVisible();
  await add(page, "Milk", "2 pints");
  await add(page, "Bananas", "6");
  await expect(
    page
      .locator(".category-group", { hasText: "Dairy & eggs" })
      .getByText("Milk", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("checkbox", { name: "Complete Milk", exact: true })
    .click();
  await expect(page.locator(".item-row.done")).toContainText("Milk");
  await page.getByRole("button", { name: "Clear completed" }).click();
  await expect(page.locator(".item-name", { hasText: "Milk" })).toHaveCount(0);
  await page.getByRole("button", { name: "Undo", exact: true }).click();
  await expect(page.locator(".item-row.done")).toContainText("Milk");
  await page.getByRole("button", { name: "Arrange categories" }).click();
  await page
    .getByRole("button", { name: "Move Dairy & eggs up", exact: true })
    .click();
  await expect(page.locator(".category-manage-row").nth(1)).toContainText(
    "Dairy & eggs",
  );
  await page.getByRole("textbox", { name: "New category name" }).fill("Pets");
  await page.getByRole("button", { name: "Add category", exact: true }).click();
  await expect(
    page.getByRole("button", { name: "Pets", exact: true }),
  ).toBeVisible();
  await page.getByRole("button", { name: "Done", exact: true }).click();
  await page
    .locator(".list-mobile-tabs")
    .getByRole("button", { name: "New list", exact: true })
    .click();
  await page.getByRole("textbox", { name: "List name" }).fill("Remodelling");
  await page.getByRole("button", { name: "Create list", exact: true }).click();
  await expect(
    page.getByRole("heading", { name: "Remodelling", exact: true }),
  ).toBeVisible();
  await add(page, "Paint", "Sage green");
  await page.getByRole("button", { name: "Groceries", exact: true }).click();
  await page
    .getByRole("textbox", { name: "Item name", exact: true })
    .fill("Mi");
  await expect(page.getByRole("option", { name: /Milk/ })).toBeVisible();
  await page.getByRole("option", { name: /Milk/ }).click();
  await expect(
    page.getByRole("combobox", { name: "Item category", exact: true }),
  ).toHaveValue("groceries-c2");
  await page.getByRole("button", { name: "Settings", exact: true }).click();
  await page.getByRole("button", { name: "Dark", exact: true }).click();
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("button", { name: "Close dialog" }).click();
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
  await page.screenshot({
    path: `test-results/shopping-${test.info().project.name}.png`,
    fullPage: true,
  });
});

test("offline reload retains edits and reconnect syncs to a second device without duplicates", async ({
  page,
  context,
  browser,
}) => {
  const server = backend();
  await server.connect(context);
  await page.goto("/");
  await expect(
    page.getByText("All changes synced", { exact: true }),
  ).toBeVisible();
  await page.evaluate(async () => {
    await navigator.serviceWorker.ready;
  });
  await page.reload();
  await expect
    .poll(() => page.evaluate(() => !!navigator.serviceWorker.controller))
    .toBe(true);
  await add(page, "Milk");
  await expect(
    page.getByText("All changes synced", { exact: true }),
  ).toBeVisible();
  const otherContext = await browser.newContext();
  await server.connect(otherContext);
  const other = await otherContext.newPage();
  await other.goto("/");
  await expect(other.locator(".item-name", { hasText: "Milk" })).toBeVisible();

  await context.setOffline(true);
  await add(page, "Bread", "2 loaves");
  await page
    .getByRole("checkbox", { name: "Complete Milk", exact: true })
    .click();
  // The app renders completion after the IndexedDB write finishes.
  await expect(page.locator(".item-row.done")).toContainText("Milk");
  await page.reload();
  await expect(page.locator(".item-name", { hasText: "Bread" })).toBeVisible();
  await expect(page.locator(".item-row.done")).toContainText("Milk");
  await add(other, "Eggs");
  // Only the reconnecting device should consume the simulated lost response.
  await expect(
    other.getByText("All changes synced", { exact: true }),
  ).toBeVisible();

  await server.loseResponse();
  await context.setOffline(false);
  await expect(
    page.getByText("Saved on this device", { exact: true }),
  ).toBeVisible();
  await page
    .getByRole("button", { name: "Saved on this device", exact: true })
    .click();
  await expect(
    page.getByText("All changes synced", { exact: true }),
  ).toBeVisible();
  await expect(page.locator(".item-name", { hasText: "Eggs" })).toBeVisible();
  await other
    .getByRole("button", { name: "All changes synced", exact: true })
    .click();
  await expect(other.locator(".item-name", { hasText: "Bread" })).toBeVisible();
  expect(
    (await server.state()).items.filter((i) => i.name === "Bread"),
  ).toHaveLength(1);
  await expect(other.locator(".item-row.done")).toContainText("Milk");
  await server.manualEdit("Oat milk");
  await other
    .getByRole("button", { name: "All changes synced", exact: true })
    .click();
  await expect(
    other.locator(".item-name", { hasText: "Oat milk" }),
  ).toBeVisible();
  await otherContext.close();
});
