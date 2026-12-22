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
  organisation?: Record<string, Organisation>;
  privateGifts?: z.infer<typeof schemas.Gifts>[];
};
export const change = z.object({
  table: z.enum(["People", "Addresses", "Gifts"]),
  private: z.boolean(),
  entry: z.unknown(),
});

export const groupKinds = ["Nuclear family", "Wider family", "Group"] as const;
export const organisation = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.enum(groupKinds), members: z.array(id).max(400) }),
  z.strictObject({ kind: z.literal("Alias"), target: id }),
]);
export type Organisation = z.infer<typeof organisation>;
export type Group = Exclude<Organisation, { kind: "Alias" }>;
export const organise = z.strictObject({
  action: z.literal("organise"),
  id,
  name,
  previous: organisation.optional(),
  value: organisation,
});
export function directory(book: Book) {
  const data = new Map(Object.entries(book.organisation ?? {}));
  function resolve(id: string) {
    const seen = new Set<string>();
    for (;;) {
      const row = data.get(id);
      if (!row || row.kind !== "Alias") return id;
      if (seen.has(id)) throw Error("Circular alias");
      seen.add(id);
      id = row.target;
    }
  }
  const visible = book.People.filter((p) => resolve(p.id) === p.id);
  const people = visible.filter((p) => !data.has(p.id));
  function group(id: string) {
    const row = data.get(id);
    if (row && row.kind !== "Alias")
      return { ...row, members: [...new Set(row.members.map(resolve))] };
  }
  const groups = visible.filter((p) => group(p.id));
  const aliases = (id: string) =>
    book.People.filter((p) => p.id !== id && resolve(p.id) === id);
  return { resolve, visible, people, groups, group, aliases };
}
export function validOrganisation(book: Book, cmd: z.infer<typeof organise>) {
  const { value, id } = cmd;
  const old = book.organisation?.[id];
  if (JSON.stringify(old) !== JSON.stringify(cmd.previous)) return false;
  const { people, groups, group, aliases } = directory(book);
  const exists = (who: string) => people.some((p) => p.id === who);
  if (value.kind === "Alias")
    return exists(id) && exists(value.target) && id !== value.target;
  if (
    old?.kind === "Alias" ||
    aliases(id).length ||
    groups.some((p) => group(p.id)?.members.includes(id))
  )
    return false;
  return (
    new Set(value.members).size === value.members.length &&
    value.members.every((m) => m !== id && exists(m))
  );
}
