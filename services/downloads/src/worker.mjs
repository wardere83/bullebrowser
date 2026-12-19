// Serves BulleBrowser installers from https://dl.bullebrowser.com, so a
// download only ever shows a bullebrowser.com address. Each file is streamed
// from the release it belongs to; nothing is stored here.
//
//   GET /<tag>/<file>   for example /v0.2.109/BulleBrowser-Setup-0.2.109-x64.exe
//   GET /health         answers "ok" (the site's build checks it)

const TAG = /^v\d+\.\d+\.\d+$/;
const FILE = /^(?:BulleBrowser-[A-Za-z0-9._-]+\.(?:dmg|exe|AppImage|zip)|checksums\.txt)$/;
const SITE = 'https://bullebrowser.com/download/';

export function parsePath(pathname) {
  const parts = pathname.split('/').filter(Boolean);
  if (parts.length !== 2) return null;
  let tag;
  let file;
  try {
    tag = decodeURIComponent(parts[0]);
    file = decodeURIComponent(parts[1]);
  } catch {
    return null;
  }
  if (!TAG.test(tag) || !FILE.test(file) || file.includes('..')) return null;
  return { tag, file };
}

function plain(status, text, extra = {}) {
  return new Response(text, {
    status,
    headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...extra },
  });
}

function contentType(file) {
  if (file.endsWith('.txt')) return 'text/plain; charset=utf-8';
  if (file.endsWith('.dmg')) return 'application/x-apple-diskimage';
  if (file.endsWith('.zip')) return 'application/zip';
  return 'application/octet-stream';
}

export default {
  async fetch(request, env, ctx, fetcher = fetch) {
    const url = new URL(request.url);
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return plain(405, 'Method not allowed', { Allow: 'GET, HEAD' });
    }
    if (url.pathname === '/health') return plain(200, 'ok');
    if (url.pathname === '/' || url.pathname === '') {
      return new Response(null, { status: 302, headers: { Location: SITE } });
    }
    const target = parsePath(url.pathname);
    if (!target) return plain(404, 'Not found');

    const owner = env?.RELEASES_OWNER || 'wardere83';
    const repo = env?.RELEASES_REPO || 'bullebrowser-downloads';
    const source = `https://github.com/${owner}/${repo}/releases/download/${target.tag}/${target.file}`;
    const range = request.headers.get('Range');
    let upstream;
    try {
      upstream = await fetcher(source, {
        method: request.method,
        redirect: 'follow',
        headers: range ? { Range: range } : {},
      });
    } catch {
      return plain(502, 'The download is unavailable right now. Please try again.');
    }
    if (upstream.status === 404) return plain(404, 'Not found');
    if (!upstream.ok) return plain(502, 'The download is unavailable right now. Please try again.');

    // Only these headers go back, so nothing about where the file is stored
    // reaches the visitor.
    const headers = new Headers({
      'Content-Type': contentType(target.file),
      'Content-Disposition': `attachment; filename="${target.file}"`,
      'Cache-Control': 'public, max-age=86400',
      'Accept-Ranges': 'bytes',
      'X-Content-Type-Options': 'nosniff',
    });
    for (const name of ['Content-Length', 'Content-Range', 'ETag', 'Last-Modified']) {
      const value = upstream.headers.get(name);
      if (value) headers.set(name, value);
    }
    return new Response(request.method === 'HEAD' ? null : upstream.body, { status: upstream.status, headers });
  },
};
