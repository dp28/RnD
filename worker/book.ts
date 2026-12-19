import { importSchema, planImport } from "../src/bookImport";
import { schemas, change, type Table, type Entry } from "../src/book";
import { SheetStore, rowData } from "./sheets";

import type { Routes } from "./config";

class BookStore extends SheetStore {
  async load(tables: Table[], initialize = true) {
    const sheets = await this.metadata();
    const missing = tables.filter((t) => !sheets.some((s) => s.title === t));
    let next = Math.max(...sheets.map((s) => s.sheetId)) + 1;
    if (missing.length && !initialize) throw Error("missing tables");
    if (missing.length)
      await this.api(":batchUpdate", {
        requests: missing.flatMap((title) => {
          const sheetId = next++;
          sheets.push({ title, sheetId });
          return [
            {
              addSheet: {
                properties: {
                  title,
                  sheetId,
                  gridProperties: { frozenRowCount: 1 },
                },
              },
            },
            {
              appendCells: {
                sheetId,
                rows: [
                  {
                    values: Object.keys(schemas[title].shape).map(
                      (stringValue) => ({ userEnteredValue: { stringValue } }),
                    ),
                  },
                ],
                fields: "userEnteredValue",
              },
            },
          ];
        }),
      });
    const params = new URLSearchParams({
      valueRenderOption: "UNFORMATTED_VALUE",
    });
    tables.forEach((t) => params.append("ranges", t + "!A:G"));
    const data = await this.api("/values:batchGet?" + params);
    const rows: Partial<Record<Table, Entry[]>> = {};
    tables.forEach((t, i) => {
      const [header, ...values] = data.valueRanges[i].values;
      const keys = Object.keys(schemas[t].shape);
      if (keys.some((k, j) => header[j] !== k)) throw Error("headers");
      const ids = new Set();
      rows[t] = values.map((cells: unknown[]) => {
        const entry = schemas[t].parse(
          Object.fromEntries(keys.map((k, j) => [k, String(cells[j] ?? "")])),
        );
        if (ids.has(entry.id)) throw Error("duplicate");
        ids.add(entry.id);
        return entry;
      });
    });
    return {
      rows,
      append: async (plan: ReturnType<typeof planImport>) => {
        const requests = [];
        for (const table of tables) {
          const records: Entry[] = plan[table];
          if (!records.length) continue;
          requests.push({
            appendCells: {
              sheetId: sheets.find((s) => s.title === table)!.sheetId,
              rows: records.map((row) =>
                rowData(Object.keys(schemas[table].shape), row),
              ),
              fields: "userEnteredValue",
            },
          });
        }
        if (requests.length) await this.api(":batchUpdate", { requests });
        for (const table of tables) rows[table]!.push(...plan[table]);
      },
      save: async (table: Table, entry: Entry) => {
        const records = rows[table]!;
        const index = records.findIndex((r) => r.id === entry.id);
        const sheetId = sheets.find((s) => s.title === table)!.sheetId;
        const cells = {
          rows: [rowData(Object.keys(schemas[table].shape), entry)],
          fields: "userEnteredValue",
        };
        if (index >= 0) {
          const old = records[index];
          if (
            "personId" in old &&
            "personId" in entry &&
            old.personId !== entry.personId
          )
            return false;
          await this.api(":batchUpdate", {
            requests: [
              {
                updateCells: {
                  ...cells,
                  start: { sheetId, rowIndex: index + 1, columnIndex: 0 },
                },
              },
            ],
          });
          records[index] = entry;
        } else {
          await this.api(":batchUpdate", {
            requests: [{ appendCells: { sheetId, ...cells } }],
          });
          records.push(entry);
        }
        return true;
      },
    };
  }
}
const reply = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
export async function bookRequest(
  request: Request,
  GOOGLE_SERVICE_ACCOUNT_JSON: string,
  routes: Routes,
  setupEnabled = false,
  management?: "list" | "preview" | "import",
) {
  try {
    const actor = request.headers.get("X-RnD-Actor");
    if (!actor) return reply({}, 401);
    const bookId = routes.people;
    if (!bookId || !/^[\w-]+$/.test(bookId) || bookId === routes.shopping)
      return reply(
        { error: "Configure the people spreadsheet in Config." },
        503,
      );
    const id = routes.privateGifts.get(actor);
    let action = null;
    let incoming = null;
    if (request.method === "POST") {
      const raw = await request.text();
      if (raw.length > 750000) return reply({}, 413);
      const input = JSON.parse(raw);
      if (input?.format) {
        const parsed = importSchema.safeParse(input);
        if (!parsed.success) return reply({}, 400);
        incoming = parsed.data;
        if (incoming.private && !id) return reply({}, 403);
      } else action = change.parse(input);
    }
    if (action?.private && (!id || action.table !== "Gifts"))
      return reply({}, 403);
    const [shared, personal] = await Promise.all([
      new BookStore({
        GOOGLE_SERVICE_ACCOUNT_JSON,
        GOOGLE_SHEET_ID: bookId,
      }).load(["People", "Addresses", "Gifts"], !management),
      id
        ? new BookStore({
            GOOGLE_SERVICE_ACCOUNT_JSON,
            GOOGLE_SHEET_ID: id,
          }).load(["Gifts"], !management)
        : undefined,
    ]);
    if (management === "list")
      return reply(personal ? { Gifts: personal.rows.Gifts } : shared.rows);
    if (management && !incoming) return reply({}, 400);
    if (incoming) {
      let plan;
      try {
        plan = planImport(incoming, {
          ...shared.rows,
          privateGifts: personal?.rows.Gifts,
        } as import("../src/book").Book);
      } catch {
        return reply({}, 409);
      }
      if (management !== "preview")
        await (incoming.private ? personal! : shared).append(plan);
      if (management)
        return reply({
          action: management,
          private: incoming.private,
          People: plan.People.length,
          Addresses: plan.Addresses.length,
          Gifts: plan.Gifts.length,
        });
    }
    if (action) {
      const parsed = schemas[action.table].safeParse(action.entry);
      if (!parsed.success) return reply({}, 400);
      const entry = parsed.data;
      if (
        "personId" in entry &&
        !shared.rows.People!.some((p) => p.id === entry.personId)
      )
        return reply({}, 409);
      if (
        !(await (action.private ? personal! : shared).save(action.table, entry))
      )
        return reply({}, 409);
    }
    return reply({
      ...shared.rows,
      setupEnabled,
      privateGifts: personal?.rows.Gifts,
    });
  } catch {
    return reply(
      { error: "Check spreadsheet access, columns and records." },
      503,
    );
  }
}
