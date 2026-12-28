# RnD

A compact, mobile-first shared shopping app for two people. Install it on iPhone or Android; keep shopping offline; sync to a private, directly accessible Google Sheet.

React + TypeScript + Vite, IndexedDB, a service worker, Cloudflare Workers/Access, and Google Sheets. The abstract interlocking icon is drawn in SVG and exported to home-screen PNGs. No external fonts or image services. Rename the app in `src/App.tsx`, `index.html`, `public/manifest.webmanifest` and `wrangler.jsonc` when wanted.

## What is implemented

- Multiple lists, rename, archive and restore; per-list categories, rename, reorder by drag or arrow buttons.
- Instant add/edit/check-off, quantities/notes, visible completed items, explicit clear-completed and undo.
- Item history, remembered categories, local grocery classification, optional opt-in Gemini fallback.
- System/light/dark modes; responsive compact layout; iPhone and Android install icons.
- IndexedDB outgoing queue, safe retry IDs, cross-tab coordination, polling every 7 seconds while visible, refresh on reconnect/focus/open.
- Readable private Google Sheets tables and direct-edit import on refresh.
- Fail-closed managed authentication, a two-email allowlist, server-only Google credentials, same-origin writes, atomic Sheet updates plus change log.
- Device JSON export, retained rejected changes with retry/export, and forget-device/sign-out.
- GitHub Actions tests/build/browser checks and deployment to your own Cloudflare account.

## Run locally

Use Node 24 (`.tool-versions` is included for asdf).

```sh
npm ci
npm run dev
```

Without a backend, the UI clearly shows **saved on this device** and retains local changes. This is useful for trying the design, but does not share lists. Do not mistake this for a connected deployment. A real backend deliberately has no auth bypass, even in development. For connected testing use a protected deployment, or `npm run dev:worker` with `.dev.vars` and valid Access credentials. Browser tests use a clearly scoped in-memory test server, never production credentials.

```sh
npm test
npm run build
npx playwright install chromium webkit
npm run test:e2e
```

## Setup you can do while the app is being built

1. Sign into [Cloudflare](https://dash.cloudflare.com/) and choose Workers Free. Enable Zero Trust Free. Choose a team name; note its `your-team.cloudflareaccess.com` domain. No custom domain is necessary.
2. In [Google Cloud Console](https://console.cloud.google.com/), create/select a project. Enable **Google Sheets API**. Under **IAM & Admin → Service Accounts**, create `rnd-sheets`. It needs no project-wide IAM role. Create a JSON key under **Keys → Add key**. Store it outside the repository. Never paste it into chat or commit it.
3. Keep the existing shopping spreadsheet or create one. Follow [Spreadsheet configuration](#spreadsheet-configuration) to create a separate configuration workbook and link the datasets.
4. Have the two Google email addresses ready. Create/select your GitHub repository if you want continuous deployment.

## Spreadsheet configuration

1. Import [RnD-Config.xlsx](RnD-Config.xlsx) into a new **Google Sheets** file. Keep the tab named `Config` with the headers `feature` and `spreadsheet`. Only trusted administrators should edit this file. Editors can redirect writes and change who sees private gifts. Give the service account **Editor** access for [first-use setup](PEOPLE.md#first-use-setup). Viewer is sufficient for manual configuration. Leave general access restricted.
2. Paste the current shopping spreadsheet URL or ID next to `shopping`. Leave `people` blank for guided setup or paste a separate spreadsheet URL or ID there to enable [People & gifts](PEOPLE.md). Use plain text links or IDs. Grant the service account **Editor** on each data file. Keep the optional private gift row blank or replace its example email and add a restricted personal spreadsheet. Never store passwords or keys in Config.
3. For GitHub deployments, add the Actions repository secret `CONFIG_SHEET_ID`. The main deployment passes it to Wrangler without removing other Worker secrets. If absent, deployment preserves any existing Worker value. Alternatively, in Cloudflare set the Worker secret `CONFIG_SHEET_ID` to the configuration file ID between `/d/` and `/edit`. Existing deployments can use `npx wrangler secret put CONFIG_SHEET_ID` after deploying the updated Worker. No other secrets need changing. Fresh installs can use the helper below.
4. Open the app. Shopping uses the linked shopping file, and opening People & gifts creates its tabs in the people file. The Worker reads Config before each write and address book request. Shopping reads can reuse configuration for 30 seconds.

Without `CONFIG_SHEET_ID`, an existing installation can still use `GOOGLE_SHEET_ID` for shopping only. Once configured, the Worker ignores that old setting. An invalid config, duplicate destination, self-reference or missing shopping link pauses sync. Correct the Config tab and retry. Changing links does not move data. Before replacing a data file, sync pending edits on all devices and copy the dataset with its IDs and history intact.

## First deployment (locked until configured)

Use the [GitHub Actions workflow](#github-actions) for deployment after reviewing the production environment rules and credentials.

This deploys the Worker to **https://rnd.djpdev.com**. Wrangler's custom-domain configuration creates the exact-host DNS entry and provisions HTTPS automatically in the existing `djpdev.com` Cloudflare zone. An existing exact-host record can require removing a conflict first; do not replace unrelated DNS records. Both `workers.dev` and preview URLs are disabled. Until Access secrets are set, **every route is locked with 503**, including HTML, icons and API. No list data or static app is exposed by a partially configured deployment. SQLite-backed Durable Objects are available on Workers Free; the object coordinates requests but stores no business records.

### Configure managed Google login

1. In **Zero Trust → Access → Applications**, add a **Self-hosted** application named **RnD** for the entire hostname **rnd.djpdev.com**. Protect the whole hostname, not just `/api`. The Worker remains locked even before this configuration is finished.
2. In Zero Trust **Integrations → Identity providers**, add Google. Cloudflare's [Google setup guide](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/google/) gives the current Google OAuth client settings and exact callback URL. Regular Gmail accounts work; Workspace is not required. Client credentials belong in Cloudflare's identity-provider settings, not this app. Google consent publishing/testing rules can require configuration; finish that setup so both accounts can log in without testing-mode expiry.
3. Edit the Access application's policy to **Allow → Emails → your two exact addresses**. Remove any default “everyone” or organisation-wide rule. Select Google as its identity provider. Email one-time codes are an alternative if you prefer fewer Google OAuth setup steps.
4. Set application, policy and global sessions to your preferred duration (up to one month). You will still occasionally need to sign in again. On iPhone the installed app and Safari may have separate session storage.
5. Copy the application's **Audience (AUD) tag**. Set the required secrets with the helper below. It reads the Google key file directly and never prints it:

```sh
node scripts/setup-secrets.mjs
```

The helper saves `GOOGLE_SERVICE_ACCOUNT_JSON`, `CONFIG_SHEET_ID`, `ACCESS_TEAM_DOMAIN`, `ACCESS_AUD`, `ALLOWED_EMAILS` through Wrangler's secret stdin. Alternatively use `npx wrangler secret put NAME` for each value. The JSON key must be the complete JSON object, not just its `private_key`. Never put secrets in tracked `wrangler.jsonc`.

6. Open the app and sign in. The first successful sync creates and formats **Lists, Categories, Items, History, Changes**, plus a Groceries list and starter categories. Existing unrelated tabs are kept. The Sheet must not already contain unrelated tabs with those reserved names.
7. Check an unapproved Google account and an unauthenticated API request cannot access the app. Verify both phones sync, then try flight mode after the offline files have installed. Keep pending changes until they show **All changes synced**.

If changing the hostname later, protect the new hostname in Access before routing traffic to it and update the audience if needed. Keep the `workers.dev` route disabled. Worker JWT signature, issuer, audience and exact-email checks protect against a missed edge rule; JWT headers are never trusted without verification. The GitHub deployment token also needs the zone-level permission required for the custom Worker domain.

### GitHub Actions

Push this project to your repository's `main` branch. The workflow runs tests, type checks, the production build and mobile browser checks, then deploys. Pull requests run checks without deploying. The `production` GitHub environment can have your preferred deployment rules.

Add GitHub Actions secrets:

| Secret                  | Value                                                                                                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_ACCOUNT_ID` | Account ID from Cloudflare dashboard                                                                                                                                            |
| `CLOUDFLARE_API_TOKEN`  | Scoped token for deploying Workers in this account (start with Cloudflare's Edit Workers template; include the permissions required for its assets and Durable Object bindings) |

Runtime secrets already uploaded to the Worker are preserved across deployments. Google key contents do not need to go through GitHub. GitHub-hosted runners have usage allowances; this small workflow should fit typical free use but private repository minutes are not unlimited. Cloudflare's free quotas are limits, not a promise of indefinite free service. Leave paid upgrades disabled if you want hard free-tier ceilings.

## Edit data directly in Sheets

The app re-reads the Sheet while visible, normally within 7–10 seconds. There is a 3-second server read cache. The Sheet is the source of truth; device copies are an offline cache and outgoing queue.

| Tab        | Columns in their required order                                                                |
| ---------- | ---------------------------------------------------------------------------------------------- |
| Lists      | `id`, `name`, `archived`, `createdAt`                                                          |
| Categories | `id`, `listId`, `name`, `position`                                                             |
| Items      | `id`, `listId`, `name`, `categoryId`, `quantity`, `done`, `archived`, `createdAt`, `updatedAt` |
| History    | `id`, `name`, `categoryName`, `uses`, `lastUsedAt`                                             |
| Changes    | `id`, `at`, `actor`, `operation`                                                               |

- Edit item names, quantities, category IDs, `done`, `archived`, list/category names and numeric category positions. Use **TRUE/FALSE** or Google Sheets checkbox cells for booleans. Changing positions changes supermarket aisle order.
- Add rows with unique IDs (letters, numbers, `_`, `-`; up to 100 characters), valid existing list/category IDs and non-empty names. Use ISO timestamps; IDs are permanent. A category must belong to the item's list. For a new list add its categories too; the app's New list action is easier.
- Preserve tab names, column headers/order and existing IDs. Do not edit **Changes**; it makes retry deduplication reliable. **History** is the suggestion dictionary; `id` is the lowercase, trimmed, single-spaced item name. Changing an item's category directly does not automatically train its history row; edit History too if you want that memory immediately.
- Prefer `archived=TRUE` to deleting rows. Deleting an item while another device has a pending edit creates a retained rejection that can be exported/retried. Restore the row/ID before retrying.
- Use filter views for browsing. **Do not insert/delete/move/sort rows while app writes are in progress.** Sheets has no compare-and-swap transaction with human edits. App writes are serialised and update only changed cells, but a simultaneous human row move can still race the Google API. Pause app use for structural edits. Simultaneous edits to one field use the last server-saved value; independent app field changes are merged. An offline edit arriving later can replace that same field's manual edit.
- Malformed headers, duplicate IDs and invalid relationships pause sync with an explanatory message instead of overwriting the Sheet. Fix the Sheet and press Retry.

`Items.archived=TRUE` removes an item from the current list without erasing history. Clear-completed archives only the specific completed items visible on that device and only if still completed when processed. Undo restores those IDs; it does not resurrect unrelated cleared data.

## Optional AI

History matches and grocery rules are local and free. Unfamiliar items default to Other. For Gemini fallback, create a key in [Google AI Studio](https://aistudio.google.com/) and run:

```sh
npx wrangler secret put GEMINI_API_KEY
```

Optionally set `GEMINI_MODEL` to a currently available model; the default is `gemini-2.5-flash-lite`. Then enable **AI category suggestions** in Settings on each phone. Only an unfamiliar item name and available category names are sent, after a typing pause. Manual selection wins. AI errors, quota limits and offline conditions fall back without blocking additions. The free tier's model availability, quotas and data-use terms can change; check [current pricing](https://ai.google.dev/gemini-api/docs/pricing). Enable API restrictions for the key; keep billing disabled for a strictly free experiment.

## Offline and security boundaries

- Install offline files on a successful online visit. iPhone: Safari → Share → Add to Home Screen. Android: Chrome menu → Install app / Add to Home screen. Every device needs its own first online sign-in and initial sync.
- The service worker caches only the app shell/assets, never API responses or Google login pages. Item data/pending changes live in IndexedDB. Browser storage is not an encrypted vault: anyone with access to an unlocked phone/browser profile can view its cached lists. Access revocation takes effect for server requests, but cannot remotely erase an offline device.
- Mobile browsers suspend closed/background apps. Sync runs while RnD is open and immediately on focus/reconnect; background delivery is not guaranteed. The app retains pending changes through reloads, restarts and expired logins. Browser storage clearing/eviction can still remove unsynced changes. Export a backup before clearing site data.
- The Google key has no project IAM roles; its actual access comes from Sheet sharing. Rotate it if exposed. Removing a user's email must be done in both the Access policy and `ALLOWED_EMAILS`.
- Do not prune Changes while a device may retry old queued operations. It is an audit log of app changes, not a full history of manual edits; use Google Sheets version history for manual changes. Large logs will eventually require compaction/migration; this design targets a household, not high traffic.

## Verification before calling the installation complete

Automated checks cover merge semantics, safe clear, history, Sheet atomic writes/deduplication, authentication fail-closed, responsive flows, two-device sharing and offline reload/reconnect using a test backend. Real Google OAuth, service-account access, actual Cloudflare limits and physical iPhone/Android installation require the account setup and a final live check. A successful local test is not evidence those accounts have been connected.

## Private diary

Open **Diary** in the sidebar or visit `/?diary`. Configure [Google OAuth setup](PEOPLE.md#first-use-setup) with Drive and Sheets enabled, a Config sheet, and the existing `/api/setup/callback` redirect URI. Enable [Google Photos Picker API](https://console.cloud.google.com/apis/library/photospicker.googleapis.com) in the project that owns the OAuth client and allow the `photospicker.mediaitems.readonly`, `openid` and `email` scopes for optional photo selection.

1. Choose **Create private sheet** and authorize the exact Google account used for Cloudflare Access. Return to the original tab and use **Check connection**.
2. In **Settings** choose a CSV with the columns `Date,Entry,Last updated` (ISO dates) or a JSON array of string fields `date`, `text`, `updated`. Empty CSV entries are omitted. Review duplicate records locally and explicitly keep, skip or move each version. Import writes a sorted batch and refuses collisions with existing dates. Import only files belonging to the signed-in user.
3. Weekly questions follow the weekday of their first date. Counts include the first scheduled day, even when unanswered. Archive a question to stop prompting while keeping past answers.
4. Saving a new entry with an empty location requests the device’s coordinates once. Uncheck **Add my current location on save** to skip it. If permission is denied or the device takes over five seconds, the entry saves without coordinates. Imports and edits never request location automatically. Use **Use location** to add coordinates manually.
5. The dated Google Photos link searches for the displayed calendar day. On Android it targets Chrome because the Photos app may discard the query. **Web link** is the ordinary HTTPS alternative. The separate Google Photos Picker opens your library and does not accept a date filter.
6. To attach images, select **Choose photos**, authorize Google Photos when prompted, open the picker, complete the selection and import it. Alternatively, **From device** opens your device’s image chooser without needing Picker API access. Save the entry to keep up to 16 compressed previews. Originals stay with their source.

Use the magnifying glass in Diary to search saved entry text across dates. Search is case-insensitive and requires all words. Double quotes group an exact phrase. Results show newest days first. Select a day to read it and reopen search to return to the results. Queries are sent in a private POST body. Search reads the date and entry columns only and does not persist a separate search index.

The reading view displays Markdown. Editing preserves the original source. Raw HTML is disabled and Markdown images show their alternative text so external hosts cannot track diary views. Use the photo controls for private images.

The diary uses the owner's Drive authorization. Leave sharing restricted and keep the Diary tab, header, question row and column order intact. If Drive reports sharing, the app blocks access. The app cannot prevent readers granted direct access through Drive from seeing the file. Never add the diary to Config or share it with the shopping service account.

The Worker stores per-account spreadsheet IDs and OAuth refresh credentials in Durable Object storage. Photos access tokens also reside there with a short application expiry. Treat deployment and storage administrators as trusted. The app does not provide end-to-end encryption. Diary responses bypass the offline cache and entries are not written to browser storage. Close the diary before handing over a device. Saving and loading require connectivity.
