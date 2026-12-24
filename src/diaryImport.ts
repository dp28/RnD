import { imported, type Imported } from "./diary";

// Preserve quoted line breaks, escaped quotes and whitespace inside entries.
export function parseDiaryCSV(source: string) {
  const records: string[][] = [];
  let row: string[] = [],
    field = "",
    quoted = false;
  const input = source.replace(/^\uFEFF/, "");
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (c === '"') {
      if (quoted && input[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === "," || c === "\r" || c === "\n")) {
      row.push(field);
      field = "";
      if (c !== ",") {
        if (c === "\r" && input[i + 1] === "\n") i++;
        records.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted) throw Error("Unclosed quotes in CSV.");
  if (row.length || field) records.push([...row, field]);
  if (records.shift()?.join(",") !== "Date,Entry,Last updated")
    throw Error("Expected Date, Entry and Last updated columns.");
  const rows: Imported[] = [];
  for (const [index, values] of records.entries()) {
    if (!values.some((v) => v.trim())) continue;
    const [date, text, updated] = values;
    if (values.length !== 3) throw Error("Check record " + (index + 2));
    if (text.trim())
      rows.push(
        imported.parse({ date: date.trim(), text, updated: updated.trim() }),
      );
  }
  return rows;
}
export function review(rows: Imported[]) {
  const groups = new Map<string, Imported[]>();
  for (const row of rows) {
    const versions = groups.get(row.date) ?? [];
    versions.push(row);
    groups.set(row.date, versions);
  }
  const unique: Imported[] = [],
    conflicts: Imported[][] = [];
  for (const versions of groups.values()) {
    if (versions.length === 1) unique.push(...versions);
    else
      conflicts.push(
        versions.sort((a, b) => b.updated.localeCompare(a.updated)),
      );
  }
  return { unique, conflicts };
}
