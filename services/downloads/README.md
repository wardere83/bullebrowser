# BulleBrowser download address

A small Cloudflare Worker on the free plan that serves the installers at
https://dl.bullebrowser.com/<tag>/<file>. It streams each file from the
release it belongs to and returns only its own headers, so a download shows
only a bullebrowser.com address. Nothing is stored on Cloudflare.

The site's build checks https://dl.bullebrowser.com/health. When it answers,
the download buttons use this address; until then they link the stored files
directly.

## Tests

```bash
node --test services/downloads/worker.test.mjs
```
