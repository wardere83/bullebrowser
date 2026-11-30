import { test } from 'node:test';
import assert from 'node:assert/strict';
import worker, { parsePath } from './src/worker.mjs';

const env = { RELEASES_OWNER: 'wardere83', RELEASES_REPO: 'bullebrowser-downloads' };
const call = (path, init = {}, fetcher) =>
  worker.fetch(new Request(`https://dl.bullebrowser.com${path}`, init), env, {}, fetcher);

test('accepts only release tags and installer names', () => {
  assert.deepEqual(parsePath('/v0.2.109/BulleBrowser-Setup-0.2.109-x64.exe'), {
    tag: 'v0.2.109',
    file: 'BulleBrowser-Setup-0.2.109-x64.exe',
  });
  assert.ok(parsePath('/v0.2.109/checksums.txt'));
  assert.ok(parsePath('/v0.2.109/BulleBrowser-0.2.109-arm64.AppImage'));
  assert.equal(parsePath('/v0.2.109/latest.yml'), null);
  assert.equal(parsePath('/main/BulleBrowser-Setup.exe'), null);
  assert.equal(parsePath('/v0.2.109/../secret.exe'), null);
  assert.equal(parsePath('/v0.2.109/a/b.exe'), null);
  assert.equal(parsePath('/v0.2.109/%E0%A4%A.exe'), null);
});

test('health answers ok', async () => {
  const res = await call('/health');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'ok');
});

test('streams the file with only its own headers', async () => {
  let seen;
  const fetcher = async (url, init) => {
    seen = { url, init };
    return new Response('BYTES', {
      status: 200,
      headers: { 'Content-Length': '5', 'X-GitHub-Request-Id': 'abc', Server: 'GitHub.com', ETag: '"e"' },
    });
  };
  const res = await call('/v0.2.109/BulleBrowser-0.2.109-arm64.dmg', {}, fetcher);
  assert.equal(seen.url, 'https://github.com/wardere83/bullebrowser-downloads/releases/download/v0.2.109/BulleBrowser-0.2.109-arm64.dmg');
  assert.equal(res.status, 200);
  assert.equal(await res.text(), 'BYTES');
  assert.equal(res.headers.get('Content-Disposition'), 'attachment; filename="BulleBrowser-0.2.109-arm64.dmg"');
  assert.equal(res.headers.get('Content-Length'), '5');
  for (const [name, value] of res.headers) {
    assert.ok(!/github/i.test(`${name} ${value}`), `header leaks storage: ${name}`);
  }
});

test('passes a resume range through', async () => {
  let range;
  const fetcher = async (_url, init) => {
    range = init.headers.Range;
    return new Response('YTES', { status: 206, headers: { 'Content-Range': 'bytes 1-4/5' } });
  };
  const res = await call('/v0.2.109/checksums.txt', { headers: { Range: 'bytes=1-' } }, fetcher);
  assert.equal(range, 'bytes=1-');
  assert.equal(res.status, 206);
  assert.equal(res.headers.get('Content-Range'), 'bytes 1-4/5');
});

test('missing files and storage errors never mention storage', async () => {
  const missing = await call('/v0.2.999/checksums.txt', {}, async () => new Response('Not Found', { status: 404 }));
  assert.equal(missing.status, 404);
  assert.equal(await missing.text(), 'Not found');
  const broken = await call('/v0.2.109/checksums.txt', {}, async () => { throw new Error('github down'); });
  assert.equal(broken.status, 502);
  assert.ok(!/github/i.test(await broken.text()));
});

test('the bare address goes to the download page and other methods are refused', async () => {
  const home = await call('/');
  assert.equal(home.status, 302);
  assert.equal(home.headers.get('Location'), 'https://bullebrowser.com/download/');
  assert.equal((await call('/health', { method: 'POST' })).status, 405);
});
