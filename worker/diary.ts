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
  try {
    if (params.has("picker") && req.method === "POST")
      return await picker(params, actor, storage);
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
    const zone = params.get("zone") || "UTC";
    const today = new Intl.DateTimeFormat("sv-SE", { timeZone: zone }).format(
      new Date(),
    );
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
  const call = (path: string, body?: object) =>
    api(base + path, auth.token, body);
  if (params.get("picker") === "start") {
    const session = await call("sessions", {
      pickingConfig: { maxItemCount: "16" },
    });
    await storage.put(key, { ...auth, id: session.id });
    return reply({ url: session.pickerUri });
  }
  if (!auth.id) return fail("Start a new selection.");
  const id = encodeURIComponent(auth.id);
  if (!(await call("sessions/" + id)).mediaItemsSet)
    return fail("Finish selecting in Google Photos first.");
  const items = (await call("mediaItems?sessionId=" + id + "&pageSize=100"))
    .mediaItems;
  if (!items?.length || items.some((p: any) => p.type !== "PHOTO"))
    return fail("Select still photos only.");
  const images = [];
  for (const p of items) {
    const url = new URL(p.mediaFile.baseUrl);
    if (
      url.protocol !== "https:" ||
      !url.hostname.endsWith(".googleusercontent.com")
    )
      throw Error();
    const r = await fetch(url + "=w640-h640", {
      headers: { Authorization: "Bearer " + auth.token },
      redirect: "error",
    });
    if (!r.ok) throw Error();
    const bytes = new Uint8Array(await r.arrayBuffer());
    let s = "";
    for (let i = 0; i < bytes.length; i += 8192)
      s += String.fromCharCode(...bytes.subarray(i, i + 8192));
    images.push("data:image/jpeg;base64," + btoa(s));
  }
  return reply({ images });
}
