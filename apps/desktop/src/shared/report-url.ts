// An http(s) page address safe to show and export, or null.
export function cleanUrl(raw: string): URL | null {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    url.hash = '';
    // Keep signed URLs and credentials out of reports and link tooltips.
    for (const key of [...url.searchParams.keys()]) if (/token|key|secret|signature|credential|auth|code/i.test(key)) url.searchParams.set(key, '[redacted]');
    return url;
  } catch {
    return null;
  }
}
