import { readdir, readFile, writeFile } from "node:fs/promises";
import { createHash } from "node:crypto";
const assets = (await readdir("dist/assets")).map((f) => `/assets/${f}`);
const files = [
  "/",
  "/index.html",
  "/theme.js",
  "/icon.svg",
  "/manifest.webmanifest",
  "/icons/icon-192.png",
  "/icons/icon-512.png",
  "/icons/apple-touch-icon.png",
  "/icons/maskable-512.png",
  ...assets,
];
const template = await readFile("scripts/sw-template.js", "utf8");
const hash = createHash("sha256").update(template);
for (const file of files.filter((f) => f !== "/"))
  hash.update(await readFile(`dist${file}`));
const version = hash.digest("hex").slice(0, 14);
await writeFile(
  "dist/sw.js",
  template
    .replace("__VERSION__", version)
    .replace("__FILES__", JSON.stringify(files)),
);
