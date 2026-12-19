import { SheetStore } from "./sheets";

export type Routes = {
  shopping: string;
  people?: string;
  privateGifts: Map<string, string>;
};

function spreadsheetId(value: string) {
  const id = value
    .trim()
    .match(
      /^(?:https:\/\/docs\.google\.com\/spreadsheets\/d\/([\w-]+)(?:[/?#].*)?|([\w-]+))$/,
    );
  if (!id) throw Error("Invalid spreadsheet ID");
  return id[1] || id[2];
}

export function parseConfig(rows: unknown[][], configId: string): Routes {
  if (rows[0]?.[0] !== "feature" || rows[0]?.[1] !== "spreadsheet")
    throw Error("Invalid Config headers");
  const keys = new Set<string>();
  const ids = new Set([configId]);
  const routes: Routes = { shopping: "", privateGifts: new Map() };
  for (const [feature, value] of rows.slice(1)) {
    const key = String(feature ?? "")
      .trim()
      .toLowerCase();
    if (!key && !value) continue;
    if (!key || keys.has(key)) throw Error("Invalid or duplicate feature");
    keys.add(key);
    if (!String(value ?? "").trim()) continue;
    const id = spreadsheetId(String(value));
    if (ids.has(id)) throw Error("Each dataset needs its own spreadsheet");
    ids.add(id);
    if (key === "shopping" || key === "people") routes[key] = id;
    else if (/^private-gifts:[^\s@]+@[^\s@]+$/.test(key))
      routes.privateGifts.set(key.slice("private-gifts:".length), id);
    else throw Error("Unknown feature");
  }
  if (!routes.shopping) throw Error("Missing shopping spreadsheet");
  return routes;
}

export class ConfigStore extends SheetStore {
  private cached?: { at: number; routes: Routes };
  constructor(
    credentials: string,
    private configId: string,
  ) {
    super({
      GOOGLE_SERVICE_ACCOUNT_JSON: credentials,
      GOOGLE_SHEET_ID: configId,
    });
  }
  async routes(refresh: boolean) {
    if (!refresh && this.cached && Date.now() - this.cached.at < 30000)
      return this.cached.routes;
    this.cached = undefined;
    const data = await this.api("/values/Config!A:B");
    const routes = parseConfig(data.values, this.configId);
    this.cached = { at: Date.now(), routes };
    return routes;
  }

  // Household serialises these writes. Re-read after consent in case a link
  // was added manually while Google was open.
  async connect(key: string, id: string) {
    this.cached = undefined;
    const { values: rows } = await this.api("/values/Config!A:B");
    parseConfig(rows, this.configId);
    const index = rows.findIndex(
      (row: unknown[]) => String(row[0]).trim().toLowerCase() === key,
    );
    if (index >= 0 && rows[index][1]) throw Error("Already linked");
    const next = [...rows];
    next[index < 0 ? rows.length : index] = [key, id];
    parseConfig(next, this.configId);
    const sheet = (await this.metadata()).find((s) => s.title === "Config");
    if (!sheet) throw Error("Missing Config");
    const cells = {
      sheetId: sheet.sheetId,
      fields: "userEnteredValue",
      rows: [
        {
          values: (index < 0 ? [key, id] : [id]).map((stringValue) => ({
            userEnteredValue: { stringValue },
          })),
        },
      ],
    };
    const request =
      index < 0
        ? { appendCells: cells }
        : {
            updateCells: {
              rows: cells.rows,
              fields: cells.fields,
              start: {
                sheetId: sheet.sheetId,
                rowIndex: index,
                columnIndex: 1,
              },
            },
          };
    await this.api(":batchUpdate", { requests: [request] });
  }
}
