#!/usr/bin/env node
import * as fs from 'fs';
import * as path from 'path';
import { SUPPORTED_HARNESSES, type Harness } from '../types';
import { readBaseCommit } from './shared/git-utils';
import { readCumulativeDiff } from './shared/review-scope';
import {
  makeDeliveryToken,
  extractReviewDocument,
  buildReviewerPrompt,
} from './shared/review-delivery';
import { checkWorkspaceSchema } from './shared/root';
import { loadCodeReviewConfiguration } from './shared/code-review-configuration';
import { discoverPlanWorkspace, resolvePlan } from './shared/plan-resolve';
import { discoverHarnesses } from './shared/harness-discovery';
import { executableResolves } from './shared/executable-resolution';
import { dispatchReview } from './shared/external-dispatch';
import { emitJsonLine, errorMessage, readTextOrNull } from './shared/primitives';
import {
  countFindingsWithXmllint,
  readFindingsWithXmllint,
  hasForbiddenDeclarations,
  SEVERITIES,
  validateAgainstSchema,
  type FindingCounts,
} from './shared/review-findings';

export { readCumulativeDiff as _readCumulativeDiff } from './shared/review-scope';

/**
 * The code review gate: scope the plan's cumulative diff, dispatch a reviewer in
 * a clean session, certify its findings, emit one JSON line. It reports; it never
 * fixes. Rationale: `.ai/kenkeep/nodes/code-review/`.
 */

const HOOK_RELATIVE_PATH = path.join('config', 'hooks', 'CODE_REVIEW.md');
const XSD_RELATIVE_PATH = path.join('config', 'schemas', 'self-review-v2.xsd');
const REVIEW_DIR_NAME = 'review';
const BASE_COMMIT_FILE_NAME = 'base-commit.json';
const REVIEW_FILE_NAME = 'review.xml';
const FINDINGS_FILE_NAME = 'findings.json';
/** Written only when a review does not certify. */
const TRANSCRIPT_FILE_NAME = 'reviewer-output.txt';

const writeReviewFile = (file: string, contents: string): void => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, contents, 'utf8');
};

/** Best-effort: a lost transcript is a lost diagnostic, never a changed outcome. */
const writeTranscript = (reviewDir: string, transcript: string | undefined): void => {
  if (transcript === undefined || transcript === '') return;
  try {
    writeReviewFile(path.join(reviewDir, TRANSCRIPT_FILE_NAME), transcript);
  } catch {
    // Diagnostic only.
  }
};

/** Every condition that disables the gate cleanly. Exit 0, empty stderr. */
export type ReviewSkipReason =
  | 'review-disabled'
  | 'hook-absent'
  | 'hook-empty'
  | 'xsd-absent'
  | 'validator-absent'
  | 'base-commit-absent'
  | 'no-reviewer-candidate'
  | 'empty-diff';

export interface FindingsEvaluationContext {
  reviewFile: string;
  xsdFile: string;
  planDir: string;
  /** The only channel the findings document arrives on. */
  reviewerStdout: string;
  deliveryToken: string;
}

/** `not-evaluated` is the seam for an injected gate. */
export type FindingsGateOutcome =
  | { kind: 'not-evaluated'; detail: string }
  | { kind: 'findings-absent'; detail: string }
  | { kind: 'validator-unavailable'; detail: string }
  | { kind: 'schema-invalid'; detail: string }
  | {
      kind: 'evaluated';
      /** Advisory tally by severity label. Nothing branches on it. */
      counts: FindingCounts;
      findingsFile: string;
    };

export type FindingsGate = (context: FindingsEvaluationContext) => Promise<FindingsGateOutcome>;

/**
 * Refuse DTD syntax, validate against the XSD, read the counts, and record
 * `findings.json` on every outcome, failures included.
 */
export const createFindingsGate =
  (): FindingsGate =>
  async (context: FindingsEvaluationContext): Promise<FindingsGateOutcome> => {
    const findingsFile = path.join(path.dirname(context.reviewFile), FINDINGS_FILE_NAME);
    // These writes are the gate's product, so a failure throws (exit 2).
    const write = (file: string, contents: string, what: string): void => {
      try {
        writeReviewFile(file, contents);
      } catch (error) {
        throw new Error(`${what} could not be written to ${file}: ${errorMessage(error)}`);
      }
    };
    const record = (payload: Record<string, unknown>): void =>
      write(findingsFile, `${JSON.stringify(payload, null, 2)}\n`, 'The review findings');
    const base = { reviewFile: context.reviewFile, xsdFile: context.xsdFile };

    const fail = (
      kind: Exclude<FindingsGateOutcome, { kind: 'evaluated' }>['kind'],
      detail: string
    ): FindingsGateOutcome => {
      record({ ...base, status: kind, detail, findings: [] });
      return { kind, detail };
    };

    // The reviewer prints; this process writes.
    const delivered = extractReviewDocument(context.reviewerStdout, context.deliveryToken);
    if (delivered === null) {
      const detail =
        "The reviewer printed no complete findings document between this dispatch's " +
        'delimiters. A review with no findings document cannot be read as a review with ' +
        'no findings.';
      return fail('findings-absent', detail);
    }
    write(
      context.reviewFile,
      delivered.endsWith('\n') ? delivered : `${delivered}\n`,
      'The delivered findings document'
    );

    if (hasForbiddenDeclarations(delivered)) {
      const detail =
        `${context.reviewFile} carries a DOCTYPE or entity declaration (<!DOCTYPE, <!ENTITY, ` +
        "<!ELEMENT, <!ATTLIST or <!NOTATION). The review gate accepts only the schema's own " +
        'syntax, so the document was refused before validation and none of its findings was ' +
        'recorded.';
      return fail('schema-invalid', detail);
    }

    const validation = await validateAgainstSchema(context.xsdFile, context.reviewFile);
    if (validation.kind === 'validator-unavailable') {
      return fail('validator-unavailable', validation.detail);
    }
    if (validation.kind === 'invalid') {
      const detail =
        `${context.reviewFile} does not validate against ${context.xsdFile}, so its findings ` +
        `could not be certified and none of them was recorded. xmllint reported: ${validation.detail}`;
      return fail('schema-invalid', detail);
    }

    const counts = await countFindingsWithXmllint(context.reviewFile);
    if (counts === null) {
      return fail(
        'validator-unavailable',
        `${context.reviewFile} validated, but xmllint could not read its finding counts, so the review could not be certified.`
      );
    }
    const findings = await readFindingsWithXmllint(context.reviewFile, counts.total);
    if (findings === null) {
      return fail(
        'validator-unavailable',
        `${context.reviewFile} validated, but xmllint could not project its findings, so the review could not be certified.`
      );
    }
    record({ ...base, status: 'evaluated', counts, findings });
    return { kind: 'evaluated', counts, findingsFile };
  };

export type ReviewAction = 'continue' | 'halt';

/** Delivery diagnostics stay in `findings.json`, never here. */
export type ReviewOutcome =
  | { kind: 'skipped'; reason: ReviewSkipReason; detail: string }
  | ({
      kind: 'reviewed';
      harness: Harness;
      baseCommit: string;
      reviewFile: string;
      detail: string;
    } & (
      | { verdict: { kind: 'review-recorded' }; counts: FindingCounts }
      | { verdict: { kind: 'review-failed' } }
    ))
  | {
      kind: 'launched-failure';
      harness: Harness;
      reviewFile: string;
      exitCode: number;
      detail: string;
    }
  | { kind: 'fallback'; harness: Harness; reason: string; detail: string }
  | { kind: 'infrastructure-failure'; detail: string };

type WithAction<T> = T extends unknown ? T & { action: ReviewAction; codeReview: string } : never;

export type ReviewResult = WithAction<ReviewOutcome>;

/**
 * Action and exit code from one switch, so they cannot disagree: 2
 * infrastructure, 1 reviewer failure or uncertified review, 0 otherwise.
 */
export interface ReviewClassification {
  action: ReviewAction;
  exitCode: 0 | 1 | 2;
}

const CONTINUE: ReviewClassification = { action: 'continue', exitCode: 0 };
const HALT_REVIEW: ReviewClassification = { action: 'halt', exitCode: 1 };
const HALT_INFRASTRUCTURE: ReviewClassification = { action: 'halt', exitCode: 2 };

export const _classify = (outcome: ReviewOutcome): ReviewClassification => {
  switch (outcome.kind) {
    case 'infrastructure-failure':
      return HALT_INFRASTRUCTURE;
    case 'launched-failure':
      return HALT_REVIEW;
    case 'reviewed':
      return outcome.verdict.kind === 'review-recorded' ? CONTINUE : HALT_REVIEW;
    case 'skipped':
    case 'fallback':
      return CONTINUE;
  }
};

/** Presentation only; findings never change the gate action or exit code. */
const reviewSummary = (outcome: ReviewOutcome): string => {
  if (outcome.kind === 'skipped' && outcome.reason === 'review-disabled') {
    return `Skipped; ${outcome.detail}`;
  }
  const reviewer =
    'harness' in outcome
      ? `Harness: ${outcome.harness}; model: CLI-selected (exact model unknown).`
      : 'No reviewer performed a certified review.';
  if (
    outcome.kind === 'reviewed' &&
    outcome.verdict.kind === 'review-recorded' &&
    'counts' in outcome
  ) {
    return `${outcome.counts.total === 0 ? 'Pass' : 'Address'}; ${reviewer} Findings: ${outcome.counts.total}.`;
  }
  return `Failed; ${reviewer} ${outcome.detail}`.replace(/\s+/g, ' ').trim();
};

const decide = <T extends ReviewOutcome>(
  outcome: T
): T & { action: ReviewAction; codeReview: string } => ({
  ...outcome,
  action: _classify(outcome).action,
  codeReview: reviewSummary(outcome),
});

export interface ReviewRequest {
  /** Plan id or absolute plan-file path. */
  plan: string;
  currentHarness: Harness;
  startPath?: string;
}

export interface ReviewDependencies {
  discover: typeof discoverHarnesses;
  dispatch: typeof dispatchReview;
  readDiff: (workspace: string, baseCommit: string) => string | null;
  evaluateFindings?: FindingsGate;
  validatorAvailable: () => boolean;
}

const defaultDependencies: ReviewDependencies = {
  discover: discoverHarnesses,
  dispatch: dispatchReview,
  readDiff: readCumulativeDiff,
  validatorAvailable: () => executableResolves('xmllint'),
};

/** The reviewer skill's SKILL.md, inlined; falls back to naming the skill. */
const readReviewerSkill = (): string => {
  const skillFile = path.resolve(__dirname, '..', 'SKILL.md');
  const content = readTextOrNull(skillFile);
  return content === null
    ? 'Load the `st-code-review` skill and follow its Operating Procedure. If that ' +
        'skill is not installed on this harness, follow the mandate below exactly.'
    : content;
};

const skip = (reason: ReviewSkipReason, detail: string): ReviewResult =>
  decide({ kind: 'skipped', reason, detail });
const infrastructureFailure = (detail: string): ReviewResult =>
  decide({ kind: 'infrastructure-failure', detail });

export const runReview = async (
  request: ReviewRequest,
  overrides: Partial<ReviewDependencies> = {}
): Promise<ReviewResult> => {
  const dependencies = { ...defaultDependencies, ...overrides };
  const startPath = request.startPath ?? process.cwd();
  const strikethrooRoot = discoverPlanWorkspace(request.plan, startPath);
  if (!strikethrooRoot) {
    return infrastructureFailure(
      `No Strikethroo workspace was found for plan "${request.plan}" from ${startPath}.`
    );
  }

  const configuration = loadCodeReviewConfiguration(strikethrooRoot);
  if (configuration.kind === 'invalid') {
    return infrastructureFailure(configuration.detail);
  }
  if (!configuration.enabled) {
    return skip(
      'review-disabled',
      'Code review is disabled. Set code_review.enabled to true in config/config.yaml or ' +
        'select Enable code review in Customize to opt in.'
    );
  }

  checkWorkspaceSchema(strikethrooRoot);

  const hookFile = path.join(strikethrooRoot, HOOK_RELATIVE_PATH);
  const hookContent = readTextOrNull(hookFile);
  if (hookContent === null) {
    return skip(
      'hook-absent',
      `No code review mandate at ${hookFile}, so the review gate was skipped. Re-run ` +
        '`npx strikethroo init` to add it.'
    );
  }
  if (hookContent.trim().length === 0) {
    return skip(
      'hook-empty',
      `The code review mandate at ${hookFile} is empty, so the opted-in review gate was skipped.`
    );
  }

  const xsdFile = path.join(strikethrooRoot, XSD_RELATIVE_PATH);
  if (!fs.existsSync(xsdFile)) {
    return skip(
      'xsd-absent',
      `No findings schema at ${xsdFile}, so findings could not be validated and the review ` +
        'gate was skipped. Re-run `npx strikethroo init` to add it.'
    );
  }

  // A soft dependency, checked before dispatch. A skip is not a pass.
  if (!dependencies.validatorAvailable()) {
    return skip(
      'validator-absent',
      'No `xmllint` on PATH, so emitted findings could not be validated against the vendored ' +
        'schema and the review gate was skipped. Install libxml2-utils (Debian/Ubuntu), ' +
        'libxml2 (Homebrew), or your platform equivalent to enable the gate.'
    );
  }

  const workspace = path.dirname(path.dirname(strikethrooRoot));

  const resolved = resolvePlan(request.plan, startPath);
  if (!resolved) {
    return infrastructureFailure(`Plan "${request.plan}" was not found or is invalid.`);
  }
  if (resolved.strikethrooRoot !== strikethrooRoot) {
    return infrastructureFailure(
      `Plan "${request.plan}" resolved outside the workspace whose review preference was checked.`
    );
  }
  const { planDir, planFile, planId } = resolved;

  const baseCommitFile = path.join(planDir, REVIEW_DIR_NAME, BASE_COMMIT_FILE_NAME);
  const baseCommit = readBaseCommit(baseCommitFile);
  if (baseCommit === null) {
    return skip(
      'base-commit-absent',
      `No base commit was recorded at ${baseCommitFile}, so the review had no anchored diff ` +
        'scope and the review gate was skipped.'
    );
  }

  const discovery = await dependencies.discover({
    strikethrooRoot,
    workspace,
    currentHarness: request.currentHarness,
  });
  if (discovery.configurationErrors !== undefined) {
    return infrastructureFailure(
      `Harness invocation configuration is invalid: ${discovery.configurationErrors.join(' ')}`
    );
  }
  const harness = discovery.reviewerCandidates[0];
  if (harness === undefined) {
    return skip(
      'no-reviewer-candidate',
      'No harness passed the clean-session readiness check; review gate skipped. ' +
        SUPPORTED_HARNESSES.map(candidate => {
          const outcome = discovery.outcomes.find(item => item.harness === candidate);
          const label =
            candidate === request.currentHarness ? `${candidate} (current harness)` : candidate;
          return (
            `${label}: ${outcome?.reason ?? 'No availability outcome was reported.'}` +
            (outcome?.source === 'cache' ? ' (cached readiness result)' : '')
          );
        }).join(' ')
    );
  }

  const diff = dependencies.readDiff(workspace, baseCommit);
  if (diff === null) {
    return infrastructureFailure(
      `git diff ${baseCommit} failed in ${workspace}. The base commit was recorded, so this ` +
        'is a real failure rather than an absent-scope skip.'
    );
  }

  if (diff.trim() === '') {
    return skip(
      'empty-diff',
      `The diff from ${baseCommit} to the working tree in ${workspace} is empty, so there was ` +
        'nothing to review. No reviewer was dispatched, and nothing was certified.'
    );
  }

  const reviewDir = path.join(planDir, REVIEW_DIR_NAME);
  const reviewFile = path.join(reviewDir, REVIEW_FILE_NAME);
  try {
    fs.mkdirSync(reviewDir, { recursive: true });
  } catch (error) {
    return infrastructureFailure(
      `Could not create the review directory ${reviewDir}: ${errorMessage(error)}`
    );
  }

  // So no earlier run's document is certified or outlives a certified review.
  // `findings.json` is rewritten on every outcome.
  const staleArtifacts = [reviewFile, path.join(reviewDir, TRANSCRIPT_FILE_NAME)];
  for (const stale of staleArtifacts) {
    try {
      fs.rmSync(stale, { force: true });
    } catch (error) {
      return infrastructureFailure(
        `Could not remove the stale review artifact ${stale}: ${errorMessage(error)}`
      );
    }
  }

  const deliveryToken = makeDeliveryToken();

  const prompt = buildReviewerPrompt({
    planId,
    planFile,
    strikethrooRoot,
    workspace,
    hookFile,
    hookContent,
    xsdFile,
    baseCommit,
    diff,
    skillInstructions: readReviewerSkill(),
    deliveryToken,
  });

  const invocation = discovery.reviewerInvocations?.[harness];
  const dispatched = await dependencies.dispatch({
    harness,
    workspace,
    prompt,
    ...(invocation === undefined ? {} : { cliArgs: invocation.cliArgs }),
  });
  if (dispatched.kind === 'infrastructure-failure') {
    return infrastructureFailure(dispatched.detail);
  }
  if (dispatched.kind === 'fallback') {
    return decide({
      kind: 'fallback',
      harness,
      reason: dispatched.reason,
      detail: dispatched.detail,
    });
  }
  if (dispatched.kind === 'launched-failure') {
    writeTranscript(reviewDir, dispatched.stdout);
    return decide({
      kind: 'launched-failure',
      harness,
      reviewFile,
      exitCode: dispatched.exitCode,
      detail: `The ${harness} reviewer exited ${dispatched.exitCode}.`,
    });
  }

  const evaluate = dependencies.evaluateFindings ?? createFindingsGate();
  const findingsGate = await evaluate({
    reviewFile,
    xsdFile,
    planDir,
    reviewerStdout: dispatched.stdout ?? '',
    deliveryToken,
  });

  if (findingsGate.kind !== 'evaluated') {
    writeTranscript(reviewDir, dispatched.stdout);
  }

  return decide({
    kind: 'reviewed',
    harness,
    baseCommit,
    reviewFile,
    ...reviewedFieldsFor(findingsGate),
  });
};

/** Where certification becomes the verdict: only `evaluated` is `review-recorded`. */
const reviewedFieldsFor = (
  outcome: FindingsGateOutcome
):
  | { verdict: { kind: 'review-recorded' }; counts: FindingCounts; detail: string }
  | { verdict: { kind: 'review-failed' }; detail: string } => {
  if (outcome.kind !== 'evaluated') {
    return { verdict: { kind: 'review-failed' }, detail: outcome.detail };
  }

  const { counts, findingsFile } = outcome;
  const byLabel = SEVERITIES.filter(label => counts[label] > 0)
    .map(label => `${counts[label]} ${label}`)
    .concat(counts.unlabelled > 0 ? [`${counts.unlabelled} unlabelled`] : [])
    .join(', ');
  return {
    verdict: { kind: 'review-recorded' },
    counts,
    detail:
      counts.total === 0
        ? `The reviewer raised no findings. See ${findingsFile}.`
        : `The reviewer raised ${counts.total} finding(s) (${byLabel}). They are recorded, not ` +
          `applied: read them and decide which to act on. See ${findingsFile}.`,
  };
};

/** The gate's entire stdout. */
export const _resultLine = (result: ReviewResult): string => `${JSON.stringify(result)}\n`;

function emit(result: ReviewResult): never {
  emitJsonLine(result, _classify(result).exitCode);
}

const main = async (): Promise<void> => {
  const [planArg, harnessArg] = process.argv.slice(2);
  if (!planArg || !harnessArg || !SUPPORTED_HARNESSES.includes(harnessArg as Harness)) {
    emit(
      infrastructureFailure(
        'Usage: code-review.cjs <plan-id-or-path> <current-harness>. ' +
          `<current-harness> is one of: ${SUPPORTED_HARNESSES.join(', ')}.`
      )
    );
  }
  emit(await runReview({ plan: planArg, currentHarness: harnessArg as Harness }));
};

if (require.main === module) {
  main().catch(error => {
    emit(infrastructureFailure(`Code review gate infrastructure failed: ${errorMessage(error)}`));
  });
}
