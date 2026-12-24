import { base64url } from "jose";
import type { ConfigStore } from "./config";
import type { Env } from "./index";

type Feature = "people" | "private-gifts" | "diary" | "photos";
type Attempt = {
  state: string;
  verifier: string;
  feature: Feature;
  expires: number;
  origin: string;
};
export const callbackPath = "/api/setup/callback";
export function setupEnabled(env: Env) {
  return !!(
    env.CONFIG_SHEET_ID &&
    env.GOOGLE_OAUTH_CLIENT_ID &&
    env.GOOGLE_OAUTH_CLIENT_SECRET
  );
}
function finish(message: string) {
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>RnD · Google Sheets</title><body style="font:17px/1.6 system-ui;color:#254637;background:#f6f5f0;margin:10vh auto;padding:24px;max-width:420px"><h2>RnD</h2><p>${message}</p><p>Return to RnD and select <b>Check connection</b>. Your draft stays in the original tab.</p></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'",
      },
    },
  );
}
// Installed apps can hand a new tab to the browser without Fetch Metadata.
// A direct navigation may display this page, but it must never start OAuth.
function confirmSetup(feature: Feature) {
  const name = {
    diary: "your private diary",
    photos: "Google Photos",
    people: "People &amp; gifts",
    "private-gifts": "private gifts",
  }[feature];
  return new Response(
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>RnD · Confirm setup</title>
    <body style="font:17px/1.6 system-ui;color:#254637;background:#f6f5f0;margin:10vh auto;padding:24px;max-width:420px">
    <h2>Connect ${name}</h2><p>Continue if you started this connection in RnD. Choose the same Google account you use to sign in to RnD.</p>
    <form action="/api/setup?feature=${feature}" method="post">
      <button style="font:inherit;border:0;border-radius:10px;padding:12px 20px;background:#245b48;color:white">Continue to Google</button>
    </form></body></html>`,
    {
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        "Cache-Control": "private, no-store",
        "Content-Security-Policy":
          "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'; form-action 'self' https://accounts.google.com",
        "Referrer-Policy": "same-origin",
        "X-Frame-Options": "DENY",
      },
    },
  );
}
async function google(url: string, init: RequestInit) {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw Error("Google request failed");
  return res.json() as Promise<Record<string, any>>;
}

export async function setup(
  request: Request,
  env: Env,
  storage: DurableObjectStorage,
  config?: ConfigStore,
) {
  const actor = request.headers.get("X-RnD-Actor");
  if (!actor || !config || !setupEnabled(env))
    return finish(
      "The app owner needs to configure Google Sheets setup first.",
    );
  const url = new URL(request.url);
  const redirect_uri = url.origin + callbackPath;
  const client_id = env.GOOGLE_OAUTH_CLIENT_ID!;
  const session = "setup:" + actor;
  try {
    const start = url.pathname !== callbackPath;
    let feature: Feature;
    let state: string;
    let verifier: string;
    if (start) {
      const target = url.searchParams.get("feature");
      if (
        target !== "diary" &&
        target !== "photos" &&
        target !== "people" &&
        target !== "private-gifts"
      )
        return new Response(null, { status: 400 });
      const site = request.headers.get("Sec-Fetch-Site");
      const post = request.method === "POST";
      if (
        (site && site !== "same-origin" && site !== "none") ||
        (post && request.headers.get("Origin") !== url.origin)
      ) {
        return new Response("Open RnD and start the Google connection there.", {
          status: 403,
          headers: { "Cache-Control": "no-store" },
        });
      }
      if (!post && site !== "same-origin") return confirmSetup(target);
      feature = target;
      state = crypto.randomUUID();
      verifier = base64url.encode(crypto.getRandomValues(new Uint8Array(32)));
    } else {
      const attempt = await storage.get<Attempt>(session);
      if (
        !attempt ||
        attempt.state !== url.searchParams.get("state") ||
        attempt.origin !== url.origin ||
        attempt.expires < Date.now()
      )
        return finish("This setup link has expired. Start again in RnD.");
      await storage.delete(session);
      feature = attempt.feature;
      state = attempt.state;
      verifier = attempt.verifier;
      if (!url.searchParams.get("code")) return finish("Setup cancelled.");
    }
    const diary = feature === "diary" || feature === "photos";
    const personal = feature === "private-gifts";
    const key = personal ? "private-gifts:" + actor : "people";
    const routes = diary ? undefined : await config.routes(true);
    if (personal && !routes?.people)
      return finish("Set up People &amp; gifts first.");
    const pending = "pending:" + env.CONFIG_SHEET_ID + ":" + key + ":" + actor;
    if (routes && (personal ? routes.privateGifts.has(actor) : routes.people)) {
      await storage.delete(pending);
      return finish("This spreadsheet is already connected.");
    }
    if (start) {
      await storage.put(session, {
        state,
        verifier,
        origin: url.origin,
        feature,
        expires: Date.now() + 600000,
      });
      const params = new URLSearchParams({
        client_id,
        redirect_uri,
        response_type: "code",
        code_challenge_method: "S256",
        code_challenge: base64url.encode(
          new Uint8Array(
            await crypto.subtle.digest(
              "SHA-256",
              new TextEncoder().encode(verifier),
            ),
          ),
        ),
        scope:
          feature === "photos"
            ? "openid email https://www.googleapis.com/auth/photospicker.mediaitems.readonly"
            : "https://www.googleapis.com/auth/drive.file",
        login_hint: actor,
        state,
        prompt: "consent",
        access_type: feature === "diary" ? "offline" : "online",
      });
      return new Response(null, {
        status: 303,
        headers: {
          Location: "https://accounts.google.com/o/oauth2/v2/auth?" + params,
          "Cache-Control": "no-store",
        },
      });
    }
    const { access_token, refresh_token, scope, expires_in } = await google(
      "https://oauth2.googleapis.com/token",
      {
        method: "POST",
        body: new URLSearchParams({
          client_id,
          client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET!,
          redirect_uri,
          code: url.searchParams.get("code")!,
          grant_type: "authorization_code",
          code_verifier: verifier,
        }),
      },
    );
    const drive = (path: string, body?: object) =>
      google("https://www.googleapis.com/drive/v3/" + path, {
        headers: {
          Authorization: "Bearer " + access_token,
          "Content-Type": "application/json",
        },
        method: body ? "POST" : "GET",
        body: body ? JSON.stringify(body) : undefined,
      });
    if (feature === "photos") {
      if (
        typeof scope === "string" &&
        !scope
          .split(" ")
          .includes(
            "https://www.googleapis.com/auth/photospicker.mediaitems.readonly",
          )
      )
        return finish(
          "Google Photos permission was not granted. Connect again and allow access to selected photos.",
        );
      const user = await google(
        "https://openidconnect.googleapis.com/v1/userinfo",
        { headers: { Authorization: "Bearer " + access_token } },
      );
      if (!user.email_verified || user.email?.toLowerCase() !== actor)
        return finish("Choose your RnD account.");
      await storage.put("photos:" + actor, {
        token: access_token,
        until: Date.now() + Math.max(0, Number(expires_in ?? 3600) - 60) * 1000,
      });
      return finish(
        "Google Photos connected. Return to the diary and choose photos.",
      );
    }
    const about = await drive("about?fields=user(emailAddress)");
    if (about.user?.emailAddress?.toLowerCase() !== actor)
      return finish(
        "Choose the Google account matching your RnD sign-in and try again.",
      );
    if (feature === "diary") {
      if (!refresh_token) return finish("Allow offline access and try again.");
      const key = "diary:" + actor;
      const existing = await storage.get<{ id: string }>(key);
      const id =
        existing?.id ??
        (
          await google("https://sheets.googleapis.com/v4/spreadsheets", {
            method: "POST",
            headers: {
              Authorization: "Bearer " + access_token,
              "Content-Type": "application/json",
            },
            body: JSON.stringify({
              properties: { title: "RnD • Private diary" },
              sheets: [
                {
                  properties: {
                    sheetId: 0,
                    title: "Diary",
                    gridProperties: {
                      rowCount: 5000,
                      columnCount: 21,
                      frozenRowCount: 1,
                    },
                  },
                  data: [
                    {
                      rowData: [
                        {
                          values: [
                            "Date",
                            "Entry",
                            "Last updated",
                            "Location",
                            "Answers",
                            "Photos",
                          ].map((stringValue) => ({
                            userEnteredValue: { stringValue },
                          })),
                        },
                      ],
                    },
                  ],
                },
              ],
            }),
          })
        ).spreadsheetId;
      if (typeof id !== "string" || !/^[-\w]+$/.test(id)) throw Error();
      await storage.put(key, { id, refresh: refresh_token });
      return finish(
        "Private diary connected. Only your Google account owns the sheet.",
      );
    }
    const service = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON!).client_email;
    // A retry after a sharing or Config failure must reuse the newly created file.
    let id = await storage.get<string>(pending);
    if (!id) {
      const file = await drive("files?fields=id", {
        name: personal ? "RnD Private Gifts" : "RnD People & Gifts",
        mimeType: "application/vnd.google-apps.spreadsheet",
      });
      if (typeof file.id !== "string" || !file.id.match(/^[\w-]+$/))
        throw Error();
      id = String(file.id);
      await storage.put(pending, id);
    }
    const file = await drive(
      "files/" + id + "?fields=ownedByMe,permissions(type,role,emailAddress)",
    );
    if (
      !file.ownedByMe ||
      !Array.isArray(file.permissions) ||
      file.permissions.some(
        (p) =>
          p.role !== "owner" &&
          (p.type !== "user" || p.emailAddress !== service),
      )
    )
      return finish(
        "Restrict the new spreadsheet to yourself and the app service account in Drive, then retry setup.",
      );
    if (
      !file.permissions.some(
        (p) => p.emailAddress === service && p.role === "writer",
      )
    )
      await drive("files/" + id + "/permissions?sendNotificationEmail=false", {
        type: "user",
        role: "writer",
        emailAddress: service,
      });
    await config.connect(key, id);
    await storage.delete(pending);
    return finish("Spreadsheet connected. No gift has been saved yet.");
  } catch {
    return finish(
      "Couldn’t confirm setup. Check the connection before retrying. The app service account needs Editor access to Config.",
    );
  }
}
