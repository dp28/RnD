import { z } from "zod";

const id = z
  .string()
  .min(1)
  .max(100)
  .regex(/^[a-zA-Z0-9_-]+$/);
const name = z.string().trim().min(1).max(160);
const itemPatch = z
  .object({
    name: name.optional(),
    categoryId: id.optional(),
    quantity: z.string().trim().max(60).optional(),
    done: z.boolean().optional(),
    archived: z.boolean().optional(),
  })
  .strict();
export const operationSchema = z.discriminatedUnion("type", [
  z.object({ id, type: z.literal("list.add"), listId: id, name }),
  z.object({
    id,
    type: z.literal("list.patch"),
    listId: id,
    patch: z
      .object({ name: name.optional(), archived: z.boolean().optional() })
      .strict(),
  }),
  z.object({
    id,
    type: z.literal("category.add"),
    categoryId: id,
    listId: id,
    name,
  }),
  z.object({ id, type: z.literal("category.rename"), categoryId: id, name }),
  z.object({
    id,
    type: z.literal("category.order"),
    listId: id,
    categoryIds: z.array(id).max(100),
  }),
  z.object({
    id,
    type: z.literal("item.add"),
    itemId: id,
    listId: id,
    name,
    categoryId: id,
    quantity: z.string().trim().max(60),
  }),
  z.object({ id, type: z.literal("item.patch"), itemId: id, patch: itemPatch }),
  z.object({
    id,
    type: z.literal("items.clear"),
    itemIds: z.array(id).max(500),
  }),
]);
export type Operation = z.infer<typeof operationSchema>;
export type DraftOperation = Operation extends infer O
  ? O extends Operation
    ? Omit<O, "id">
    : never
  : never;
