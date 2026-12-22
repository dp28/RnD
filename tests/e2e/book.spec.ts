import { test, expect } from "@playwright/test";
import type { Book, Table } from "../../src/book";

test.use({ serviceWorkers: "block" });

test("contact, partial address and private gift history", async ({ page }) => {
  const book: Book = { People: [], Addresses: [], Gifts: [], privateGifts: [] };
  await page.route("**/api/book", (route) => {
    if (route.request().method() === "POST") {
      const action = route.request().postDataJSON();
      const rows =
        book[action.private ? "privateGifts" : (action.table as Table)]!;
      const index = rows.findIndex((r) => r.id === action.entry.id);
      rows[index < 0 ? rows.length : index] = action.entry;
    }
    return route.fulfill({ json: book });
  });
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Open lists");
  await click("Address book");
  await click("Add person");
  await page.getByLabel("Name", { exact: true }).fill("Jo");
  await click("Save");
  await click("+ Add address");
  await page.getByLabel("Country").fill("France");
  await page.getByLabel("Start", { exact: true }).fill("2021-08");
  await click("Save");
  await expect(page.getByText("From 2021-08")).toBeVisible();
  await click("+ Add gift");
  await page.getByLabel("Gift", { exact: true }).fill("Gloves");
  await page.getByLabel("Only me").check();
  await click("Save");
  await page.getByText(/Only me · Gloves/).click();
  await page.getByRole("combobox", { name: "Status" }).selectOption("Given");
  await click("Save");
  await expect(page.getByText("Given · 1")).toBeVisible();
  expect(book.Gifts).toHaveLength(0);
  expect(book.privateGifts).toHaveLength(1);
});

test("first use protects private draft across cancelled and successful setup", async ({
  page,
}) => {
  const book: Book = {
    setupEnabled: true,
    People: [{ id: "p", name: "Jo", phone: "", email: "" }],
    Addresses: [],
    Gifts: [],
  };
  let ready = false;
  const writes: unknown[] = [];
  await page.route("**/api/book", (route) => {
    if (route.request().method() === "POST")
      writes.push(route.request().postDataJSON());
    return route.fulfill({
      json: ready ? book : { needsPeople: true, setupEnabled: true },
    });
  });
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Open lists");
  await click("Address book");
  const create = page.getByRole("link", { name: /Create spreadsheet/ });
  await expect(create).toHaveAttribute("href", "/api/setup?feature=people");
  ready = true;
  await click("Check connection");
  await click("Jo");
  await click("+ Add gift");
  await page.getByLabel("Gift", { exact: true }).fill("Surprise");
  await page.getByLabel("Only me").check();
  await expect(create).toHaveAttribute(
    "href",
    "/api/setup?feature=private-gifts",
  );
  await click("Check connection");
  await expect(page.getByText(/No private spreadsheet/)).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Save", exact: true }),
  ).toBeDisabled();
  expect(writes).toHaveLength(0);
  book.privateGifts = [];
  await click("Check connection");
  await expect(create).toHaveCount(0);
  await expect(page.getByLabel("Gift", { exact: true })).toHaveValue(
    "Surprise",
  );
  await click("Save");
  await expect(page.getByText("Jo", { exact: true })).toBeVisible();
  expect(writes).toMatchObject([
    { table: "Gifts", private: true, entry: { name: "Surprise" } },
  ]);
});

test("import previews before posting and blocks unconfigured private gifts", async ({
  page,
}) => {
  const writes: unknown[] = [];
  const book: Book = {
    People: [{ id: "jo", name: "Jo", phone: "", email: "" }],
    Addresses: [],
    Gifts: [],
  };
  await page.route("**/api/book", (route) => {
    if (route.request().method() === "POST")
      writes.push(route.request().postDataJSON());
    return route.fulfill({ json: book });
  });
  await page.goto("/");
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await click("Open lists");
  await click("Address book");
  await click("Import file");
  const file = {
    ...book,
    format: "rnd-book-v1",
    private: true,
    Gifts: [
      {
        id: "g",
        personId: "jo",
        name: "Skates",
        status: "Planned",
        notes: "",
        date: "",
      },
    ],
  };
  await page.locator("input[type=file]").setInputFiles({
    name: "test.json",
    mimeType: "application/json",
    buffer: Buffer.from(JSON.stringify(file)),
  });
  await expect(page.getByText("Set up private gifts")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "Import privately" }),
  ).toBeDisabled();
  expect(writes).toHaveLength(0);
  book.privateGifts = [];
  await click("Check connection");
  await click("Import privately");
  await expect(page.getByText("Private gift import complete.")).toBeVisible();
  expect(writes).toEqual([file]);
});

test("review a merge and give a group a gift on a separate page", async ({
  page,
}) => {
  const book: Book = {
    People: ["Jay", "Jamie Lee", "Alex Lee"].map((name, i) => ({
      id: String(i),
      name,
      email: "",
      phone: "",
    })),
    Addresses: [],
    Gifts: [],
    organisation: {},
    privateGifts: [
      {
        id: "g",
        personId: "0",
        name: "Flowers",
        date: "",
        notes: "",
        status: "Given",
      },
    ],
  };
  await page.route("**/api/book", (route) => {
    if (route.request().method() === "POST") {
      const cmd = route.request().postDataJSON();
      if (cmd.action === "organise") {
        book.organisation![cmd.id] = cmd.value;
        if (!book.People.some((p) => p.id === cmd.id))
          book.People.push({
            id: cmd.id,
            name: cmd.name,
            email: "",
            phone: "",
          });
      } else book.Gifts.push(cmd.entry);
    }
    return route.fulfill({ json: book });
  });
  const click = (name: string) =>
    page.getByRole("button", { name, exact: true }).click();
  await page.goto("/#addresses?merge=Jay&into=Jamie%20Lee");
  await click("Merge into Jamie Lee");
  await expect(page.getByText(/Only me · Flowers/)).toBeVisible();
  await click("← Address book");
  await click("Suggestions");
  await page.getByRole("button", { name: /Review/ }).click();
  await expect(page.getByText("2 selected")).toBeVisible();
  await click("Save group");
  await page.getByRole("link", { name: "Gifts", exact: true }).click();
  await click("+ Add gift");
  await page.getByRole("button", { name: /Lee family/ }).click();
  await page.getByLabel("Gift", { exact: true }).fill("Picnic");
  await click("Save");
  await expect(page.getByRole("heading", { name: /Lee family/ })).toBeVisible();
  await expect(page.getByText("Picnic")).toBeVisible();
  expect(book.Gifts[0].personId).toBe(book.People[3].id);
});
