import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  audiencesFromCaTypes,
  audiencesFromGgTypes,
  isExpired,
  normalizeCaRecord,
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
