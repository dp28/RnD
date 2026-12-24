import { afterEach, expect, it, vi } from "vitest";
import { setup, callbackPath } from "../worker/setup";
import type { Env } from "../worker";
import { ConfigStore } from "../worker/config";
import { SheetStore } from "../worker/sheets";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function fixture() {
  const actor = "a@example.org";
  const env = {
    GOOGLE_SERVICE_ACCOUNT_JSON: '{"client_email":"app@example.org"}',
    GOOGLE_OAUTH_CLIENT_ID: "id",
    GOOGLE_OAUTH_CLIENT_SECRET: "secret",
    CONFIG_SHEET_ID: "config",
  } as Env;
  const values = new Map();
  const storage = {
    get: (key: string) => values.get(key),
    put: (key: string, value: unknown) => values.set(key, value),
    delete: (key: string) => values.delete(key),
  } as unknown as DurableObjectStorage;
  const config = new ConfigStore("{}", "config");
  vi.spyOn(config, "routes").mockResolvedValue({
    shopping: "shop",
    people: "people",
    privateGifts: new Map(),
  });
  const link = vi.spyOn(config, "connect").mockResolvedValue();
  const request = (path: string, email = actor) =>
    setup(
      new Request("https://app" + path, {
        headers: { "X-RnD-Actor": email, "Sec-Fetch-Site": "same-origin" },
      }),
      env,
      storage,
      config,
    );
  const start = async () => {
    const response = await request("/api/setup?feature=private-gifts");
    const params = new URL(response.headers.get("location")!).searchParams;
    expect(params.get("scope")).toBe(
      "https://www.googleapis.com/auth/drive.file",
    );
    expect(params.get("redirect_uri")).toBe("https://app/api/setup/callback");
    expect(params.get("code_challenge_method")).toBe("S256");
    return callbackPath + "?state=" + params.get("state");
  };
  const google = vi.fn(async (url: string, init: RequestInit) => {
    if (url.includes("oauth2")) return Response.json({ access_token: "token" });
    if (url.includes("/about"))
      return Response.json({ user: { emailAddress: actor } });
    if (url.includes("/permissions?")) {
      expect(JSON.parse(String(init.body))).toMatchObject({
        role: "writer",
        emailAddress: "app@example.org",
      });
      return Response.json({});
    }
    if (url.includes("files?")) return Response.json({ id: "new-file" });
    return Response.json({ ownedByMe: true, permissions: [{ role: "owner" }] });
  });
  vi.stubGlobal("fetch", google);
  return { link, start, request, google };
}
it("links only the signed-in user's file and rejects replay", async () => {
  const { link, start, request, google } = fixture();
  const path = (await start()) + "&code=ok";
  await request(path, "other@example.org");
  expect(google).not.toHaveBeenCalled();
  await request(path);
  expect(link).toHaveBeenCalledWith("private-gifts:a@example.org", "new-file");
  await request(path);
  expect(link).toHaveBeenCalledTimes(1);
});
it("does not provision after cancellation or a mismatched account", async () => {
  const { start, request, link, google } = fixture();
  await request((await start()) + "&error=access_denied");
  expect(google).not.toHaveBeenCalled();
  google
    .mockResolvedValueOnce(Response.json({ access_token: "token" }))
    .mockResolvedValueOnce(
      Response.json({ user: { emailAddress: "wrong@example.org" } }),
    );
  await request((await start()) + "&code=ok");
  expect(google).toHaveBeenCalledTimes(2);
  expect(link).not.toHaveBeenCalled();
});
it("reuses the file on retry after a config write failure", async () => {
  const { start, request, link, google } = fixture();
  link.mockRejectedValueOnce(Error());
  await request((await start()) + "&code=ok");
  await request((await start()) + "&code=retry");
  expect(
    google.mock.calls.filter(([url]) => url.includes("files?")),
  ).toHaveLength(1);
  expect(link).toHaveBeenCalledTimes(2);
});
it("fills an empty people cell or appends a new actor without replacing a link", async () => {
  const config = new ConfigStore("{}", "config");
  const api = vi
    .spyOn(SheetStore.prototype as any, "api")
    .mockImplementation(async (path) =>
      path === ":batchUpdate"
        ? {}
        : String(path).startsWith("?")
          ? { sheets: [{ properties: { title: "Config", sheetId: 1 } }] }
          : {
              valueRanges: [
                {
                  valueRange: {
                    values: [
                      ["feature", "spreadsheet"],
                      ["shopping", "shop"],
                      ["people"],
                    ],
                  },
                },
              ],
            },
    );
  await config.connect("people", "book");
  expect(api).toHaveBeenLastCalledWith(":batchUpdate", {
    requests: [
      {
        updateCells: expect.objectContaining({
          start: { sheetId: 1, rowIndex: 2, columnIndex: 1 },
        }),
      },
    ],
  });
  await config.connect("private-gifts:a@b", "mine");
  expect(api).toHaveBeenLastCalledWith(":batchUpdate", {
    requests: [{ appendCells: expect.objectContaining({ sheetId: 1 }) }],
  });
  await expect(config.connect("shopping", "replacement")).rejects.toThrow();
});
it("creates a user-owned diary without sharing it or publishing it in Config", async () => {
  const { request, link, google } = fixture();
  const auth = await request("/api/setup?feature=diary");
  const params = new URL(auth.headers.get("location")!).searchParams;
  expect(params.get("access_type")).toBe("offline");
  google
    .mockResolvedValueOnce(
      Response.json({ access_token: "token", refresh_token: "refresh" }),
    )
    .mockResolvedValueOnce(
      Response.json({ user: { emailAddress: "a@example.org" } }),
    )
    .mockResolvedValueOnce(Response.json({ spreadsheetId: "private" }));
  const res = await request(
    callbackPath + "?state=" + params.get("state") + "&code=ok",
  );
  expect(await res.text()).toContain("Private diary connected");
  expect(google.mock.calls.at(-1)?.[0]).toBe(
    "https://sheets.googleapis.com/v4/spreadsheets",
  );
  expect(google).toHaveBeenCalledTimes(3);
  expect(link).not.toHaveBeenCalled();
});

it("confirms installed-app handoffs without starting OAuth on a direct link", async () => {
  const env = {
    GOOGLE_OAUTH_CLIENT_ID: "id",
    GOOGLE_OAUTH_CLIENT_SECRET: "secret",
    CONFIG_SHEET_ID: "config",
  } as Env;
  const put = vi.fn();
  const config = new ConfigStore("{}", "config");
  const open = (method: string, headers: Record<string, string>) =>
    setup(
      new Request("https://app/api/setup?feature=diary", {
        method,
        headers: { "X-RnD-Actor": "a@example.org", ...headers },
      }),
      env,
      { put } as unknown as DurableObjectStorage,
      config,
    );
  for (const site of [null, "none"]) {
    const page = await open("GET", site ? { "Sec-Fetch-Site": site } : {});
    expect(page.status).toBe(200);
    expect(await page.text()).toContain(
      'action="/api/setup?feature=diary" method="post"',
    );
    expect(page.headers.get("X-Frame-Options")).toBe("DENY");
  }
  expect((await open("GET", { "Sec-Fetch-Site": "cross-site" })).status).toBe(
    403,
  );
  expect((await open("POST", {})).status).toBe(403);
  expect((await open("POST", { Origin: "https://other.example" })).status).toBe(
    403,
  );
  expect(put).not.toHaveBeenCalled();
  const redirect = await open("POST", { Origin: "https://app" });
  expect(redirect.status).toBe(303);
  expect(redirect.headers.get("Location")).toMatch(
    /^https:\/\/accounts\.google\.com\//,
  );
  expect(put).toHaveBeenCalledTimes(1);
});

it("does not report Photos as connected after partial consent", async () => {
  const { request, google } = fixture();
  const auth = await request("/api/setup?feature=photos");
  const state = new URL(auth.headers.get("location")!).searchParams.get(
    "state",
  );
  google.mockResolvedValueOnce(
    Response.json({ access_token: "token", scope: "openid email" }),
  );
  const res = await request(callbackPath + "?state=" + state + "&code=ok");
  expect(await res.text()).toContain(
    "Google Photos permission was not granted",
  );
  expect(google).toHaveBeenCalledTimes(1);
});
