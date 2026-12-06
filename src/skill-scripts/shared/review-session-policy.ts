import { SUPPORTED_HARNESSES, type Harness } from '../../types';
import { assertCoversHarnesses } from './primitives';

/**
 * The compiled clean-session contract for review commands (not task dispatch).
 * A new process alone is not a new conversation: a configured argument can
 * resume one, and an inherited variable can carry the implementer's session.
 * Per harness CLI this lists the fresh-session argv, the `cli_args` forms that
 * reuse a session (refused, never removed silently), and the session variables
 * the reviewer environment drops.
 *
 * Sources, checked 2026-11-14 (docs, then the installed CLI where available):
 * - claude: https://code.claude.com/docs/en/cli-reference and /env-vars; Claude
 *   Code 2.1.325 also sets CLAUDE_CODE_SESSION_ATTENDED and reads
 *   CLAUDE_CODE_ENTRYPOINT. CLAUDE_CODE_SSE_PORT is an IDE port, not session state.
 * - codex: https://learn.chatgpt.com/docs/developer-commands?surface=cli and
 *   /non-interactive-mode; codex-cli 0.169.0. CODEX_THREAD_ID: openai/codex#10096.
 * - cursor: https://cursor.com/docs/cli/reference/parameters; cursor-agent
 *   2026.10.22-27dcf5f adds `persist`, runs subcommands after `--print`, and
 *   marks the listed variables per-conversation.
 * - gemini: https://geminicli.com/docs/cli/cli-reference and /session-management;
 *   variables from google-gemini/gemini-cli shellExecutionService.ts and config.ts.
 * - copilot: https://docs.github.com/en/copilot/reference/copilot-cli-reference/cli-command-reference;
 *   it documents no session variable.
 * - opencode: https://opencode.ai/docs/cli/commands and https://opencode.ai/v1/docs/cli/;
 *   OPENCODE_SESSION_ID from anomalyco/opencode packages/core/src/tool/plugin/shell.ts.
 *
 * Change this table only against current documentation, and bump
 * REVIEW_SESSION_POLICY_VERSION (part of the readiness cache identity) with any
 * change to a policy entry, the matching rules, or the environment handling.
 */
export const REVIEW_SESSION_POLICY_VERSION = 1;

export interface ReviewSessionPolicy {
  /** Placed after the adapter's mode argv and before `cli_args`. */
  readonly freshSessionArgv: readonly string[];
  /**
   * `--resume` matches itself or `--resume=<value>`, never `--resume-x`. `-r`
   * matches any single-dash element with that letter before an `=` (`-rID`,
   * `-prID`): fail-closed, because these CLIs can read such a token as `-r`.
   */
  readonly rejectedFlags: readonly string[];
  readonly rejectedSubcommands: readonly string[];
  readonly sessionEnvironment: readonly string[];
}

export const REVIEW_SESSION_POLICIES: Readonly<Record<Harness, ReviewSessionPolicy>> =
  Object.freeze({
    // `claude -p` starts a new session. `-c -p` and `-r <id>` continue one.
    claude: {
      freshSessionArgv: [],
      rejectedFlags: [
        '--continue',
        '-c',
        '--resume',
        '-r',
        '--session-id',
        '--fork-session',
        '--from-pr',
        '--teleport',
        // With a session ID or URL, `--cloud` queues into an existing session.
        // `--remote` is its deprecated alias, including that form.
        '--cloud',
        '--remote',
      ],
      rejectedSubcommands: [],
      sessionEnvironment: [
        'CLAUDECODE',
        'CLAUDE_CODE_CHILD_SESSION',
        'CLAUDE_CODE_SESSION_ID',
        'CLAUDE_CODE_BRIDGE_SESSION_ID',
        'CLAUDE_CODE_REMOTE_SESSION_ID',
        'CLAUDE_CODE_MESSAGING_SOCKET',
        'CLAUDE_CODE_MESSAGING_TOKEN',
        'CLAUDE_CODE_SESSION_ATTENDED',
        'CLAUDE_CODE_ENTRYPOINT',
        'CLAUDE_PID',
      ],
    },
    // `codex exec` starts a new session. `exec resume` and `exec fork` reuse one.
    codex: {
      freshSessionArgv: [],
      rejectedFlags: [],
      rejectedSubcommands: ['resume', 'fork'],
      sessionEnvironment: ['CODEX_THREAD_ID'],
    },
    // `cursor-agent --print` starts a new chat. `--continue` is `--resume=-1`.
    cursor: {
      freshSessionArgv: [],
      rejectedFlags: ['--resume', '--continue'],
      rejectedSubcommands: ['resume', 'ls', 'persist'],
      sessionEnvironment: [
        'CURSOR_CONVERSATION_ID',
        'CURSOR_REQUEST_ID',
        'CURSOR_AGENT_STORE_FILES_DIR',
        'CURSOR_AGENT_STORE_SHARED_PATHS',
        'CURSOR_AGENT_CHAT_ID',
      ],
    },
    // `gemini --prompt` starts a new session. The list and delete flags act on
    // stored sessions and exit, so no review runs.
    gemini: {
      freshSessionArgv: [],
      rejectedFlags: ['--resume', '-r', '--list-sessions', '--delete-session'],
      rejectedSubcommands: [],
      sessionEnvironment: ['GEMINI_CLI_IN_SHELL', 'GEMINI_CLI_NESTED_SESSION'],
    },
    // `copilot -p` starts a new session. `--session-id` resumes a matching one.
    copilot: {
      freshSessionArgv: [],
      rejectedFlags: ['--resume', '-r', '--continue', '--session-id', '--connect'],
      rejectedSubcommands: [],
      sessionEnvironment: [],
    },
    // `opencode run` starts a new session. `--attach` (v1) connects the run to
    // a running server that can hold the implementer's session.
    opencode: {
      freshSessionArgv: [],
      rejectedFlags: ['--continue', '-c', '--session', '-s', '--fork', '--attach'],
      rejectedSubcommands: [],
      sessionEnvironment: ['OPENCODE_SESSION_ID'],
    },
  });

assertCoversHarnesses(REVIEW_SESSION_POLICIES, 'Review session policy');

/** Every policy's variables: an implementer on one harness can launch a reviewer on another. */
const REVIEW_SESSION_ENVIRONMENT: ReadonlySet<string> = new Set(
  SUPPORTED_HARNESSES.flatMap(harness => REVIEW_SESSION_POLICIES[harness].sessionEnvironment)
);

export type ReviewCliArgsValidation = { ok: true } | { ok: false; detail: string };

export type ProcessEnvironment = typeof process.env;

/** Letters of a single-dash short-option group, before any `=`; empty otherwise. */
const shortOptionGroup = (element: string): string =>
  element.startsWith('-') && !element.startsWith('--') ? element.slice(1).split('=')[0]! : '';

const matchesFlag = (element: string, flag: string): boolean =>
  element === flag ||
  (flag.startsWith('--')
    ? element.startsWith(`${flag}=`)
    : shortOptionGroup(element).includes(flag.slice(1)));

const reusesSession = (policy: ReviewSessionPolicy, element: string): boolean =>
  policy.rejectedSubcommands.includes(element) ||
  policy.rejectedFlags.some(flag => matchesFlag(element, flag));

/** Refuse, never remove, configured arguments that would reuse a session. */
export const validateReviewCliArgs = (
  harness: Harness,
  cliArgs: readonly string[]
): ReviewCliArgsValidation => {
  if (!Object.prototype.hasOwnProperty.call(REVIEW_SESSION_POLICIES, harness)) {
    return {
      ok: false,
      detail: `No clean review session policy is registered for ${harness}.`,
    };
  }
  const policy = REVIEW_SESSION_POLICIES[harness];
  const index = cliArgs.findIndex(element => reusesSession(policy, element));
  if (index === -1) return { ok: true };
  return {
    ok: false,
    detail:
      `${harness} cannot start a clean review session. ` +
      `config.yaml harnesses.${harness}.cli_args[${index}] is "${cliArgs[index]}". ` +
      `This argument can make ${harness} use an existing session instead of a new one. ` +
      'Strikethroo does not remove configured arguments silently. ' +
      'Remove it to get a clean review session.',
  };
};

/** The parent environment minus session variables; credentials and CLI config stay. */
export const buildReviewEnvironment = (
  parent: ProcessEnvironment = process.env
): ProcessEnvironment => {
  const environment: ProcessEnvironment = {};
  for (const [name, value] of Object.entries(parent)) {
    if (!REVIEW_SESSION_ENVIRONMENT.has(name)) environment[name] = value;
  }
  return environment;
};
