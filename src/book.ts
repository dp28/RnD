import { z } from "zod";

const id = z.string().regex(/^[a-zA-Z0-9_-]{1,100}$/);
const name = z.string().trim().min(1).max(200);
const date = z
  .string()
  .trim()
  .refine(
    (s) =>
      !s ||
      /^\d{4}(-(0[1-9]|1[012]))?$/.test(s) ||
      z.iso.date().safeParse(s).success,
    "Use YYYY, YYYY-MM or YYYY-MM-DD.",
  );
export const schemas = {
  People: z.object({
    id,
    name,
    email: z.string().trim().max(320),
    phone: z.string().trim().max(100),
  }),
  Addresses: z
    .object({
      id,
      personId: id,
      address: z.string().trim().max(2000),
      country: z.string().trim().max(120),
      start: date,
      end: date,
    })
    .refine((a) => a.address || a.country, "Enter an address or country.")
    .refine(
      (a) => !a.end || a.start <= a.end.padEnd(10, "9"),
      "End date precedes start date.",
    ),
  Gifts: z.object({
    id,
    personId: id,
    name,
    status: z.enum(["Planned", "Given"]),
    date,
    notes: z.string().trim().max(2000),
  }),
};
export type Table = keyof typeof schemas;
export type Entry = z.infer<(typeof schemas)[Table]>;
export type Book = { [K in Table]: z.infer<(typeof schemas)[K]>[] } & {
  setupEnabled?: boolean;
  privateGifts?: z.infer<typeof schemas.Gifts>[];
};
export const change = z.object({
  table: z.enum(["People", "Addresses", "Gifts"]),
  private: z.boolean(),
  entry: z.unknown(),
});
