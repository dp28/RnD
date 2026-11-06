import type { Operation } from "./operations";
export type { Operation, DraftOperation } from "./operations";

export const DEFAULT_CATEGORIES = [
  "Fruit & veg",
  "Bakery",
  "Dairy & eggs",
  "Meat & fish",
  "Cupboard",
  "Frozen",
  "Drinks",
  "Household",
  "Other",
];
export type List = {
  id: string;
  name: string;
  archived: boolean;
  createdAt: string;
};
export type Category = {
  id: string;
  listId: string;
  name: string;
  position: number;
};
export type Item = {
  id: string;
  listId: string;
  name: string;
  categoryId: string;
  quantity: string;
  done: boolean;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
};
export type History = {
  id: string;
  name: string;
  categoryName: string;
  uses: number;
  lastUsedAt: string;
};
export type State = {
  lists: List[];
  categories: Category[];
  items: Item[];
  history: History[];
};
export const emptyState = (): State => ({
  lists: [],
  categories: [],
  items: [],
  history: [],
});
export function normalize(value: string) {
  return value.trim().toLocaleLowerCase("en-GB").replace(/\s+/g, " ");
}
export function applyOperation(
  input: State,
  op: Operation,
  now = new Date().toISOString(),
): State {
  const s = structuredClone(input);
  const list = (listId: string) => {
    const l = s.lists.find((l) => l.id === listId);
    if (!l || l.archived)
      throw new Error(
        "This list is archived or no longer exists. Restore it before adding items.",
      );
    return l;
  };
  const category = (categoryId: string, listId: string) => {
    if (!s.categories.some((c) => c.id === categoryId && c.listId === listId))
      throw new Error("Choose a category that belongs to this list.");
  };
  const remember = (item: Item) => {
    const key = normalize(item.name);
    const categoryName =
      s.categories.find((c) => c.id === item.categoryId)?.name || "Other";
    const h = s.history.find((h) => h.id === key);
    if (h) {
      h.name = item.name;
      h.categoryName = categoryName;
      h.uses += 1;
      h.lastUsedAt = now;
    } else
      s.history.push({
        id: key,
        name: item.name,
        categoryName,
        uses: 1,
        lastUsedAt: now,
      });
  };
  switch (op.type) {
    case "list.add":
      if (s.lists.some((l) => l.id === op.listId)) break;
      s.lists.push({
        id: op.listId,
        name: op.name,
        archived: false,
        createdAt: now,
      });
      DEFAULT_CATEGORIES.forEach((name, position) =>
        s.categories.push({
          id: `${op.listId}-c${position}`,
          listId: op.listId,
          name,
          position,
        }),
      );
      break;
    case "list.patch": {
      const l = s.lists.find((l) => l.id === op.listId);
      if (!l) throw new Error("List not found.");
      if (
        op.patch.archived &&
        !l.archived &&
        s.lists.filter((l) => !l.archived).length <= 1
      )
        throw new Error("Keep at least one active list.");
      Object.assign(l, op.patch);
      break;
    }
    case "category.add":
      list(op.listId);
      if (!s.categories.some((c) => c.id === op.categoryId))
        s.categories.push({
          id: op.categoryId,
          listId: op.listId,
          name: op.name,
          position:
            Math.max(
              -1,
              ...s.categories
                .filter((c) => c.listId === op.listId)
                .map((c) => c.position),
            ) + 1,
        });
      break;
    case "category.rename": {
      const c = s.categories.find((c) => c.id === op.categoryId);
      if (!c) throw new Error("Category not found.");
      c.name = op.name;
      break;
    }
    case "category.order": {
      list(op.listId);
      const categories = s.categories
        .filter((c) => c.listId === op.listId)
        .sort((a, b) => a.position - b.position);
      const ids = [
        ...new Set([...op.categoryIds, ...categories.map((c) => c.id)]),
      ];
      ids.forEach((id, position) => {
        const c = categories.find((c) => c.id === id);
        if (c) c.position = position;
      });
      break;
    }
    case "item.add": {
      list(op.listId);
      category(op.categoryId, op.listId);
      if (s.items.some((i) => i.id === op.itemId)) break;
      const item: Item = {
        id: op.itemId,
        listId: op.listId,
        name: op.name,
        categoryId: op.categoryId,
        quantity: op.quantity,
        done: false,
        archived: false,
        createdAt: now,
        updatedAt: now,
      };
      s.items.push(item);
      remember(item);
      break;
    }
    case "item.patch": {
      const item = s.items.find((i) => i.id === op.itemId);
      if (!item)
        throw new Error(
          "Item no longer exists. It may have been deleted in Sheets.",
        );
      if (op.patch.categoryId) category(op.patch.categoryId, item.listId);
      Object.assign(item, op.patch, { updatedAt: now });
      if (op.patch.name || op.patch.categoryId) remember(item);
      break;
    }
    case "items.clear":
      s.items.forEach((i) => {
        if (op.itemIds.includes(i.id) && i.done && !i.archived) {
          i.archived = true;
          i.updatedAt = now;
        }
      });
      break;
  }
  return s;
}
const vocabulary: Record<string, string[]> = {
  "Fruit & veg": [
    "apple",
    "banana",
    "carrot",
    "onion",
    "potato",
    "tomato",
    "lettuce",
    "salad",
    "avocado",
    "lemon",
    "lime",
    "berry",
    "berries",
    "broccoli",
    "pepper",
    "garlic",
    "spinach",
    "mushroom",
    "cucumber",
    "orange",
    "grape",
    "pear",
    "fruit",
    "veg",
  ],
  Bakery: [
    "bread",
    "bagel",
    "croissant",
    "bun",
    "roll",
    "tortilla",
    "pitta",
    "sourdough",
  ],
  "Dairy & eggs": [
    "milk",
    "egg",
    "cheese",
    "yogurt",
    "yoghurt",
    "butter",
    "cream",
  ],
  "Meat & fish": [
    "chicken",
    "beef",
    "pork",
    "bacon",
    "salmon",
    "tuna",
    "fish",
    "sausage",
    "mince",
    "prawn",
    "turkey",
    "lamb",
  ],
  Cupboard: [
    "pasta",
    "rice",
    "flour",
    "sugar",
    "salt",
    "oil",
    "cereal",
    "oats",
    "beans",
    "lentil",
    "sauce",
    "soup",
    "chocolate",
    "biscuit",
    "crisps",
    "coffee",
    "tea",
  ],
  Frozen: ["frozen", "ice cream", "ice cubes"],
  Drinks: ["juice", "water", "cola", "beer", "wine", "lemonade", "squash"],
  Household: [
    "toilet",
    "washing",
    "detergent",
    "soap",
    "shampoo",
    "toothpaste",
    "bin bag",
    "kitchen roll",
    "cleaner",
    "sponge",
    "foil",
  ],
};
export function suggestCategory(
  name: string,
  history: History[],
): { name: string; source: "history" | "dictionary" | "unknown" } {
  const key = normalize(name);
  const remembered = history.find(
    (h) => h.id === key || normalize(h.name) === key,
  );
  if (remembered) return { name: remembered.categoryName, source: "history" };
  // Give explicit frozen descriptions priority over ingredients (e.g. frozen peas).
  if (/\bfrozen\b|\bice cream\b|\bice cubes\b/.test(key))
    return { name: "Frozen", source: "dictionary" };
  for (const [categoryName, words] of Object.entries(vocabulary)) {
    if (
      words.some((word) => new RegExp(`\\b${word}(?:s|es)?\\b`, "i").test(key))
    )
      return { name: categoryName, source: "dictionary" };
  }
  return { name: "Other", source: "unknown" };
}
export function seedState(): State {
  return applyOperation(
    emptyState(),
    {
      id: "initial-groceries",
      type: "list.add",
      listId: "groceries",
      name: "Groceries",
    },
    "2026-01-01T00:00:00.000Z",
  );
}
