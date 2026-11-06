import { describe, expect, it, vi } from "vitest";
import { applyOperation, seedState } from "../src/model";
import { SheetStore, TABLES, type Snapshot } from "../worker/sheets";

function mockStore() {
  const store = new SheetStore({
    GOOGLE_SERVICE_ACCOUNT_JSON: "{}",
    GOOGLE_SHEET_ID: "test",
  });
  const api = vi.spyOn(store as any, "api");
  const state = seedState();
  const map = {
    Lists: state.lists,
    Categories: state.categories,
    Items: state.items,
    History: state.history,
    Changes: [],
  };
  const ranges = Object.entries(TABLES).map(([name, headers]) => ({
    values: [
      [...headers],
      ...(map[name as keyof typeof map] as any[]).map((row) =>
        headers.map((h) => row[h]),
      ),
    ],
  }));
  api.mockImplementation(async (path: unknown) =>
    String(path).startsWith("?")
      ? {
          sheets: Object.keys(TABLES).map((title, sheetId) => ({
            properties: { title, sheetId },
          })),
        }
      : { valueRanges: ranges },
  );
  return { store, api, ranges };
}
describe("editable Sheet storage", () => {
  it("imports manual names, category order, new rows and checkbox values", async () => {
    const { store, ranges } = mockStore();
    ranges[0].values[1][1] = "Weekly groceries";
    ranges[1].values[1][3] = 40;
    ranges[2].values.push([
      "manual-bread",
      "groceries",
      "Bread",
      "groceries-c1",
      "2 loaves",
      true,
      false,
      "2026-11-06T00:00:00Z",
      "",
    ]);
    const data = await store.read();
    expect(data.state.lists[0].name).toBe("Weekly groceries");
    expect(data.state.categories[0].position).toBe(40);
    expect(data.state.items[0]).toMatchObject({
      name: "Bread",
      done: true,
      quantity: "2 loaves",
    });
  });
  it("refuses duplicate IDs and changed headers before writing anything", async () => {
    const { store, ranges } = mockStore();
    ranges[0].values.push([...ranges[0].values[1]]);
    await expect(store.read()).rejects.toThrow("unique id");
    ranges[0].values.pop();
    ranges[0].values[0][0] = "renamed";
    await expect(store.read()).rejects.toThrow("headers");
  });
  it("writes only modified cells and the retry ID together in one atomic batch", async () => {
    const { store, api } = mockStore();
    let state = applyOperation(seedState(), {
      id: "add-op",
      type: "item.add",
      itemId: "a",
      listId: "groceries",
      name: "Apple",
      quantity: "2",
      categoryId: "groceries-c0",
    });
    const before: Snapshot = {
      state,
      applied: new Set(),
      rows: {
        Lists: state.lists as any,
        Categories: state.categories as any,
        Items: state.items as any,
        History: state.history as any,
        Changes: [],
      },
      sheetIds: { Lists: 0, Categories: 1, Items: 2, History: 3, Changes: 4 },
    };
    state = applyOperation(
      state,
      { id: "done-op", type: "item.patch", itemId: "a", patch: { done: true } },
      "2026-11-06T12:00:00Z",
    );
    await store.commit(before, state, [
      { id: "done-op", at: "now", actor: "wife@example.com", operation: "{}" },
    ]);
    expect(api).toHaveBeenCalledTimes(1);
    const [path, payload] = api.mock.calls[0] as any;
    expect(path).toBe(":batchUpdate");
    const updates = payload.requests
      .filter((r: any) => r.updateCells)
      .map((r: any) => r.updateCells);
    expect(updates.map((r: any) => r.start.columnIndex)).toEqual([5, 8]);
    expect(
      updates.every(
        (r: any) => r.start.sheetId === 2 && r.rows[0].values.length === 1,
      ),
    ).toBe(true);
    expect(payload.requests.at(-1).appendCells.sheetId).toBe(4);
  });
  it("stores names beginning with equals as literal strings, never formulas", async () => {
    const { store, api } = mockStore();
    const before = await store.read();
    api.mockClear();
    const after = applyOperation(before.state, {
      id: "formula-op",
      type: "item.add",
      itemId: "literal",
      listId: "groceries",
      name: '=IMPORTXML("secret")',
      quantity: "",
      categoryId: "groceries-c0",
    });
    await store.commit(before, after, []);
    const payload = api.mock.calls[0][1] as any;
    const itemAppend = payload.requests.find(
      (r: any) => r.appendCells?.sheetId === 2,
    );
    expect(itemAppend.appendCells.rows[0].values[2].userEnteredValue).toEqual({
      stringValue: '=IMPORTXML("secret")',
    });
  });
});
