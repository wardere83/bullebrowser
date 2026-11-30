# BulleBrowser download address

A small Cloudflare Worker on the free plan that serves the installers at
https://dl.bullebrowser.com/<tag>/<file>. It streams each file from the
release it belongs to and returns only its own headers, so a download shows
only a bullebrowser.com address. Nothing is stored on Cloudflare.

The site's build checks https://dl.bullebrowser.com/health. Download buttons
are enabled when this endpoint answers and the mirror has installers. The
deployment workflow refreshes the site after the Worker comes online.

For deployment, set `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN` as
repository Actions secrets, then run `deploy-downloads`. Scope the token to
the account's Workers Scripts and the bullebrowser.com zone's Workers Routes
with write access.

## Tests

```bash
node --test services/downloads/worker.test.mjs
```
