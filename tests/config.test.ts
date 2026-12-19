import { afterEach, expect, it, vi } from "vitest";
import { ConfigStore, parseConfig, configMessage } from "../worker/config";
import { Household, type Env } from "../worker";
import { SheetStore, SheetsError } from "../worker/sheets";
import { seedState } from "../src/model";
afterEach(() => vi.restoreAllMocks());
const base = [
  ["feature", "spreadsheet"],
  ["shopping", "shop"],
];
it("normalises links and routes private gifts by verified email", () => {
  const routes = parseConfig(
    [
      ...base,
      ["people", "https://docs.google.com/spreadsheets/d/book/edit#gid=0"],
      ["private-gifts:Alex@Example.org", "alex"],
      [],
    ],
    "config",
  );
  expect(routes.people).toBe("book");
  expect(routes.privateGifts.get("alex@example.org")).toBe("alex");
});
it("rejects loops, missing shopping, duplicate keys and reused workbooks", () => {
  for (const rows of [
    [],
    [base[0]],
    [...base, ["shopping", "other"]],
    [...base, ["people", "config"]],
    [
      ...base,
      ["private-gifts:a@b", "https://docs.google.com/spreadsheets/d/shop/edit"],
    ],
    [...base, ["people", "a"], ["private-gifts:a@b", "a"]],
    [...base, ["private-gifts:a@b", "a"], ["private-gifts:c@d", "a"]],
  ]) {
    expect(() => parseConfig(rows, "config")).toThrow();
  }
});
it("refreshes routing on writes and keeps config and personal links server-side", async () => {
  const household = new Household(
    {} as DurableObjectState,
    {
      CONFIG_SHEET_ID: "config",
      GOOGLE_SHEET_ID: "legacy",
      GOOGLE_SERVICE_ACCOUNT_JSON: "{}",
    } as Env,
  );
  const rows = [...base, ["private-gifts:a@b", "private"]];
  vi.spyOn(SheetStore.prototype as any, "api").mockImplementation(
    async function (this: any, path) {
      expect(this.env.GOOGLE_SHEET_ID).toBe("config");
      if (path === "?fields=sheets.properties")
        return { sheets: [{ properties: { title: "Config", sheetId: 0 } }] };
      expect(path).toBe("/values:batchGetByDataFilter");
      return { valueRanges: [{ valueRange: { values: rows } }] };
    },
  );
  const reads: string[] = [];
  vi.spyOn(SheetStore.prototype, "read").mockImplementation(async function (
    this: any,
  ) {
    reads.push(this.env.GOOGLE_SHEET_ID);
    return {
      state: seedState(),
      applied: new Set(),
      rows: {} as any,
      sheetIds: {} as any,
    };
  });
  vi.spyOn(SheetStore.prototype, "commit").mockResolvedValue();
  const get = (path: string) =>
    household.fetch(new Request("https://app/api/" + path));
  const post = () =>
    household.fetch(
      new Request("https://app/api/sync", {
        method: "POST",
        body: '{"operations":[]}',
      }),
    );
  expect(await (await get("config")).json()).toEqual({
    name: "RnD",
    email: null,
    ai: false,
    sheetUrl: "https://docs.google.com/spreadsheets/d/shop/edit",
  });
  await get("sync");
  rows[1] = ["shopping", "next"];
  expect((await post()).status).toBe(200);
  rows[1] = ["shopping", "config"];
  expect((await post()).status).toBe(503);
  expect(reads).toEqual(["shop", "next"]);
});

it("accepts copied multi-account URLs, formatted headers and empty optional rows", () => {
  expect(
    parseConfig(
      [
        [" Feature ", "Spreadsheet"],
        [
          "shopping",
          "https://docs.google.com/spreadsheets/u/2/d/shop/edit?gid=0",
        ],
        ["people"],
        ["private-gifts:a@b", ""],
      ],
      "cfg",
    ).shopping,
  ).toBe("shop");
});
it("explains setup failures without disclosing IDs, API responses or addresses", () => {
  expect(configMessage(new SheetsError(400, "sensitive"))).toContain(
    "Config!A:B",
  );
  expect(configMessage(new SheetsError(403, "sensitive"))).toContain(
    "CONFIG_SHEET_ID",
  );
  expect(configMessage(new Error("sensitive"))).not.toContain("sensitive");
  expect(() =>
    parseConfig([...base, ["private-gifts:a@b", "bad link"]], "cfg"),
  ).toThrow(/Config!B3/);
});

it.each([["Sheet1"], [" Config "], ["Other", "Config"]])(
  "selects the correct tab by numeric id for %s",
  async (...titles) => {
    const config = new ConfigStore("{}", "cfg");
    const api = vi
      .spyOn(SheetStore.prototype as any, "api")
      .mockResolvedValueOnce({
        sheets: titles.map((title, sheetId) => ({
          properties: { sheetId, title },
        })),
      })
      .mockResolvedValueOnce({
        valueRanges: [{ valueRange: { values: base } }],
      });
    expect((await config.routes(true)).shopping).toBe("shop");
    expect(api).toHaveBeenLastCalledWith(
      "/values:batchGetByDataFilter",
      expect.objectContaining({
        dataFilters: [
          {
            gridRange: {
              sheetId: titles.length - 1,
              startColumnIndex: 0,
              endColumnIndex: 2,
            },
          },
        ],
      }),
    );
  },
);
it("distinguishes an unreadable file from a missing tab and never guesses among multiple tabs", async () => {
  const config = new ConfigStore("{}", "cfg");
  const api = vi
    .spyOn(SheetStore.prototype as any, "api")
    .mockRejectedValueOnce(new SheetsError(400, "hidden"))
    .mockResolvedValueOnce({
      sheets: ["Lists", "Items"].map((title, sheetId) => ({
        properties: { title, sheetId },
      })),
    });
  await expect(config.routes(true)).rejects.toThrow(/before reading any tabs/);
  await expect(config.routes(true)).rejects.toThrow(/unique Config tab/);
  expect(api).toHaveBeenCalledTimes(2);
});
