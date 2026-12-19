import { manage, grantSchema } from "../worker/manage";
import { it, expect, vi, afterEach } from "vitest";
import { importSchema, planImport } from "../src/bookImport";
import { SheetStore } from "../worker/sheets";
import { bookRequest } from "../worker/book";
import { schemas } from "../src/book";
afterEach(() => vi.restoreAllMocks());
const data = importSchema.parse({
  format: "rnd-book-v1",
  private: false,
  People: [{ id: "new", name: "Jo", phone: "", email: "" }],
  Addresses: [
    {
      id: "a",
      personId: "new",
      address: "Street",
      country: "UK",
      start: "2020",
      end: "",
    },
  ],
  Gifts: [
    {
      id: "g",
      personId: "new",
      name: "Game",
      status: "Given",
      date: "",
      notes: "",
    },
  ],
});
const old = { ...data.People[0], id: "old", phone: "123" };
const existing = { People: [old], Addresses: [], Gifts: [] };
it("links matching contacts without overwriting and skips retries", () => {
  const plan = planImport(data, existing);
  expect(plan.People).toEqual([]);
  expect(plan.Addresses[0].personId).toBe("old");
  expect(plan.Gifts[0].personId).toBe("old");
  expect(planImport(data, { ...plan, People: [old] })).toMatchObject({
    People: [],
    Gifts: [],
    Addresses: [],
  });
  expect(() => planImport(data, { ...existing, People: [old, old] })).toThrow();
  expect(() => planImport({ ...data, private: true }, existing)).toThrow();
});
it("sends a single batch to the correct workbook and never falls back for private data", async () => {
  const writes: any[] = [];
  vi.spyOn(SheetStore.prototype as any, "api").mockImplementation(
    async function (this: any, path, body) {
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
        writes.push({ id, body });
        return {};
      }
      return {
        valueRanges: tables.map((t) => ({
          values: [
            Object.keys(schemas[t].shape),
            ...(t === "People" ? [["old", "Jo"]] : []),
          ],
        })),
      };
    },
  );
  const send = (actor: string, file: unknown) =>
    bookRequest(
      new Request("https://app/api/book", {
        method: "POST",
        headers: { "X-RnD-Actor": actor },
        body: JSON.stringify(file),
      }),
      "{}",
      {
        shopping: "shop",
        people: "shared",
        privateGifts: new Map([["a", "mine"]]),
      },
    );
  const personal = { ...data, private: true, Addresses: [] };
  const grant = grantSchema.parse({
    aud: "service",
    email: "a@example.com",
    clientId: "test",
    scopes: ["book.shared.import"],
  });
  const run = (body: unknown) =>
    manage(
      new Request("https://app/api/manage", {
        method: "POST",
        body: JSON.stringify(body),
      }),
      grant,
      "{}",
      {
        shopping: "shop",
        people: "shared",
        privateGifts: new Map([[grant.email, "mine"]]),
      },
    );
  const preview = { action: "preview", feature: "book.shared", file: data };
  expect(await (await run(preview)).json()).toEqual({
    action: "preview",
    private: false,
    People: 0,
    Addresses: 1,
    Gifts: 1,
  });
  expect((await run({ ...preview, file: personal })).status).toBe(400);
  expect(
    (await run({ ...preview, file: personal, feature: "book.private" })).status,
  ).toBe(403);
  expect((await run({ action: "list", feature: "book.shared" })).status).toBe(
    403,
  );
  grant.scopes.push("book.private.read", "book.private.import");
  expect(
    await (await run({ action: "list", feature: "book.private" })).json(),
  ).toEqual({ Gifts: [] });
  expect(writes).toHaveLength(0);
  expect(
    (await run({ action: "import", feature: "book.private", file: personal }))
      .status,
  ).toBe(200);
  expect(writes.pop().id).toBe("mine");
  expect((await send("b", personal)).status).toBe(403);
  expect((await send("a", { ...data, private: true })).status).toBe(409);
  expect(writes).toHaveLength(0);
  expect((await send("a", personal)).status).toBe(200);
  expect((await send("a", data)).status).toBe(200);
  expect(writes.map((w) => [w.id, w.body.requests.length])).toEqual([
    ["mine", 1],
    ["shared", 2],
  ]);
});
