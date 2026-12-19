import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { Household, authenticate, type Env } from "../worker";
import worker from "../worker";
import { SheetStore, type Snapshot } from "../worker/sheets";
import { seedState } from "../src/model";
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});
const env = {} as Env;
const request = (operations: unknown[]) =>
  new Request("https://rnd.example/api/sync", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "X-RnD-Actor": "test@example.com",
    },
    body: JSON.stringify({ operations }),
  });
const add = {
  id: "unique-op",
  type: "item.add",
  itemId: "apple",
  listId: "groceries",
  name: "Apple",
  quantity: "",
  categoryId: "groceries-c0",
};
describe("managed authentication", () => {
  let pair: Awaited<ReturnType<typeof generateKeyPair>>;
  let publicJWK: object;
  const configured = {
    ACCESS_TEAM_DOMAIN: "rnd-tests.cloudflareaccess.com",
    ACCESS_AUD: "expected-audience",
    ALLOWED_EMAILS: "wife@example.com,you@example.com",
  } as Env;
  beforeAll(async () => {
    pair = await generateKeyPair("RS256", { extractable: true });
    publicJWK = {
      ...(await exportJWK(pair.publicKey)),
      kid: "test-key",
      alg: "RS256",
      use: "sig",
    };
  });
  const token = async (
    email: string,
    audience = "expected-audience",
    issuer = "https://rnd-tests.cloudflareaccess.com",
    expired = false,
  ) =>
    new SignJWT({ email })
      .setProtectedHeader({ alg: "RS256", kid: "test-key" })
      .setIssuer(issuer)
      .setAudience(audience)
      .setIssuedAt()
      .setExpirationTime(expired ? Math.floor(Date.now() / 1000) - 30 : "5m")
      .sign(pair.privateKey);
  const req = (jwt: string) =>
    new Request("https://rnd.example/api/config", {
      headers: { "Cf-Access-Jwt-Assertion": jwt },
    });
  it("isolates management credentials from interactive login", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ keys: [publicJWK] })),
    );
    const grant = {
      aud: "service",
      clientId: "test.access",
      email: "you@example.com",
      scopes: ["book.shared.import"],
    };
    const settings = { ...configured, RND_MANAGER: JSON.stringify(grant) };
    const sign = (common_name: string, aud = "service") =>
      new SignJWT({ common_name })
        .setProtectedHeader({ alg: "RS256", kid: "test-key" })
        .setIssuer("https://rnd-tests.cloudflareaccess.com")
        .setAudience(aud)
        .setExpirationTime("5m")
        .sign(pair.privateKey);
    const post = (jwt: string) =>
      new Request("https://rnd.example/api/manage", {
        method: "POST",
        headers: {
          "Cf-Access-Jwt-Assertion": jwt,
          "X-RnD-Command": "capabilities",
          "X-RnD-Actor": "wife@example.com",
        },
      });
    const jwt = await sign(grant.clientId);
    expect(await authenticate(post(jwt), settings)).toBe(grant.email);
    expect(await (await worker.fetch(post(jwt), settings)).json()).toEqual({
      scopes: grant.scopes,
    });
    expect((await worker.fetch(post(jwt), configured)).status).toBe(401);
    for (const bad of [
      await sign("other"),
      await sign(grant.clientId, configured.ACCESS_AUD),
      await token(grant.email, "service"),
    ])
      expect((await worker.fetch(post(bad), settings)).status).toBe(401);
    await expect(authenticate(req(jwt), settings)).rejects.toThrow();
    await expect(
      authenticate(post(jwt), {
        ...settings,
        ALLOWED_EMAILS: "wife@example.com",
      }),
    ).rejects.toThrow();
  });
  it("accepts a valid signed token only for one of the approved emails", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ keys: [publicJWK] })),
    );
    expect(
      await authenticate(req(await token("wife@example.com")), configured),
    ).toBe("wife@example.com");
    await expect(
      authenticate(req(await token("stranger@example.com")), configured),
    ).rejects.toThrow("unauthorized");
  });
  it("rejects expired, tampered, wrong-audience and wrong-issuer tokens", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => Response.json({ keys: [publicJWK] })),
    );
    for (const jwt of [
      await token("you@example.com", "wrong-audience"),
      await token(
        "you@example.com",
        "expected-audience",
        "https://attacker.example",
      ),
      await token(
        "you@example.com",
        "expected-audience",
        "https://rnd-tests.cloudflareaccess.com",
        true,
      ),
    ])
      await expect(authenticate(req(jwt), configured)).rejects.toThrow();
    const jwt = await token("you@example.com");
    const parts = jwt.split(".");
    parts[1] = Buffer.from(
      JSON.stringify({
        email: "you@example.com",
        aud: "expected-audience",
        iss: "https://rnd-tests.cloudflareaccess.com",
        exp: 9999999999,
      }),
    ).toString("base64url");
    await expect(
      authenticate(req(parts.join(".")), configured),
    ).rejects.toThrow();
  });
});
describe("server boundary", () => {
  it("locks all routes if authentication is not configured", async () => {
    for (const path of ["/", "/api/sync", "/icon.svg", "/sw.js"]) {
      const res = await worker.fetch(
        new Request(`https://rnd.example${path}`),
        env,
      );
      expect(res.status).toBe(503);
    }
  });
  it("never accepts an unverified identity header", async () => {
    await expect(
      authenticate(
        new Request("https://rnd.example", {
          headers: { "Cf-Access-Authenticated-User-Email": "you@gmail.com" },
        }),
        {
          ACCESS_TEAM_DOMAIN: "rnd.cloudflareaccess.com",
          ACCESS_AUD: "aud",
          ALLOWED_EMAILS: "you@gmail.com",
        } as Env,
      ),
    ).rejects.toThrow("unauthorized");
  });
  it("deduplicates acknowledged operations after a lost response", async () => {
    let state = seedState();
    const applied = new Set<string>();
    vi.spyOn(SheetStore.prototype, "read").mockImplementation(
      async () => ({ state, applied }) as Snapshot,
    );
    const commit = vi
      .spyOn(SheetStore.prototype, "commit")
      .mockImplementation(async (_snapshot, next, changes) => {
        state = next;
        changes.forEach((c) => applied.add(c.id));
      });
    const household = new Household({} as DurableObjectState, env);
    const first = (await (await household.fetch(request([add]))).json()) as any;
    const retry = (await (await household.fetch(request([add]))).json()) as any;
    expect(first.ack).toEqual(["unique-op"]);
    expect(retry.ack).toEqual(["unique-op"]);
    expect(state.items).toHaveLength(1);
    expect(state.history[0].uses).toBe(1);
    expect(commit.mock.calls[1][2]).toHaveLength(0);
  });
  it("serializes two-device writes even across external awaits", async () => {
    let state = seedState();
    const applied = new Set<string>();
    let reads = 0;
    vi.spyOn(SheetStore.prototype, "read").mockImplementation(async () => {
      reads++;
      return {
        state: structuredClone(state),
        applied: new Set(applied),
      } as Snapshot;
    });
    vi.spyOn(SheetStore.prototype, "commit").mockImplementation(
      async (_snapshot, next, changes) => {
        await new Promise((r) => setTimeout(r, 10));
        state = next;
        changes.forEach((c) => applied.add(c.id));
      },
    );
    const household = new Household({} as DurableObjectState, env);
    await Promise.all([
      household.fetch(request([add])),
      household.fetch(
        request([
          { ...add, id: "other-op", itemId: "other-item", name: "Pear" },
        ]),
      ),
    ]);
    expect(reads).toBe(2);
    expect(state.items).toHaveLength(2);
  });
  it("does not acknowledge changes if the atomic Sheet write fails", async () => {
    vi.spyOn(SheetStore.prototype, "read").mockResolvedValue({
      state: seedState(),
      applied: new Set(),
    } as Snapshot);
    vi.spyOn(SheetStore.prototype, "commit").mockRejectedValue(
      new Error("Quota exceeded"),
    );
    const response = await new Household({} as DurableObjectState, env).fetch(
      request([add]),
    );
    expect(response.status).toBe(503);
    expect(await response.json()).not.toHaveProperty("ack");
  });
  it("retains successful independent operations while rejecting invalid edits", async () => {
    vi.spyOn(SheetStore.prototype, "read").mockResolvedValue({
      state: seedState(),
      applied: new Set(),
    } as Snapshot);
    vi.spyOn(SheetStore.prototype, "commit").mockResolvedValue();
    const res = await new Household({} as DurableObjectState, env).fetch(
      request([
        add,
        {
          id: "missing-op",
          type: "item.patch",
          itemId: "deleted",
          patch: { done: true },
        },
      ]),
    );
    const data = (await res.json()) as any;
    expect(data.ack).toEqual(["unique-op"]);
    expect(data.rejected[0].id).toBe("missing-op");
    expect(data.state.items).toHaveLength(1);
  });
});
