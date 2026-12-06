/**
 * Model options in `harnesses.<name>.cli_args` (`--model grok-xhigh`, Codex
 * `--config model="gpt-sol"`), found so the probe can map family names and
 * rewritten with the mapped ids. Only each CLI's documented options count.
 */

import type { Harness } from '../../types';
import {
  isModelId,
  NATIVE_ALIAS_HARNESSES,
  resolveModel,
  type ModelMap,
  type ModelRequest,
} from './model-aliases';

interface ModelOptionSyntax {
  readonly flags: readonly string[];
  /** Flags whose value can be a `model=<id>` setting. */
  readonly configFlags: readonly string[];
}

const MODEL_OPTION_SYNTAX: Readonly<Record<Harness, ModelOptionSyntax>> = {
  claude: { flags: ['--model'], configFlags: [] },
  codex: { flags: ['--model', '-m'], configFlags: ['--config', '-c'] },
  cursor: { flags: ['--model'], configFlags: [] },
  gemini: { flags: ['--model', '-m'], configFlags: [] },
  copilot: { flags: ['--model'], configFlags: [] },
  opencode: { flags: ['--model', '-m'], configFlags: [] },
};

/** The id can be a TOML string or a bare value. */
const MODEL_SETTING_PATTERN = /^model\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))$/;

interface ModelOption {
  start: number;
  /** 1 for `--flag=value`, else 2. */
  span: number;
  model: string;
  render: (model: string) => string[];
}

const parseSetting = (
  value: string
): { model: string; render: (model: string) => string } | undefined => {
  const match = MODEL_SETTING_PATTERN.exec(value);
  if (!match) return undefined;
  const quote = match[1] !== undefined ? '"' : match[2] !== undefined ? "'" : '';
  return {
    model: match[1] ?? match[2] ?? match[3]!,
    render: model => `model=${quote}${model}${quote}`,
  };
};

/** A long flag may carry its value after `=`; otherwise the value is the next element. */
const optionAt = (
  syntax: ModelOptionSyntax,
  cliArgs: readonly string[],
  index: number
): ModelOption | undefined => {
  const element = cliArgs[index]!;
  const equals = element.startsWith('--') ? element.indexOf('=') : -1;
  const [flag, value, span] =
    equals === -1
      ? [element, cliArgs[index + 1], 2]
      : [element.slice(0, equals), element.slice(equals + 1), 1];
  if (value === undefined) return undefined;
  const elements = (rendered: string): string[] =>
    span === 2 ? [flag, rendered] : [`${flag}=${rendered}`];
  if (syntax.flags.includes(flag)) {
    return { start: index, span, model: value, render: model => elements(model) };
  }
  const setting = syntax.configFlags.includes(flag) ? parseSetting(value) : undefined;
  return setting
    ? { start: index, span, model: setting.model, render: model => elements(setting.render(model)) }
    : undefined;
};

const findModelOptions = (harness: Harness, cliArgs: readonly string[]): ModelOption[] => {
  const syntax = MODEL_OPTION_SYNTAX[harness];
  const options: ModelOption[] = [];
  for (let index = 0; index < cliArgs.length; index += 1) {
    const option = optionAt(syntax, cliArgs, index);
    if (!option) continue;
    if (isModelId(option.model)) options.push(option);
    index += option.span - 1;
  }
  return options;
};

const rewrite = (
  cliArgs: readonly string[],
  options: readonly ModelOption[],
  replace: (option: ModelOption) => string[]
): string[] => {
  const result: string[] = [];
  let index = 0;
  for (const option of options) {
    result.push(...cliArgs.slice(index, option.start), ...replace(option));
    index = option.start + option.span;
  }
  result.push(...cliArgs.slice(index));
  return result;
};

/** Empty for a harness that resolves aliases natively. */
export const cliArgsModelRequests = (
  harness: Harness,
  cliArgs: readonly string[]
): ModelRequest[] =>
  NATIVE_ALIAS_HARNESSES.has(harness)
    ? []
    : findModelOptions(harness, cliArgs).map(option => ({ model: option.model }));

/** For the probe's retry with the CLI's default model when the configured name is rejected. */
export const withoutModelOptions = (harness: Harness, cliArgs: readonly string[]): string[] =>
  NATIVE_ALIAS_HARNESSES.has(harness)
    ? [...cliArgs]
    : rewrite(cliArgs, findModelOptions(harness, cliArgs), () => []);

export type CliArgsResolution =
  | { kind: 'resolved'; cliArgs: string[]; verified: boolean }
  | { kind: 'unresolved'; detail: string };

/**
 * `verified` is false when any id came from model knowledge rather than a list.
 * One name that a list cannot map makes the whole result unresolved.
 */
export const resolveCliArgs = (
  harness: Harness,
  cliArgs: readonly string[],
  map: ModelMap | undefined
): CliArgsResolution => {
  if (NATIVE_ALIAS_HARNESSES.has(harness)) {
    return { kind: 'resolved', cliArgs: [...cliArgs], verified: true };
  }
  const options = findModelOptions(harness, cliArgs);
  const models: string[] = [];
  let verified = true;
  for (const option of options) {
    const resolution = resolveModel(harness, map, { model: option.model });
    if (resolution.kind === 'unresolved') {
      return {
        kind: 'unresolved',
        detail: `harnesses.${harness}.cli_args: ${resolution.detail}`,
      };
    }
    if (resolution.kind === 'resolved' && !resolution.verified) verified = false;
    models.push(resolution.model);
  }
  let next = 0;
  return {
    kind: 'resolved',
    cliArgs: rewrite(cliArgs, options, option => option.render(models[next++]!)),
    verified,
  };
};
