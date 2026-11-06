// Credentials go directly from a file or hidden terminal input into Wrangler stdin.
import { readFile } from "node:fs/promises";
import { spawn } from "node:child_process";
import { createInterface } from "node:readline/promises";
import { stdin, stdout } from "node:process";

const rl = createInterface({ input: stdin, output: stdout });
let defaults = {};
try {
  defaults = JSON.parse(await readFile(".rnd-setup.local", "utf8"));
} catch {}
async function put(name, value) {
  if (!value.trim()) throw new Error(`${name} cannot be empty.`);
  const child = spawn(
    process.execPath,
    ["node_modules/wrangler/bin/wrangler.js", "secret", "put", name],
    { stdio: ["pipe", "inherit", "inherit"] },
  );
  child.stdin.end(value.trim());
  await new Promise((resolve, reject) => {
    child.on("error", reject);
    child.on("exit", (code) =>
      code === 0
        ? resolve()
        : reject(new Error(`Wrangler could not save ${name}.`)),
    );
  });
}
try {
  const keyPath = (
    await rl.question(
      "Absolute path to Google service account JSON (outside this repository): ",
    )
  ).trim();
  const account = JSON.parse(await readFile(keyPath, "utf8"));
  if (
    account.type !== "service_account" ||
    !account.client_email ||
    !account.private_key
  )
    throw new Error("This is not a service account JSON key.");
  console.log(
    "The file will be sent directly to Cloudflare as an encrypted secret. Its contents will not be printed.",
  );
  await put("GOOGLE_SERVICE_ACCOUNT_JSON", JSON.stringify(account));
  for (const [key, prompt] of [
    ["GOOGLE_SHEET_ID", "Google spreadsheet ID: "],
    [
      "ACCESS_TEAM_DOMAIN",
      "Cloudflare Access team domain (your-team.cloudflareaccess.com): ",
    ],
    ["ACCESS_AUD", "Cloudflare Access application Audience (AUD) tag: "],
    [
      "ALLOWED_EMAILS",
      `Your two allowed email addresses, comma-separated${defaults.allowedEmails ? ` [${defaults.allowedEmails}]` : ""}: `,
    ],
  ]) {
    const answer = await rl.question(prompt);
    await put(
      key,
      answer.trim() ||
        (key === "ALLOWED_EMAILS" ? defaults.allowedEmails || "" : ""),
    );
  }
  console.log(
    "Required secrets saved. Visit your protected app to initialise the Sheet.",
  );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  rl.close();
}
