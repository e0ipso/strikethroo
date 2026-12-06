import { SUPPORTED_HARNESSES, type Harness } from '../../types';
import {
  checkHarnessAvailability,
  type HarnessAvailabilityDependencies,
  type HarnessAvailabilityOutcome,
} from './harness-availability';
import { loadHarnessConfiguration } from './harness-configuration';
import { resolveCliArgs } from './cli-args-models';

export interface DiscoverHarnessesRequest {
  strikethrooRoot: string;
  workspace: string;
  currentHarness: Harness;
}

export interface HarnessDiscoveryResult {
  outcomes: HarnessAvailabilityOutcome[];
  /** Ready alternatives in `SUPPORTED_HARNESSES` order, then the current harness if ready. */
  reviewerCandidates: Harness[];
  /** Each candidate's `cli_args` with model names replaced by the ids the probe mapped. */
  reviewerInvocations?: Partial<Record<Harness, { cliArgs: readonly string[] }>>;
  configurationErrors?: readonly string[];
}

const unavailable = (
  harness: Harness,
  now: number,
  reason: string
): HarnessAvailabilityOutcome => ({
  harness,
  available: false,
  observedAt: now,
  expiresAt: now,
  reason,
  source: 'probe',
});

/**
 * Review readiness of every harness. Another harness is preferred only for
 * diversity; independence comes from the clean session. Every harness, the
 * current one included, is probed with `purpose: 'review'`, so the native
 * bypass never authorizes a review. Never throws.
 */
export const discoverHarnesses = async (
  request: DiscoverHarnessesRequest,
  overrides: Partial<HarnessAvailabilityDependencies> = {}
): Promise<HarnessDiscoveryResult> => {
  const configuration = loadHarnessConfiguration(request.strikethrooRoot);
  if (configuration.kind === 'invalid') {
    const now = (overrides.now ?? Date.now)();
    return {
      outcomes: SUPPORTED_HARNESSES.map(harness =>
        unavailable(harness, now, 'Harness configuration is invalid.')
      ),
      reviewerCandidates: [],
      configurationErrors: configuration.errors,
    };
  }

  const resolvedCliArgs = new Map<Harness, readonly string[]>();
  const outcomes = await Promise.all(
    SUPPORTED_HARNESSES.map(async harness => {
      try {
        const outcome = await checkHarnessAvailability(
          {
            strikethrooRoot: request.strikethrooRoot,
            workspace: request.workspace,
            harness,
            currentHarness: request.currentHarness,
            invocation: configuration.config[harness],
            purpose: 'review',
          },
          overrides
        );
        if (!outcome.available) return outcome;
        // A reviewer runs with the model its cli_args select, so an unmapped name disqualifies it.
        const cliArgs = resolveCliArgs(
          harness,
          configuration.config[harness].cliArgs,
          outcome.models
        );
        if (cliArgs.kind === 'unresolved') {
          return { ...outcome, available: false, reason: cliArgs.detail };
        }
        resolvedCliArgs.set(harness, cliArgs.cliArgs);
        return outcome;
      } catch (error) {
        const reason =
          error instanceof Error ? error.message : 'Harness availability check failed.';
        return unavailable(harness, Date.now(), reason);
      }
    })
  );

  const isReady = (harness: Harness): boolean =>
    outcomes.find(candidate => candidate.harness === harness)?.available === true;
  const alternatives = SUPPORTED_HARNESSES.filter(
    harness => harness !== request.currentHarness && isReady(harness)
  );
  const reviewerCandidates = isReady(request.currentHarness)
    ? [...alternatives, request.currentHarness]
    : alternatives;

  const reviewerInvocations = Object.fromEntries(
    reviewerCandidates.map(harness => [
      harness,
      { cliArgs: resolvedCliArgs.get(harness) ?? configuration.config[harness].cliArgs },
    ])
  );

  return { outcomes, reviewerCandidates, reviewerInvocations };
};
