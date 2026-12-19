import { SheetStore, SheetsError } from "./sheets";

export type Routes = {
  shopping: string;
  people?: string;
  privateGifts: Map<string, string>;
};

export class ConfigError extends Error {}
const normalise = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase();

function spreadsheetId(value: string, row: number) {
  const id = value
    .trim()
    .match(
      /^(?:https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]+)(?:[/?#].*)?|([\w-]+))$/,
    );
  if (!id)
    throw new ConfigError(
      `Config!B${row} needs a plain Google Sheets URL or spreadsheet ID.`,
    );
  return id[1] || id[2];
}

export function parseConfig(rows: unknown[][], configId: string): Routes {
  if (
    normalise(rows[0]?.[0]) !== "feature" ||
    normalise(rows[0]?.[1]) !== "spreadsheet"
  )
    throw new ConfigError("Set Config!A1 to feature and B1 to spreadsheet.");
  const keys = new Set<string>();
  const ids = new Set([configId]);
  const routes: Routes = { shopping: "", privateGifts: new Map() };
  for (const [index, [feature, value]] of rows.slice(1).entries()) {
    const row = index + 2;
    const key = normalise(feature);
    if (!key && !value) continue;
    if (!key || keys.has(key))
      throw new ConfigError(`Config!A${row} needs a unique feature name.`);
    keys.add(key);
    if (!String(value ?? "").trim()) continue;
    const id = spreadsheetId(String(value), row);
    if (ids.has(id))
      throw new ConfigError(
        `Config!B${row} points to Config itself or a spreadsheet already used above. Use a separate file for each dataset.`,
      );
    ids.add(id);
    if (key === "shopping" || key === "people") routes[key] = id;
    else if (/^private-gifts:[^\s@]+@[^\s@]+$/.test(key))
      routes.privateGifts.set(key.slice("private-gifts:".length), id);
    else
      throw new ConfigError(
        `Unknown feature in Config!A${row}. Use shopping, people or private-gifts:email.`,
      );
  }
  if (!routes.shopping)
    throw new ConfigError(
      "Add shopping in Config column A and its existing spreadsheet URL in column B.",
    );
  return routes;
}

export function configMessage(error: unknown) {
  if (error instanceof ConfigError) return error.message;
  if (error instanceof SheetsError) {
    switch (error.status) {
      case 400:
        return "Google could not read Config!A:B. Check that the file is a native Google Sheet and the bottom tab is named Config.";
      case 403:
      case 404:
        return "Google could not open the configuration spreadsheet. Check CONFIG_SHEET_ID and share that file with the shopping service account.";
      case 429:
        return "Google Sheets is busy. Sync will retry automatically.";
      default:
        return `Google Sheets returned ${error.status} while opening Config. Sync will retry.`;
    }
  }
  return "Could not reach the configuration spreadsheet. Check the connection and Google service account credentials.";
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
    const routes = parseConfig(data.values ?? [], this.configId);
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
