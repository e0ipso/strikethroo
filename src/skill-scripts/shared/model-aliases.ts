/**
 * Model family names (`gpt-sol`, `grok`) in routing targets and `cli_args`,
 * resolved to exact ids. Direct listers run without an LLM. Otherwise the probe
 * model maps names; its answer is untrusted and counts only for a listed,
 * safely shaped id. A mapping from model knowledge (no list) is accepted on
 * shape alone and fails at launch if wrong.
 */

import { spawn } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import type { Harness } from '../../types';
import type { RoutingConfig, RoutingTarget } from './execution-routing';
import { isObjectRecord as isRecord } from './primitives';

export interface ModelRequest {
  model: string;
  reasoningEffort?: string;
}

export interface ListedModel {
  id: string;
  /** False when the CLI hides the model (Codex `visibility: "hide"`). */
  visible: boolean;
  /** Lower is better (Codex `priority`). */
  priority?: number;
}

/** `list`: every id was checked against a printed list. `none`: no usable answer. */
export type ModelMapSource = 'list' | 'knowledge' | 'none';

export interface ModelMap {
  source: ModelMapSource;
  /** {@link modelRequestKey} to model id. */
  resolved: Record<string, string>;
}

const MODEL_MAP_SOURCES: ReadonlySet<unknown> = new Set<ModelMapSource>([
  'list',
  'knowledge',
  'none',
]);

export type ModelResolution =
  | { kind: 'resolved'; model: string; verified: boolean }
  | { kind: 'pass-through'; model: string }
  | { kind: 'unresolved'; detail: string };

/** Their native subagent tool accepts only aliases (`opus`, `sonnet`), so names pass through. */
export const NATIVE_ALIAS_HARNESSES: ReadonlySet<Harness> = new Set<Harness>(['claude']);

export const MODEL_MAP_FILE = 'strikethroo-models.json';

/** Version of the mapping prompt and parser; part of the cache key. */
export const MODEL_MAP_VERSION = 5;

const MAX_MODEL_MAP_BYTES = 256 * 1024;
const MAX_LISTED_MODELS = 2000;
/** Direct CLI model-list commands do not invoke an LLM, so they finish quickly. */
const DIRECT_MODEL_LIST_TIMEOUT_MS = 10_000;
/** Codex `debug models` embeds system prompts (~840 KiB today); keep a generous cap. */
const DIRECT_MODEL_LIST_MAX_BYTES = 16 * 1024 * 1024;

/** Ids go to argv, never a shell; the strict shape also keeps model output out of prompts and logs. */
const MODEL_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+=,[\]-]{0,199}$/;

const ESC = String.fromCharCode(0x1b);
const BEL = String.fromCharCode(0x07);
const ANSI_ESCAPE_PATTERN = new RegExp(
  `${ESC}(?:\\[[0-9;?]*[ -/]*[@-~]|\\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\\\))`,
  'g'
);
const CURSOR_MODEL_LINE_PATTERN = /^\s*(\S+)\s+-\s+\S/;
const NUMERIC_VERSION_TOKEN = /^\d+(?:\.\d+)*$/;
const FOUR_DIGIT_YEAR_TOKEN = /^\d{4,}$/;

const isVersionToken = (token: string): boolean =>
  NUMERIC_VERSION_TOKEN.test(token) && !FOUR_DIGIT_YEAR_TOKEN.test(token);

export const modelRequestKey = (request: ModelRequest): string =>
  JSON.stringify([request.model, request.reasoningEffort ?? null]);

export const targetModelRequest = (target: RoutingTarget): ModelRequest =>
  target.reasoning_effort === undefined
    ? { model: target.model }
    : { model: target.model, reasoningEffort: target.reasoning_effort };

/** The distinct requests of all `groups`, sorted by key. */
export const mergeModelRequests = (...groups: readonly ModelRequest[][]): ModelRequest[] => {
  const requests = new Map<string, ModelRequest>();
  for (const request of groups.flat()) requests.set(modelRequestKey(request), request);
  // Code-unit order, not locale order: the order is part of the cache key.
  return [...requests.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, request]) => request);
};

/** The distinct requests routing can send to `harness`. */
export const collectModelRequests = (config: RoutingConfig, harness: Harness): ModelRequest[] => {
  if (NATIVE_ALIAS_HARNESSES.has(harness)) return [];
  return mergeModelRequests(
    config.profiles.flatMap(profile =>
      profile.targets.filter(target => target.harness === harness).map(targetModelRequest)
    )
  );
};

/** A configuration change invalidates cached mappings. */
export const modelRequestsHash = (requests: readonly ModelRequest[]): string =>
  createHash('sha256')
    .update(JSON.stringify({ version: MODEL_MAP_VERSION, requests: requests.map(modelRequestKey) }))
    .digest('hex');

export const modelMappingPrompt = (harness: Harness, requests: readonly ModelRequest[]): string =>
  [
    '',
    DIRECT_MODEL_LISTERS[harness] === undefined
      ? 'Then run the command your harness provides to list the models you can use, such as ' +
        'its model-list subcommand or flag. Do not guess the list.'
      : `Then run \`${DIRECT_MODEL_LISTERS[harness].command}\` to list the models you can use. If that ` +
        'command fails, find the model-list command your harness provides. Do not guess the list.',
    `Create ${MODEL_MAP_FILE} in the current workspace with JSON of this exact shape:`,
    '{"listCommand": "<the command you ran>", "models": ["<every model id it printed>"], ' +
      '"aliases": {"<request number>": "<one id from models>"}}',
    'Map each request below to exactly one id from "models". A request names an exact id or a ' +
      'model family. For a family, choose the newest version in that family. When the ids ' +
      'encode a reasoning effort, choose the id with the requested effort, or with the effort ' +
      'the name ends with, such as "-xhigh". Leave out a request you cannot map.',
    'If you cannot list the models, set "listCommand" to "" and "models" to [], and map each ' +
      'request from what you know about the model ids your harness accepts. Map an exact id to ' +
      'itself. Leave out a request you are not sure of.',
    'Requests:',
    ...requests.map(
      (request, index) =>
        `${index + 1}: ${JSON.stringify(request.model)}` +
        (request.reasoningEffort === undefined
          ? ''
          : `, reasoning effort ${JSON.stringify(request.reasoningEffort)}`)
    ),
    '',
  ].join('\n');

export const isModelId = (value: unknown): value is string =>
  typeof value === 'string' && MODEL_ID_PATTERN.test(value);

const extractModelId = (entry: unknown): unknown => {
  if (typeof entry === 'string') return entry;
  if (isRecord(entry)) return entry.slug ?? entry.id;
  return undefined;
};

const NO_ANSWER: ModelMap = { source: 'none', resolved: {} };

/** `codex debug models` JSON. */
export const parseCodexModelsOutput = (stdout: string): ListedModel[] | null => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(stdout);
  } catch {
    return null;
  }
  const rawModels = Array.isArray(parsed)
    ? parsed
    : isRecord(parsed) && Array.isArray(parsed.models)
      ? parsed.models
      : null;
  if (!rawModels) return null;

  const entries: ListedModel[] = [];
  const seen = new Set<string>();
  for (const item of rawModels.slice(0, MAX_LISTED_MODELS)) {
    const id = extractModelId(item);
    if (!isModelId(id) || seen.has(id)) continue;
    seen.add(id);
    const visible = isRecord(item) ? item.visibility !== 'hide' : true;
    const priority =
      isRecord(item) && typeof item.priority === 'number' && Number.isFinite(item.priority)
        ? item.priority
        : undefined;
    entries.push(priority === undefined ? { id, visible } : { id, visible, priority });
  }
  return entries.length > 0 ? entries : null;
};

/** `cursor-agent --list-models` text. */
export const parseCursorModelsOutput = (stdout: string): ListedModel[] | null => {
  const clean = stdout.replace(ANSI_ESCAPE_PATTERN, '');
  const entries: ListedModel[] = [];
  const seen = new Set<string>();
  for (const line of clean.split(/\r?\n/)) {
    const match = CURSOR_MODEL_LINE_PATTERN.exec(line);
    if (!match) continue;
    const id = match[1]!;
    if (!isModelId(id) || seen.has(id)) continue;
    seen.add(id);
    entries.push({ id, visible: true });
    if (entries.length >= MAX_LISTED_MODELS) break;
  }
  return entries.length > 0 ? entries : null;
};

interface DirectModelListSpec {
  readonly command: string;
  readonly argv: readonly string[];
  readonly parse: (stdout: string) => ListedModel[] | null;
}

/** CLIs with a verified non-LLM model-list command. */
const DIRECT_MODEL_LISTERS: Readonly<Partial<Record<Harness, DirectModelListSpec>>> = {
  codex: {
    command: 'codex debug models',
    argv: ['debug', 'models'],
    parse: parseCodexModelsOutput,
  },
  cursor: {
    command: 'cursor-agent --list-models',
    argv: ['--list-models'],
    parse: parseCursorModelsOutput,
  },
};

export const hasDirectModelLister = (harness: Harness): boolean =>
  !NATIVE_ALIAS_HARNESSES.has(harness) && DIRECT_MODEL_LISTERS[harness] !== undefined;

/** `null` when the harness has no direct lister or the command fails. */
export const listHarnessModels = (
  harness: Harness,
  executable: string,
  options: { cwd?: string; timeoutMs?: number } = {}
): Promise<ListedModel[] | null> => {
  if (NATIVE_ALIAS_HARNESSES.has(harness)) return Promise.resolve(null);
  const spec = DIRECT_MODEL_LISTERS[harness];
  if (!spec) return Promise.resolve(null);

  const timeoutMs = options.timeoutMs ?? DIRECT_MODEL_LIST_TIMEOUT_MS;
  return new Promise(resolve => {
    let settled = false;
    let totalBytes = 0;
    const chunks: Buffer[] = [];
    const child = spawn(executable, [...spec.argv], {
      ...(options.cwd ? { cwd: options.cwd } : {}),
      shell: false,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const finish = (result: ListedModel[] | null): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(result);
    };
    const abort = (): void => {
      child.kill('SIGKILL');
      child.stdout?.destroy();
      finish(null);
    };
    const timer = setTimeout(abort, timeoutMs);
    child.stdout?.on('data', (chunk: Buffer) => {
      totalBytes += chunk.length;
      if (totalBytes > DIRECT_MODEL_LIST_MAX_BYTES) {
        abort();
        return;
      }
      chunks.push(chunk);
    });
    child.once('error', () => finish(null));
    child.once('close', code => {
      finish(code === 0 ? spec.parse(Buffer.concat(chunks).toString('utf8')) : null);
    });
  });
};

interface ParsedModelFamily {
  family: string;
  version: number[] | null;
}

/**
 * Strips only the first numeric version run after the leading token:
 * `claude-3-5-sonnet` is `claude-sonnet` `[3, 5]`; `gpt-6-2026-01-15` keeps its date.
 */
const parseModelFamily = (id: string): ParsedModelFamily => {
  const slash = id.lastIndexOf('/');
  const prefix = slash === -1 ? '' : id.slice(0, slash + 1);
  const rest = slash === -1 ? id : id.slice(slash + 1);
  const bracketIndex = rest.indexOf('[');
  const base = bracketIndex === -1 ? rest : rest.slice(0, bracketIndex);
  const bracket = bracketIndex === -1 ? '' : rest.slice(bracketIndex);

  const tokens = base.split('-');
  const versionStart = tokens.findIndex((token, index) => index >= 1 && isVersionToken(token));
  if (versionStart === -1) {
    return { family: id.toLowerCase(), version: null };
  }

  const version: number[] = [];
  let versionEnd = versionStart;
  while (versionEnd < tokens.length && isVersionToken(tokens[versionEnd]!)) {
    for (const part of tokens[versionEnd]!.split('.')) {
      version.push(Number.parseInt(part, 10));
    }
    versionEnd += 1;
  }

  const familyTokens = [...tokens.slice(0, versionStart), ...tokens.slice(versionEnd)];
  return {
    family: `${prefix}${familyTokens.join('-')}${bracket}`.toLowerCase(),
    version,
  };
};

const compareVersions = (a: readonly number[], b: readonly number[]): number => {
  const length = Math.max(a.length, b.length);
  for (let i = 0; i < length; i += 1) {
    const diff = (a[i] ?? 0) - (b[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
};

/**
 * Exact ids map to themselves; a versionless family picks the newest visible
 * listed id, preferring one suffixed with the requested effort.
 */
export const matchModelFromList = (
  entries: readonly ListedModel[],
  request: ModelRequest
): string | undefined => {
  const exact = entries.find(entry => entry.id === request.model);
  if (exact) return exact.id;

  const lowerModel = request.model.toLowerCase();
  const caseInsensitiveExact =
    entries.find(entry => entry.visible && entry.id.toLowerCase() === lowerModel) ??
    entries.find(entry => entry.id.toLowerCase() === lowerModel);
  if (caseInsensitiveExact) return caseInsensitiveExact.id;

  // A pinned versioned id that is absent from the list must not be silently
  // rewritten to a different version.
  if (parseModelFamily(request.model).version !== null) return undefined;

  const indexed = entries.map((entry, order) => ({
    entry,
    order,
    parsed: parseModelFamily(entry.id),
  }));

  const pickBestForFamily = (targetFamily: string): string | undefined => {
    const matches = indexed.filter(
      item => item.parsed.version !== null && item.parsed.family === targetFamily
    );
    if (matches.length === 0) return undefined;
    const pool = matches.some(item => item.entry.visible)
      ? matches.filter(item => item.entry.visible)
      : matches;
    pool.sort((a, b) => {
      const versionDiff = compareVersions(b.parsed.version!, a.parsed.version!);
      if (versionDiff !== 0) return versionDiff;
      const priorityA = a.entry.priority ?? Number.POSITIVE_INFINITY;
      const priorityB = b.entry.priority ?? Number.POSITIVE_INFINITY;
      if (priorityA !== priorityB) return priorityA - priorityB;
      return a.order - b.order;
    });
    return pool[0]!.entry.id;
  };

  if (request.reasoningEffort !== undefined) {
    const withEffort = pickBestForFamily(`${lowerModel}-${request.reasoningEffort.toLowerCase()}`);
    if (withEffort !== undefined) return withEffort;
  }
  return pickBestForFamily(lowerModel);
};

export const resolveModelsFromList = (
  entries: readonly ListedModel[],
  requests: readonly ModelRequest[]
): ModelMap => {
  const resolved: Record<string, string> = {};
  for (const request of requests) {
    const matched = matchModelFromList(entries, request);
    if (matched !== undefined) resolved[modelRequestKey(request)] = matched;
  }
  return { source: 'list', resolved };
};

/**
 * With a list, a mapping counts only for a listed id, and a listed exact id
 * maps to itself. Without one, any valid id shape counts.
 */
export const parseModelMapping = (content: string, requests: readonly ModelRequest[]): ModelMap => {
  let parsed: unknown;
  try {
    parsed = JSON.parse(content);
  } catch {
    return NO_ANSWER;
  }
  if (!isRecord(parsed)) return NO_ANSWER;
  const models = Array.isArray(parsed.models) ? parsed.models : [];
  const listed = new Set(models.slice(0, MAX_LISTED_MODELS).map(extractModelId).filter(isModelId));
  const aliases = isRecord(parsed.aliases) ? parsed.aliases : {};
  const fromList = listed.size > 0;

  const resolved: Record<string, string> = {};
  requests.forEach((request, index) => {
    const indexedAlias = aliases[String(index + 1)];
    const unique = requests.filter(other => other.model === request.model).length === 1;
    const namedAlias = indexedAlias === undefined && unique ? aliases[request.model] : undefined;
    const candidate = listed.has(request.model) ? request.model : (indexedAlias ?? namedAlias);
    if (isModelId(candidate) && (!fromList || listed.has(candidate))) {
      resolved[modelRequestKey(request)] = candidate;
    }
  });
  return { source: fromList ? 'list' : 'knowledge', resolved };
};

/** A missing, linked, oversized, or unreadable file means no usable answer. */
export const readModelMapping = (
  workspace: string,
  requests: readonly ModelRequest[]
): ModelMap => {
  const target = path.join(workspace, MODEL_MAP_FILE);
  try {
    const stats = fs.lstatSync(target);
    if (!stats.isFile() || stats.size > MAX_MODEL_MAP_BYTES) return NO_ANSWER;
    return parseModelMapping(fs.readFileSync(target, 'utf8'), requests);
  } catch {
    return NO_ANSWER;
  }
};

export const isModelMap = (value: unknown): value is ModelMap =>
  isRecord(value) &&
  MODEL_MAP_SOURCES.has(value.source) &&
  isRecord(value.resolved) &&
  Object.values(value.resolved).every(isModelId);

/** An unmapped name is unresolved when a list exists, and otherwise passes through. */
export const resolveModel = (
  harness: Harness,
  map: ModelMap | undefined,
  request: ModelRequest
): ModelResolution => {
  if (NATIVE_ALIAS_HARNESSES.has(harness) || map === undefined) {
    return { kind: 'pass-through', model: request.model };
  }
  const model = map.resolved[modelRequestKey(request)];
  if (model !== undefined) return { kind: 'resolved', model, verified: map.source === 'list' };
  if (map.source !== 'list') return { kind: 'pass-through', model: request.model };
  return {
    kind: 'unresolved',
    detail: `model "${request.model}" is not in the ${harness} model list and could not be mapped`,
  };
};
