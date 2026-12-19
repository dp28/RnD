# People & gifts

Open **People & gifts** from the list menu. Opening it creates missing tabs in the dedicated People & gifts workbook and reads the current records. Close and reopen to refresh. Saving requires a connection. Shopping sync, device backups and AI categorisation exclude the address book and gifts.

Everyone with access to the shared spreadsheet can read the contacts, address history and shared gifts. Check its sharing settings before adding personal details.

## First-use setup

Set up the [central Config spreadsheet](README.md#spreadsheet-configuration) once with the existing shopping link. The app needs this file before it can create other spreadsheets. Keep Config restricted to trusted administrators and the service account. Its editors can change where the app writes data and who sees private gifts.

1. Grant the existing service account **Editor** on Config so it can record new links. If you previously ran the setup script, check the sharing panel and upgrade Viewer to Editor. Leave the people row blank if you want the app to create that file.
2. In Google Cloud enable the Google Drive API alongside the Sheets API. Configure Google Auth Platform for your household, adding each household email as a test user if in testing mode. Request only `https://www.googleapis.com/auth/drive.file`.
3. Create a Web application OAuth client for RnD. Register `https://rnd.djpdev.com/api/setup/callback` as an authorised redirect URI. For another host use its exact HTTPS origin with the same path. Keep the callback behind Cloudflare Access. This client is separate from Cloudflare's login client.
4. Set Worker secrets `GOOGLE_OAUTH_CLIENT_ID` and `GOOGLE_OAUTH_CLIENT_SECRET` in Cloudflare. Keep the secret out of Config and client code. Without these settings, the app offers manual setup instructions.

Opening an unconfigured People & gifts book prompts the first household member to create it. That member owns the file in Drive. Everyone in the household can access its shared records through the app. Selecting **Only me** on a new gift prompts each member separately if they have no private file.

Choose **Create spreadsheet with Google**, use the same email as your RnD login, and approve the file permission. Return to the original tab and select **Check connection**. For a gift, review the draft and press **Save**. Cancelling Google consent leaves the draft unsaved. Keep the original tab open because drafts live only in memory.

The Worker checks file permissions during setup, shares the new file with its service account and records its ID in Config. It does not keep Google user access or refresh tokens. A single-use setup request expires after ten minutes. A pending file ID can remain in the Durable Object after a failed setup so a retry can reuse it. Keep files restricted after setup. The service account and trusted administrators with control of Config remain part of the privacy boundary.

## Manual setup for the shared spreadsheet

Create a Google spreadsheet for People & gifts and grant the existing service account Editor access. Paste its URL or ID in the `people` row of the [configuration workbook](README.md#spreadsheet-configuration). Leave the row blank to prompt for setup. Existing records are not moved automatically. If needed, copy People, Addresses and Gifts together, preserving IDs and headers.

## Manual setup for private gifts

For each person who needs **Only me**, create a separate restricted Google spreadsheet. Allow only that person and the Worker service account to access it. Give the service account Editor access. Check inherited permissions and disable link sharing. The app does not check manually linked files for other viewers. Never reuse someone else's workbook.

Add a Config row for each person. Use `private-gifts:alex@example.com` in the feature column with the actual Cloudflare Access email and the personal file URL or ID in the spreadsheet column. The Worker creates a Gifts tab in that file on first use. An absent or blank mapping disables private saves for that person. Duplicate destinations invalidate the configuration. A configured but inaccessible workbook can prevent opening the book. Private gifts stay private when marked given. Visibility is set at creation. Previously shared records may remain in spreadsheet version history.

## Preparing data for import

Open the book once to create headers. Use plain text cells for dates, phone numbers and IDs. Keep one record per row with no blank rows. Give each row a unique stable ID using letters, digits, underscores or hyphens. Reference the person's ID in each related row. Keep the columns in order.

| Tab | Columns |
| --- | --- |
| People | id, name, email, phone |
| Addresses | id, personId, address, country, start, end |
| Gifts | id, personId, name, status, date, notes |

Only a name and ID are required for a person. Put the complete postal address in one cell, including line breaks if needed. Address rows need at least an address or country. Dates accept YYYY, YYYY-MM or YYYY-MM-DD and may be blank. Gift status must be Planned or Given. Put private rows only in the owner's separate workbook. Avoid editing or sorting sheets during an app save.
