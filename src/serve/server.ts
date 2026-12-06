/**
 * HTTP server for `strikethroo serve`: the SPA, a JSON API read fresh per
 * request, the archive and config-write mutations, and the self-review launch.
 *
 * Mutations need a per-start capability token, handed out only by
 * `GET /api/session` to a same-origin request. With the Origin and
 * fetch-metadata check it stops CSRF and DNS rebinding from a browser, not a
 * local process that can read the user's files. No cookies and no CORS; the
 * token is never persisted, logged, or put in a URL.
 */

import * as http from 'http';
import * as fs from 'fs';
import * as path from 'path';
import * as crypto from 'crypto';
import * as os from 'os';
import { spawn } from 'child_process';
import { URL } from 'url';
import { getPlanSummaries, getPlanDetail, getConfig } from './workspace-model';
import { EventsHub } from './events';
import { sendJson } from './json-response';
import { isFile } from './root';
import {
  isSelfReviewAvailable,
  launchSelfReview,
  createLaunchRegistry,
  LaunchDeps,
} from './self-review';
import { archivePlan, ArchiveResult } from './archive';
import { writeConfigFile, ConfigWriteResult } from './config-write';

export interface ServeOptions {
  /** Absolute `.ai/strikethroo` directory. */
  root: string;
  /** `0` picks an ephemeral port. */
  port: number;
  open: boolean;
  assetsDir: string;
  debounceMs?: number;
  /** IP to bind; default `127.0.0.1`, else `::1` when IPv4 loopback is missing. */
  host?: string;
  readOnly?: boolean;
  /** Reverse-proxy origins; see {@link parsePublicUrls}. */
  publicUrls?: string[];
  /** Test seams so a suite can prove a rejected request launched nothing. */
  selfReviewDeps?: LaunchDeps;
}

export interface ServeHandle {
  url: string;
  server: http.Server;
  port: number;
  /** Bound to a non-loopback address: any peer can bootstrap the capability, so warn. */
  exposed: boolean;
  /** One URL per accepted IP authority. */
  reachableUrls: string[];
  events: EventsHub;
  readOnly: boolean;
  /** Test-only. Production callers never print, log, or persist it. */
  capability?: string;
}

export const CAPABILITY_HEADER = 'X-Strikethroo-Capability';

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.map': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.wasm': 'application/wasm',
};

const mimeFor = (filePath: string): string =>
  MIME_TYPES[path.extname(filePath).toLowerCase()] ?? 'application/octet-stream';

/** The project two levels above `<project>/.ai/strikethroo`, else `root` itself (bare fixtures). */
const deriveProject = (root: string): { name: string; path: string } => {
  const parent = path.dirname(root);
  const grandparent = path.dirname(parent);
  const isStandard = path.basename(root) === 'strikethroo' && path.basename(parent) === '.ai';
  const projectPath = isStandard ? grandparent : root;
  return { name: path.basename(projectPath), path: projectPath };
};

/** The compiled server is `<pkg>/dist/serve/server.js`; the SPA is `<pkg>/dist-web`. */
export const defaultAssetsDir = (): string => path.resolve(__dirname, '..', '..', 'dist-web');

/** Once headers are out, drop the connection rather than send a half-written body. */
const sendError = (res: http.ServerResponse, status: number, body: unknown): void => {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  sendJson(res, status, body);
};

interface GuardContext {
  /** Lower-case `host[:port]`. */
  allowedHosts: ReadonlySet<string>;
  /** Lower-case `scheme://host[:port]`. */
  allowedOrigins: ReadonlySet<string>;
  capability: string;
  readOnly: boolean;
}

type GuardResult = { ok: true; pathname: string } | { ok: false; status: number; body: unknown };

const reject = (status: number, error: string): GuardResult => ({
  ok: false,
  status,
  body: { error },
});

const BAD_REQUEST = reject(400, 'Bad request.');
const MISDIRECTED = reject(421, 'Misdirected request.');

/**
 * Runs before routing. An unknown `Host` is a `421` (DNS-rebinding defense).
 * The target must be origin-form or absolute-form naming an allowed authority,
 * and its path must percent-decode; else `400`. Routing sees only `pathname`.
 */
const guardRequest = (req: http.IncomingMessage, ctx: GuardContext): GuardResult => {
  const host = (req.headers.host ?? '').toLowerCase();
  if (!ctx.allowedHosts.has(host)) return MISDIRECTED;

  const target = req.url ?? '';
  let url: URL;
  try {
    if (target.startsWith('/')) {
      // Scheme-relative `//authority/path` could smuggle an authority.
      if (target.startsWith('//')) return BAD_REQUEST;
      url = new URL(target, 'http://127.0.0.1');
    } else {
      url = new URL(target);
      if (url.protocol !== 'http:' && url.protocol !== 'https:') return BAD_REQUEST;
      if (!ctx.allowedHosts.has(url.host.toLowerCase())) return MISDIRECTED;
    }
    decodeURIComponent(url.pathname);
  } catch {
    return BAD_REQUEST;
  }
  return { ok: true, pathname: url.pathname };
};

/**
 * `Sec-Fetch-Site` must be absent, `same-origin`, or `none`, and any `Origin`
 * must be allowed. A page cannot forge either header; non-browser callers are
 * what the capability is for.
 */
const isSameOrigin = (req: http.IncomingMessage, ctx: GuardContext): boolean => {
  const site = req.headers['sec-fetch-site'];
  if (site !== undefined && site !== 'same-origin' && site !== 'none') return false;
  const origin = req.headers.origin;
  return origin === undefined || ctx.allowedOrigins.has(origin.toLowerCase());
};

/** Constant-time comparison. */
const hasCapability = (req: http.IncomingMessage, ctx: GuardContext): boolean => {
  const header = req.headers[CAPABILITY_HEADER.toLowerCase()];
  if (typeof header !== 'string') return false;
  const presented = Buffer.from(header);
  const expected = Buffer.from(ctx.capability);
  return presented.length === expected.length && crypto.timingSafeEqual(presented, expected);
};

const isJson = (req: http.IncomingMessage): boolean =>
  req.headers['content-type']?.split(';', 1)[0]?.trim().toLowerCase() === 'application/json';

const decodeSegment = (segment: string | undefined): string | null => {
  if (segment === undefined) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
};

const COMPOSITE_KEY = /^[0-9]+--[a-z0-9-]+$/;

/**
 * Decodes once and returns the `{id}--{slug}` key, or `null`. The separator,
 * `..`, NUL, and leading-dot checks repeat the grammar as defense in depth.
 */
const validateCompositeKey = (segment: string | undefined): string | null => {
  const decoded = decodeSegment(segment);
  if (decoded === null) return null;
  const unsafe =
    decoded === '' ||
    decoded.includes('/') ||
    decoded.includes('\\') ||
    decoded.includes('..') ||
    decoded.includes('\0') ||
    decoded.startsWith('.');
  return unsafe || !COMPOSITE_KEY.test(decoded) ? null : decoded;
};

/** Config writes carry whole Markdown files, which can pass 64 KiB. */
const MAX_BODY_BYTES = 1024 * 1024;

class BodyError extends Error {
  constructor(
    readonly status: number,
    message: string
  ) {
    super(message);
  }
}

/**
 * Rejects with `413` over {@link MAX_BODY_BYTES}, `400` when empty or not JSON.
 * An oversized body is answered, not reset, so the client sees the `413`.
 */
const readJsonBody = (req: http.IncomingMessage): Promise<unknown> =>
  new Promise((resolve, reject) => {
    const tooLarge = new BodyError(413, 'Request body too large');
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > MAX_BODY_BYTES) {
      reject(tooLarge);
      return;
    }
    let size = 0;
    let failed = false;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      if (failed) return;
      size += chunk.length;
      if (size > MAX_BODY_BYTES) {
        failed = true;
        chunks.length = 0;
        reject(tooLarge);
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (failed) return;
      const raw = Buffer.concat(chunks).toString('utf8').trim();
      if (raw === '') {
        reject(new BodyError(400, 'Request body must be a JSON document'));
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        reject(new BodyError(400, 'Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });

interface RouteContext {
  root: string;
  pathname: string;
  /** Raw, still percent-encoded capture groups. */
  params: readonly string[];
  events: EventsHub;
  guard: GuardContext;
  selfReviewDeps?: LaunchDeps;
}

type RouteHandler = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: RouteContext
) => void;

interface Route {
  pattern: RegExp;
  /** Also the `Allow` header on a `405`. */
  methods: readonly string[];
  sameOrigin?: true;
  /** Implies `sameOrigin` and requires {@link CAPABILITY_HEADER}. */
  mutation?: true;
  /** The session bootstrap; refused when read-only, like a mutation. */
  issuesCapability?: true;
  requiresJson?: true;
  handle: RouteHandler;
}

const READ_METHODS = ['GET', 'HEAD'] as const;

/** Malformed workspace data is a concise `500`, never a stack trace. */
const sendReadFailure = (res: http.ServerResponse, err: unknown): void => {
  sendJson(res, 500, {
    error: `Failed to read workspace: ${err instanceof Error ? err.message : String(err)}`,
  });
};

const readRoute =
  (read: (ctx: RouteContext) => unknown): RouteHandler =>
  (_req, res, ctx) => {
    let body: unknown;
    try {
      body = read(ctx);
    } catch (err) {
      sendReadFailure(res, err);
      return;
    }
    sendJson(res, 200, body);
  };

const handlePlanDetail: RouteHandler = (_req, res, ctx) => {
  const key = validateCompositeKey(ctx.params[0]);
  if (key === null) {
    sendJson(res, 404, { error: 'Invalid plan id' });
    return;
  }
  let detail: ReturnType<typeof getPlanDetail>;
  try {
    detail = getPlanDetail(ctx.root, key);
  } catch (err) {
    sendReadFailure(res, err);
    return;
  }
  if (!detail) {
    sendJson(res, 404, { error: `Plan ${key} not found` });
    return;
  }
  sendJson(res, 200, detail);
};

/** Failure responses for a mutation; a `500` sends `fallback`, never internals. */
const failureResponder = (res: http.ServerResponse, fallback: string) => {
  const fail = (status: number, message: string): void => {
    sendError(res, status, { error: status === 500 ? fallback : message });
  };
  const onError = (err: unknown): void => {
    if (err instanceof BodyError) fail(err.status, err.message);
    else fail(500, fallback);
  };
  return { fail, onError };
};

const ARCHIVE_STATUS: Record<Extract<ArchiveResult, { ok: false }>['reason'], number> = {
  'not-found': 404,
  'not-done': 409,
  'already-archived': 409,
  'destination-exists': 409,
  'fs-error': 500,
};

/** All validation lives in {@link archivePlan}. A JSON body is required; `{}` is enough. */
const handleArchive: RouteHandler = (req, res, ctx) => {
  const key = validateCompositeKey(ctx.params[0]);
  if (key === null) {
    sendJson(res, 400, { error: 'Invalid plan id.' });
    return;
  }
  const { fail, onError } = failureResponder(res, 'Failed to archive plan.');
  readJsonBody(req)
    .then(() => archivePlan(ctx.root, key))
    .then(result => {
      if (result.ok) sendJson(res, 200, result.plan);
      else fail(ARCHIVE_STATUS[result.reason], result.message);
    })
    .catch(onError);
};

const handleSelfReview: RouteHandler = (req, res, ctx) => {
  readJsonBody(req)
    .then(body => {
      const clientPath = (body as { path?: unknown }).path;
      return launchSelfReview(
        ctx.root,
        typeof clientPath === 'string' ? clientPath : '',
        ctx.selfReviewDeps
      );
    })
    .then(result => {
      sendJson(res, result.status, result.body, result.headers);
    })
    .catch((err: unknown) => {
      sendError(res, err instanceof BodyError ? err.status : 500, {
        ok: false,
        error: err instanceof Error ? err.message : 'Failed to launch self-review.',
      });
    });
};

const CONFIG_WRITE_STATUS: Record<Extract<ConfigWriteResult, { ok: false }>['reason'], number> = {
  'invalid-kind': 400,
  'invalid-id': 400,
  'not-found': 404,
  'fs-error': 500,
};

/** Answers with the refreshed config slice so the client needs no second fetch. */
const handleConfigWrite: RouteHandler = (req, res, ctx) => {
  const kind = decodeSegment(ctx.params[0]);
  const id = decodeSegment(ctx.params[1]);
  if (kind === null || id === null) {
    sendJson(res, 400, { error: 'Invalid config path.' });
    return;
  }
  const { fail, onError } = failureResponder(res, 'Failed to write config file.');
  readJsonBody(req)
    .then(body => {
      const content = (body as { content?: unknown }).content;
      if (typeof content !== 'string') {
        sendJson(res, 400, { error: 'Request body must include string "content".' });
        return;
      }
      return writeConfigFile(ctx.root, kind, id, content).then(result => {
        if (result.ok) sendJson(res, 200, getConfig(ctx.root));
        else fail(CONFIG_WRITE_STATUS[result.reason], result.message);
      });
    })
    .catch(onError);
};

/**
 * Most specific paths first. Path matches before method, so a wrong method is a
 * `405` and a mutation path never falls through to a read handler.
 */
const API_ROUTES: readonly Route[] = [
  {
    pattern: /^\/api\/plans\/?$/,
    methods: READ_METHODS,
    handle: readRoute(ctx => getPlanSummaries(ctx.root)),
  },
  {
    pattern: /^\/api\/config\/?$/,
    methods: READ_METHODS,
    handle: readRoute(ctx => getConfig(ctx.root)),
  },
  {
    pattern: /^\/api\/capabilities\/?$/,
    methods: READ_METHODS,
    handle: readRoute(ctx => ({
      selfReview: isSelfReviewAvailable(),
      readOnly: ctx.guard.readOnly,
      project: deriveProject(ctx.root),
    })),
  },
  {
    pattern: /^\/api\/events\/?$/,
    methods: ['GET'],
    handle: (req, res, ctx) => ctx.events.handleConnection(req, res),
  },
  {
    // The only response carrying the token; without CORS headers no other origin reads it.
    pattern: /^\/api\/session\/?$/,
    methods: ['GET'],
    sameOrigin: true,
    issuesCapability: true,
    handle: (_req, res, ctx) => {
      sendJson(res, 200, { token: ctx.guard.capability }, { 'Cache-Control': 'no-store' });
    },
  },
  {
    pattern: /^\/api\/plans\/([^/]+)\/archive\/?$/,
    methods: ['POST'],
    mutation: true,
    requiresJson: true,
    handle: handleArchive,
  },
  {
    pattern: /^\/api\/self-review\/?$/,
    methods: ['POST'],
    mutation: true,
    requiresJson: true,
    handle: handleSelfReview,
  },
  {
    pattern: /^\/api\/config\/([^/]+)\/([^/]+)\/?$/,
    methods: ['PUT'],
    mutation: true,
    requiresJson: true,
    handle: handleConfigWrite,
  },
  { pattern: /^\/api\/plans\/([^/]+)\/?$/, methods: READ_METHODS, handle: handlePlanDetail },
];

/** The first route whose pattern matches, with its capture groups. */
const matchRoute = (pathname: string): { route: Route; params: string[] } | undefined => {
  for (const route of API_ROUTES) {
    const match = route.pattern.exec(pathname);
    if (match) return { route, params: match.slice(1) };
  }
  return undefined;
};

/**
 * Check order: path, method, read-only, Origin and fetch metadata, capability,
 * media type. Only then does a handler read the body, touch a file, or spawn.
 */
const routeApi = (
  req: http.IncomingMessage,
  res: http.ServerResponse,
  ctx: Omit<RouteContext, 'params'>
): void => {
  const found = matchRoute(ctx.pathname);
  if (!found) {
    sendJson(res, 404, { error: `Unknown API route: ${ctx.pathname}` });
    return;
  }
  const { route, params } = found;
  if (!route.methods.includes(req.method ?? '')) {
    sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: route.methods.join(', ') });
    return;
  }
  if (ctx.guard.readOnly && (route.mutation || route.issuesCapability)) {
    sendJson(res, 403, { error: 'This viewer is read-only.', reason: 'read-only' });
    return;
  }
  if (
    ((route.sameOrigin || route.mutation) && !isSameOrigin(req, ctx.guard)) ||
    (route.mutation && !hasCapability(req, ctx.guard))
  ) {
    sendJson(res, 403, { error: 'Forbidden.' });
    return;
  }
  if (route.requiresJson && !isJson(req)) {
    sendJson(res, 415, { error: 'Content-Type must be application/json.' });
    return;
  }
  route.handle(req, res, { ...ctx, params });
};

/**
 * Everything is self-hosted from `dist-web/`. Exceptions:
 * - `style-src 'unsafe-inline'`: CodeMirror and Mermaid inject `<style>` at
 *   runtime. Scripts get none: the theme guard is a file, not inline.
 * - `img-src data:`: the sanitizer admits bounded `data:image/*` only.
 * - `form-action 'none'`: a form that survives sanitizing cannot post.
 * - `frame-ancestors` works only as a header, hence no `<meta>` policy.
 */
export const CONTENT_SECURITY_POLICY =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; " +
  "img-src 'self' data:; font-src 'self'; connect-src 'self'; object-src 'none'; " +
  "base-uri 'none'; form-action 'none'; frame-ancestors 'none'";

/**
 * On every response. `nosniff` and CORP stop another origin loading API output
 * as a script, image, or style; `no-referrer` keeps plan URLs out of `Referer`.
 */
export const SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'X-Content-Type-Options': 'nosniff',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
};

const sendFile = (res: http.ServerResponse, filePath: string): void => {
  res.writeHead(200, {
    'Content-Type': mimeFor(filePath),
    'Content-Security-Policy': CONTENT_SECURITY_POLICY,
  });
  const stream = fs.createReadStream(filePath);
  stream.on('error', () => {
    if (!res.headersSent) res.writeHead(500);
    res.end();
  });
  stream.pipe(res);
};

const ASSETS_MISSING_MESSAGE =
  'Web assets not found. Build the web app first (e.g. `npm run build:web`).';

/** A real file under the assets root, else `index.html` so client routing works. */
const handleStatic = (res: http.ServerResponse, assetsDir: string, pathname: string): void => {
  const indexFile = path.join(assetsDir, 'index.html');
  // Traversal guard. A decode throw here would be a 400 upstream.
  const relative = decodeURIComponent(pathname).replace(/^\/+/, '');
  const resolved = path.resolve(assetsDir, relative);
  const assetsRoot = path.resolve(assetsDir);
  const withinRoot = resolved === assetsRoot || resolved.startsWith(assetsRoot + path.sep);
  if (!withinRoot) {
    res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Forbidden');
    return;
  }
  if (relative !== '' && isFile(resolved)) {
    sendFile(res, resolved);
  } else if (isFile(indexFile)) {
    sendFile(res, indexFile);
  } else {
    res.writeHead(503, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end(ASSETS_MISSING_MESSAGE);
  }
};

/** A failed open never stops the server. */
const openBrowser = (url: string): void => {
  try {
    const { platform } = process;
    const command = platform === 'darwin' ? 'open' : platform === 'win32' ? 'cmd' : 'xdg-open';
    const args = platform === 'win32' ? ['/c', 'start', '', url] : [url];
    const child = spawn(command, args, { stdio: 'ignore', detached: true });
    child.on('error', () => undefined);
    child.unref();
  } catch {
    // Ignored; see above.
  }
};

const DEFAULT_HOST = '127.0.0.1';
const IPV6_LOOPBACK = '::1';

/** `host:port` as a browser writes it in `Host`. */
const authorityOf = (address: string, port: number): string =>
  `${address.includes(':') ? `[${address}]` : address}:${port}`;

const WILDCARD_ADDRESSES = new Set(['0.0.0.0', '::']);

const isLoopbackAddress = (address: string): boolean =>
  address === IPV6_LOOPBACK || address.startsWith('127.') || address.startsWith('::ffff:127.');

/**
 * IP literals only, because they cannot be DNS-rebound. A wildcard bind takes
 * the interface addresses at startup; link-local IPv6 is skipped because a
 * browser cannot put a zone id in `Host`.
 */
export const hostAddressesFor = (
  bound: string,
  interfaces: ReturnType<typeof os.networkInterfaces> = os.networkInterfaces()
): string[] => {
  if (!WILDCARD_ADDRESSES.has(bound)) return [bound];
  const addresses = new Set<string>();
  for (const infos of Object.values(interfaces)) {
    for (const info of infos ?? []) {
      if (info.family === 'IPv6' && (bound === '0.0.0.0' || info.address.startsWith('fe80:'))) {
        continue;
      }
      addresses.add(info.address);
    }
  }
  return [...addresses];
};

export type PublicUrlsResult = { ok: true; origins: string[] } | { ok: false; error: string };

/** Each `--public-url` must be a bare `http(s)` origin; returns them as browsers send `Origin`. */
export const parsePublicUrls = (values: readonly string[]): PublicUrlsResult => {
  const origins = new Set<string>();
  for (const [index, raw] of values.entries()) {
    const value = raw.trim();
    const refuse = (reason: string): PublicUrlsResult => ({
      ok: false,
      error: `Invalid --public-url value ${index + 1}: ${reason}`,
    });
    // The prefix check stops the URL parser's lenient `https:host` reading.
    if (!/^https?:\/\//i.test(value)) return refuse('use an absolute http:// or https:// URL.');
    let url: URL;
    try {
      url = new URL(value);
    } catch {
      return refuse('not a valid URL.');
    }
    if (url.username || url.password) return refuse('credentials are not allowed.');
    if (url.pathname !== '/' || /[?#]/.test(value)) {
      return refuse('give only the scheme and authority, with no path, query, or fragment.');
    }
    origins.add(url.origin.toLowerCase());
  }
  return { ok: true, origins: [...origins] };
};

export const startServer = async (opts: ServeOptions): Promise<ServeHandle> => {
  const publicUrls = parsePublicUrls(opts.publicUrls ?? []);
  if (!publicUrls.ok) throw new Error(publicUrls.error);
  const events = new EventsHub(opts.root, opts.debounceMs);

  const capability = crypto.randomBytes(32).toString('base64url');

  // Filled in after `listen` (port 0 is ephemeral); empty refuses everything.
  const guardContext: GuardContext = {
    allowedHosts: new Set(),
    allowedOrigins: new Set(),
    capability,
    readOnly: opts.readOnly === true,
  };

  // Bounds self-review launches per instance; a test-supplied registry wins.
  const selfReviewDeps: LaunchDeps = { registry: createLaunchRegistry(), ...opts.selfReviewDeps };

  const handleRequest = (req: http.IncomingMessage, res: http.ServerResponse): void => {
    const guard = guardRequest(req, guardContext);
    if (!guard.ok) {
      sendJson(res, guard.status, guard.body);
      return;
    }
    const { pathname } = guard;

    if (pathname.startsWith('/api/')) {
      routeApi(req, res, {
        root: opts.root,
        pathname,
        events,
        guard: guardContext,
        selfReviewDeps,
      });
      return;
    }

    if (!READ_METHODS.includes(req.method as (typeof READ_METHODS)[number])) {
      sendJson(res, 405, { error: 'Method not allowed.' }, { Allow: READ_METHODS.join(', ') });
      return;
    }
    handleStatic(res, opts.assetsDir, pathname);
  };

  // The one exception boundary for the synchronous path; async handlers catch their own.
  const server = http.createServer((req, res) => {
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) res.setHeader(name, value);
    try {
      handleRequest(req, res);
    } catch (err) {
      sendError(res, err instanceof URIError ? 400 : 500, {
        error: err instanceof URIError ? 'Bad request.' : 'Internal server error.',
      });
    }
  });

  server.on('clientError', (err: Error & { code?: string }, socket) => {
    if (err.code === 'ECONNRESET' || !socket.writable) {
      socket.destroy();
      return;
    }
    socket.end('HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n');
  });

  server.on('close', () => events.close());

  const listenOn = (host: string): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      const onError = (err: Error): void => reject(err);
      server.once('error', onError);
      server.listen(opts.port, host, () => {
        server.removeListener('error', onError);
        resolve();
      });
    });

  const preferred = opts.host ?? DEFAULT_HOST;
  try {
    await listenOn(preferred);
  } catch (err) {
    const code = (err as Error & { code?: string }).code;
    if (preferred !== DEFAULT_HOST || code !== 'EADDRNOTAVAIL') throw err;
    await listenOn(IPV6_LOOPBACK);
  }

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Server did not bind a TCP address.');
  }
  const boundPort = address.port;
  const authorities = hostAddressesFor(address.address).map(a => authorityOf(a, boundPort));
  // `127.0.0.1` and `localhost` are always allowed; other authorities only where bound.
  const ownHosts = [...authorities, `${DEFAULT_HOST}:${boundPort}`, `localhost:${boundPort}`].map(
    a => a.toLowerCase()
  );
  // Own authorities are reached over plain http; a public URL is trusted only
  // under its exact scheme.
  guardContext.allowedHosts = new Set([
    ...ownHosts,
    ...publicUrls.origins.map(origin => new URL(origin).host),
  ]);
  guardContext.allowedOrigins = new Set([
    ...ownHosts.map(host => `http://${host}`),
    ...publicUrls.origins,
  ]);

  // A wildcard bind is opened locally through IPv4 loopback.
  const openHost = WILDCARD_ADDRESSES.has(address.address) ? DEFAULT_HOST : address.address;
  const url = `http://${authorityOf(openHost, boundPort)}`;
  events.start();
  if (opts.open) openBrowser(url);
  return {
    url,
    server,
    port: boundPort,
    exposed: !isLoopbackAddress(address.address),
    reachableUrls: authorities.map(a => `http://${a}`),
    events,
    readOnly: guardContext.readOnly,
    capability,
  };
};
