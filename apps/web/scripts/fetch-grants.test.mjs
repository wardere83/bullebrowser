import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { isGrantInstrument } from '../lib/grant-instruments.mjs';
import {
  build,
  audiencesFromCaTypes,
  audiencesFromGgTypes,
  isExpired,
  normalizeCaRecord,
  normalizeGgRecord,
  parseAmountText,
  parseGgDate,
  parseGgMoney,
  pruneExpired,
  todayIn,
} from './fetch-grants.mjs';

const TODAY = '2026-12-22';

test('a listing that closed before today is expired; today itself is still open', () => {
  assert.equal(isExpired('2026-12-21', TODAY), true);
  assert.equal(isExpired('2026-12-22', TODAY), false);
  assert.equal(isExpired(null, TODAY), false, 'rolling listings have no closing date to pass');
});

test('pruneExpired removes closed and archived grants from a snapshot', () => {
  const grants = [
    { id: 'a', deadline: '2026-11-01', archiveDate: null },
    { id: 'b', deadline: '2027-01-15', archiveDate: '2026-12-01' },
    { id: 'c', deadline: null, archiveDate: null },
    { id: 'd', deadline: '2027-03-01', archiveDate: '2027-04-01' },
  ];
  assert.deepEqual(
    pruneExpired(grants, TODAY).map((g) => g.id),
    ['c', 'd'],
  );
});

test('amounts: a range reads as min and max, a single figure reads as the most an award may be', () => {
  assert.deepEqual(parseAmountText('Between $250,000.00 and $500,000.00'), {
    min: 250000,
    max: 500000,
  });
  assert.deepEqual(parseAmountText('Up to $1,000,000.00'), { min: null, max: 1000000 });
  assert.deepEqual(parseAmountText('Varies'), { min: null, max: null });
});

test('Grants.gov money and dates parse from the forms the API uses', () => {
  assert.equal(parseGgMoney('none'), null);
  assert.equal(parseGgMoney('750000'), 750000);
  assert.equal(parseGgDate('2027-02-12-00-00-00'), '2027-02-12');
  assert.equal(parseGgDate('03/15/2027'), '2027-03-15');
  assert.equal(parseGgDate(''), null);
});

test('audiences come from each source’s own eligibility codes only', () => {
  assert.deepEqual(audiencesFromGgTypes(['23', '00']), ['business']);
  assert.deepEqual(audiencesFromGgTypes(['12']), ['nonprofit']);
  assert.deepEqual(audiencesFromGgTypes(['99']), ['business', 'nonprofit']);
  assert.deepEqual(audiencesFromGgTypes(['00', '01']), []);
  assert.deepEqual(audiencesFromCaTypes('Business; Nonprofit; Public Agency'), [
    'business',
    'nonprofit',
  ]);
  assert.deepEqual(audiencesFromCaTypes('Public Agency'), []);
});

test('California listings: closed and past-deadline rows are dropped, ongoing rows stay', () => {
  const base = {
    PortalID: 1,
    Title: 'Test',
    AgencyDept: 'Agency',
    ApplicantType: 'Nonprofit',
    Geography: 'Statewide',
    Type: 'Grant',
    Categories: 'Education; Health',
    EstAmounts: 'Between $1.00 and $750,000.00',
  };
  assert.equal(
    normalizeCaRecord(
      { ...base, Status: 'closed', ApplicationDeadline: '2027-01-01 00:00:00' },
      'x',
      TODAY,
    ),
    null,
  );
  assert.equal(
    normalizeCaRecord(
      { ...base, Status: 'active', ApplicationDeadline: '2026-12-01 23:59:00' },
      'x',
      TODAY,
    ),
    null,
  );
  const ongoing = normalizeCaRecord(
    { ...base, Status: 'active', ApplicationDeadline: 'Ongoing' },
    'x',
    TODAY,
  );
  assert.equal(ongoing.rolling, true);
  assert.equal(ongoing.amountMax, 750000);
  assert.deepEqual(ongoing.categories, ['Education', 'Health']);
});

test('todayIn reports the calendar date in the named zone', () => {
  assert.equal(todayIn('America/New_York', new Date('2026-12-22T03:00:00Z')), '2026-12-21');
  assert.equal(todayIn('America/Los_Angeles', new Date('2026-12-22T03:00:00Z')), '2026-12-21');
  assert.equal(todayIn('UTC', new Date('2026-12-22T03:00:00Z')), '2026-12-22');
});

test('forecast records read eligibility, dates and agency from their forecast payload', () => {
  const grant = normalizeGgRecord(
    {
      id: 355824,
      opportunityTitle: 'Forecast fixture',
      opportunityNumber: 'HHS-F-1',
      docType: 'forecast',
      ost: 'FORECASTED',
      agencyDetails: { agencyName: 'Office of the Assistant Secretary for Health' },
      forecast: {
        awardCeiling: '600000',
        awardFloor: '450000',
        estApplicationResponseDateStr: '2027-06-23-00-00-00',
        applicantTypes: [{ id: '12', description: 'Nonprofits' }],
        fundingInstruments: [{ id: 'G', description: 'Grant' }],
        fundingActivityCategories: [{ id: 'HL', description: 'Health' }],
      },
    },
    '2026-12-22T00:00:00.000Z',
  );
  assert.ok(grant, 'forecast should normalize');
  assert.deepEqual(grant.audiences, ['nonprofit']);
  assert.equal(grant.status, 'forecast');
  assert.equal(grant.funder, 'Office of the Assistant Secretary for Health');
  assert.equal(grant.deadline, '2027-06-23');
});

test('expiry follows each source calendar date when a function is passed', () => {
  const grants = [
    { id: 'ca-1', source: 'ca-grants-portal', deadline: '2026-12-22', archiveDate: null },
    { id: 'gg-1', source: 'grants-gov', deadline: '2026-12-22', archiveDate: null },
  ];
  const kept = pruneExpired(grants, (g) =>
    g.source === 'ca-grants-portal' ? '2026-12-21' : '2026-12-23',
  );
  assert.deepEqual(
    kept.map((g) => g.id),
    ['ca-1'],
  );
});

test('rejects ordinary loans, bond financing and mixed instruments from grant totals', () => {
  const base = { Status: 'active', ApplicantType: 'Business; Nonprofit', ApplicationDeadline: 'Ongoing' };
  for (const [PortalID, Title, Type] of [
    [1848, 'California Pollution Control Financing Authority Exempt Facility Bond Financing Program', 'Loan'],
    [3309, 'Greenhouse Gas Reduction Loan Program', 'Loan'],
    [1, 'Combined grant and loan package', 'Grant; Loan'],
  ]) {
    assert.equal(normalizeCaRecord({ ...base, PortalID, Title, Type }, 'x', TODAY), null);
    assert.equal(isGrantInstrument(Type), false);
  }
  assert.ok(normalizeCaRecord({ ...base, PortalID: 2, Title: 'Grant award', Type: 'Grant' }, 'x', TODAY));
  assert.equal(isGrantInstrument('Cooperative Agreement, Grant'), true);
  assert.equal(isGrantInstrument('Cooperative Agreement'), true);
  assert.equal(normalizeCaRecord({ ...base, PortalID: 4, Title: 'Unknown instrument' }, 'x', TODAY), null);
  for (const instrument of ['Loan', 'Grant; Loan', 'Procurement Contract', 'Grant, Procurement Contract', 'Other', 'Grant, Other', '', undefined]) {
    assert.equal(isGrantInstrument(instrument), false);
  }
  const federal = {
    id: 123,
    synopsis: { applicantTypes: [{ id: '23', description: 'Small businesses' }], fundingInstruments: [{ description: 'Grant' }, { description: 'Procurement Contract' }] },
  };
  assert.equal(normalizeGgRecord(federal, 'x'), null);
  assert.equal(normalizeGgRecord({ ...federal, synopsis: { applicantTypes: federal.synopsis.applicantTypes } }, 'x'), null);
  assert.ok(normalizeGgRecord({ ...federal, synopsis: { ...federal.synopsis, fundingInstruments: [{ description: 'Cooperative Agreement' }, { description: 'Grant' }] } }, 'x'));
});

test('federal structured eligible applicants are preserved separately from additional notes', () => {
  const categories = [
    { id: '02', description: 'County governments' },
    { id: '13', description: 'Nonprofits that do not have a 501(c)(3) status with the IRS, other than institutions of higher education' },
    { id: '12', description: 'Nonprofits having a 501(c)(3) status with the IRS, other than institutions of higher education' },
  ];
  const record = normalizeGgRecord({
    id: 363961,
    opportunityTitle: 'OJJDP FY 2026 Second Chance Act Youth Reentry Program',
    synopsis: {
      applicantTypes: categories,
      applicantEligibilityDesc: 'Units of local governments',
      fundingInstruments: [{ id: 'G', description: 'Grant' }],
    },
  }, 'x');
  assert.deepEqual(record.audiences, ['nonprofit']);
  assert.deepEqual(record.eligibleApplicants, categories.map(category => category.description));
  assert.equal(record.eligibility, 'Units of local governments');
  const state = normalizeCaRecord({ PortalID: 3, Title: 'Grant', Status: 'active', ApplicantType: 'Business; Nonprofit', ApplicantTypeNotes: 'Additional requirements', Type: 'Grant' }, 'x', TODAY);
  assert.deepEqual(state.eligibleApplicants, ['Business', 'Nonprofit']);
  assert.equal(state.eligibility, 'Additional requirements');
});

test('failed and partial feeds cannot carry previously misclassified instruments into totals', async (t) => {
  const dir = await mkdtemp(path.join(tmpdir(), 'grant-feed-test-'));
  const originalPrevious = process.env.GRANTS_PREVIOUS_URL;
  process.env.GRANTS_PREVIOUS_URL = 'https://fixture.example/previous';
  t.after(async () => {
    if (originalPrevious === undefined) delete process.env.GRANTS_PREVIOUS_URL;
    else process.env.GRANTS_PREVIOUS_URL = originalPrevious;
    await rm(dir, { recursive: true, force: true });
  });
  const previous = {
    grants: [
      ...['Grant', 'Loan', 'Grant; Loan', 'Cooperative Agreement', undefined].map((instrument, i) => ({
        id: `ca-${i + 1}`, source: 'ca-grants-portal', instrument, title: `CA ${i}`, deadline: '2027-03-01',
      })),
      ...['Grant', 'Procurement Contract', 'Grant, Other', 'Cooperative Agreement', 'Other'].map((instrument, i) => ({
        id: `gg-${i + 1}`, source: 'grants-gov', instrument, title: `Federal ${i}`, deadline: '2027-03-01',
      })),
    ],
  };
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === process.env.GRANTS_PREVIOUS_URL) return Response.json(previous);
    if (url.includes('search2')) return Response.json({ data: { oppHits: [1, 2, 3, 4, 5, 6, 7].map(id => ({ id, closeDate: '2027-03-01' })) } });
    if (url.includes('fetchOpportunity')) {
      const id = JSON.parse(options.body).opportunityId;
      if (id <= 5) return new Response('', { status: 503 });
      return Response.json({ data: { id, opportunityTitle: `Fresh ${id}`, synopsis: {
        applicantTypes: [{ id: '99', description: 'Unrestricted, subject to clarification' }],
        applicantEligibilityDesc: 'Additional requirements apply.',
        fundingInstruments: [{ description: id === 6 ? 'Grant' : 'Procurement Contract' }],
        responseDate: '2027-03-01',
      } } });
    }
    if (url.includes('data.ca.gov')) return new Response('', { status: 503 });
    throw new Error('Unexpected fetch: ' + url);
  });
  const output = await build({ now: new Date('2026-12-22T12:00:00Z'), outputFile: path.join(dir, 'grants.json') });
  assert.deepEqual(output.grants.map(g => g.id).sort(), ['ca-1', 'ca-4', 'gg-1', 'gg-4', 'gg-6']);
  assert.equal(output.count, 5);
  const [federal, california] = output.sources;
  assert.deepEqual([federal.status, federal.listed, federal.carriedDetails, federal.found], ['partial', 3, 2, 7]);
  assert.deepEqual([california.status, california.listed], ['carried', 2]);
  const fresh = output.grants.find(g => g.id === 'gg-6');
  assert.deepEqual(fresh.audiences, ['business', 'nonprofit']);
  assert.deepEqual(fresh.eligibleApplicants, ['Unrestricted, subject to clarification']);
  assert.equal(fresh.eligibility, 'Additional requirements apply.');
});
