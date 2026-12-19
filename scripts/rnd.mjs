import { readFile } from "node:fs/promises";
function fail(message) {
  console.error(message);
  process.exit(1);
}
const [action, feature, path, confirm, ...rest] = process.argv.slice(2);
const status = action === "capabilities";
const fileAction = ["preview", "import"].includes(action);
if (
  rest.length ||
  (status
    ? feature !== undefined
    : !["book.shared", "book.private"].includes(feature) ||
      (fileAction ? !path : action !== "list" || path !== undefined)) ||
  (action === "import" ? confirm !== "--commit" : confirm !== undefined)
)
  fail(
    "Use capabilities, list FEATURE, preview FEATURE FILE or import FEATURE FILE --commit",
  );
let file;
if (fileAction) {
  try {
    file = JSON.parse(await readFile(path, "utf8"));
  } catch {
    fail("Cannot read import JSON.");
  }
  if (
    file?.format !== "rnd-book-v1" ||
    file.private !== (feature === "book.private")
  )
    fail("Wrong format or visibility.");
}
const { RND_CLIENT_ID: id, RND_CLIENT_SECRET: secret } = process.env;
if (!id || !secret)
  fail("Configure RND_CLIENT_ID and RND_CLIENT_SECRET in the environment.");
try {
  const response = await fetch("https://rnd.djpdev.com/api/manage", {
    method: "POST",
    redirect: "error",
    headers: {
      "CF-Access-Client-Id": id,
      "CF-Access-Client-Secret": secret,
      "Content-Type": "application/json",
      ...(status ? { "X-RnD-Command": "capabilities" } : {}),
    },
    body: JSON.stringify({ action, feature, file }),
  });
  if (!response.ok)
    fail(
      "RnD request failed (HTTP " +
        response.status +
        "). Check Access, scopes and spreadsheet setup.",
    );
  const output = await response.json();
  if (status && !Array.isArray(output?.scopes))
    fail("Management API unavailable.");
  console.log(JSON.stringify(output, null, 2));
} catch {
  fail(
    "No valid response. Check connectivity and Cloudflare Service Auth. Preview before retrying an import.",
  );
}
