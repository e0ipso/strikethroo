// Fetch-only client over the serve API: every failure resolves to an `error` resource, never a
// throw or a silent blank, and there is no cache or fixture fallback.

import { createContext, createElement, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useRevalidationToken } from './live';
import { descriptionFor } from '../customize/descriptions';

// Mirrors src/serve/workspace-model.ts; the SPA builds from a separate root.

export type PlanState = 'drafted' | 'ready' | 'doing' | 'done';

/** `GET /api/plans` entry. */
export interface PlanSummary {
  id: number;
  name: string;
  summary?: string;
  created?: string;
  state: PlanState;
  done: number;
  total: number;
  phaseCount: number;
  archived: boolean;
}

export interface Task {
  id: number;
  name: string;
  status: string;
  group?: string;
  dependencies?: number[];
  skills?: string[];
  // The server sends these three; they stay optional so a partial payload renders.
  body?: string;
  file?: string;
  sections?: MarkdownSection[];
}

export interface Phase {
  index: number;
  name?: string;
  taskIds: number[];
  /** True when the phase holds more than one task. */
  parallel: boolean;
}

/** A `##` section of a markdown body. */
export interface MarkdownSection {
  heading: string;
  content: string;
}

export interface MermaidBlock {
  source: string;
  isArchitecturalApproach: boolean;
}

/** `GET /api/plans/:id`. */
export interface PlanDetail extends PlanSummary {
  file: string;
  dir: string;
  rawBody: string;
  sections: MarkdownSection[];
  mermaid: MermaidBlock[];
  tasks: Task[];
  phases: Phase[];
}

/** A hook or template file. `description` is merged in {@link useConfig}. */
export interface ConfigFile {
  id: string;
  file: string;
  /** Workspace-relative path, e.g. `config/hooks/PRE_PLAN.md`. */
  relPath: string;
  content: string;
  description?: string;
}

/** `GET /api/config`. `workspace` is `config/config.yaml`, when present. */
export interface Config {
  hooks: ConfigFile[];
  templates: ConfigFile[];
  workspace: ConfigFile | null;
}

/** `GET /api/capabilities`. */
export interface Capabilities {
  /** True when the `self-review` binary is on the server's PATH. */
  selfReview: boolean;
  /** True when the server refuses every mutation (`serve --read-only`). */
  readOnly?: boolean;
  /** The project hosting the workspace: its directory name and absolute path. */
  project?: { name: string; path: string };
}

/** `error` beside `data` is a failed revalidation; the last good payload stays. */
export type Resource<T> =
  | { status: 'loading' }
  | { status: 'error'; error: Error }
  | { status: 'data'; data: T; error?: Error };

export const errorMessage = (err: unknown): string =>
  err instanceof Error ? err.message : String(err);

/**
 * Only a new url shows `loading`: a re-read, even a failed one, keeps the data on screen, so an
 * editor mounted on it survives a transient failure. A `null` url fetches nothing.
 */
export function useResource<T>(url: string | null): Resource<T> {
  const [state, setState] = useState<Resource<T>>({ status: 'loading' });
  const token = useRevalidationToken();
  const lastUrlRef = useRef<string | null>(null);

  useEffect(() => {
    if (url === null) return;
    const controller = new AbortController();

    if (lastUrlRef.current !== url) {
      lastUrlRef.current = url;
      setState({ status: 'loading' });
    }

    (async () => {
      try {
        const res = await fetch(url, { signal: controller.signal });
        if (!res.ok) {
          throw new Error(`Request to ${url} failed with status ${res.status}`);
        }
        const data = (await res.json()) as T;
        if (!controller.signal.aborted) setState({ status: 'data', data });
      } catch (err) {
        if (controller.signal.aborted) return;
        const error = err instanceof Error ? err : new Error(String(err));
        setState(prev =>
          prev.status === 'data'
            ? { status: 'data', data: prev.data, error }
            : { status: 'error', error }
        );
      }
    })();

    return () => controller.abort();
  }, [url, token]);

  return state;
}

const PlansContext = createContext<Resource<PlanSummary[]> | null>(null);

/** The Sidebar and the routed screen share one `/api/plans` request. */
export function PlansProvider({ children }: { children: ReactNode }) {
  const plans = useResource<PlanSummary[]>('/api/plans');
  return createElement(PlansContext.Provider, { value: plans }, children);
}

/** Outside a provider (`?gallery=1`) this fetches on its own. */
export function usePlans(): Resource<PlanSummary[]> {
  const shared = useContext(PlansContext);
  const own = useResource<PlanSummary[]>(shared ? null : '/api/plans');
  return shared ?? own;
}

export function usePlanDetail(id: string): Resource<PlanDetail> {
  return useResource<PlanDetail>(`/api/plans/${encodeURIComponent(id)}`);
}

export function useConfig(): Resource<Config> {
  const resource = useResource<Config>('/api/config');
  if (resource.status !== 'data') return resource;
  const cfg = resource.data;
  return {
    ...resource,
    data: {
      hooks: cfg.hooks.map(h => ({ ...h, description: descriptionFor(h.id) })),
      templates: cfg.templates.map(t => ({ ...t, description: descriptionFor(t.id) })),
      workspace: cfg.workspace ?? null,
    },
  };
}

export function useCapabilities(): Resource<Capabilities> {
  return useResource<Capabilities>('/api/capabilities');
}

/** Mutations stay disabled until capabilities have loaded successfully. */
export const isReadOnly = (caps: Resource<Capabilities>): boolean =>
  caps.status !== 'data' || caps.error !== undefined || caps.data.readOnly === true;

export function useReadOnly(): boolean {
  return isReadOnly(useCapabilities());
}

// The per-start mutation capability lives only in this module variable: never storage, a URL,
// or a log. A `403` means the server restarted with a new one, so the request is retried once;
// `409`/`429` mean busy, and a retry would not help.

const CAPABILITY_HEADER = 'X-Strikethroo-Capability';

let capability: string | null = null;
let bootstrap: Promise<string> | null = null;

async function bootstrapCapability(): Promise<string> {
  const res = await fetch('/api/session', { cache: 'no-store' });
  if (!res.ok) throw new Error(`Session bootstrap failed with status ${res.status}`);
  const { token } = (await res.json()) as { token?: unknown };
  if (typeof token !== 'string' || token === '') {
    throw new Error('Session bootstrap returned no capability');
  }
  capability = token;
  return token;
}

function getCapability(): Promise<string> {
  if (capability) return Promise.resolve(capability);
  // `.finally` runs after this assignment, so a failed bootstrap is never left cached.
  bootstrap ??= bootstrapCapability().finally(() => {
    bootstrap = null;
  });
  return bootstrap;
}

/** Throws only when the bootstrap or the network fails. */
async function mutate(
  url: string,
  init: { method: 'POST' | 'PUT'; body?: unknown }
): Promise<Response> {
  const body = JSON.stringify(init.body ?? {});
  const send = (token: string): Promise<Response> =>
    fetch(url, {
      method: init.method,
      headers: { 'Content-Type': 'application/json', [CAPABILITY_HEADER]: token },
      body,
    });
  const stale = await getCapability();
  const res = await send(stale);
  if (res.status !== 403) return res;
  if (capability === stale) capability = null;
  return send(await getCapability());
}

/** `workspace` (id `config`) addresses `config/config.yaml`. Throws on any failure. */
export async function saveConfigFile(
  kind: 'hooks' | 'templates' | 'workspace',
  id: string,
  content: string
): Promise<void> {
  const res = await mutate(`/api/config/${kind}/${encodeURIComponent(id)}`, {
    method: 'PUT',
    body: { content },
  });
  if (!res.ok) {
    const data = (await res.json().catch(() => ({}))) as { error?: string };
    throw new Error(data.error ?? `Save failed with status ${res.status}`);
  }
}

export interface MutationResult {
  ok: boolean;
  error?: string;
}

/** Any failure resolves to `{ ok: false, error }`. */
async function postForResult(
  url: string,
  body: unknown,
  action: string,
  onOk: (data: MutationResult) => MutationResult
): Promise<MutationResult> {
  try {
    const res = await mutate(url, { method: 'POST', body });
    const data = (await res.json().catch(() => ({}))) as MutationResult;
    if (!res.ok) {
      return { ok: false, error: data.error ?? `${action} failed with status ${res.status}` };
    }
    return onOk(data);
  } catch (err) {
    return { ok: false, error: errorMessage(err) };
  }
}

/** The server enforces path containment. */
export const launchSelfReview = (path: string): Promise<MutationResult> =>
  postForResult('/api/self-review', { path }, 'Launch', data => ({
    ok: data.ok !== false,
    error: data.error,
  }));

/** Addressed by the composite `name`; the server's `changed` event refreshes the list. */
export const archivePlan = (name: string): Promise<MutationResult> =>
  postForResult(`/api/plans/${encodeURIComponent(name)}/archive`, undefined, 'Archive', () => ({
    ok: true,
  }));
