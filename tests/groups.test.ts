import { expect, it, vi, afterEach } from "vitest";
import { directory, validOrganisation, type Book } from "../src/book";
import { suggestions } from "../src/Organise";
import { bookRequest } from "../worker/book";
import { SheetStore } from "../worker/sheets";
const book: Book = {
  People: ["J", "Jo Lane", "Kai Lane", "Sam", "Lanes"].map((name, i) => ({
    id: String(i),
    name,
    email: "",
    phone: "",
  })),
  Addresses: ["1", "3", "2"].map((personId, i) => ({
    id: String(i),
    personId,
    address: "Hill",
    country: "UK",
    start: "",
    end: i === 2 ? "2020" : "",
  })),
  Gifts: [],
};
it("suggests overlapping families and reuses an existing collective recipient", () => {
  const drafts = suggestions(book).map((s) => s.draft);
  expect(drafts).toMatchObject([
    { kind: "Nuclear family", members: ["1", "3"] },
    { kind: "Wider family", person: { id: "4" }, members: ["1", "2"] },
  ]);
});
it("follows aliases in memberships and rejects cycles, nested groups and stale edits", () => {
  const b: Book = {
    ...book,
    organisation: {
      "0": { kind: "Alias", target: "1" },
      "4": { kind: "Wider family", members: ["0", "1", "2"] },
    },
  };
  const d = directory(b);
  expect(d.group("4")?.members).toEqual(["1", "2"]);
  expect(d.resolve("0")).toBe("1");
  const cmd = {
    action: "organise" as const,
    id: "1",
    name: "Jo",
    value: { kind: "Alias" as const, target: "0" },
  };
  expect(validOrganisation(b, cmd)).toBe(false);
  const value = { kind: "Group" as const, members: ["1", "2"] };
  expect(validOrganisation(b, { ...cmd, id: "4", value })).toBe(false);
  expect(validOrganisation(b, { ...cmd, id: "5", value })).toBe(true);
  expect(
    validOrganisation(b, {
      ...cmd,
      id: "5",
      value: { ...value, members: ["4"] },
    }),
  ).toBe(false);
});
afterEach(() => vi.restoreAllMocks());
it("adds the organisation column atomically and keeps contact IDs intact", async () => {
  const writes: any[] = [];
  const header = ["id", "name", "email", "phone"];
  vi.spyOn(SheetStore.prototype as any, "api").mockImplementation(
    async (url, body) => {
      if (String(url).startsWith("?"))
        return {
          sheets: ["People", "Addresses", "Gifts"].map((title, sheetId) => ({
            properties: { title, sheetId },
          })),
        };
      if (body) {
        writes.push(body);
        return {};
      }
      return {
        valueRanges: [
          { values: [header, ["0", "J"], ["1", "Jo"]] },
          {
            values: [["id", "personId", "address", "country", "start", "end"]],
          },
          { values: [["id", "personId", "name", "status", "date", "notes"]] },
        ],
      };
    },
  );
  const value = { kind: "Alias", target: "1" };
  const send = () =>
    bookRequest(
      new Request("https://example.com/api/book", {
        method: "POST",
        headers: { "X-RnD-Actor": "owner" },
        body: JSON.stringify({ action: "organise", id: "0", name: "J", value }),
      }),
      "{}",
      { people: "shared", shopping: "shop", privateGifts: new Map() },
    );
  expect(await (await send()).json()).toMatchObject({
    organisation: { "0": value },
  });
  expect(
    writes[0].requests.map((r: any) => r.updateCells.start.columnIndex),
  ).toEqual([4, 0]);
  header.push("Other");
  expect((await send()).status).toBe(409);
  expect(writes).toHaveLength(1);
});
