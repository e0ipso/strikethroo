/**
 * `GET /api/events`: one payload-free `changed` event per debounced burst of
 * workspace writes; clients refetch. If recursive watching cannot start, the
 * stream still works without events.
 *
 * Bounded delivery: at most `maxClients` streams; a client under backpressure
 * is owed one `changed` on `drain` and is dropped if still blocked after
 * `blockedTimeoutMs`.
 */

import * as fs from 'fs';
import * as http from 'http';
import { sendJson } from './json-response';

const DEFAULT_DEBOUNCE_MS = 300;
export const MAX_SSE_CLIENTS = 16;

const CHANGED_EVENT = 'event: changed\ndata: {}\n\n';
const KEEP_ALIVE_COMMENT = ': keep-alive\n\n';

/** Tests shorten these through the constructor. */
export interface EventsHubLimits {
  maxClients: number;
  blockedTimeoutMs: number;
  /** Keeps idle proxies from closing the stream. */
  keepAliveMs: number;
}

const DEFAULT_LIMITS: EventsHubLimits = {
  maxClients: MAX_SSE_CLIENTS,
  blockedTimeoutMs: 30000,
  keepAliveMs: 15000,
};

interface ClientState {
  /** `write()` returned `false` and no `drain` has arrived since. */
  blocked: boolean;
  /** A broadcast was skipped while blocked. */
  pending: boolean;
  keepAlive: ReturnType<typeof setInterval>;
  slowTimer: ReturnType<typeof setTimeout> | null;
  onDrain: () => void;
  cleanup: () => void;
}

export class EventsHub {
  private readonly clients = new Map<http.ServerResponse, ClientState>();
  private watcher: fs.FSWatcher | null = null;
  private debounceTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly limits: EventsHubLimits;

  constructor(
    private readonly workspaceDir: string,
    private readonly debounceMs = DEFAULT_DEBOUNCE_MS,
    limits: Partial<EventsHubLimits> = {}
  ) {
    this.limits = { ...DEFAULT_LIMITS, ...limits };
  }

  start(): void {
    if (this.watcher) return;
    try {
      this.watcher = fs.watch(this.workspaceDir, { recursive: true }, () => {
        if (this.debounceTimer) clearTimeout(this.debounceTimer);
        this.debounceTimer = setTimeout(() => {
          this.debounceTimer = null;
          this.broadcast();
        }, this.debounceMs);
      });
      this.watcher.on('error', () => undefined);
    } catch {
      this.watcher = null;
    }
  }

  close(): void {
    if (this.debounceTimer) clearTimeout(this.debounceTimer);
    this.debounceTimer = null;
    this.watcher?.close();
    this.watcher = null;
    for (const [res, state] of [...this.clients]) {
      state.cleanup();
      // A blocked socket cannot flush an `end()`; drop it instead.
      if (state.blocked) res.destroy();
      else res.end();
    }
  }

  get clientCount(): number {
    return this.clients.size;
  }

  get blockedClientCount(): number {
    return [...this.clients.values()].filter(state => state.blocked).length;
  }

  /** Public so tests can drive the stream without touching disk. */
  broadcast(): void {
    for (const [res, state] of this.clients) {
      if (state.blocked) state.pending = true;
      else this.send(res, state, CHANGED_EVENT);
    }
  }

  private send(res: http.ServerResponse, state: ClientState, chunk: string): void {
    if (state.blocked) return;
    if (res.write(chunk)) return;
    state.blocked = true;
    res.once('drain', state.onDrain);
    state.slowTimer = setTimeout(() => {
      state.cleanup();
      res.destroy();
    }, this.limits.blockedTimeoutMs);
    state.slowTimer.unref?.();
  }

  handleConnection(req: http.IncomingMessage, res: http.ServerResponse): void {
    // Otherwise each `<img src="/api/events">` in rendered Markdown holds a
    // stream open and exhausts the browser's per-host connections. Fetch
    // metadata is absent on HTTP LAN origins, so `Accept` is required too.
    const dest = req.headers['sec-fetch-dest'];
    const acceptsEvents = (req.headers.accept ?? '')
      .split(',')
      .some(value => value.split(';', 1)[0]?.trim().toLowerCase() === 'text/event-stream');
    if (!acceptsEvents || (dest !== undefined && dest !== 'empty')) {
      sendJson(res, 406, { error: 'The event stream is for EventSource clients only.' });
      return;
    }
    if (this.clients.size >= this.limits.maxClients) {
      sendJson(res, 503, { error: 'Too many event-stream clients.' }, { 'Retry-After': '5' });
      return;
    }

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });

    const state: ClientState = {
      blocked: false,
      pending: false,
      keepAlive: setInterval(
        () => this.send(res, state, KEEP_ALIVE_COMMENT),
        this.limits.keepAliveMs
      ),
      slowTimer: null,
      onDrain: () => {
        if (!this.clients.has(res)) return;
        state.blocked = false;
        if (state.slowTimer) {
          clearTimeout(state.slowTimer);
          state.slowTimer = null;
        }
        if (state.pending) {
          state.pending = false;
          this.send(res, state, CHANGED_EVENT);
        }
      },
      cleanup: () => {
        if (!this.clients.delete(res)) return;
        clearInterval(state.keepAlive);
        if (state.slowTimer) clearTimeout(state.slowTimer);
        res.removeListener('drain', state.onDrain);
        req.removeListener('close', state.cleanup);
        res.removeListener('close', state.cleanup);
      },
    };
    state.keepAlive.unref?.();
    this.clients.set(res, state);
    req.on('close', state.cleanup);
    res.on('close', state.cleanup);

    // Flushes the headers.
    this.send(res, state, ': connected\n\n');
  }
}
