import { importPKCS8, SignJWT } from "jose";
import { emptyState, seedState, type State } from "../src/model";

export interface GoogleEnv {
  GOOGLE_SERVICE_ACCOUNT_JSON: string;
  GOOGLE_SHEET_ID: string;
}
export const TABLES = {
  Lists: ["id", "name", "archived", "createdAt"],
  Categories: ["id", "listId", "name", "position"],
  Items: [
    "id",
    "listId",
    "name",
    "categoryId",
    "quantity",
    "done",
    "archived",
    "createdAt",
    "updatedAt",
  ],
  History: ["id", "name", "categoryName", "uses", "lastUsedAt"],
  Changes: ["id", "at", "actor", "operation"],
} as const;
type TableName = keyof typeof TABLES;
const stateKeys = {
  Lists: "lists",
  Categories: "categories",
  Items: "items",
  History: "history",
} as const;
type Row = Record<string, string | number | boolean>;
export type Snapshot = {
  state: State;
  applied: Set<string>;
  rows: Record<TableName, Row[]>;
  sheetIds: Record<TableName, number>;
};
const boolFields = new Set(["archived", "done"]);
const numberFields = new Set(["position", "uses"]);
const cell = (v: string | number | boolean) => ({
  userEnteredValue:
    typeof v === "boolean"
      ? { boolValue: v }
      : typeof v === "number"
        ? { numberValue: v }
        : { stringValue: String(v) },
});
export const rowData = (headers: readonly string[], row: Row) => ({
  values: headers.map((h) => cell(row[h] ?? "")),
});
export class SheetsError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export class SheetStore {
  private token?: { value: string; expires: number };
  constructor(private env: GoogleEnv) {}
  private async accessToken() {
    if (this.token && this.token.expires > Date.now() + 60_000)
      return this.token.value;
    const account = JSON.parse(this.env.GOOGLE_SERVICE_ACCOUNT_JSON);
    const key = await importPKCS8(account.private_key, "RS256");
    const jwt = await new SignJWT({
      scope: "https://www.googleapis.com/auth/spreadsheets",
    })
      .setProtectedHeader({ alg: "RS256", typ: "JWT" })
      .setIssuer(account.client_email)
      .setAudience("https://oauth2.googleapis.com/token")
      .setIssuedAt()
      .setExpirationTime("1h")
      .sign(key);
    const res = await fetch("https://oauth2.googleapis.com/token", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion: jwt,
      }),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok)
      throw new Error(
        "Google credentials were rejected. Check the service account key.",
      );
    const data = (await res.json()) as {
      access_token: string;
      expires_in: number;
    };
    this.token = {
      value: data.access_token,
      expires: Date.now() + data.expires_in * 1000,
    };
    return data.access_token;
  }
  protected async api(path: string, body?: unknown) {
    const token = await this.accessToken();
    const res = await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(this.env.GOOGLE_SHEET_ID)}${path}`,
      {
        method: body ? "POST" : "GET",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!res.ok) {
      if (res.status === 429)
        throw new SheetsError(
          res.status,
          "Google is busy. Your changes are safe on this device; sync will retry.",
        );
      if (res.status === 403 || res.status === 404)
        throw new SheetsError(
          res.status,
          "Cannot access the Sheet. Enable Sheets API and share the spreadsheet with the service account.",
        );
      throw new SheetsError(
        res.status,
        `Google Sheets request failed (${res.status}). Changes will retry safely.`,
      );
    }
    return (await res.json()) as any;
  }
  protected async metadata() {
    const data = await this.api("?fields=sheets.properties");
    return data.sheets.map((s: any) => s.properties) as {
      sheetId: number;
      title: string;
    }[];
  }
  async read(): Promise<Snapshot> {
    let sheets = await this.metadata();
    const names = Object.keys(TABLES) as TableName[];
    const present = names.filter((n) => sheets.some((s) => s.title === n));
    if (!present.length) {
      await this.initialize(sheets);
      sheets = await this.metadata();
    } else if (present.length !== names.length)
      throw new Error(
        "A required Sheet tab was removed or renamed. Restore Lists, Categories, Items, History and Changes.",
      );
    const sheetIds = Object.fromEntries(
      names.map((n) => [n, sheets.find((s) => s.title === n)!.sheetId]),
    ) as Record<TableName, number>;
    const params = new URLSearchParams({
      valueRenderOption: "UNFORMATTED_VALUE",
    });
    names.forEach((n) => params.append("ranges", `'${n}'!A:K`));
    const data = await this.api(`/values:batchGet?${params}`);
    const rows = {} as Record<TableName, Row[]>;
    names.forEach((name, index) => {
      const values = data.valueRanges[index].values || [];
      const headers = TABLES[name];
      if (headers.some((h, i) => values[0]?.[i] !== h))
        throw new Error(
          `The ${name} headers have changed. Restore the documented column headers to sync.`,
        );
      const ids = new Set<string>();
      rows[name] = values.slice(1).map((values: any[]) => {
        const row: Row = {};
        headers.forEach((key, i) => {
          const value = values[i] ?? "";
          if (boolFields.has(key)) {
            if (
              value !== "" &&
              value !== true &&
              value !== false &&
              String(value).toLowerCase() !== "true" &&
              String(value).toLowerCase() !== "false"
            )
              throw new Error(`Use TRUE or FALSE in ${name}.${key}.`);
            row[key] = value === true || String(value).toLowerCase() === "true";
          } else if (numberFields.has(key)) {
            row[key] = Number(value) || 0;
          } else row[key] = String(value);
        });
        if (Object.values(row).every((v) => v === "" || v === false || v === 0))
          return row;
        if (!row.id || ids.has(String(row.id)))
          throw new Error(
            `Every non-empty row in ${name} needs a unique id. Fix the Sheet to resume sync.`,
          );
        ids.add(String(row.id));
        if (
          name !== "History" &&
          name !== "Changes" &&
          !/^[a-zA-Z0-9_-]{1,100}$/.test(String(row.id))
        )
          throw new Error(
            `Use letters, numbers, underscores or hyphens for IDs in ${name}.`,
          );
        return row;
      });
    });
    const state = emptyState();
    Object.entries(stateKeys).forEach(([table, key]) => {
      (state[key] as unknown as Row[]) = rows[table as TableName].filter(
        (r) => r.id,
      );
    });
    // A malformed manual edit must never silently erase data on the next write.
    for (const c of state.categories)
      if (!state.lists.some((l) => l.id === c.listId))
        throw new Error(`Category ${c.name} has an unknown listId.`);
    for (const i of state.items) {
      if (
        !i.name ||
        !state.lists.some((l) => l.id === i.listId) ||
        !state.categories.some(
          (c) => c.id === i.categoryId && c.listId === i.listId,
        )
      )
        throw new Error(
          `Item ${i.name || i.id} needs a name, valid listId and matching categoryId.`,
        );
    }
    return {
      state,
      rows,
      sheetIds,
      applied: new Set(rows.Changes.map((r) => String(r.id))),
    };
  }
  private async initialize(existing: { sheetId: number }[]) {
    const requests: any[] = [];
    const seed = seedState();
    let nextId = Math.max(7100, ...existing.map((s) => s.sheetId)) + 1;
    for (const name of Object.keys(TABLES) as TableName[]) {
      const sheetId = nextId++;
      requests.push({
        addSheet: {
          properties: {
            sheetId,
            title: name,
            gridProperties: { frozenRowCount: 1 },
          },
        },
      });
      const key = stateKeys[name as keyof typeof stateKeys];
      const records: Row[] = key ? (seed[key] as unknown as Row[]) : [];
      requests.push({
        updateCells: {
          start: { sheetId, rowIndex: 0, columnIndex: 0 },
          rows: [
            { values: TABLES[name].map(cell) },
            ...records.map((r) => rowData(TABLES[name], r)),
          ],
          fields: "userEnteredValue",
        },
      });
      requests.push({
        repeatCell: {
          range: { sheetId, startRowIndex: 0, endRowIndex: 1 },
          cell: {
            userEnteredFormat: {
              textFormat: { bold: true },
              backgroundColor: { red: 0.88, green: 0.93, blue: 0.88 },
            },
          },
          fields: "userEnteredFormat",
        },
      });
      requests.push({
        updateDimensionProperties: {
          range: {
            sheetId,
            dimension: "COLUMNS",
            startIndex: 0,
            endIndex: TABLES[name].length,
          },
          properties: { pixelSize: 170 },
          fields: "pixelSize",
        },
      });
    }
    await this.api(":batchUpdate", { requests });
  }
  async commit(
    before: Snapshot,
    after: State,
    changes: { id: string; at: string; actor: string; operation: string }[],
  ) {
    const requests: any[] = [];
    for (const [table, key] of Object.entries(stateKeys)) {
      const name = table as keyof typeof stateKeys;
      const headers = TABLES[name];
      const records = after[key as keyof State] as unknown as Row[];
      const additions: Row[] = [];
      for (const row of records) {
        const rowIndex = before.rows[name].findIndex((r) => r.id === row.id);
        if (rowIndex === -1) {
          additions.push(row);
          continue;
        }
        headers.forEach((header, columnIndex) => {
          if (row[header] === before.rows[name][rowIndex][header]) return;
          requests.push({
            updateCells: {
              start: {
                sheetId: before.sheetIds[name],
                rowIndex: rowIndex + 1,
                columnIndex,
              },
              rows: [{ values: [cell(row[header] ?? "")] }],
              fields: "userEnteredValue",
            },
          });
        });
      }
      if (additions.length)
        requests.push({
          appendCells: {
            sheetId: before.sheetIds[name],
            rows: additions.map((r) => rowData(headers, r)),
            fields: "userEnteredValue",
          },
        });
    }
    if (changes.length)
      requests.push({
        appendCells: {
          sheetId: before.sheetIds.Changes,
          rows: changes.map((r) => rowData(TABLES.Changes, r)),
          fields: "userEnteredValue",
        },
      });
    if (requests.length) await this.api(":batchUpdate", { requests });
  }
}
