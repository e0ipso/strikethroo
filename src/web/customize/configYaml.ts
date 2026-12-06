// The only YAML boundary of the Config form. The parsed document is kept so foreign sections
// survive a save; a managed section the form cannot represent parses as `unsupported`.

import { load, dump } from 'js-yaml';
import { SUPPORTED_HARNESSES, type Harness } from '../../types';

/** One execution target; '' means "not set". */
export interface RoutingTargetForm {
  model: string;
  harness: string;
  reasoningEffort: string;
}

export interface RoutingProfileForm {
  name: string;
  description: string;
  targets: RoutingTargetForm[];
}

export interface RoutingForm {
  /** Absent in the file means true. */
  enabled: boolean;
  /** Absent in the file means false. */
  allowExternalHarnessExecution: boolean;
  profiles: RoutingProfileForm[];
  /** '' means "no custom resolver". */
  resolverScript: string;
}

export interface HarnessArgsEntry {
  cliArgs: string[];
}

export type HarnessArgsForm = Record<Harness, HarnessArgsEntry>;

export interface CodeReviewForm {
  /** Absent in the file means false. */
  enabled: boolean;
}

export const EMPTY_CODE_REVIEW: CodeReviewForm = { enabled: false };

type ParsedWorkspaceConfig =
  | {
      kind: 'parsed';
      document: Record<string, unknown>;
      harnesses: HarnessArgsForm;
      routing: RoutingForm;
      codeReview: CodeReviewForm;
    }
  | { kind: 'unsupported'; message: string };

const EMPTY_ROUTING: RoutingForm = {
  enabled: true,
  allowExternalHarnessExecution: false,
  profiles: [],
  resolverScript: '',
};

/** Shared; callers copy before mutating. */
export const EMPTY_HARNESSES: HarnessArgsForm = Object.fromEntries(
  SUPPORTED_HARNESSES.map(harness => [harness, { cliArgs: [] as string[] }])
) as HarnessArgsForm;

const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isOptionalString = (value: unknown): value is string | undefined =>
  value === undefined || typeof value === 'string';

const isOptionalBoolean = (value: unknown): value is boolean | undefined =>
  value === undefined || typeof value === 'boolean';

const unsupported = (message: string): ParsedWorkspaceConfig => ({
  kind: 'unsupported',
  message,
});

const unknownKey = (value: Record<string, unknown>, allowed: readonly string[]) =>
  Object.keys(value).find(key => !allowed.includes(key));

const parseTarget = (raw: unknown): RoutingTargetForm | null => {
  if (!isPlainObject(raw)) return null;
  if (unknownKey(raw, ['model', 'harness', 'reasoning_effort']) !== undefined) return null;
  if (typeof raw.model !== 'string') return null;
  if (!isOptionalString(raw.harness) || !isOptionalString(raw.reasoning_effort)) return null;
  return {
    model: raw.model,
    harness: raw.harness ?? '',
    reasoningEffort: raw.reasoning_effort ?? '',
  };
};

// Mirrors `validateHarnessEntry`'s shape rules. Empty or NUL-bearing arguments still parse, so
// `validateHarnessForm` can report them in the form instead of refusing the file.
const parseHarnesses = (section: unknown): HarnessArgsForm | { message: string } => {
  if (section === undefined || section === null) return EMPTY_HARNESSES;
  if (!isPlainObject(section)) return { message: 'The harnesses section is not a mapping.' };
  const unsupportedHarness = unknownKey(section, SUPPORTED_HARNESSES);
  if (unsupportedHarness !== undefined) {
    return { message: `harnesses.${unsupportedHarness} is not a supported harness.` };
  }

  const form = {} as HarnessArgsForm;
  for (const harness of SUPPORTED_HARNESSES) {
    const entry = harness in section ? section[harness] : {};
    if (!isPlainObject(entry)) return { message: `harnesses.${harness} is not a mapping.` };
    const extra = unknownKey(entry, ['cli_args']);
    if (extra !== undefined) return { message: `harnesses.${harness}.${extra} is not supported.` };
    const cliArgs: unknown = 'cli_args' in entry ? entry.cli_args : [];
    if (!Array.isArray(cliArgs)) {
      return { message: `harnesses.${harness}.cli_args must be a list of exact strings.` };
    }
    const bad = cliArgs.findIndex(value => typeof value !== 'string');
    if (bad !== -1) return { message: `harnesses.${harness}.cli_args[${bad}] is not a string.` };
    form[harness] = { cliArgs: [...(cliArgs as string[])] };
  }
  return form;
};

/** An empty or comment-only file, and an absent or empty section, parse to the empty form. */
export function parseWorkspaceConfig(content: string): ParsedWorkspaceConfig {
  // Mirrors `hasYamlContent` in skill-scripts/shared/task-frontmatter.ts, which the SPA must not
  // import. Keep the two in step.
  const hasContent = content
    .split(/\r?\n/)
    .some(line => line.trim() !== '' && !line.trim().startsWith('#'));

  let document: unknown = {};
  if (hasContent) {
    try {
      document = load(content);
    } catch (err) {
      return unsupported(
        `config.yaml is not valid YAML: ${err instanceof Error ? err.message : String(err)}`
      );
    }
  }
  if (!isPlainObject(document)) {
    return unsupported('config.yaml must be a YAML mapping of feature sections.');
  }

  const harnesses = parseHarnesses(document.harnesses);
  if ('message' in harnesses) return unsupported(harnesses.message);

  const reviewSection = document.code_review;
  let codeReview = EMPTY_CODE_REVIEW;
  if ('code_review' in document) {
    if (!isPlainObject(reviewSection)) {
      return unsupported('The code_review section is not a mapping.');
    }
    const extra = unknownKey(reviewSection, ['enabled']);
    if (extra !== undefined) return unsupported(`code_review.${extra} is not supported.`);
    if (!isOptionalBoolean(reviewSection.enabled)) {
      return unsupported('code_review.enabled must be true or false.');
    }
    codeReview = { enabled: reviewSection.enabled === true };
  }

  const section = document.execution_routing;
  if (section === undefined || section === null) {
    return { kind: 'parsed', document, harnesses, routing: EMPTY_ROUTING, codeReview };
  }
  if (!isPlainObject(section)) {
    return unsupported('The execution_routing section is not a mapping.');
  }
  const extraRoutingKey = unknownKey(section, [
    'enabled',
    'allow_external_harness_execution',
    'profiles',
    'resolver',
  ]);
  if (extraRoutingKey !== undefined) {
    return unsupported(
      `The execution_routing section has an unrecognized key "${extraRoutingKey}".`
    );
  }

  // YAML never yields `undefined`, so a present key must hold a boolean.
  if (!isOptionalBoolean(section.enabled)) {
    return unsupported('execution_routing.enabled must be true or false.');
  }
  if (!isOptionalBoolean(section.allow_external_harness_execution)) {
    return unsupported('execution_routing.allow_external_harness_execution must be true or false.');
  }
  const enabled = section.enabled ?? true;
  const allowExternalHarnessExecution = section.allow_external_harness_execution === true;

  const rawProfiles = section.profiles ?? {};
  if (!isPlainObject(rawProfiles)) {
    return unsupported('execution_routing.profiles is not a mapping.');
  }
  const profiles: RoutingProfileForm[] = [];
  for (const [name, rawProfile] of Object.entries(rawProfiles)) {
    if (!isPlainObject(rawProfile)) {
      return unsupported(`Profile "${name}" is not a mapping.`);
    }
    const extra = unknownKey(rawProfile, ['description', 'models']);
    if (extra !== undefined) {
      return unsupported(`Profile "${name}" has an unrecognized key "${extra}".`);
    }
    if (!isOptionalString(rawProfile.description)) {
      return unsupported(`Profile "${name}" has a non-string description.`);
    }
    const rawModels = rawProfile.models ?? [];
    if (!Array.isArray(rawModels)) {
      return unsupported(`Profile "${name}" has a non-array models list.`);
    }
    const targets = rawModels.map(parseTarget);
    if (!targets.every(target => target !== null)) {
      return unsupported(`Profile "${name}" has a target this form cannot represent.`);
    }
    profiles.push({ name, description: (rawProfile.description ?? '').trim(), targets });
  }

  let resolverScript = '';
  if (section.resolver !== undefined && section.resolver !== null) {
    const resolver = section.resolver;
    if (
      !isPlainObject(resolver) ||
      typeof resolver.script !== 'string' ||
      unknownKey(resolver, ['script']) !== undefined
    ) {
      return unsupported('execution_routing.resolver has an unrecognized shape.');
    }
    resolverScript = resolver.script;
  }

  return {
    kind: 'parsed',
    document,
    harnesses,
    codeReview,
    routing: { enabled, allowExternalHarnessExecution, profiles, resolverScript },
  };
}

export function serializeWorkspaceConfig(
  document: Record<string, unknown>,
  harnesses: HarnessArgsForm,
  routing: RoutingForm,
  codeReview: CodeReviewForm
): string {
  // Null prototype: a profile named `__proto__` must become an own key, not replace the prototype.
  const profiles = Object.create(null) as Record<string, unknown>;
  for (const profile of routing.profiles) {
    const models = profile.targets.map(target => {
      const entry: Record<string, string> = {};
      if (target.harness.trim() !== '') entry.harness = target.harness.trim();
      entry.model = target.model.trim();
      if (target.reasoningEffort.trim() !== '')
        entry.reasoning_effort = target.reasoningEffort.trim();
      return entry;
    });
    profiles[profile.name] = { description: profile.description.trim(), models };
  }

  // Key order is what js-yaml dumps, so the switches land first.
  const section: Record<string, unknown> = {
    enabled: routing.enabled,
    allow_external_harness_execution: routing.allowExternalHarnessExecution,
    profiles,
  };
  if (routing.resolverScript.trim() !== '') {
    section.resolver = { script: routing.resolverScript.trim() };
  }

  // Never trimmed: the loader reads every argument byte-for-byte.
  const harnessSection = Object.fromEntries(
    SUPPORTED_HARNESSES.map(harness => [harness, { cli_args: [...harnesses[harness].cliArgs] }])
  );

  // Managed sections are dumped after the foreign ones, in a stable order.
  const {
    harnesses: _oldHarnesses,
    execution_routing: _oldRouting,
    code_review: _oldCodeReview,
    ...rest
  } = document;
  const next: Record<string, unknown> = {
    ...rest,
    harnesses: harnessSection,
    execution_routing: section,
    code_review: { enabled: codeReview.enabled },
  };
  return dump(next, { lineWidth: 100, noRefs: true });
}

/** Mirrors `validateHarnessEntry`'s per-argument rules, so a save cannot break the loader. */
export function validateHarnessForm(harnesses: HarnessArgsForm): string[] {
  const errors: string[] = [];
  for (const harness of SUPPORTED_HARNESSES) {
    harnesses[harness].cliArgs.forEach((value, index) => {
      const label = `${harness}, argument ${index + 1}`;
      if (value === '') errors.push(`${label}: an argument cannot be empty.`);
      else if (value.includes('\0'))
        errors.push(`${label}: an argument cannot contain a NUL character.`);
    });
  }
  return errors;
}

/** Mirrors the routing loader, which skips profile validation while routing is off. */
export function validateRoutingForm(routing: RoutingForm): string[] {
  if (!routing.enabled) return [];
  const errors: string[] = [];
  const seen = new Set<string>();
  for (const profile of routing.profiles) {
    const name = profile.name;
    const label = name.trim() === '' ? 'Unnamed profile' : `Profile "${name}"`;
    if (name.trim() === '') errors.push('Every profile needs a name.');
    if (seen.has(name)) errors.push(`Duplicate profile name "${name}".`);
    seen.add(name);
    if (profile.description.trim() === '') {
      errors.push(`${label} needs a description — it is what the LLM classifies against.`);
    }
    if (profile.targets.length === 0) {
      errors.push(`${label} needs at least one execution target.`);
    }
    profile.targets.forEach((target, index) => {
      if (target.model.trim() === '') {
        errors.push(`${label}, target ${index + 1}: a model identifier or family is required.`);
      }
      const harness = target.harness.trim();
      if (harness !== '' && !SUPPORTED_HARNESSES.includes(harness as Harness)) {
        errors.push(`${label}, target ${index + 1}: unsupported harness "${harness}".`);
      }
    });
  }
  return errors;
}
