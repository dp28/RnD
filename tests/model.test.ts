import { describe, expect, it } from "vitest";
import { applyOperation, seedState, suggestCategory } from "../src/model";
import { operationSchema } from "../src/operations";

const add = (id = "milk") => ({
  id: `op-${id}`,
  type: "item.add" as const,
  itemId: id,
  listId: "groceries",
  name: "Milk",
  quantity: "2 pints",
  categoryId: "groceries-c2",
});
describe("offline merge model", () => {
  it("adds once by stable item ID and remembers the category", () => {
    const first = applyOperation(seedState(), add());
    const retry = applyOperation(first, add());
    expect(retry.items).toHaveLength(1);
    expect(retry.history[0]).toMatchObject({
      name: "Milk",
      categoryName: "Dairy & eggs",
      uses: 1,
    });
  });
  it("merges independent fields from two devices", () => {
    let state = applyOperation(seedState(), add());
    state = applyOperation(state, {
      id: "wife-edit",
      type: "item.patch",
      itemId: "milk",
      patch: { quantity: "4 pints" },
    });
    state = applyOperation(state, {
      id: "husband-edit",
      type: "item.patch",
      itemId: "milk",
      patch: { done: true },
    });
    expect(state.items[0]).toMatchObject({ quantity: "4 pints", done: true });
  });
  it("clear affects only the observed IDs that remain completed", () => {
    let state = applyOperation(seedState(), add());
    state = applyOperation(state, add("bread"));
    state = applyOperation(state, {
      id: "complete",
      type: "item.patch",
      itemId: "milk",
      patch: { done: true },
    });
    state = applyOperation(state, {
      id: "uncomplete",
      type: "item.patch",
      itemId: "milk",
      patch: { done: false },
    });
    state = applyOperation(state, {
      id: "clear",
      type: "items.clear",
      itemIds: ["milk"],
    });
    expect(state.items.every((i) => !i.archived)).toBe(true);
    state = applyOperation(state, {
      id: "complete-again",
      type: "item.patch",
      itemId: "milk",
      patch: { done: true },
    });
    state = applyOperation(state, {
      id: "clear-again",
      type: "items.clear",
      itemIds: ["milk"],
    });
    expect(state.items.find((i) => i.id === "milk")?.archived).toBe(true);
    expect(state.items.find((i) => i.id === "bread")?.archived).toBe(false);
    expect(state.history).toHaveLength(1);
  });
  it("reordering preserves categories added by the other device", () => {
    let state = applyOperation(seedState(), {
      id: "new-category",
      type: "category.add",
      categoryId: "pet",
      listId: "groceries",
      name: "Pets",
    });
    state = applyOperation(state, {
      id: "order",
      type: "category.order",
      listId: "groceries",
      categoryIds: ["groceries-c8", "groceries-c0"],
    });
    const ordered = state.categories.sort((a, b) => a.position - b.position);
    expect(ordered[0].name).toBe("Other");
    expect(ordered.at(-1)?.name).toBe("Pets");
    expect(new Set(ordered.map((c) => c.position)).size).toBe(ordered.length);
  });
  it("rejects references to another list and missing/deleted items", () => {
    const state = applyOperation(seedState(), {
      id: "weekend-op",
      type: "list.add",
      listId: "weekend",
      name: "Weekend",
    });
    expect(() =>
      applyOperation(state, { ...add(), categoryId: "weekend-c0" }),
    ).toThrow("belongs");
    expect(() =>
      applyOperation(state, {
        id: "missing",
        type: "item.patch",
        itemId: "gone",
        patch: { name: "Bread" },
      }),
    ).toThrow("deleted");
  });
  it("uses history before rules and supports offline grocery rules", () => {
    expect(
      suggestCategory("milk", [
        {
          id: "milk",
          name: "Milk",
          categoryName: "Baby",
          uses: 2,
          lastUsedAt: "",
        },
      ]),
    ).toMatchObject({ name: "Baby", source: "history" });
    expect(suggestCategory("Frozen chicken", [])).toMatchObject({
      name: "Frozen",
    });
    expect(suggestCategory("Bananas", [])).toMatchObject({
      name: "Fruit & veg",
    });
    expect(suggestCategory("Wallpaper", [])).toMatchObject({
      name: "Other",
      source: "unknown",
    });
  });
  it("validates remote input and rejects extra patch fields", () => {
    expect(
      operationSchema.safeParse({
        id: "o",
        type: "item.patch",
        itemId: "i",
        patch: { listId: "another-list" },
      }).success,
    ).toBe(false);
    expect(operationSchema.safeParse({ ...add(), name: " " }).success).toBe(
      false,
    );
  });
});
