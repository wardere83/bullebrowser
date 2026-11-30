// Compare complete names after normalizing capitalization and separators.
const SENSITIVE_PARAMETER_NAMES = new Set([
  'token', 'accesstoken', 'refreshtoken', 'idtoken', 'authtoken', 'sessiontoken', 'securitytoken',
  'key', 'apikey', 'accesskey', 'accesskeyid', 'awsaccesskeyid', 'secret', 'clientsecret',
  'signature', 'sig', 'credential', 'credentials', 'auth', 'authorization', 'authcode', 'authorizationcode', 'session', 'sessionid', 'sid', 'jsessionid', 'phpsessid',
  'xamzsignature', 'xamzcredential', 'xamzsecuritytoken', 'xgoogsignature', 'xgoogcredential',
]);

export function isSensitiveSourceParameter(key: string, params: URLSearchParams): boolean {
  return SENSITIVE_PARAMETER_NAMES.has(key.toLowerCase().replace(/[-_]/g, '')) ||
    (key.toLowerCase() === 'code' && params.has('state'));
}

// An http(s) page address safe to show and export, or null.
export function sourceDisplayUrl(raw: string, keepPublicAnchor = false): URL | null {
  try {
    const url = new URL(raw);
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return null;
    // Preserve simple public section anchors and path-like hash routes only.
    if (!keepPublicAnchor || !/^#(?:[a-z][a-z0-9_.-]{0,79}|!?\/[a-z0-9_./-]{1,200})$/i.test(url.hash)) url.hash = '';
    // Keep signed URLs and credentials out of reports and link tooltips.
    for (const key of [...url.searchParams.keys()]) {
      if (isSensitiveSourceParameter(key, url.searchParams)) {
        url.searchParams.set(key, '[redacted]');
        url.hash = '';
      }
    }
    return url;
  } catch {
    return null;
  }
}
