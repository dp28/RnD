import { expect, it, vi, afterEach } from "vitest";
import { schemas } from "../src/book";
import { bookRequest } from "../worker/book";
import { SheetStore } from "../worker/sheets";

afterEach(() => vi.restoreAllMocks());
it("retains date precision and validates calendar dates and ranges", () => {
  const address = {
    id: "a",
    personId: "p",
    address: "",
    country: "UK",
    start: "2024-02-29",
    end: "2024-02",
  };
  expect(schemas.Addresses.parse(address)).toEqual(address);
  for (const end of ["2023", "2024-01", "2024-02-30", "2024-13"])
    expect(schemas.Addresses.safeParse({ ...address, end }).success).toBe(
      false,
    );
});
const routes = {
  shopping: "shopping",
  people: "shared",
  privateGifts: new Map([["alice", "personal"]]),
};
const gift = {
  id: "g",
  personId: "p",
  name: "Surprise",
  date: "",
  notes: "",
  status: "Planned",
};
function request(actor: string, write = false) {
  return new Request("https://example.com/api/book", {
    headers: { "X-RnD-Actor": actor },
    ...(write
      ? {
          method: "POST",
          body: JSON.stringify({ table: "Gifts", private: true, entry: gift }),
        }
      : {}),
  });
}
it("isolates private gifts across household members and shared tables", async () => {
  const writes: string[] = [];
  vi.spyOn(SheetStore.prototype as any, "api").mockImplementation(
    async function (this: any, path: unknown) {
      const id = this.env.GOOGLE_SHEET_ID;
      const tables =
        id === "shared"
          ? (["People", "Addresses", "Gifts"] as const)
          : (["Gifts"] as const);
      if (String(path).startsWith("?"))
        return {
          sheets: tables.map((title, sheetId) => ({
            properties: { title, sheetId },
          })),
        };
      if (path === ":batchUpdate") {
        writes.push(id);
        return {};
      }
      return {
        valueRanges: tables.map((t) => ({
          values: [
            Object.keys(schemas[t].shape),
            ...(t === "People" ? [["p", "Jo"]] : []),
          ],
        })),
      };
    },
  );
  const response = await bookRequest(request("alice", true), "{}", routes);
  expect(await response.json()).toMatchObject({
    Gifts: [],
    privateGifts: [gift],
  });
  expect(writes).toEqual(["personal"]);
  expect(
    await (await bookRequest(request("bob"), "{}", routes)).json(),
  ).not.toHaveProperty("privateGifts");
  expect((await bookRequest(request("bob", true), "{}", routes)).status).toBe(
    403,
  );
});
it("never falls back to the shopping spreadsheet", async () => {
  const api = vi.spyOn(SheetStore.prototype as any, "api");
  expect(
    (
      await bookRequest(request("alice"), "{}", {
        ...routes,
        people: undefined,
      })
    ).status,
  ).toBe(503);
  expect(api).not.toHaveBeenCalled();
});
