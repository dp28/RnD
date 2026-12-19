import { z } from "zod";
import { importSchema } from "../src/bookImport";
import { bookRequest } from "./book";
import type { Routes } from "./config";

const feature = z.enum(["book.shared", "book.private"]);
export const grantSchema = z.strictObject({
  aud: z.string().trim().min(1),
  clientId: z.string().trim().min(1),
  email: z.email().toLowerCase(),
  scopes: z.array(
    z.enum([
      "book.shared.read",
      "book.shared.import",
      "book.private.read",
      "book.private.import",
    ]),
  ),
});
type Grant = z.infer<typeof grantSchema>;
const command = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("list"), feature }),
  z.strictObject({
    action: z.enum(["preview", "import"]),
    feature,
    file: importSchema,
  }),
]);
export const result = (data: unknown, status = 200) =>
  Response.json(data, {
    status,
    headers: { "Cache-Control": "private, no-store" },
  });

export async function manage(
  request: Request,
  grant: Grant,
  credentials: string,
  routes: Routes,
) {
  const raw = await request.text();
  if (raw.length > 760000) return result({}, 413);
  const parsed = command.safeParse(
    await Promise.resolve()
      .then(() => JSON.parse(raw))
      .catch(() => null),
  );
  if (!parsed.success) return result({}, 400);
  const cmd = parsed.data;
  const scope = cmd.action === "list" ? "read" : "import";
  if (!grant.scopes.includes(`${cmd.feature}.${scope}`)) return result({}, 403);
  const personal = cmd.feature === "book.private";
  if (cmd.action !== "list" && cmd.file.private !== personal)
    return result({}, 400);
  const id = routes.privateGifts.get(grant.email);
  if (personal && !id)
    return result({ error: "Set up private gifts in RnD first." }, 409);
  const internal = new Request("https://internal/api/book", {
    headers: { "X-RnD-Actor": grant.email },
    ...(cmd.action === "list"
      ? {}
      : { method: "POST", body: JSON.stringify(cmd.file) }),
  });
  return bookRequest(
    internal,
    credentials,
    {
      ...routes,
      privateGifts: personal ? new Map([[grant.email, id!]]) : new Map(),
    },
    false,
    cmd.action,
  );
}
