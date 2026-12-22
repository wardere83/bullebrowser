# Grants dashboard (bullebrowser.com/grants)

Two live dashboards for U.S. grant opportunities: /grants/businesses/ and /grants/nonprofits/.
Each has an Overview tab (location, closing date, amount, funder and category breakdowns),
a Grant listings tab (filters, sort, eligibility and a link to each official listing), and an
Accessibility tab (text size, high contrast, reduced motion, keyboard and screen reader notes,
and our commitment).

## Data

`apps/web/scripts/fetch-grants.mjs` writes `apps/web/public/data/grants.json`. It uses free
public sources and needs no account or key:

- Grants.gov search and listing records (federal, all agencies). Businesses and nonprofits are
  picked from each listing's own eligibility codes (businesses: 22, 23; nonprofits: 12, 13;
  unrestricted listings appear in both).
- California Grants Portal ("Grants Offered" open-data table, through data.ca.gov).

Expired and closed listings are removed on every run. The browser also hides anything whose
deadline has passed by the visitor's own date, so a stale snapshot never shows a closed grant.

A source that fails keeps its previous listings, and the page says which source did not refresh.

## Refresh

- `deploy-web.yml` runs the fetch before each build, and runs daily at 06:23 UTC.
- Run locally from `apps/web`: `node scripts/fetch-grants.mjs`.
- Tests: `node --test scripts/fetch-grants.test.mjs` (also part of `pnpm --filter @bullebrowser/web test`).

## Limits

- Coverage is federal plus California. Other state portals can be added as sources in the same
  script (the desktop app already reads NYC, Los Angeles, Montgomery County and the EU portal).
- The site is static, so the listings are a snapshot taken at each build, not a live database
  query. The daily schedule keeps them current within a day.
- Amounts are the figures each source states. A single figure is the most an award may be.
