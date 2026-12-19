// Rules for "Hosting by Open Domains": which files a site may contain, how big it may
// be, and what in a page should wait for a person before it goes live. Everything
// here is pure so it can be tested without a database, a disk or a scanner.

export const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;
export const MB = 1024 * 1024;

// Static files only. Scripts are left out on purpose: hosted pages are served with a
// sandbox CSP that blocks them anyway, and refusing them keeps the service from being
// used to host droppers for other sites.
export const ALLOWED_EXTENSIONS = Object.freeze(new Set([
  'html', 'htm', 'css', 'txt', 'md', 'json', 'xml', 'csv', 'webmanifest', 'map',
  'svg', 'png', 'jpg', 'jpeg', 'gif', 'webp', 'avif', 'ico', 'bmp',
  'woff', 'woff2', 'ttf', 'otf', 'eot',
  'mp3', 'ogg', 'wav', 'mp4', 'webm', 'pdf',
]));

// Named so the error can say why, rather than just "not allowed".
export const BLOCKED_EXTENSIONS = Object.freeze(new Set([
  'exe', 'dll', 'msi', 'msix', 'scr', 'com', 'bat', 'cmd', 'ps1', 'vbs', 'vbe', 'jse', 'wsf', 'hta', 'cpl', 'lnk', 'reg',
  'apk', 'aab', 'xapk', 'ipa', 'dmg', 'pkg', 'app', 'deb', 'rpm', 'appimage', 'jar', 'sh', 'bin', 'elf', 'so', 'dylib',
  'zip', 'rar', '7z', 'gz', 'tgz', 'bz2', 'xz', 'tar', 'iso', 'img', 'cab',
  'php', 'phtml', 'cgi', 'pl', 'py', 'rb', 'asp', 'aspx', 'jsp', 'htaccess',
  'js', 'mjs', 'cjs', 'wasm', 'swf', 'docm', 'xlsm', 'pptm',
]));

// Content that is an executable or an archive whatever its name says.
const MAGIC = [
  { label: 'Windows executable', bytes: [0x4d, 0x5a] },
  { label: 'Linux executable', bytes: [0x7f, 0x45, 0x4c, 0x46] },
  { label: 'Mach-O executable', bytes: [0xcf, 0xfa, 0xed, 0xfe] },
  { label: 'Mach-O executable', bytes: [0xfe, 0xed, 0xfa, 0xcf] },
  { label: 'Java class or Mach-O universal binary', bytes: [0xca, 0xfe, 0xba, 0xbe] },
  { label: 'zip archive or app package', bytes: [0x50, 0x4b, 0x03, 0x04] },
  { label: 'RAR archive', bytes: [0x52, 0x61, 0x72, 0x21] },
  { label: '7-Zip archive', bytes: [0x37, 0x7a, 0xbc, 0xaf] },
  { label: 'gzip archive', bytes: [0x1f, 0x8b] },
  { label: 'Windows installer', bytes: [0xd0, 0xcf, 0x11, 0xe0] },
  { label: 'WebAssembly module', bytes: [0x00, 0x61, 0x73, 0x6d] },
];

export const DEFAULT_LIMITS = Object.freeze({
  max_sites_per_account: 1,
  max_account_mb: 100,
  max_files: 1000,
  max_file_mb: 25,
  max_versions: 5,
  pool_gb: 50,
  publishes_per_hour: 10,
});

export function limitsFrom(settings = {}) {
  const pick = (key) => {
    const value = Number(settings[key]);
    return Number.isFinite(value) && value > 0 ? value : DEFAULT_LIMITS[key];
  };
  return {
    maxSites: Math.floor(pick('max_sites_per_account')),
    maxAccountBytes: Math.floor(pick('max_account_mb') * MB),
    maxFiles: Math.floor(pick('max_files')),
    maxFileBytes: Math.floor(pick('max_file_mb') * MB),
    maxVersions: Math.floor(pick('max_versions')),
    poolBytes: Math.floor(pick('pool_gb') * 1024 * MB),
    publishesPerHour: Math.floor(pick('publishes_per_hour')),
  };
}

export function normalHostname(value) {
  return String(value || '').trim().toLowerCase().replace(/\.+$/, '');
}

export function validHostname(value) {
  const host = normalHostname(value);
  return HOSTNAME.test(host) && !host.split('.').some((label) => label === '..') ? host : '';
}

export function extensionOf(path) {
  const name = String(path).split('/').pop() || '';
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot + 1).toLowerCase() : '';
}

// A site path such as "blog/post.html". Returns null when the path could escape the
// site folder or would be awkward to serve.
export function normalSitePath(value) {
  const raw = String(value ?? '').replace(/^\/+/, '');
  if (!raw || raw.length > 512) return null;
  if (/[\\\u0000-\u001f\u007f]/.test(raw)) return null;
  const segments = raw.split('/');
  for (const segment of segments) {
    if (!segment || segment === '.' || segment === '..' || segment.length > 255) return null;
    if (segment.startsWith('.')) return null;
    if (/[<>:"|?*]/.test(segment)) return null;
  }
  return segments.join('/');
}

export function magicLabel(buffer) {
  for (const { label, bytes } of MAGIC) {
    if (buffer.length >= bytes.length && bytes.every((byte, index) => buffer[index] === byte)) return label;
  }
  return null;
}

export function fileTypeProblem(path, buffer) {
  const ext = extensionOf(path);
  if (!ext) return `${path} has no file extension. Only static files such as .html, .css and images can be hosted.`;
  if (BLOCKED_EXTENSIONS.has(ext)) return `${path} is a .${ext} file. Executables, archives, scripts and server code can't be hosted.`;
  if (!ALLOWED_EXTENSIONS.has(ext)) return `${path} is a .${ext} file, which isn't supported. Only static files such as .html, .css, images and fonts can be hosted.`;
  const magic = magicLabel(buffer);
  if (magic) return `${path} looks like a ${magic}, which can't be hosted.`;
  return null;
}

// Decodes and checks an upload. `files` is [{ path, content, encoding }] where encoding is
// "base64" (default) or "utf8". Returns { files: [{ path, buffer }], bytes } or { error }.
export function prepareUpload(files, limits) {
  if (!Array.isArray(files) || !files.length) return { error: 'The upload has no files.' };
  if (files.length > limits.maxFiles) return { error: `A site can have at most ${limits.maxFiles.toLocaleString('en-GB')} files. This upload has ${files.length.toLocaleString('en-GB')}.` };
  const seen = new Set();
  const prepared = [];
  let bytes = 0;
  for (const item of files) {
    const path = normalSitePath(item?.path);
    if (!path) return { error: `"${String(item?.path ?? '').slice(0, 120)}" isn't a valid file path.` };
    const key = path.toLowerCase();
    if (seen.has(key)) return { error: `${path} appears more than once.` };
    seen.add(key);
    const encoding = item.encoding === 'utf8' ? 'utf8' : 'base64';
    if (typeof item.content !== 'string') return { error: `${path} has no content.` };
    if (encoding === 'base64' && !/^[A-Za-z0-9+/_-]*={0,2}$/.test(item.content)) return { error: `${path} isn't valid base64.` };
    const buffer = Buffer.from(item.content, encoding);
    if (buffer.length > limits.maxFileBytes) return { error: `${path} is ${formatBytes(buffer.length)}. Files can be at most ${formatBytes(limits.maxFileBytes)}.` };
    const problem = fileTypeProblem(path, buffer);
    if (problem) return { error: problem };
    bytes += buffer.length;
    prepared.push({ path, buffer });
  }
  // A file and a folder can't share a name ("docs" and "docs/index.html").
  for (const key of seen) {
    const parts = key.split('/');
    for (let index = 1; index < parts.length; index += 1) {
      const folder = parts.slice(0, index).join('/');
      if (seen.has(folder)) return { error: `${folder} is used as both a file and a folder.` };
    }
  }
  if (!seen.has('index.html')) return { error: 'The site needs an index.html at the top level.' };
  return { files: prepared, bytes };
}

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 * MB) return `${(value / (1024 * MB)).toFixed(1)} GB`;
  if (value >= MB) return `${(value / MB).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} bytes`;
}

// Which saved versions go when a new one is added. The new version plus the ones kept
// fill `maxVersions`. The live version (so a bad publish can be rolled back) and any
// version waiting for review are always kept and count toward the cap, so the cap can
// be passed by one or two until the next publish. `versions` is newest first.
export function versionsToPrune(versions, { maxVersions, liveVersionId }) {
  const isProtected = (version) => version.id === liveVersionId || version.status === 'held';
  let slots = Math.max(maxVersions - 1 - versions.filter(isProtected).length, 0);
  return versions.filter((version) => {
    if (isProtected(version)) return false;
    if (slots > 0) { slots -= 1; return false; }
    return true;
  });
}

// Quota check for a new version: the versions that stay plus the new one must fit the
// account limit, and the whole service must fit the storage pool.
export function quotaProblem({ newBytes, keptAccountBytes, poolUsedBytes, prunedBytes = 0 }, limits) {
  const account = keptAccountBytes + newBytes;
  if (account > limits.maxAccountBytes) {
    return `This publish would use ${formatBytes(account)} of your ${formatBytes(limits.maxAccountBytes)} hosting storage, counting saved versions. Delete an older version or make the site smaller.`;
  }
  if (poolUsedBytes - prunedBytes + newBytes > limits.poolBytes) {
    return 'Hosting storage is full right now, so new sites and updates are paused. Please try again later.';
  }
  return null;
}

const decodeEntities = (text) => text.replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)));

// Hosts a page links to, loads from, or sends forms to.
export function linkedHosts(html) {
  const hosts = new Set();
  const pattern = /\b(?:href|src|action|srcset|data|poster|formaction)\s*=\s*["']?\s*(?:https?:)?\/\/([a-z0-9.-]+)/gi;
  let match;
  while ((match = pattern.exec(html))) hosts.add(match[1].toLowerCase().replace(/\.+$/, ''));
  return [...hosts];
}

function formTargets(html) {
  const targets = [];
  const pattern = /<form\b[^>]*\baction\s*=\s*["']?([^"'\s>]+)/gi;
  let match;
  while ((match = pattern.exec(html))) targets.push(match[1]);
  return targets;
}

// Signs that a page collects logins or payments, or imitates a protected brand while
// doing so. Returns a list of { flag, path, detail }. Flags hold a version for staff
// review; they never block on their own.
export function contentFlags(files, { brands = [], hostname = '' } = {}) {
  const flags = [];
  const brandList = brands.map((brand) => String(brand).toLowerCase()).filter((brand) => brand.length >= 3);
  for (const file of files) {
    const ext = extensionOf(file.path);
    if (!['html', 'htm', 'svg'].includes(ext)) continue;
    const html = file.buffer.toString('utf8');
    const lower = html.toLowerCase();
    const hasForm = /<form\b/.test(lower) || /<input\b/.test(lower);
    if (/<input\b[^>]*\btype\s*=\s*["']?password/.test(lower)) {
      flags.push({ flag: 'password_field', path: file.path, detail: 'Page has a password box' });
    }
    if (/autocomplete\s*=\s*["']?cc-|name\s*=\s*["']?(?:card[-_]?number|cardnumber|ccnum|cc[-_]?number|cvv|cvc|card[-_]?cvc|expiry)/.test(lower)) {
      flags.push({ flag: 'payment_field', path: file.path, detail: 'Page asks for card details' });
    }
    for (const target of formTargets(html)) {
      try {
        const url = new URL(target, `https://${hostname || 'site.invalid'}/`);
        if (url.hostname !== (hostname || 'site.invalid')) {
          flags.push({ flag: 'external_form', path: file.path, detail: `Form sends to ${url.hostname}` });
        }
      } catch { /* relative or malformed action: nothing to report */ }
    }
    if (hasForm && brandList.length) {
      const text = decodeEntities(lower.replace(/<[^>]+>/g, ' '));
      const title = /<title[^>]*>([\s\S]*?)<\/title>/.exec(lower)?.[1] || '';
      for (const brand of brandList) {
        const word = new RegExp(`(^|[^a-z0-9])${brand.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z0-9]|$)`);
        if (word.test(title) || word.test(text)) {
          flags.push({ flag: 'brand_form', path: file.path, detail: `Page with a form mentions ${brand}` });
          break;
        }
      }
    }
  }
  return flags;
}

// Headers every hosted file is served with. The Caddyfile example sets the same values;
// they live here too so tests and docs have one source.
export const HOSTED_CSP = "sandbox allow-popups allow-popups-to-escape-sandbox allow-top-navigation-by-user-activation; default-src 'self' https: data:; script-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'self'";
