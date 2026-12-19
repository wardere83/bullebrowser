import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import vm from 'node:vm';

const desktop = createRequire(new URL('../apps/desktop/package.json', import.meta.url));
const builder = createRequire(desktop.resolve('electron-builder'));
const appBuilder = createRequire(builder.resolve('app-builder-lib'));
const tar = appBuilder('tar');
const run = promisify(execFile);

test('native header installation downloads and verifies a streamed archive with an empty cache', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'bulle-headers-'));
  let server;
  try {
    const version = process.versions.node;
    const name = `node-v${version}`;
    const seed = path.join(root, 'seed');
    await mkdir(path.join(seed, name, 'include/node'), { recursive: true });
    await writeFile(path.join(seed, name, 'include/node/node.h'), '// header fixture');
    await writeFile(path.join(seed, name, 'common.gypi'), '{}');
    const archive = path.join(root, 'headers.tgz');
    await tar.create({ file: archive, cwd: seed, gzip: true }, [name]);
    const bytes = await readFile(archive);
    const library = Buffer.from('node library fixture');
    const hash = (data) => createHash('sha256').update(data).digest('hex');
    const sums = `${hash(bytes)}  ${name}-headers.tar.gz\n` + ['x64', 'x86', 'arm64']
      .map((arch) => `${hash(library)}  win-${arch}/node.lib\n`).join('');
    const requests = [];
    server = createServer((req, res) => {
      requests.push(req.url);
      if (req.url.endsWith('headers.tar.gz')) res.end(bytes);
      else if (req.url.endsWith('SHASUMS256.txt')) res.end(sums);
      else if (req.url.endsWith('node.lib')) res.end(library);
      else { res.writeHead(404); res.end(); }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const rebuild = createRequire(appBuilder.resolve('@electron/rebuild'));
    const bin = rebuild.resolve('node-gyp/bin/node-gyp.js');
    const cache = path.join(root, 'empty-cache');
    await run(process.execPath, [bin, 'install', `--target=${version}`, `--devdir=${cache}`,
      `--dist-url=http://127.0.0.1:${server.address().port}`, '--ensure'], { timeout: 20_000 });
    assert.equal(await readFile(path.join(cache, version, 'include/node/node.h'), 'utf8'), '// header fixture');
    assert.ok(requests.some((url) => url.endsWith('headers.tar.gz')));
    assert.ok(requests.some((url) => url.endsWith('SHASUMS256.txt')));
  } finally {
    if (server) await new Promise((resolve) => server.close(resolve));
    await rm(root, { recursive: true, force: true });
  }
});

test('voice runtime installer awaits streamed extraction and writes only selected binary files', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'bulle-runtime-archive-'));
  try {
    const seed = path.join(root, 'seed');
    await mkdir(path.join(seed, 'runtime/lib'), { recursive: true });
    await writeFile(path.join(seed, 'runtime/lib/selected.so'), 'selected binary');
    await writeFile(path.join(seed, 'runtime/lib/ignored.so'), 'ignore this');
    const file = path.join(root, 'runtime.tgz');
    await tar.create({ file, cwd: seed, gzip: true }, ['runtime']);
    const bytes = await readFile(file);
    const transformers = createRequire(desktop.resolve('@huggingface/transformers'));
    const runtime = createRequire(transformers.resolve('onnxruntime-node'));
    const script = await readFile(runtime.resolve('onnxruntime-node/script/install.js'), 'utf8');
    const start = script.indexOf('async function downloadAndExtract(');
    const end = script.indexOf('\nfunction tryGetCudaVersion()', start);
    assert.ok(start > 0 && end > start);
    const download = vm.runInNewContext(`(${script.slice(start, end)})`, {
      fs, path, tar: runtime('tar'), pipeline, console: { log() {} },
      https: { get(_url, callback) {
        const response = Readable.from([bytes]);
        response.statusCode = 200;
        response.headers = { 'content-type': 'application/octet-stream' };
        callback(response);
        return { on() {} };
      } },
    });
    const dest = path.join(root, 'binaries');
    await mkdir(dest);
    await download('https://fixture.invalid/runtime.tgz', dest, new Set(['selected.so']));
    assert.equal(await readFile(path.join(dest, 'selected.so'), 'utf8'), 'selected binary');
    assert.equal(fs.existsSync(path.join(dest, 'ignored.so')), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});
