import { searchDiary, searchTerms } from "../src/diarySearch";
import { entry, blank, mutation, question, type Entry } from "../src/diary";
import { z } from "zod";
import type { Env } from "./index";
import { setupEnabled } from "./setup";

const reply = (body: unknown, status = 200) =>
  Response.json(body, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });
const fail = (error: string, status = 400) => reply({ error }, status);
async function api(url: string, token: string, body?: object) {
  const r = await fetch(url, {
    headers: {
      Authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    method: body ? "POST" : "GET",
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(15000),
  });
  if (!r.ok) throw Error();
  return (await r.json()) as any;
}
function cells(e: Entry) {
  return [
    e.date,
    e.text,
    e.updated,
    e.location,
    JSON.stringify(e.answers),
    ...e.photos.map((p) => JSON.stringify(p)),
  ];
}
export async function diaryRequest(
  req: Request,
  env: Env,
  storage: DurableObjectStorage,
) {
  const actor = req.headers.get("X-RnD-Actor");
  if (!actor) return fail("Sign in again.", 401);
  const link = await storage.get<{ id: string; refresh: string }>(
    "diary:" + actor,
  );
  if (!link)
    return req.method === "POST"
      ? fail("Reconnect your diary.", 403)
      : reply({ connect: true, enabled: setupEnabled(env), actor });
  const params = new URL(req.url).searchParams;
  if (req.method === "POST" && req.headers.get("X-Diary-Owner") !== actor)
    return fail("Account changed. Reopen your diary.", 403);
  if (params.has("picker") && req.method === "POST") {
    try {
      return await picker(params, actor, storage);
    } catch (e) {
      // Never return provider messages, access tokens or media URLs to the client.
      if (e instanceof PhotosError) {
        if (
          e.status === 401 ||
          e.reason === "ACCESS_TOKEN_SCOPE_INSUFFICIENT"
        ) {
          await storage.delete("photos:" + actor);
          return reply({
            authorize: true,
            error:
              "Reconnect Google Photos and allow access to selected photos.",
          });
        }
        if (
          e.reason === "SERVICE_DISABLED" ||
          e.reason === "accessNotConfigured"
        )
          return fail(
            "Google Photos Picker API is disabled. Enable it in the Google Cloud project for RnD, then try again.",
            403,
          );
        if (e.status === 429)
          return fail(
            "Google Photos has reached its request limit. Try again later.",
            429,
          );
        if (e.status === 404 || e.status === 410)
          return fail(
            "Google Photos selection expired. Cancel and choose photos again.",
            410,
          );
        if (e.status === 403)
          return fail(
            "Google Photos denied access. Check the Photos Picker API and your account permissions.",
            403,
          );
        return fail(
          "Google Photos could not " +
            e.stage +
            " (HTTP " +
            e.status +
            "). Try again.",
          502,
        );
      }
      return fail(
        "Could not reach Google Photos. Try again or choose photos from your device.",
        502,
      );
    }
  }
  try {
    const auth = await fetch("https://oauth2.googleapis.com/token", {
      signal: AbortSignal.timeout(12000),
      method: "POST",
      body: new URLSearchParams({
        client_id: env.GOOGLE_OAUTH_CLIENT_ID!,
        client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
        refresh_token: link.refresh,
        grant_type: "refresh_token",
      }),
    });
    if (!auth.ok)
      return fail("Reconnect Google Drive to open this diary.", 403);
    const token = ((await auth.json()) as any).access_token;
    const file = await api(
      "https://www.googleapis.com/drive/v3/files/" +
        link.id +
        "?fields=shared,trashed,ownedByMe,owners(emailAddress)",
      token,
    );
    if (
      file.shared !== false ||
      file.trashed ||
      !file.ownedByMe ||
      file.owners?.[0]?.emailAddress?.toLowerCase() !== actor
    )
      return fail(
        "Diary locked. Restrict the file to your account in Google Drive.",
        403,
      );
    const sheet = (path: string, body?: object) =>
      api(
        "https://sheets.googleapis.com/v4/spreadsheets/" + link.id + path,
        token,
        body,
      );
    const zone = params.get("zone") || "UTC";
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(
      new Date(),
    );
    if (req.method === "POST" && params.has("search")) {
      const raw = await req.text();
      if (raw.length > 2048) return fail("Search is too long.", 413);
      const input = z
        .object({ query: z.string().trim().min(1).max(160) })
        .safeParse(JSON.parse(raw));
      if (!input.success) return fail("Enter up to 160 characters.");
      const terms = searchTerms(input.data.query);
      if (!terms.length || terms.length > 12)
        return fail("Enter between 1 and 12 search terms.");
      // Skip the header and question row. Never load photo data for a search.
      const { values = [] } = await sheet("/values/Diary!A3:B");
      return reply({ matches: searchDiary(values, terms, today) });
    }
    const {
      valueRanges: [index, settings],
    } = await sheet("/values:batchGet?ranges=Diary!A:A&ranges=Diary!B2:C2");
    const [header, marker, ...dates] = index.values.map((r: string[]) => r[0]);
    if (
      header !== "Date" ||
      (marker && marker !== "Questions") ||
      new Set(dates).size !== dates.length ||
      dates.some((d: string) => !z.iso.date().safeParse(d).success)
    )
      return fail(
        "Check the Diary sheet layout and duplicate dates before continuing.",
      );
    const [raw = "[]", revision = ""] = settings.values?.[0] ?? [];
    const questions = question.array().parse(JSON.parse(raw));
    const read = async (i: number) => {
      const [
        date,
        text = "",
        updated = "",
        location = "",
        answers = "{}",
        ...photos
      ] = (await sheet("/values/Diary!A" + i + ":U" + i)).values[0];
      return entry.parse({
        date,
        text,
        updated,
        location,
        answers: JSON.parse(answers),
        photos: photos.filter(Boolean).map((s: string) => JSON.parse(s)),
      });
    };
    const date = params.get("date") || today;
    if (!z.iso.date().safeParse(date).success || date > today)
      return fail("Choose today or an earlier date.");
    const i = dates.indexOf(date) + 3;
    if (req.method === "GET") {
      const selected = i >= 3 ? await read(i) : blank(date);
      if (selected.date !== date)
        return fail("Dates changed. Reload your diary.", 409);
      return reply({
        actor,
        dates: dates.filter((d: string) => d <= today),
        questions,
        revision,
        entry: selected,
        url: "https://docs.google.com/spreadsheets/d/" + link.id + "/edit",
      });
    }
    const body = await req.text();
    if (body.length > 1800000) return fail("Import a smaller file.", 413);
    const result = mutation.safeParse(JSON.parse(body));
    if (!result.success) return fail("Check the fields and photo limits.");
    const op = result.data;
    let start = dates.length + 3,
      rows: string[][];
    const stamp = new Date().toISOString();
    if (op.type === "settings") {
      if (revision !== op.revision)
        return fail("Questions changed. Reopen the diary.", 409);
      start = 2;
      rows = [["Questions", JSON.stringify(op.questions), stamp]];
    } else if (op.type === "import") {
      const seen = new Set(dates);
      for (const row of op.rows) {
        if (seen.has(row.date) || row.date > today)
          return fail(
            "Duplicate, existing or future date: " +
              row.date +
              ". Nothing imported.",
            409,
          );
        seen.add(row.date);
      }
      rows = op.rows
        .sort((a, b) => a.date.localeCompare(b.date))
        .map((r) => cells({ ...blank(r.date), ...r }));
    } else {
      if (op.entry.date !== date) return fail("Date mismatch.");
      const old = i >= 3 ? await read(i) : blank(date);
      if (old.updated !== op.entry.updated || old.date !== date)
        return fail("Entry changed. Reopen before saving.", 409);
      if (
        !op.entry.text.trim() &&
        !op.entry.photos.length &&
        !Object.values(op.entry.answers).some(Boolean)
      )
        return fail("Write something, answer a question or add a photo.");
      if (i >= 3) start = i;
      rows = [cells({ ...op.entry, updated: stamp })];
    }
    if (rows.some((row) => row.some((v) => v.length > 49000)))
      return fail("Response too long.");
    // appendCells expands the grid. Reserve row two for settings on first append.
    const data = rows.map((row) => ({
      values: row.map((stringValue) => ({ userEnteredValue: { stringValue } })),
    }));
    if (!marker && start === 3)
      data.unshift({
        values: [{ userEnteredValue: { stringValue: "Questions" } }],
      });
    const requests =
      start === dates.length + 3
        ? [
            {
              appendCells: {
                sheetId: 0,
                rows: data,
                fields: "userEnteredValue",
              },
            },
          ]
        : [
            {
              updateCells: {
                range: {
                  sheetId: 0,
                  startRowIndex: start - 1,
                  endRowIndex: start,
                  startColumnIndex: 0,
                  endColumnIndex: 21,
                },
                rows: data,
                fields: "userEnteredValue",
              },
            },
          ];
    await sheet(":batchUpdate", { requests });
    return reply({ saved: true });
  } catch {
    return fail(
      "Could not access your private diary. Check Google access and try again.",
      503,
    );
  }
}
class PhotosError extends Error {
  constructor(
    readonly stage: string,
    readonly status: number,
    readonly reason?: string,
  ) {
    super(stage);
  }
}
async function picker(
  params: URLSearchParams,
  actor: string,
  storage: DurableObjectStorage,
) {
  const key = "photos:" + actor;
  const auth = await storage.get<{ token: string; until: number; id?: string }>(
    key,
  );
  if (!auth || auth.until < Date.now()) return reply({ authorize: true });
  const base = "https://photospicker.googleapis.com/v1/";
  const headers = { Authorization: "Bearer " + auth.token };
  async function call(stage: string, path: string, body?: object) {
    const response = await fetch(base + path, {
      method: body ? "POST" : "GET",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15000),
    });
    const result = (await response.json().catch(() => null)) as any;
    if (!response.ok) {
      const error = result?.error;
      throw new PhotosError(
        stage,
        response.status,
        error?.details?.find((v: any) => v.reason)?.reason ??
          error?.errors?.[0]?.reason,
      );
    }
    return result;
  }
  if (params.get("picker") === "start") {
    const session = await call("open the picker", "sessions", {});
    if (!session?.id || !session.pickerUri?.startsWith("https://"))
      throw Error();
    await storage.put(key, { ...auth, id: session.id });
    return reply({ url: session.pickerUri });
  }
  if (!auth.id) return fail("Start a new selection.");
  const id = encodeURIComponent(auth.id);
  if (!(await call("check the selection", "sessions/" + id)).mediaItemsSet)
    return fail("Finish selecting in Google Photos first.");
  const page = await call(
    "list your selection",
    "mediaItems?sessionId=" + id + "&pageSize=100",
  );
  const items = page.mediaItems;
  if (page.nextPageToken || items?.length > 16)
    return fail("Select up to 16 photos. Cancel and choose again.");
  if (!items?.length || items.some((p: any) => p.type !== "PHOTO"))
    return fail("Select still photos only. Cancel and choose again.");
  const images = [];
  for (const p of items) {
    const url = new URL(p.mediaFile.baseUrl);
    if (
      url.protocol !== "https:" ||
      !url.hostname.endsWith(".googleusercontent.com")
    )
      return fail("Google Photos returned an unsupported photo link.", 502);
    const r = await fetch(url + "=w640-h640", {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!r.ok) throw new PhotosError("download a preview", r.status);
    const bytes = new Uint8Array(await r.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 8192)
      s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    images.push("data:image/jpeg;base64," + btoa(s));
  }
  return reply({ images });
}
