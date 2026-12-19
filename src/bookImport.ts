import { z } from "zod";
import { schemas, type Book } from "./book";

export const importSchema = z
  .object({
    format: z.literal("rnd-book-v1"),
    private: z.boolean(),
    People: z.array(schemas.People.strict()).min(1).max(500),
    Addresses: z.array(schemas.Addresses.strict()).max(1000),
    Gifts: z.array(schemas.Gifts.strict()).max(1000),
  })
  .strict();
export type ImportFile = z.infer<typeof importSchema>;
const key = (v: string) =>
  v.trim().normalize("NFC").replace(/\s+/g, " ").toLowerCase();

// Run identically for preview and under the Household write lock.
// A private file's people are references only. Never create shared rows from it.
export function planImport(
  data: ImportFile,
  book: Pick<Book, "People" | "Addresses" | "Gifts" | "privateGifts">,
) {
  const fail = (message: string): never => {
    throw Error(message);
  };
  if (data.private && data.Addresses.length)
    fail("Private gift files cannot contain addresses.");
  const People: Book["People"] = [],
    Addresses: Book["Addresses"] = [],
    Gifts: Book["Gifts"] = [];
  const matches: string[] = [];
  const links = new Map<string, string>();
  const used = new Set<string>();
  for (const p of data.People) {
    if (links.has(p.id) || used.has(key(p.name)))
      fail("Duplicate person in the import file.");
    used.add(key(p.name));
    const same = book.People.filter((old) => key(old.name) === key(p.name));
    const byId = book.People.find((old) => old.id === p.id);
    if (byId && key(byId.name) !== key(p.name))
      fail("A contact has changed name. Review the file before importing.");
    if (!byId && same.length > 1)
      fail(
        "Multiple existing contacts match " +
          p.name +
          ". Resolve this before importing.",
      );
    const old = byId ?? same[0];
    if (old) {
      if (
        (p.email && key(p.email) !== key(old.email)) ||
        (p.phone && p.phone !== old.phone)
      )
        fail("Contact details differ for " + p.name + ". No changes saved.");
      links.set(p.id, old.id);
      if (!byId) matches.push(old.name);
    } else {
      if (data.private)
        fail("Import shared contacts first. Missing " + p.name + ".");
      links.set(p.id, p.id);
      People.push(p);
    }
  }
  const resolve = (id: string) =>
    links.get(id) ?? fail("Missing person in file.");
  const fingerprint = (
    row: Book["Addresses"][number] | Book["Gifts"][number],
  ) =>
    JSON.stringify([
      row.personId,
      ...("address" in row
        ? [key(row.address), key(row.country), row.start, row.end]
        : [key(row.name), row.status, row.date, key(row.notes)]),
    ]);
  function append<T extends Book["Addresses"][number] | Book["Gifts"][number]>(
    input: T[],
    existing: T[],
    out: T[],
  ) {
    const ids = new Map(existing.map((row) => [row.id, row.personId]));
    const seen = new Set(existing.map(fingerprint));
    for (const item of input) {
      const row = { ...item, personId: resolve(item.personId) };
      if (ids.has(row.id) && ids.get(row.id) !== row.personId)
        fail("Record ID conflict. No changes saved.");
      if (!ids.has(row.id) && !seen.has(fingerprint(row))) out.push(row);
      ids.set(row.id, row.personId);
      seen.add(fingerprint(row));
    }
  }
  append(data.Addresses, book.Addresses, Addresses);
  append(
    data.Gifts,
    data.private ? (book.privateGifts ?? []) : book.Gifts,
    Gifts,
  );
  return { People, Addresses, Gifts, matches, links };
}
