/**
 * Model alias resolution for routed task execution and harness `cli_args`.
 *
 * A routing target or `cli_args` option may name a model family (`gpt-sol`,
 * `gpt-terra`, `grok`) instead of an exact id. For harnesses with a known
 * machine-readable model-list command (`codex debug models`,
 * `cursor-agent --list-models`), Strikethroo runs that command directly without
 * an LLM and deterministically resolves exact ids and family names against the
 * full listed output — for both native current-harness targets and external
 * launches.
 *
 * When a harness has no direct lister or its list command fails during an
 * external readiness probe, the probe asks the harness model to run its
 * model-list command and map each configured name. The model's answer is
 * untrusted: this module accepts a mapping only when the id appears in the
 * reported list and has a safe shape. An exact id that appears in the list
 * always maps to itself, whatever the model said.
 *
 * When neither direct listing nor the probe can obtain a model list, the probe
 * maps names from its own knowledge. Such a mapping cannot be checked against a
 * list, so it is accepted on shape alone and a wrong id fails at launch. A name
 * it leaves out keeps its configured value. When a list exists and a name
 * cannot be mapped to it, an external target is unavailable and routing moves
 * to the next target.
 */

import { spawn } from 'child_process';
import { createHash } from 'crypto';
import * as fs from 'fs';
import * as path from 'path';

import type { Harness } from '../../types';
import type { RoutingConfig } from './execution-routing';

/** One configured model name for a harness, with the effort it runs at. */
export interface ModelRequest {
  model: string;
  reasoningEffort?: string;
}

/** One model reported by a harness CLI's model-list command. */
export interface ListedModel {
  id: string;
  /** False when the CLI marks the model hidden/deprecated (e.g. Codex `visibility: "hide"`). */
  visible: boolean;
  /** Optional lower-is-better rank reported by the CLI (e.g. Codex `priority`). */
  priority?: number;
}

/**
 * Where a {@link ModelMap} came from: `list` when every id was checked against
 * the model list the harness printed, `knowledge` when the model mapped names
 * without a list, `none` when the probe wrote no usable answer.
 */
export type ModelMapSource = 'list' | 'knowledge' | 'none';

/**
 * The validated mapping one probe produced. `resolved` maps
 * {@link modelRequestKey} values to model ids.
 */
export interface ModelMap {
  source: ModelMapSource;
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

/**
 * Harnesses whose CLI and native subagent tool resolve family aliases
 * themselves (`opus`, `sonnet`). Their configured names pass through
 * unchanged, because the native tool accepts only those aliases.
 */
export const NATIVE_ALIAS_HARNESSES: ReadonlySet<Harness> = new Set<Harness>(['claude']);

/** File the probe model writes its model list and mapping to. */
export const MODEL_MAP_FILE = 'strikethroo-models.json';

/** Version of the mapping prompt and parser; part of the availability cache key. */
export const MODEL_MAP_VERSION = 5;

const MAX_MODEL_MAP_BYTES = 256 * 1024;
const MAX_LISTED_MODELS = 2000;
/** Direct CLI model-list commands do not invoke an LLM, so they finish quickly. */
const DIRECT_MODEL_LIST_TIMEOUT_MS = 10_000;
/** Codex `debug models` embeds system prompts (~840 KiB today); keep a generous cap. */
const DIRECT_MODEL_LIST_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Accepted model id shape. Covers ids such as `gpt-6.1-sol`, `grok-4.7-xhigh`,
 * `provider/model`, and bracketed parameters like `name[effort=high]`. Ids are
 * passed as argv elements, never through a shell, but a strict shape also
 * keeps model output out of later prompts and logs.
 */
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

/** Stable key of one request in a {@link ModelMap}. */
export const modelRequestKey = (request: ModelRequest): string =>
  JSON.stringify([request.model, request.reasoningEffort ?? null]);

/** The distinct requests of all `groups`, sorted by key. */
export const mergeModelRequests = (...groups: readonly ModelRequest[][]): ModelRequest[] => {
  const requests = new Map<string, ModelRequest>();
  for (const request of groups.flat()) requests.set(modelRequestKey(request), request);
  // Code-unit order, not locale order: the order is part of the cache key.
  return [...requests.entries()]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([, request]) => request);
};

/**
 * Collect the distinct model requests that routing can send to `harness`,
 * sorted by key. Empty for a harness that resolves aliases natively.
 */
export const collectModelRequests = (config: RoutingConfig, harness: Harness): ModelRequest[] => {
  if (NATIVE_ALIAS_HARNESSES.has(harness)) return [];
  return mergeModelRequests(
    config.profiles.flatMap(profile =>
      profile.targets
        .filter(target => target.harness === harness)
        .map(target =>
          target.reasoning_effort === undefined
            ? { model: target.model }
            : { model: target.model, reasoningEffort: target.reasoning_effort }
        )
    )
  );
};

/** Hash of a request set, so a configuration change invalidates cached mappings. */
export const modelRequestsHash = (requests: readonly ModelRequest[]): string =>
  createHash('sha256')
    .update(JSON.stringify({ version: MODEL_MAP_VERSION, requests: requests.map(modelRequestKey) }))
    .digest('hex');

/** Probe prompt lines that ask for the model list and the mapping. */
export const modelMappingPrompt = (harness: Harness, requests: readonly ModelRequest[]): string =>
  [
    '',
    MODEL_LIST_COMMANDS[harness] === undefined
      ? 'Then run the command your harness provides to list the models you can use, such as ' +
        'its model-list subcommand or flag. Do not guess the list.'
      : `Then run \`${MODEL_LIST_COMMANDS[harness]}\` to list the models you can use. If that ` +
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

/** Whether `value` has the accepted model id shape. */
export const isModelId = (value: unknown): value is string =>
  typeof value === 'string' && MODEL_ID_PATTERN.test(value);

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const extractModelId = (entry: unknown): unknown => {
  if (typeof entry === 'string') return entry;
  if (isRecord(entry)) return entry.slug ?? entry.id;
  return undefined;
};

const NO_ANSWER: ModelMap = { source: 'none', resolved: {} };

/** Parse `codex debug models` JSON output into normalized model entries. */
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

/** Parse `cursor-agent --list-models` text output into normalized model entries. */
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

/** Single source of truth for CLIs with a verified non-LLM model-list command. */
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

/**
 * Known model-list commands, named in the prompt so the probe model does not
 * have to discover them. A harness without an entry is asked to find its own.
 */
export const MODEL_LIST_COMMANDS: Readonly<Partial<Record<Harness, string>>> = Object.fromEntries(
  Object.entries(DIRECT_MODEL_LISTERS).map(([harness, spec]) => [harness, spec.command])
);

/** Whether Strikethroo can list models for `harness` directly without an LLM. */
export const hasDirectModelLister = (harness: Harness): boolean =>
  !NATIVE_ALIAS_HARNESSES.has(harness) && DIRECT_MODEL_LISTERS[harness] !== undefined;

/**
 * Run a harness CLI's non-LLM model-list command directly and parse its output.
 * Returns `null` when the harness has no direct lister or the command fails.
 */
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
 * Split a model id into its versionless family key and numeric version parts.
 * Only the first contiguous numeric version run after the leading token is
 * stripped (so `gpt-6.2-sol` -> family `gpt-sol`, version `[6, 2]`, and
 * `claude-3-5-sonnet` -> family `claude-sonnet`, version `[3, 5]`, while a
 * dated snapshot `gpt-6-2026-01-15` keeps its date in the family key).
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
 * Deterministically match one configured model request against a harness's
 * listed models. Exact ids always map to themselves; versionless family names
 * pick the newest visible listed model in that family (preferring an
 * effort-suffixed id when `reasoningEffort` is present and encoded in the
 * listed ids).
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

/** Resolve every request that matches `entries` deterministically. */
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
 * Validate the probe model's answer against the requests it was given.
 *
 * Invalid list entries are dropped. With a list, a mapping counts only when it
 * names a listed id, and an exact id that is listed maps to itself. Without
 * one, a mapping counts when it has a valid id shape.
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

  const modelCounts = new Map<string, number>();
  for (const request of requests) {
    modelCounts.set(request.model, (modelCounts.get(request.model) ?? 0) + 1);
  }

  const resolved: Record<string, string> = {};
  requests.forEach((request, index) => {
    const indexedAlias = aliases[String(index + 1)];
    const namedAlias =
      indexedAlias === undefined && modelCounts.get(request.model) === 1
        ? aliases[request.model]
        : undefined;
    const candidate = listed.has(request.model) ? request.model : (indexedAlias ?? namedAlias);
    if (isModelId(candidate) && (!fromList || listed.has(candidate))) {
      resolved[modelRequestKey(request)] = candidate;
    }
  });
  return { source: fromList ? 'list' : 'knowledge', resolved };
};

/**
 * Read and validate the mapping file from a probe workspace. A missing,
 * linked, oversized, or unreadable file means no usable list.
 */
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

/** Whether a cached value has the {@link ModelMap} shape. */
export const isModelMap = (value: unknown): value is ModelMap =>
  isRecord(value) &&
  MODEL_MAP_SOURCES.has(value.source) &&
  isRecord(value.resolved) &&
  Object.values(value.resolved).every(isModelId);

/**
 * Resolve the model a target runs with.
 *
 * A mapped name resolves; `verified` is true only when its id came from the
 * harness's model list. An unmapped name is unresolved when a list exists,
 * and otherwise passes through unchanged.
 */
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
