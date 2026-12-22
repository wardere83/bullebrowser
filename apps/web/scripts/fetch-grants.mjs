// Collects open U.S. grant opportunities for the Grants dashboard on
// bullebrowser.com and writes them to public/data/grants.json.
//
//   node scripts/fetch-grants.mjs        (from apps/web, or from the repo root)
//
// Sources are free and need no account or key:
//   - Grants.gov search and listing records (federal, all agencies). Businesses
//     and nonprofits are picked from each listing's own eligibility codes.
//   - The California Grants Portal, through the state's open-data "Grants
//     Offered" table. Its applicant types are read the same way.
//
// Expired listings are removed here, on every run, and again in the browser
// with the visitor's own date, so a stale snapshot never shows a closed grant.
// A source that fails keeps its previous listings for the next run, and the
// build still succeeds: the page then says which source did not refresh.

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { isGrantInstrument } from '../lib/grant-instruments.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const OUTPUT_FILE = path.resolve(HERE, '../public/data/grants.json');

const GG_SEARCH = 'https://api.grants.gov/v1/api/search2';
const GG_RECORD = 'https://api.grants.gov/v1/api/fetchOpportunity';
const CA_API = 'https://data.ca.gov/api/3/action/datastore_search';
const CA_RESOURCE = '111c8c88-21f6-453c-ae2c-b4785a0624f5';

const GG_CONCURRENCY = 6;
const REQUEST_TIMEOUT_MS = 15_000;
/** The whole run stops reading new listings after this, and keeps what it has. */
const TIME_BUDGET_MS = 14 * 60_000;

const GG_BUSINESS = new Set(['22', '23']);
const GG_NONPROFIT = new Set(['12', '13']);
const GG_UNRESTRICTED = '99';

// --- small helpers -------------------------------------------------------

/** Today's calendar date (YYYY-MM-DD) in a named time zone. */
export function todayIn(timeZone, now = new Date()) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

/** True when a listing closed before `today` (both YYYY-MM-DD). */
export function isExpired(deadline, today) {
  return Boolean(deadline) && deadline < today;
}

const NAMED_ENTITIES = {
  reg: '®',
  copy: '©',
  trade: '™',
  times: '×',
  deg: '°',
  amp: '&',
  lt: '<',
  gt: '>',
  quot: '"',
  apos: "'",
  nbsp: ' ',
  ndash: '–',
  mdash: '—',
  lsquo: '‘',
  rsquo: '’',
  ldquo: '“',
  rdquo: '”',
  hellip: '…',
};

const decodeEntities = (text) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => String.fromCodePoint(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (m, dec) => String.fromCodePoint(Number(dec)))
    .replace(/&([a-z]+);/gi, (m, name) => NAMED_ENTITIES[name.toLowerCase()] ?? m);

const stripTags = (value) =>
  decodeEntities(String(value ?? '').replace(/<[^>]*>/g, ' '))
    .replace(/\s+/g, ' ')
    .trim();

/** Only web links are kept; anything else from the feed falls back to the source home page. */
const safeUrl = (value, fallback) => {
  try {
    const url = new URL(String(value ?? '').trim());
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.href : fallback;
  } catch {
    return fallback;
  }
};

const clip = (value, length) => {
  const text = stripTags(value);
  return text.length > length ? `${text.slice(0, length - 1).trimEnd()}…` : text;
};

const money = (text) => Number(String(text).replace(/,/g, ''));

/** Amounts read from text: "Between $250,000.00 and $500,000.00" or "Up to $1,000,000". */
export function parseAmountText(text) {
  const source = String(text ?? '');
  const figures = [...source.matchAll(/\$\s?([\d][\d,]*(?:\.\d+)?)/g)]
    .map((m) => money(m[1]))
    .filter(Number.isFinite);
  if (!figures.length) return { min: null, max: null };
  if (/between/i.test(source) && figures.length >= 2) {
    return { min: Math.min(figures[0], figures[1]), max: Math.max(figures[0], figures[1]) };
  }
  // A single figure is the most an award may be, never the least.
  return { min: null, max: Math.max(...figures) };
}

/** Grants.gov's "awardCeiling" and "awardFloor" are numbers, or the word "none". */
export function parseGgMoney(value) {
  const n = money(String(value ?? '').replace(/[^\d.,]/g, ''));
  return Number.isFinite(n) && n > 0 ? n : null;
}

/** Grants.gov dates: "2027-02-12-00-00-00" or "Feb 12, 2027 12:00:00 AM EST". */
export function parseGgDate(value) {
  const text = String(value ?? '').trim();
  const iso = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const us = text.match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (us) return `${us[3]}-${us[1]}-${us[2]}`;
  const named = Date.parse(text.replace(/\s(EST|EDT|PST|PDT)$/, ''));
  if (/^[A-Za-z]{3} \d/.test(text) && Number.isFinite(named)) {
    const d = new Date(named);
    return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
  }
  return null;
}

export function audiencesFromGgTypes(ids) {
  const set = new Set(ids);
  const out = [];
  if (set.has(GG_UNRESTRICTED) || [...set].some((id) => GG_BUSINESS.has(id))) out.push('business');
  if (set.has(GG_UNRESTRICTED) || [...set].some((id) => GG_NONPROFIT.has(id)))
    out.push('nonprofit');
  return out;
}

export function audiencesFromCaTypes(text) {
  const parts = String(text ?? '')
    .split(';')
    .map((s) => s.trim());
  const out = [];
  if (parts.includes('Business')) out.push('business');
  if (parts.includes('Nonprofit')) out.push('nonprofit');
  return out;
}

// --- Grants.gov ----------------------------------------------------------

export function normalizeGgRecord(data, fetchedAt) {
  // Posted listings keep details under `synopsis`; forecasts under `forecast`.
  const s = data?.synopsis ?? data?.forecast ?? {};
  const ids = (s.applicantTypes ?? []).map((t) => String(t.id));
  const instrument = (s.fundingInstruments ?? []).map((i) => i.description).filter(Boolean).join(', ');
  if (!isGrantInstrument(instrument)) return null;
  const eligibleApplicants = [...new Set((s.applicantTypes ?? []).map((type) => clip(type.description, 200)).filter(Boolean))];
  const audiences = audiencesFromGgTypes(ids);
  if (!audiences.length) return null;
  const deadline = parseGgDate(
    s.responseDateStr ||
      s.responseDate ||
      s.estApplicationResponseDateStr ||
      s.estApplicationResponseDate,
  );
  const archive = parseGgDate(s.archiveDateStr || s.archiveDate);
  const amount = { min: parseGgMoney(s.awardFloor), max: parseGgMoney(s.awardCeiling) };
  const amountText =
    amount.max && amount.min
      ? `$${amount.min.toLocaleString('en-US')} to $${amount.max.toLocaleString('en-US')}`
      : amount.max
        ? `Up to $${amount.max.toLocaleString('en-US')}`
        : 'Not stated on the listing';
  return {
    id: `gg-${data.id}`,
    source: 'grants-gov',
    title: clip(data.opportunityTitle, 300),
    funder: clip(
      data?.agencyDetails?.agencyName ||
        data?.topAgencyDetails?.agencyName ||
        s.agencyName ||
        'Federal agency',
      160,
    ),
    funderLevel: 'federal',
    state: null,
    location: 'United States (federal)',
    audiences,
    instrument: clip(instrument, 80),
    categories: (s.fundingActivityCategories ?? []).map((c) => c.description).filter(Boolean),
    amountMin: amount.min,
    amountMax: amount.max,
    amountText,
    deadline,
    deadlineText: deadline ? '' : 'Not yet set',
    rolling: !deadline,
    status: data.docType === 'forecast' || data.ost === 'FORECASTED' ? 'forecast' : 'open',
    archiveDate: archive,
    number: clip(data.opportunityNumber, 120),
    url: `https://www.grants.gov/search-results-detail/${data.id}`,
    eligibleApplicants,
    eligibility: clip(s.applicantEligibilityDesc, 4000),
    fetchedAt,
  };
}

async function postJson(url, body, attempts = 3) {
  let lastError;
  for (let i = 0; i < attempts; i += 1) {
    try {
      const res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', accept: 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } catch (error) {
      lastError = error;
      await new Promise((r) => setTimeout(r, 800 * (i + 1)));
    }
  }
  throw lastError;
}

async function fetchGrantsGov(today, fetchedAt, deadlineAt, previousById) {
  const search = await postJson(GG_SEARCH, {
    rows: 3000,
    oppStatuses: 'forecasted|posted',
    startRecordNum: 0,
  });
  const hits = search?.data?.oppHits ?? [];
  if (!hits.length) throw new Error('Grants.gov returned no listings');
  // Hits carry close dates already; expired ones are dropped before any record is read.
  const live = hits.filter((hit) => {
    const close = parseGgDate(hit.closeDate);
    return !isExpired(close, today);
  });
  const out = [];
  const settled = new Set();
  let index = 0;
  const worker = async () => {
    while (index < live.length && Date.now() < deadlineAt) {
      const hit = live[index];
      index += 1;
      try {
        const record = await postJson(GG_RECORD, { opportunityId: Number(hit.id) }, 2);
        settled.add(`gg-${hit.id}`);
        const grant = normalizeGgRecord(record?.data, fetchedAt);
        if (!grant) continue;
        if (isExpired(grant.deadline, today)) continue;
        if (grant.archiveDate && isExpired(grant.archiveDate, today)) continue;
        out.push(grant);
      } catch {
        // Not settled: the last copy of this listing is carried below.
      }
    }
  };
  await Promise.all(Array.from({ length: GG_CONCURRENCY }, worker));
  // Listings not read this run (failed detail request or out of time) keep their last copy.
  // Only listings that were never read this run (failed request or out of time) keep their last copy.
  const kept = live
    .filter((hit) => !settled.has(`gg-${hit.id}`))
    .map((hit) => previousById.get(`gg-${hit.id}`))
    .filter(Boolean);
  return { grants: [...out, ...kept], found: live.length, kept: kept.length };
}

// --- California Grants Portal -------------------------------------------

export function normalizeCaRecord(row, fetchedAt, today) {
  if (row.Status === 'closed' || !isGrantInstrument(row.Type)) return null;
  const audiences = audiencesFromCaTypes(row.ApplicantType);
  if (!audiences.length) return null;
  const raw = String(row.ApplicationDeadline ?? '').trim();
  const deadline = /^\d{4}-\d{2}-\d{2}/.test(raw) ? raw.slice(0, 10) : null;
  if (isExpired(deadline, today)) return null;
  const amounts = parseAmountText(row.EstAmounts);
  const amountText = clip(row.EstAmounts, 160) || 'Not stated on the listing';
  const categories = String(row.Categories ?? '')
    .split(';')
    .map((c) => c.trim())
    .filter(Boolean);
  return {
    id: `ca-${row.PortalID}`,
    source: 'ca-grants-portal',
    title: clip(row.Title, 300),
    funder: clip(row.AgencyDept || 'State of California', 160),
    funderLevel: 'state',
    state: 'California',
    location: `California (${clip(row.Geography || 'Statewide', 60)})`,
    audiences,
    instrument: row.Type,
    categories,
    amountMin: amounts.min,
    amountMax: amounts.max,
    amountText,
    deadline,
    deadlineText: deadline ? '' : clip(raw || 'Ongoing', 60),
    rolling: !deadline,
    status: row.Status === 'forecasted' ? 'forecast' : 'open',
    archiveDate: null,
    number: clip(row.GrantID || '', 120),
    url: safeUrl(row.GrantURL || row.AgencyURL, 'https://www.grants.ca.gov/'),
    eligibleApplicants: [...new Set(String(row.ApplicantType ?? '').split(';').map(type => clip(type, 200)).filter(Boolean))],
    eligibility: clip(row.ApplicantTypeNotes, 4000),
    fetchedAt,
  };
}

async function fetchCalifornia(today, fetchedAt) {
  const rows = [];
  for (let offset = 0; offset < 5000; offset += 1000) {
    const url = `${CA_API}?resource_id=${CA_RESOURCE}&limit=1000&offset=${offset}`;
    const res = await fetch(url, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS * 2),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const page = (await res.json())?.result?.records ?? [];
    rows.push(...page);
    if (page.length < 1000) break;
  }
  if (!rows.length) throw new Error('California returned no listings');
  const grants = rows.map((row) => normalizeCaRecord(row, fetchedAt, today)).filter(Boolean);
  return { grants, found: rows.length };
}

// --- merge and write -----------------------------------------------------

async function readPrevious() {
  const published = process.env.GRANTS_PREVIOUS_URL;
  if (published) {
    try {
      const res = await fetch(published, { signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
      if (res.ok) return await res.json();
    } catch {
      // Fall through to the checked-in copy.
    }
  }
  try {
    return JSON.parse(await readFile(OUTPUT_FILE, 'utf8'));
  } catch {
    return null;
  }
}

/** Keeps the listings that are still open today. Used on fresh and carried-over records alike. */
export function pruneExpired(grants, today) {
  // `today` is a date string, or a function returning the date for each grant's source.
  const dayOf = typeof today === 'function' ? today : () => today;
  return grants.filter((g) => {
    const day = dayOf(g);
    return !isExpired(g.deadline, day) && !(g.archiveDate && isExpired(g.archiveDate, day));
  });
}

export async function build({ now = new Date(), outputFile = OUTPUT_FILE } = {}) {
  const started = Date.now();
  const deadlineAt = started + TIME_BUDGET_MS;
  const fetchedAt = now.toISOString();
  const today = todayIn('America/New_York', now);
  const previous = await readPrevious();
  // A retained snapshot must not revive financing previously misclassified as grants.
  const prevGrants = (previous?.grants ?? []).filter(g => isGrantInstrument(g.instrument));
  const sources = [];
  let grants = [];

  for (const [id, name, url, run] of [
    [
      'grants-gov',
      'Grants.gov',
      'https://www.grants.gov/',
      () =>
        fetchGrantsGov(
          today,
          fetchedAt,
          deadlineAt,
          new Map(prevGrants.filter((g) => g.source === 'grants-gov').map((g) => [g.id, g])),
        ),
    ],
    [
      'ca-grants-portal',
      'California Grants Portal',
      'https://www.grants.ca.gov/',
      () => fetchCalifornia(todayIn('America/Los_Angeles', now), fetchedAt),
    ],
  ]) {
    try {
      const { grants: fresh, found, kept = 0 } = await run();
      grants.push(...fresh);
      sources.push({
        id,
        name,
        url,
        status: kept ? 'partial' : 'refreshed',
        listed: fresh.length,
        found,
        ...(kept ? { carriedDetails: kept } : {}),
      });
    } catch (error) {
      const carried = pruneExpired(
        prevGrants.filter((g) => g.source === id),
        (g) => (g.source === 'ca-grants-portal' ? todayIn('America/Los_Angeles', now) : today),
      );
      grants.push(...carried);
      sources.push({
        id,
        name,
        url,
        status: 'carried',
        listed: carried.length,
        error: String(error.message || error),
      });
      console.warn(
        `[grants] ${name} did not refresh: ${error.message || error}. Kept ${carried.length} open listings.`,
      );
    }
  }

  const todayCA = todayIn('America/Los_Angeles', now);
  grants = pruneExpired(grants, (g) => (g.source === 'ca-grants-portal' ? todayCA : today));
  grants = grants.filter(g => isGrantInstrument(g.instrument));
  const seen = new Set();
  grants = grants.filter((g) => (seen.has(g.id) ? false : seen.add(g.id)));
  grants.sort(
    (a, b) =>
      (a.deadline || '9999').localeCompare(b.deadline || '9999') || a.title.localeCompare(b.title),
  );

  for (const source of sources) source.listed = grants.filter(g => g.source === source.id).length;

  const output = {
    generatedAt: fetchedAt,
    today,
    count: grants.length,
    sources,
    grants,
  };
  await mkdir(path.dirname(outputFile), { recursive: true });
  await writeFile(outputFile, `${JSON.stringify(output)}\n`);
  console.log(
    `[grants] wrote ${grants.length} open listings to ${path.relative(process.cwd(), outputFile)}`,
  );
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  build().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
