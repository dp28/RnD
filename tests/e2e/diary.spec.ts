import { test, expect } from "@playwright/test";

// Keep the API mock active after the first navigation in WebKit.
test.use({ serviceWorkers: "block" });

test("private diary on mobile", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "geolocation", { value: undefined });
  });
  const entries = new Map();
  let questions: unknown[] = [];
  await page.route("**/api/diary?*", (route) => {
    const req = route.request(),
      date = new URL(req.url()).searchParams.get("date")!;
    if (req.method() === "POST") {
      const op = req.postDataJSON();
      if (op.type === "save")
        entries.set(date, { ...op.entry, updated: new Date().toISOString() });
      else if (op.type === "import")
        for (const row of op.rows) entries.set(row.date, row);
      else questions = op.questions;
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({
      json: {
        date,
        dates: Array.from(entries.keys()),
        actor: "user@example.com",
        entry: entries.get(date) || {
          date,
          text: "",
          answers: {},
          photos: [],
          location: "",
          updated: "",
        },
        questions,
        revision: "",
      },
    });
  });
  await page.goto("/?diary");
  const editor = page.getByLabel("Diary entry", { exact: true });
  await page.route("**/api/diary?*picker=start", (route) =>
    route.fulfill({
      status: 403,
      json: { error: "Google Photos Picker API is disabled." },
    }),
  );
  await page.getByText("Choose photos").click();
  await expect(page.getByRole("alert")).toContainText("Picker API is disabled");
  await page
    .getByLabel("Device photos")
    .setInputFiles("public/icons/icon-192.png");
  await expect(page.getByAltText("Diary photo")).toHaveAttribute(
    "src",
    /^data:image\/jpeg;base64,/,
  );
  await editor.fill("First entry");
  await page.getByText("Save entry").click();
  await expect(page.locator("article.story")).toHaveText("First entry");
  const jump = page.getByLabel("Jump to date");
  await jump.fill("2024-02-29");
  await expect(jump).toHaveValue("2024-02-29");
  const photos = page.getByRole("link", { name: /^Google Photos/ });
  async function checkSearch(day: string) {
    await expect(photos).toHaveText("Google Photos · " + day);
    await expect(photos).toHaveAttribute(
      "href",
      "https://photos.google.com/search/" + day,
    );
  }
  await checkSearch("2024-02-29");
  // Intercept the new tab so this test never contacts a real photo library.
  await page
    .context()
    .route("https://photos.google.com/**", (route) =>
      route.fulfill({ contentType: "text/html", body: "Search destination" }),
    );
  const [destination] = await Promise.all([
    page.context().waitForEvent("page"),
    photos.click(),
  ]);
  await expect(destination).toHaveURL(
    "https://photos.google.com/search/2024-02-29",
  );
  await destination.close();
  await page.bringToFront();
  await expect(page.getByText("No entry for this day.")).toBeVisible();
  await expect(
    page.getByRole("button", { name: "2024-02-29, missing entry" }),
  ).toBeVisible();
  expect((await page.locator(".calendar").boundingBox())!.height).toBeLessThan(
    150,
  );
  await page.getByLabel("Previous month").click();
  await expect(jump).toHaveValue("2024-01-29");
  await page.getByLabel("Month", { exact: true }).selectOption("3");
  await expect(jump).toHaveValue("2024-03-29");
  await page.getByRole("button", { name: "2024-03-31, missing entry" }).click();
  await checkSearch("2024-03-31");
  await page.getByLabel("Next month").click();
  await expect(jump).toHaveValue("2024-04-30");
  await checkSearch("2024-04-30");
  await page.getByText("Settings").click();
  await page.locator("input[type=file]").setInputFiles({
    name: "Diary.csv",
    mimeType: "text/csv",
    buffer: Buffer.from(
      "Date,Entry,Last updated\n2023-01-01,First,\n2023-01-01,Second,",
    ),
  });
  await page.locator("summary").click();
  await page.getByText("Keep date").first().click();
  await expect(
    page.getByRole("button", { name: /Import .* entries/ }),
  ).toBeDisabled();
  await page.getByLabel("Move to").last().fill("2023-01-02");
  await page.getByText("Import 2 entries").click();
  await expect(page.locator("summary")).toHaveCount(0);
  expect(entries.get("2023-01-02").text).toBe("Second");
  await page.getByLabel("New question").fill("How many?");
  await page.getByLabel("Response").selectOption("Number");
  await page.getByText("Add question").click();
  await page.getByText("Done").click();
  await page.getByText("Today", { exact: true }).click();
  await page.getByText("Edit", { exact: true }).click();
  await page.getByLabel("How many?").fill("5");
  await page.getByText("Save entry").click();
  await expect(page.locator(".response p")).toHaveText("5");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});

test("automatic location is optional and only requested on a new save", async ({
  page,
}) => {
  await page.addInitScript(() => {
    let calls = 0;
    Object.defineProperty(navigator, "geolocation", {
      value: {
        getCurrentPosition(success: Function, fail: Function) {
          document.documentElement.dataset.calls = String(++calls);
          if (calls === 1)
            success({ coords: { latitude: 12.345678, longitude: -1.234567 } });
          else if (calls === 2) fail({ code: 1 });
        },
      },
    });
  });
  const records = new Map();
  await page.route("**/api/diary?*", (route) => {
    const req = route.request(),
      date = new URL(req.url()).searchParams.get("date")!;
    if (req.method() === "POST") {
      records.set(date, req.postDataJSON().entry);
      return route.fulfill({ json: { saved: true } });
    }
    return route.fulfill({
      json: {
        actor: "user@example.com",
        dates: [...records.keys()],
        questions: [],
        entry: records.get(date) || {
          date,
          text: "",
          answers: {},
          photos: [],
          location: "",
          updated: "",
        },
      },
    });
  });
  await page.goto("/?diary");
  const editor = page.getByLabel("Diary entry", { exact: true });
  const auto = page.getByLabel("Add my current location on save");
  const calls = () => page.locator("html").getAttribute("data-calls");
  async function save(text: string) {
    await editor.fill(text);
    await page.getByText("Save entry").click();
    await expect(page.locator("article.story")).toHaveText(text, {
      timeout: 9000,
    });
  }
  await expect(auto).toBeChecked();
  expect(await calls()).toBeNull();
  await save("Automatic");
  await expect(page.getByText("12.34568, -1.23457")).toBeVisible();
  const edit = page.getByText("Edit", { exact: true });
  await edit.click();
  await save("Edited");
  await expect(page.getByText("12.34568, -1.23457")).toBeVisible();
  const jump = page.getByLabel("Jump to date");
  async function start(date: string) {
    await jump.fill(date);
    await expect(jump).toHaveValue(date);
    await edit.click();
  }
  await start("2024-02-01");
  await auto.uncheck();
  await save("Opted out");
  expect(records.get("2024-02-01").location).toBe("");
  await edit.click();
  await save("Still opted out");
  await start("2024-02-02");
  await page.getByLabel("Location", { exact: true }).fill("Home");
  await save("Manual");
  expect(records.get("2024-02-02").location).toBe("Home");
  expect(await calls()).toBe("1");
  await start("2024-02-03");
  await save("Denied");
  expect(records.get("2024-02-03").location).toBe("");
  await expect(page.getByText(/Saved without a location/)).toBeVisible();
  expect(await calls()).toBe("2");
  await start("2024-02-04");
  await save("Timed out");
  expect(records.get("2024-02-04").location).toBe("");
  expect(await calls()).toBe("3");
});

test("search opens the matching day, renders safe Markdown and preserves its source", async ({
  page,
}) => {
  const text =
    "## Coast\n\nA **long** _walk_ with [notes](https://example.org).\n\n- North\n- South\n\n![Photo](https://example.org/pixel.png)\n\n<script>bad()</script>";
  const remote: string[] = [];
  page.on("request", (req) => {
    if (req.url().includes("example.org")) remote.push(req.url());
  });
  let lastQuery = "";
  await page.route("**/api/diary?*", (route) => {
    const req = route.request(),
      params = new URL(req.url()).searchParams,
      date = params.get("date");
    if (params.has("search")) {
      lastQuery = req.postDataJSON().query;
      return route.fulfill({
        json: {
          matches:
            lastQuery === "walk"
              ? [{ date: "2024-03-05", excerpt: "A long walk with notes." }]
              : [],
        },
      });
    }
    return route.fulfill({
      json: {
        actor: "user@example.com",
        questions: [],
        dates: ["2024-03-05"],
        entry: {
          date,
          text: date === "2024-03-05" ? text : "",
          location: "",
          answers: {},
          photos: [],
          updated: "",
        },
      },
    });
  });
  await page.goto("/?diary");
  const open = page.getByRole("button", { name: "Search diary" });
  await open.click();
  const query = page.getByRole("searchbox");
  await query.fill("missing");
  await query.press("Enter");
  await expect(page.getByText("No matching days.")).toBeVisible();
  await query.fill("walk");
  await query.press("Enter");
  await expect(page.locator(".search-results mark")).toHaveText("walk");
  await page.locator(".search-results button").click();
  await expect(page.getByLabel("Jump to date")).toHaveValue("2024-03-05");
  const story = page.locator("article.story");
  await expect(story.locator("h2")).toHaveText("Coast");
  await expect(story.locator("strong")).toHaveText("long");
  await expect(story.locator("em")).toHaveText("walk");
  await expect(story.locator("li")).toHaveCount(2);
  await expect(story.locator("a")).toHaveAttribute(
    "rel",
    "noopener noreferrer",
  );
  await expect(story.locator("script,img")).toHaveCount(0);
  expect(remote).toEqual([]);
  await page.getByText("Edit", { exact: true }).click();
  await expect(page.getByLabel("Diary entry", { exact: true })).toHaveValue(
    text,
  );
  await open.click();
  await expect(query).toHaveValue("walk");
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= innerWidth,
    ),
  ).toBe(true);
});
