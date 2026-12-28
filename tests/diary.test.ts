import { it, expect, vi, afterEach } from "vitest";
import { blank, due, question } from "../src/diary";
import { diaryRequest } from "../worker/diary";
import type { Env } from "../worker";
afterEach(() => vi.unstubAllGlobals());
it("counts calendar days including leap day and stops after 12", () => {
  const q = question.parse({
    id: crypto.randomUUID(),
    kind: "Text",
    label: "Daily question",
    interval: 3,
    start: "2024-02-26",
    count: 12,
    options: [],
    archived: false,
  });
  expect(
    [
      "2024-02-23",
      "2024-02-26",
      "2024-02-29",
      "2024-03-01",
      "2024-03-30",
      "2024-04-02",
    ].map((d) => due(q, d)),
  ).toEqual([false, true, true, false, true, false]);
  expect(due({ ...q, interval: 7 }, "2024-03-04")).toBe(true);
});
const actor = "a@example.com";
function fixture(shared = false) {
  const storage = {
    get: (k: string) =>
      k === "diary:" + actor ? { id: "onlyA", refresh: "secret" } : undefined,
  } as unknown as DurableObjectStorage;
  const google = vi.fn(async (url: string) => {
    if (url.includes("oauth2")) return Response.json({ access_token: "token" });
    expect(url).toContain("onlyA");
    if (url.includes("drive/v3"))
      return Response.json({
        ownedByMe: true,
        shared,
        owners: [{ emailAddress: actor }],
      });
    if (url.includes("batchGet"))
      return Response.json({
        valueRanges: [
          { values: [["Date"], ["Questions"], ["2024-01-01"]] },
          {},
        ],
      });
    return Response.json({});
  });
  vi.stubGlobal("fetch", google);
  const call = (email = actor, body?: unknown, date = "2024-01-02") =>
    diaryRequest(
      new Request("https://app/api/diary?date=" + date, {
        method: body ? "POST" : "GET",
        headers: { "X-RnD-Actor": email, "X-Diary-Owner": actor },
        body: JSON.stringify(body),
      }),
      {} as Env,
      storage,
    );
  return { call, google };
}
it("does not expose a connected diary or its dates to a second actor", async () => {
  const { call, google } = fixture();
  const other = await call("b@example.com");
  expect(await other.json()).toEqual({
    actor: "b@example.com",
    enabled: false,
    connect: true,
  });
  expect(google).not.toHaveBeenCalled();
  const mine = await call();
  expect(mine.headers.get("cache-control")).toContain("no-store");
  expect(await mine.json()).toMatchObject({
    dates: ["2024-01-01"],
    entry: blank("2024-01-02"),
  });
});
it("refuses shared files before accessing Sheets", async () => {
  const { call, google } = fixture(true);
  expect((await call()).status).toBe(403);
  expect(google).toHaveBeenCalledTimes(2);
});
it("refuses duplicate imports and future access without writing", async () => {
  const { call, google } = fixture();
  const row = { date: "2024-01-02", text: "a", updated: "" };
  expect((await call(actor, { type: "import", rows: [row, row] })).status).toBe(
    409,
  );
  expect((await call(actor, undefined, "2999-01-01")).status).toBe(400);
  expect(google.mock.calls.some(([url]) => url.includes("batchUpdate"))).toBe(
    false,
  );
});
it("writes literal text and sorts imported rows atomically", async () => {
  const { call, google } = fixture();
  const row = { date: "2024-01-03", text: "=1+1", updated: "" };
  expect(
    (
      await call(actor, {
        type: "import",
        rows: [row, { ...row, date: "2024-01-02" }],
      })
    ).status,
  ).toBe(200);
  const [, init] = google.mock.calls.at(-1)! as unknown as [
    string,
    RequestInit,
  ];
  const { rows } = JSON.parse(String(init.body)).requests[0].appendCells;
  expect(rows[0].values[0].userEnteredValue.stringValue).toBe("2024-01-02");
  expect(rows[1].values[1].userEnteredValue).toEqual({ stringValue: "=1+1" });
});
import { parseDiaryCSV, review } from "../src/diaryImport";
it("preserves multiline CSV text and isolates conflicts without changing dates", () => {
  const rows = parseDiaryCSV(
    'Date,Entry,Last updated\r\n2024-01-01 ,"A, ""quote""\r\nline",\r\n2024-01-01,new,2024-01-02\r\n2024-01-02,,',
  );
  const { unique, conflicts } = review(rows);
  expect(unique).toEqual([]);
  expect(conflicts[0].map((r) => r.text)).toEqual([
    "new",
    'A, "quote"\r\nline',
  ]);
});

function pickerFixture() {
  const values = new Map<string, unknown>([
    ["diary:" + actor, { id: "sheet" }],
    ["photos:" + actor, { token: "private-token", until: Date.now() + 60000 }],
  ]);
  const storage = {
    get: (k: string) => values.get(k),
    put: (k: string, v: unknown) => values.set(k, v),
    delete: (k: string) => values.delete(k),
  } as unknown as DurableObjectStorage;
  const google = vi.fn();
  vi.stubGlobal("fetch", google);
  const call = (step = "start") =>
    diaryRequest(
      new Request("https://app/api/diary?picker=" + step, {
        method: "POST",
        headers: { "X-RnD-Actor": actor, "X-Diary-Owner": actor },
      }),
      {} as Env,
      storage,
    );
  return { call, google };
}
it("opens a Photos session and imports a selected preview", async () => {
  const { call, google } = pickerFixture();
  google
    .mockResolvedValueOnce(
      Response.json({
        id: "abc",
        pickerUri: "https://photospicker.google.com/session",
      }),
    )
    .mockResolvedValueOnce(Response.json({ mediaItemsSet: true }))
    .mockResolvedValueOnce(
      Response.json({
        mediaItems: [
          {
            type: "PHOTO",
            mediaFile: { baseUrl: "https://lh3.googleusercontent.com/photo" },
          },
        ],
      }),
    )
    .mockResolvedValueOnce(new Response("abc"));
  expect(await (await call()).json()).toEqual({
    url: "https://photospicker.google.com/session",
  });
  expect(google).toHaveBeenCalledWith(
    "https://photospicker.googleapis.com/v1/sessions",
    expect.objectContaining({ method: "POST", body: "{}" }),
  );
  expect(await (await call("finish")).json()).toEqual({
    images: ["data:image/jpeg;base64,YWJj"],
  });
});
it("identifies a disabled Photos API without leaking Google response data", async () => {
  const { call, google } = pickerFixture();
  google.mockResolvedValueOnce(
    Response.json(
      {
        error: {
          message: "private details",
          details: [{ reason: "SERVICE_DISABLED" }],
        },
      },
      { status: 403 },
    ),
  );
  const res = await call();
  expect(res.status).toBe(403);
  const text = await res.text();
  expect(text).toContain("Photos Picker API is disabled");
  expect(text).not.toContain("private details");
});
it("requests reauthorization on revoked Photos access", async () => {
  const { call, google } = pickerFixture();
  google.mockResolvedValueOnce(new Response("", { status: 401 }));
  expect(await (await call()).json()).toMatchObject({ authorize: true });
  expect(await (await call()).json()).toEqual({ authorize: true });
  expect(google).toHaveBeenCalledTimes(1);
});

import { searchDiary, searchTerms } from "../src/diarySearch";

it("searches literal words and phrases regardless of case, skipping future dates", () => {
  const rows = [
    ["2024-01-01", "A walk by **Lake** View. Rain."],
    ["2024-02-29", "RAIN! A walk by Lake\nView."],
    ["2024-03-01", "A walk by Lake Hill View."],
    ["2024-03-02", "Lake View and rain."],
    [],
    ["2023-04-01", "C++ [.*]"],
  ];
  const results = searchDiary(
    rows,
    searchTerms('rain "lake view"'),
    "2024-03-01",
  );
  expect(results.map((r) => r.date)).toEqual(["2024-02-29", "2024-01-01"]);
  expect(searchDiary(rows, searchTerms("c++ [.*]"), "2024-03-01")).toEqual([
    { date: "2023-04-01", excerpt: "C++ [.*]" },
  ]);
});
it("only searches the actor's private text columns and returns short uncached matches", async () => {
  const search = (owner = actor) =>
    new Request("https://app/api/diary?search=1", {
      method: "POST",
      headers: { "X-RnD-Actor": actor, "X-Diary-Owner": owner },
      body: JSON.stringify({ query: "target" }),
    });
  const { google } = fixture();
  const storage = {
    get: (key: string) =>
      key === "diary:" + actor ? { id: "onlyA", refresh: "s" } : undefined,
  } as unknown as DurableObjectStorage;
  expect(
    (await diaryRequest(search("other@example.com"), {} as Env, storage))
      .status,
  ).toBe(403);
  expect(google).not.toHaveBeenCalled();
  const original = google.getMockImplementation()!;
  google.mockImplementation(async (url) =>
    url.endsWith("/values/Diary!A3:B")
      ? Response.json({
          values: [
            ["2023-01-02", "no match"],
            ["2024-01-01", "a".repeat(400) + " Target " + "b".repeat(400)],
          ],
        })
      : original(url),
  );
  const response = await diaryRequest(search(), {} as Env, storage);
  expect(response.headers.get("cache-control")).toContain("no-store");
  const { matches } = (await response.json()) as any;
  expect(matches).toHaveLength(1);
  expect(matches[0].date).toBe("2024-01-01");
  expect(matches[0].excerpt).toContain("Target");
  expect(matches[0].excerpt.length).toBeLessThan(150);
  expect(google.mock.calls.every(([url]) => !url.includes("target"))).toBe(
    true,
  );
  const locked = fixture(true);
  expect((await diaryRequest(search(), {} as Env, storage)).status).toBe(403);
  expect(locked.google).toHaveBeenCalledTimes(2);
});
