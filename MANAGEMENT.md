# RnD management from Codex Cloud

The CLI uses one revocable Cloudflare Access service identity. It has no Google credentials. The Worker is locked to that identity, one existing household user and an explicit scope list. Leave RND_MANAGER unset to disable access.

## One-time setup

1. In Cloudflare Zero Trust → Access → Service credentials → Service tokens, create a dedicated expiring token for RnD. Save the client ID and secret securely when shown.
2. Under Access → Applications, add a separate self-hosted application for the exact path `rnd.djpdev.com/api/manage`. Its sole policy should use **Service Auth** and include just that Service Token. Copy this application's AUD tag. Leave the normal RnD application and its policies alone.
3. In Workers & Pages → rnd-home → Settings → Variables and Secrets add the **secret** `RND_MANAGER` using the JSON below. Substitute the new application AUD, token client ID and your normal allowlisted RnD email. The email determines whose private gift sheet is used. Deploy the setting.
4. In a trusted Codex Cloud environment add runtime credentials `RND_CLIENT_ID` and `RND_CLIENT_SECRET` for the service token. Restrict them to HTTPS POST to rnd.djpdev.com/api/manage where supported. Use a runtime vault binding if setup-only secrets are removed before agent execution. Keep secrets out of chat, files and GitHub. Anyone able to run code with those credentials can exercise the grants.
5. Open People & gifts as that user to initialize the shared workbook and set up private gifts before using private commands. Check capabilities after the management code is deployed.

```json
{"aud":"MANAGEMENT_APP_AUD","clientId":"TOKEN_ID.access","email":"owner@example.com","scopes":["book.shared.import","book.private.import"]}
```

## Usage with Node 24

```sh
node --use-env-proxy scripts/rnd.mjs capabilities
node --use-env-proxy scripts/rnd.mjs preview book.shared shared.json
node --use-env-proxy scripts/rnd.mjs import book.shared shared.json --commit
node --use-env-proxy scripts/rnd.mjs preview book.private personal.json
node --use-env-proxy scripts/rnd.mjs import book.private personal.json --commit
```

Use the app's rnd-book-v1 format. Review counts before committing. Import adds missing records, matching people by ID or unique name. Private files reference existing people. Preview again to check for zero remaining additions. Import grants include preview and can reveal matches via counts. They do not return rows. The CLI confirmation flag guards against accidental writes. The service token with an import grant can commit without preview.

Optional scopes `book.shared.read` and `book.private.read` enable `list book.shared` and `list book.private` respectively. These print sensitive data. Private listing returns gifts only.

Revoke the service token and remove RND_MANAGER to disconnect. To add future features, register explicit scopes and validated commands in worker/manage.ts and the CLI, test isolation, then opt in by updating the grant. There is no generic forwarding to other app endpoints.
