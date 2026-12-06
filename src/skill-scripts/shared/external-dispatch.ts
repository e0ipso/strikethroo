import * as path from 'path';
import { spawn } from 'child_process';
import type { Harness } from '../../types';
import { executableResolves } from './executable-resolution';
import { assertCoversHarnesses, errorMessage } from './primitives';
import {
  buildReviewEnvironment,
  REVIEW_SESSION_POLICIES,
  validateReviewCliArgs,
  type ProcessEnvironment,
} from './review-session-policy';

/**
 * CLI contracts were verified against their official CLI documentation:
 * Claude: https://docs.anthropic.com/en/docs/claude-code/cli-reference
 * Codex: https://developers.openai.com/codex/cli/reference/
 * Cursor: https://docs.cursor.com/en/cli/reference/commands
 * Gemini: https://google-gemini.github.io/gemini-cli/docs/cli/commands/
 * Copilot: https://docs.github.com/en/copilot/reference/copilot-cli-reference
 * OpenCode: https://opencode.ai/docs/cli/
 *
 * Content travels on stdin, so it is neither argv-visible nor bounded by ARG_MAX.
 */
export interface ExternalDispatchRequest {
  harness: Harness;
  cliArgs?: readonly string[];
  /** Absent uses the CLI default: discovery knows a harness is reachable, not its model ids. */
  model?: string;
  reasoningEffort?: string;
  workspace: string;
  planId: string;
  taskId: string;
  taskFile: string;
  taskMarkdown: string;
}

export type RoutedDispatchRequest = ExternalDispatchRequest & { model: string };

export interface ReviewDispatchRequest {
  harness: Harness;
  cliArgs?: readonly string[];
  workspace: string;
  prompt: string;
}

export interface DispatchCommandRequest {
  readonly cliArgs: readonly string[];
  /** Review only: argv placed after the adapter's mode argv and before `cliArgs`. */
  readonly freshSessionArgv?: readonly string[];
  model?: string;
  reasoningEffort?: string;
  workspace: string;
  prompt: string;
}

export interface StructuredCommand {
  executable: string;
  argv: string[];
  cwd: string;
  stdin: string;
  /** Set by review commands to drop session variables; absent inherits the parent's. */
  env?: ProcessEnvironment;
}

/** `launched-success` means only that the process exited zero; task status decides completion. */
export type ExternalDispatchResult =
  | { kind: 'launched-success'; exitCode: 0; stdout?: string }
  | { kind: 'launched-failure'; exitCode: number; stdout?: string }
  | { kind: 'infrastructure-failure'; detail: string }
  | {
      kind: 'fallback';
      reason:
        | 'executable-unavailable'
        | 'authentication-failed'
        | 'unsupported-reasoning-effort'
        | 'clean-session-unavailable';
      detail: string;
    };

export interface ExternalDispatchDependencies {
  executableExists: (executable: string) => boolean;
  authenticate: (
    command: StructuredCommand,
    adapter: ExternalHarnessAdapter
  ) => Promise<{ ok: boolean; detail?: string }>;
  launch: (
    command: StructuredCommand,
    options?: { captureStdout?: boolean }
  ) => Promise<{ exitCode: number; stdout?: string }>;
}

export interface ExternalHarnessAdapter {
  executable: string;
  buildCommand: (request: DispatchCommandRequest) => StructuredCommand;
  authenticationArgv: () => string[];
}

const taskPrompt = (request: ExternalDispatchRequest): string =>
  `Strikethroo external task dispatch — Plan ${request.planId}, Task ${request.taskId}.\n` +
  `Workspace: ${request.workspace}\nTask file: ${request.taskFile}\n` +
  `You are a delegated execution worker. Do not run check-for-updates.cjs or emit update notices.\n` +
  `Before implementation, read and execute ${path.join(
    request.workspace,
    '.ai/strikethroo/config/hooks/PRE_TASK_EXECUTION.md'
  )}. Halt if that hook fails.\n\n` +
  `Read and implement this task. Preserve dependency validation, status transitions, ` +
  `evidence reporting, and error-hook handling. Report failures clearly.\n\n${request.taskMarkdown}`;

/** Argv: mode, fresh-session argv, configured `cliArgs`, then the adapter's options. */
const adapter = (
  executable: string,
  authenticationArgv: readonly string[],
  modeArgv: readonly string[],
  optionArgv: (request: DispatchCommandRequest) => string[]
): ExternalHarnessAdapter => ({
  executable,
  authenticationArgv: () => [...authenticationArgv],
  buildCommand: request => ({
    executable,
    argv: [
      ...modeArgv,
      ...(request.freshSessionArgv ?? []),
      ...request.cliArgs,
      ...optionArgv(request),
    ],
    cwd: request.workspace,
    stdin: request.prompt,
  }),
});

const modelArgv = (model: string | undefined): string[] =>
  model === undefined ? [] : ['--model', model];

export const EXTERNAL_HARNESS_ADAPTERS: Readonly<Record<Harness, ExternalHarnessAdapter>> = {
  claude: adapter('claude', ['auth', 'status'], ['-p'], request => [
    ...modelArgv(request.model),
    ...(request.reasoningEffort === undefined ? [] : ['--effort', request.reasoningEffort]),
  ]),
  codex: adapter('codex', ['login', 'status'], ['exec'], request => [
    ...modelArgv(request.model),
    ...(request.reasoningEffort === undefined
      ? []
      : ['--config', `model_reasoning_effort=${request.reasoningEffort}`]),
    '-',
  ]),
  cursor: adapter('cursor-agent', ['status'], ['--print'], request => modelArgv(request.model)),
  // Gemini and Copilot require an empty prompt argument.
  gemini: adapter('gemini', ['auth', 'status'], ['--prompt', ''], request =>
    modelArgv(request.model)
  ),
  copilot: adapter('copilot', ['auth', 'status'], ['-p', ''], request => modelArgv(request.model)),
  opencode: adapter('opencode', ['auth', 'list'], ['run'], request => [
    ...modelArgv(request.model),
    ...(request.reasoningEffort === undefined ? [] : ['--variant', request.reasoningEffort]),
    '-',
  ]),
};

assertCoversHarnesses(EXTERNAL_HARNESS_ADAPTERS, 'External harness adapter');

export const buildExternalCommand = (request: ExternalDispatchRequest): StructuredCommand =>
  EXTERNAL_HARNESS_ADAPTERS[request.harness].buildCommand({
    cliArgs: request.cliArgs ?? [],
    model: request.model,
    reasoningEffort: request.reasoningEffort,
    workspace: request.workspace,
    prompt: taskPrompt(request),
  });

/**
 * The caller's prompt verbatim, no model or effort, and never `taskPrompt` (its
 * `PRE_TASK_EXECUTION.md` instruction must not reach a review). Throws on a
 * session-reusing argument, so a caller that skips validation cannot launch.
 */
export const buildReviewCommand = (request: ReviewDispatchRequest): StructuredCommand => {
  const cleanSession = validateReviewCliArgs(request.harness, request.cliArgs ?? []);
  if (!cleanSession.ok) throw new Error(cleanSession.detail);
  return {
    ...EXTERNAL_HARNESS_ADAPTERS[request.harness].buildCommand({
      cliArgs: request.cliArgs ?? [],
      freshSessionArgv: REVIEW_SESSION_POLICIES[request.harness].freshSessionArgv,
      workspace: request.workspace,
      prompt: request.prompt,
    }),
    env: buildReviewEnvironment(),
  };
};

/** The tail is kept because the findings document is printed last. */
export const CAPTURED_STDOUT_LIMIT = 262_144;

/** Compiled authentication deadline. Task and review execution remain unbounded. */
export const AUTHENTICATION_TIMEOUT_MS = 30_000;

/** `capture` tees child stdout to stderr and keeps its tail. */
type OutputMode = 'ignore' | 'inherit' | 'capture';

type ProcessOutcome = { exitCode: number; stdout?: string; timedOut?: true };

/** Settle once on close, error, or the optional deadline. Absent `stdin` leaves it closed. */
const runProcess = (
  command: Omit<StructuredCommand, 'stdin'> & { stdin?: string },
  outputMode: OutputMode,
  timeoutMs?: number
): Promise<ProcessOutcome> =>
  new Promise((resolve, reject) => {
    const { executable, argv, cwd, stdin, env } = command;
    const child = spawn(executable, argv, {
      cwd,
      shell: false,
      ...(env ? { env } : {}),
      stdio: [
        stdin === undefined ? 'ignore' : 'pipe',
        outputMode === 'capture' ? 'pipe' : outputMode,
        outputMode === 'ignore' ? 'ignore' : 'inherit',
      ],
    });
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const finish = (complete: () => void): void => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      complete();
    };
    const fail = (error: Error): void => finish(() => reject(error));
    if (timeoutMs !== undefined) {
      timer = setTimeout(() => {
        child.kill('SIGKILL');
        finish(() => resolve({ exitCode: 1, timedOut: true }));
      }, timeoutMs);
    }
    let captured = '';
    if (outputMode === 'capture') {
      child.stdout!.setEncoding('utf8');
      child.stdout!.once('error', fail);
      child.stdout!.on('data', (chunk: string) => {
        process.stderr.write(chunk);
        captured = (captured + chunk).slice(-CAPTURED_STDOUT_LIMIT);
      });
    }
    child.once('error', fail);
    // `close`, unlike `exit`, waits for stdio, so the capture is complete.
    child.once('close', code => {
      finish(() =>
        resolve({
          exitCode: code ?? 1,
          ...(outputMode === 'capture' ? { stdout: captured } : {}),
        })
      );
    });
    if (stdin !== undefined) {
      child.stdin!.once('error', fail);
      try {
        child.stdin!.end(stdin);
      } catch (error) {
        fail(error instanceof Error ? error : new Error(String(error)));
      }
    }
  });

/** Bounded status check: literal argv, never `cli_args`, in the command's environment. */
export const authenticateHarness = async (
  commandSpec: StructuredCommand,
  adapter: ExternalHarnessAdapter,
  timeoutMs: number = AUTHENTICATION_TIMEOUT_MS
): Promise<{ ok: boolean; detail?: string }> => {
  const executable = commandSpec.executable;
  try {
    const result = await runProcess(
      {
        executable,
        argv: adapter.authenticationArgv(),
        cwd: commandSpec.cwd,
        env: commandSpec.env,
      },
      'ignore',
      timeoutMs
    );
    if (result.timedOut === true) {
      return {
        ok: false,
        detail: `${executable} authentication check timed out after ${timeoutMs} ms and was terminated.`,
      };
    }
    return result.exitCode === 0
      ? { ok: true }
      : {
          ok: false,
          detail: `${executable} authentication check failed: exited ${result.exitCode}.`,
        };
  } catch (error) {
    const code = (error as { code?: string }).code;
    return {
      ok: false,
      detail: `${executable} authentication check could not launch${
        code === undefined ? '' : ` (${code})`
      }: ${errorMessage(error)}`,
    };
  }
};

const dependencies: ExternalDispatchDependencies = {
  executableExists: executableResolves,
  authenticate: authenticateHarness,
  launch: (commandSpec, options) =>
    runProcess(commandSpec, options?.captureStdout === true ? 'capture' : 'inherit'),
};

/** Only pre-launch failures fall back. The built command is the one authenticated and launched. */
const dispatch = async (
  harness: Harness,
  reasoningEffort: string | undefined,
  buildCommand: () => StructuredCommand,
  overrides: Partial<ExternalDispatchDependencies>,
  label: string,
  captureStdout = false
): Promise<ExternalDispatchResult> => {
  const active = { ...dependencies, ...overrides };
  const adapter = EXTERNAL_HARNESS_ADAPTERS[harness];
  if (
    reasoningEffort !== undefined &&
    (harness === 'cursor' || harness === 'gemini' || harness === 'copilot')
  ) {
    return {
      kind: 'fallback',
      reason: 'unsupported-reasoning-effort',
      detail: `${harness} does not support a generic reasoning_effort override.`,
    };
  }
  const executable = adapter.executable;
  if (!active.executableExists(executable)) {
    return {
      kind: 'fallback',
      reason: 'executable-unavailable',
      detail: `${executable} is unavailable.`,
    };
  }
  const commandSpec = buildCommand();
  const authentication = await active.authenticate(commandSpec, adapter);
  if (!authentication.ok) {
    return {
      kind: 'fallback',
      reason: 'authentication-failed',
      detail: authentication.detail ?? `${adapter.executable} authentication check failed.`,
    };
  }
  try {
    const launched = await active.launch(commandSpec, { captureStdout });
    const stdout = launched.stdout === undefined ? {} : { stdout: launched.stdout };
    return launched.exitCode === 0
      ? { kind: 'launched-success', exitCode: 0, ...stdout }
      : { kind: 'launched-failure', exitCode: launched.exitCode, ...stdout };
  } catch (error) {
    return {
      kind: 'infrastructure-failure',
      detail: `External ${label} process failed: ${errorMessage(error)}`,
    };
  }
};

export const dispatchExternalTask = async (
  request: ExternalDispatchRequest,
  overrides: Partial<ExternalDispatchDependencies> = {}
): Promise<ExternalDispatchResult> =>
  dispatch(
    request.harness,
    request.reasoningEffort,
    () => buildExternalCommand(request),
    overrides,
    'task'
  );

/** Checks the clean-session policy before anything runs, so a direct call cannot bypass it. */
export const dispatchReview = async (
  request: ReviewDispatchRequest,
  overrides: Partial<ExternalDispatchDependencies> = {}
): Promise<ExternalDispatchResult> => {
  const cleanSession = validateReviewCliArgs(request.harness, request.cliArgs ?? []);
  if (!cleanSession.ok) {
    return { kind: 'fallback', reason: 'clean-session-unavailable', detail: cleanSession.detail };
  }
  return dispatch(
    request.harness,
    undefined,
    () => buildReviewCommand(request),
    overrides,
    'review',
    true
  );
};
