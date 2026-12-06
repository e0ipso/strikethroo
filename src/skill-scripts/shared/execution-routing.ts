import * as path from 'path';
import * as fs from 'fs';

import { WORKSPACE_CONFIG_RELPATH, parseWorkspaceConfiguration } from './workspace-configuration';
import { rewriteFrontmatter } from './frontmatter';
import { isObjectRecord, unknownKeys } from './primitives';

/**
 * Generation stores only the durable profile name; target selection belongs to
 * dispatch, where availability can be checked.
 */
export { WORKSPACE_CONFIG_RELPATH } from './workspace-configuration';
export const EXECUTION_ROUTING_SECTION = 'execution_routing';

export interface RoutingTarget {
  model: string;
  harness?: string;
  reasoning_effort?: string;
}

export interface RoutingProfile {
  name: string;
  description: string;
  targets: RoutingTarget[];
}

export interface RoutingConfig {
  allowExternalHarnessExecution: boolean;
  profiles: RoutingProfile[];
  resolverScript?: string;
}

export type RoutingConfigResult =
  | { kind: 'no-config' }
  | { kind: 'disabled' }
  | { kind: 'config'; config: RoutingConfig }
  | { kind: 'invalid'; errors: string[] };

const isNonEmptyString = (value: unknown): value is string =>
  typeof value === 'string' && value.trim().length > 0;

/** Exact, but must contain a non-whitespace character. */
export const isExecutionProfileName = isNonEmptyString;

const rejectInto =
  (errors: string[]) =>
  (message: string): null => {
    errors.push(message);
    return null;
  };

const validateTarget = (
  profileName: string,
  index: number,
  raw: unknown,
  supportedHarnesses: readonly string[],
  errors: string[]
): RoutingTarget | null => {
  const reject = rejectInto(errors);
  const label = `profile "${profileName}" models[${index}]`;
  if (!isObjectRecord(raw))
    return reject(`${label} must be a mapping with an exact "model" string.`);
  const unknownTargetKey = unknownKeys(raw, ['model', 'harness', 'reasoning_effort'])[0];
  if (unknownTargetKey !== undefined)
    return reject(`${label} has unknown key "${unknownTargetKey}".`);
  if (!isNonEmptyString(raw.model))
    return reject(`${label} requires a non-empty exact "model" string.`);
  const target: RoutingTarget = { model: raw.model };
  if ('harness' in raw) {
    if (!isNonEmptyString(raw.harness))
      return reject(`${label} "harness" must be a non-empty string when provided.`);
    if (!supportedHarnesses.includes(raw.harness))
      return reject(`${label} harness "${raw.harness}" is not a supported harness.`);
    target.harness = raw.harness;
  }
  if ('reasoning_effort' in raw) {
    if (!isNonEmptyString(raw.reasoning_effort))
      return reject(`${label} "reasoning_effort" must be a non-empty string when provided.`);
    target.reasoning_effort = raw.reasoning_effort;
  }
  return target;
};

const validateProfile = (
  name: string,
  raw: unknown,
  supportedHarnesses: readonly string[],
  errors: string[]
): RoutingProfile | null => {
  const reject = rejectInto(errors);
  if (!isExecutionProfileName(name))
    return reject('execution profile names must be non-empty strings.');
  if (!isObjectRecord(raw))
    return reject(`profile "${name}" must be a mapping with "description" and "models".`);
  if ('resolver' in raw)
    return reject(
      `profile "${name}" configures a per-profile resolver; only the single ` +
        'top-level "resolver" is supported.'
    );
  const unknownProfileKey = unknownKeys(raw, ['description', 'models'])[0];
  if (unknownProfileKey !== undefined)
    return reject(`profile "${name}" has unknown key "${unknownProfileKey}".`);
  if (!isNonEmptyString(raw.description))
    return reject(`profile "${name}" requires a non-empty LLM-facing "description".`);
  if (!Array.isArray(raw.models) || raw.models.length === 0)
    return reject(`profile "${name}" requires a non-empty ordered "models" array.`);
  const targets: RoutingTarget[] = [];
  for (let i = 0; i < raw.models.length; i += 1) {
    const target = validateTarget(name, i, raw.models[i], supportedHarnesses, errors);
    if (!target) return null;
    targets.push(target);
  }
  return { name, description: raw.description.trim(), targets };
};

/**
 * An absent file is `no-config`; an absent or empty section, empty `profiles`,
 * or `enabled: false` is `disabled`. Both mean no execution metadata.
 */
export const loadRoutingConfig = (
  strikethrooRoot: string,
  supportedHarnesses: readonly string[]
): RoutingConfigResult => {
  const configPath = path.join(strikethrooRoot, WORKSPACE_CONFIG_RELPATH);
  let contents: string;
  try {
    contents = fs.readFileSync(configPath, 'utf8');
  } catch {
    return { kind: 'no-config' };
  }

  const parsed = parseWorkspaceConfiguration(contents);
  if (parsed.kind === 'invalid') return { kind: 'invalid', errors: [parsed.detail] };
  const { document } = parsed;

  if (document === null || document === undefined) return { kind: 'disabled' };
  if (!isObjectRecord(document)) {
    return { kind: 'invalid', errors: ['config.yaml must be a YAML mapping.'] };
  }

  const section = document[EXECUTION_ROUTING_SECTION];
  if (section === null || section === undefined) return { kind: 'disabled' };

  const errors: string[] = [];
  if (!isObjectRecord(section)) {
    return {
      kind: 'invalid',
      errors: [`config.yaml "${EXECUTION_ROUTING_SECTION}" must be a YAML mapping.`],
    };
  }
  const sectionKeys = ['enabled', 'allow_external_harness_execution', 'profiles', 'resolver'];
  for (const key of unknownKeys(section, sectionKeys)) {
    errors.push(`${EXECUTION_ROUTING_SECTION} has unknown key "${key}".`);
  }
  if (
    'allow_external_harness_execution' in section &&
    typeof section.allow_external_harness_execution !== 'boolean'
  ) {
    errors.push(
      `${EXECUTION_ROUTING_SECTION} "allow_external_harness_execution" must be true or false.`
    );
  }
  if ('enabled' in section) {
    if (typeof section.enabled !== 'boolean') {
      errors.push(`${EXECUTION_ROUTING_SECTION} "enabled" must be true or false.`);
      return { kind: 'invalid', errors };
    }
    if (!section.enabled)
      return errors.length > 0 ? { kind: 'invalid', errors } : { kind: 'disabled' };
  }
  // A bare `profiles:` (all commented out) reads as null: the shipped `{}`.
  const rawProfiles = 'profiles' in section && section.profiles == null ? {} : section.profiles;
  if (!('profiles' in section) || !isObjectRecord(rawProfiles)) {
    errors.push(`${EXECUTION_ROUTING_SECTION} requires a "profiles" mapping.`);
    return { kind: 'invalid', errors };
  }

  const profiles: RoutingProfile[] = [];
  for (const [name, rawProfile] of Object.entries(rawProfiles)) {
    const profile = validateProfile(name, rawProfile, supportedHarnesses, errors);
    if (profile) profiles.push(profile);
  }

  let resolverScript: string | undefined;
  if ('resolver' in section) {
    const resolver = section.resolver;
    if (!isObjectRecord(resolver) || !isNonEmptyString(resolver.script)) {
      errors.push('resolver must be a mapping with a non-empty "script" path.');
    } else {
      for (const key of unknownKeys(resolver, ['script'])) {
        errors.push(`resolver has unknown key "${key}".`);
      }
      resolverScript = resolver.script;
    }
  }

  if (errors.length > 0) return { kind: 'invalid', errors };
  if (profiles.length === 0) return { kind: 'disabled' };
  const config: RoutingConfig = {
    allowExternalHarnessExecution: section.allow_external_harness_execution === true,
    profiles,
  };
  if (resolverScript !== undefined) config.resolverScript = resolverScript;
  return { kind: 'config', config };
};

export type AssignmentResult =
  | { kind: 'assignments'; assignments: Map<number, string> }
  | { kind: 'invalid'; errors: string[] };

/** Every task exactly once, only configured profiles. Anything else fails, never guesses. */
export const validateAssignments = (
  rawMap: unknown,
  taskIds: readonly number[],
  profileNames: readonly string[]
): AssignmentResult => {
  const errors: string[] = [];
  if (!isObjectRecord(rawMap)) {
    return {
      kind: 'invalid',
      errors: ['assignment map must be a JSON object of task-ID to profile-name.'],
    };
  }

  const assignments = new Map<number, string>();
  const known = new Set(taskIds);
  for (const [rawId, rawProfile] of Object.entries(rawMap)) {
    if (!/^\d+$/.test(rawId.trim())) {
      errors.push(`assignment key "${rawId}" is not a task ID.`);
      continue;
    }
    const id = parseInt(rawId, 10);
    if (assignments.has(id)) {
      errors.push(`task ${id} is assigned more than once.`);
      continue;
    }
    if (!known.has(id)) {
      errors.push(`assignment references unknown task ID ${id}.`);
      continue;
    }
    if (!isExecutionProfileName(rawProfile) || !profileNames.includes(rawProfile)) {
      errors.push(`task ${id} is assigned unknown profile "${String(rawProfile)}".`);
      continue;
    }
    assignments.set(id, rawProfile);
  }

  for (const id of taskIds) {
    if (!assignments.has(id)) errors.push(`task ${id} has no profile assignment.`);
  }

  if (errors.length > 0) return { kind: 'invalid', errors };
  return { kind: 'assignments', assignments };
};

/**
 * Preserves every unrelated byte and is idempotent. The unreleased root-level
 * `execution` mapping is removed so no concrete target metadata is left behind.
 */
export const writeExecutionProfileFrontmatter = (taskMarkdown: string, profile: string): string =>
  rewriteFrontmatter(taskMarkdown, frontmatter => {
    if (!isExecutionProfileName(profile))
      throw new Error('execution_profile must be a non-empty string.');
    const eol = frontmatter.includes('\r\n') ? '\r\n' : '\n';
    const lines = frontmatter.split(/\r?\n/);
    const kept: string[] = [];
    let inExecutionBlock = false;
    for (const line of lines) {
      if (/^execution_profile\s*:/.test(line)) continue;
      if (/^execution\s*:/.test(line)) {
        inExecutionBlock = true;
        continue;
      }
      if (inExecutionBlock && /^[ \t]/.test(line)) continue;
      inExecutionBlock = false;
      kept.push(line);
    }

    return [...kept, `execution_profile: ${JSON.stringify(profile)}`].join(eol);
  });
