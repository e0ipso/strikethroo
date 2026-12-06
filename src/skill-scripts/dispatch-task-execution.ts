#!/usr/bin/env node
import * as fs from 'fs';
import { createHash } from 'crypto';
import * as path from 'path';
import { SUPPORTED_HARNESSES, type Harness } from '../types';
import { selectDispatchTarget } from './shared/dispatch-target-selector';
import { resolveExecutablePath } from './shared/executable-resolution';
import {
  dispatchExternalTask,
  EXTERNAL_HARNESS_ADAPTERS,
  type RoutedDispatchRequest,
} from './shared/external-dispatch';
import { checkHarnessAvailability } from './shared/harness-availability';
import { loadHarnessConfiguration } from './shared/harness-configuration';
import { isExecutionProfileName, loadRoutingConfig } from './shared/execution-routing';
import { readYamlFrontmatter } from './shared/task-frontmatter';
import {
  collectModelRequests,
  hasDirectModelLister,
  listHarnessModels,
  matchModelFromList,
  resolveModel,
  targetModelRequest,
  type ModelRequest,
} from './shared/model-aliases';
import { resolveCliArgs } from './shared/cli-args-models';
import { emitJsonLine as emit, errorMessage, isObjectRecord } from './shared/primitives';

/** A resolved invocation plus the exact task revision it may execute. Content stays on stdin. */
type ExecutionRequest = Omit<RoutedDispatchRequest, 'taskMarkdown' | 'cliArgs'> & {
  cliArgs: readonly string[];
  taskDigest: string;
};

type ResolvedRoute =
  | { kind: 'native-default' }
  | {
      kind: 'native-override';
      model: string;
      /** The configured name, present only when alias resolution changed it. */
      requestedModel?: string;
      reasoningEffort?: string;
    }
  | { kind: 'fallback'; reason: string; detail: string }
  | { kind: 'infrastructure-failure'; detail: string }
  | {
      kind: 'external-override';
      harness: Harness;
      model: string;
      requestedModel?: string;
      /** The probe mapped the name from model knowledge, not from a listed id. */
      modelUnverified?: true;
      reasoningEffort?: string;
      handoff: string;
    };

const taskDigest = (markdown: string): string =>
  createHash('sha256').update(markdown).digest('hex');
const encodeHandoff = (request: ExecutionRequest): string =>
  Buffer.from(JSON.stringify(request), 'utf8').toString('base64url');

const decodeHandoff = (encoded: string): ExecutionRequest => {
  let value: unknown;
  try {
    value = JSON.parse(Buffer.from(encoded, 'base64url').toString('utf8'));
  } catch {
    throw new Error('Resolved execution request is not valid encoded JSON.');
  }
  const strings = ['harness', 'model', 'workspace', 'planId', 'taskId', 'taskFile', 'taskDigest'];
  const allowed = [...strings, 'cliArgs', 'reasoningEffort'];
  const isSafeString = (field: unknown): boolean =>
    typeof field === 'string' && field.trim() !== '' && !field.includes('\0');
  if (
    !isObjectRecord(value) ||
    Object.keys(value).some(key => !allowed.includes(key)) ||
    !strings.every(key => isSafeString(value[key]))
  )
    throw new Error('Resolved execution request has an invalid shape.');
  const request = value as ExecutionRequest;
  if (
    !SUPPORTED_HARNESSES.includes(request.harness) ||
    !path.isAbsolute(request.workspace) ||
    !path.isAbsolute(request.taskFile) ||
    !/^[a-f0-9]{64}$/.test(request.taskDigest) ||
    !Array.isArray(request.cliArgs) ||
    request.cliArgs.some(arg => typeof arg !== 'string' || arg === '' || arg.includes('\0')) ||
    ('reasoningEffort' in request && !isSafeString(request.reasoningEffort))
  )
    throw new Error('Resolved execution request has an invalid shape.');
  return request;
};

type ProfileRead = { kind: 'profile'; profile?: string } | { kind: 'rejected'; reason: string };

/** Task markdown is untrusted: unreadable metadata is rejected, never degraded to a native run. */
const readProfile = (taskMarkdown: string): ProfileRead => {
  const frontmatter = readYamlFrontmatter(taskMarkdown);
  if (frontmatter.kind === 'none') return { kind: 'profile' };
  if (frontmatter.kind === 'invalid') return { kind: 'rejected', reason: frontmatter.reason };
  if (!Object.prototype.hasOwnProperty.call(frontmatter.data, 'execution_profile')) {
    return { kind: 'profile' };
  }
  const profile = frontmatter.data.execution_profile;
  if (!isExecutionProfileName(profile)) {
    return { kind: 'rejected', reason: 'execution_profile must be a non-empty string.' };
  }
  return { kind: 'profile', profile };
};

export interface ResolveDispatchRequest {
  taskMarkdown: string;
  currentHarness: Harness;
  workspace: string;
  strikethrooRoot: string;
  taskId: string;
  planId: string;
  taskFile: string;
}

const resolveNativeModel = async (
  harness: Harness,
  modelRequest: ModelRequest,
  workspace: string
): Promise<string> => {
  if (!hasDirectModelLister(harness)) return modelRequest.model;
  const executable = resolveExecutablePath(EXTERNAL_HARNESS_ADAPTERS[harness].executable);
  if (!executable) return modelRequest.model;
  const listed = await listHarnessModels(harness, executable, { cwd: workspace });
  return listed
    ? (matchModelFromList(listed, modelRequest) ?? modelRequest.model)
    : modelRequest.model;
};

/** Resolve only: selection and probes happen here, but task execution never does. */
export const resolveDispatchRoute = async (
  request: ResolveDispatchRequest
): Promise<ResolvedRoute> => {
  const read = readProfile(request.taskMarkdown);
  if (read.kind === 'rejected') {
    return { kind: 'infrastructure-failure', detail: `Task metadata rejected: ${read.reason}` };
  }
  const profile = read.profile;
  if (profile === undefined) return { kind: 'native-default' };

  const configResult = loadRoutingConfig(request.strikethrooRoot, SUPPORTED_HARNESSES);
  if (configResult.kind !== 'config') {
    return {
      kind: 'fallback',
      reason: 'invalid-execution',
      detail:
        configResult.kind === 'invalid'
          ? `Execution routing configuration is invalid: ${configResult.errors.join(' ')}`
          : `Execution profile "${profile}" cannot be resolved because routing is disabled.`,
    };
  }

  const avoided = new Set<string>();
  const unavailable: string[] = [];
  let harnessConfiguration: ReturnType<typeof loadHarnessConfiguration> | undefined;
  const candidateCount =
    configResult.config.profiles.find(candidate => candidate.name === profile)?.targets.length ?? 0;
  for (let attempt = 0; attempt < Math.max(1, candidateCount); attempt += 1) {
    const selection = selectDispatchTarget(configResult.config, profile, avoided, {
      currentHarness: request.currentHarness,
      projectRoot: request.workspace,
      taskId: Number(request.taskId),
    });
    if (selection.kind === 'native-default') {
      return { kind: 'fallback', reason: selection.reason, detail: selection.detail };
    }
    const { target } = selection;
    const harness = target.harness as Harness | undefined;
    const modelRequest = targetModelRequest(target);
    const { reasoningEffort } = modelRequest;
    const effort = reasoningEffort === undefined ? {} : { reasoningEffort };
    const requested = (model: string) =>
      model === target.model ? {} : { requestedModel: target.model };
    if (harness === undefined || harness === request.currentHarness) {
      const model = await resolveNativeModel(
        request.currentHarness,
        modelRequest,
        request.workspace
      );
      return { kind: 'native-override', model, ...requested(model), ...effort };
    }
    harnessConfiguration ??= loadHarnessConfiguration(request.strikethrooRoot);
    if (harnessConfiguration.kind === 'invalid') {
      return {
        kind: 'fallback',
        reason: 'invalid-execution',
        detail: `Harness invocation configuration is invalid: ${harnessConfiguration.errors.join(
          ' '
        )}`,
      };
    }
    const invocation = harnessConfiguration.config[harness];
    const availability = await checkHarnessAvailability({
      strikethrooRoot: request.strikethrooRoot,
      workspace: request.workspace,
      harness,
      currentHarness: request.currentHarness,
      invocation,
      modelRequests: collectModelRequests(configResult.config, harness),
    });
    const resolution = availability.available
      ? resolveModel(harness, availability.models, modelRequest)
      : undefined;
    if (resolution?.kind === 'unresolved') {
      unavailable.push(`${harness} (${resolution.detail})`);
      avoided.add(selection.id);
      continue;
    }
    if (resolution) {
      // The target's own --model follows cli_args and selects the model, so a
      // cli_args name that cannot be mapped is passed through unchanged.
      const cliArgs = resolveCliArgs(harness, invocation.cliArgs, availability.models);
      const execution: ExecutionRequest = {
        harness,
        cliArgs: cliArgs.kind === 'resolved' ? cliArgs.cliArgs : invocation.cliArgs,
        model: resolution.model,
        ...effort,
        workspace: request.workspace,
        planId: request.planId,
        taskId: request.taskId,
        taskFile: request.taskFile,
        taskDigest: taskDigest(request.taskMarkdown),
      };
      return {
        kind: 'external-override',
        harness,
        model: execution.model,
        ...requested(execution.model),
        ...(resolution.kind === 'resolved' && !resolution.verified
          ? { modelUnverified: true as const }
          : {}),
        ...effort,
        handoff: encodeHandoff(execution),
      };
    }
    unavailable.push(
      `${harness} (${availability.source === 'probe' ? 'fresh' : availability.source})`
    );
    avoided.add(selection.id);
  }
  return {
    kind: 'fallback',
    reason: 'invalid-execution',
    detail:
      `All configured targets for execution profile "${profile}" are unavailable or exhausted.` +
      (unavailable.length === 0 ? '' : ` Observations: ${unavailable.join('; ')}`),
  };
};

const main = async (): Promise<void> => {
  const [mode, ...args] = process.argv.slice(2);
  if (mode === 'execute' && args.length === 1) {
    const request = decodeHandoff(args[0]!);
    const taskMarkdown = fs.readFileSync(request.taskFile, 'utf8');
    if (taskDigest(taskMarkdown) !== request.taskDigest) {
      throw new Error(
        `Task ${request.taskId} changed after route resolution. This request cannot be executed.`
      );
    }
    const { taskDigest: _digest, ...invocation } = request;
    const result = await dispatchExternalTask({ ...invocation, taskMarkdown });
    emit(
      result,
      result.kind === 'infrastructure-failure' ? 2 : result.kind === 'launched-failure' ? 1 : 0
    );
  }
  if (mode !== 'resolve' || args.length !== 5) {
    emit(
      {
        kind: 'infrastructure-failure',
        detail:
          'Usage: dispatch-task-execution.cjs resolve <task-file> <current-harness> <workspace> ' +
          '<plan-id> <task-id> | execute <handoff>',
      },
      2
    );
  }
  const [taskFile, currentHarness, workspace, planId, taskId] = args as [
    string,
    Harness,
    string,
    string,
    string,
  ];
  if (
    !args.every(Boolean) ||
    !planId.trim() ||
    !taskId.trim() ||
    !SUPPORTED_HARNESSES.includes(currentHarness)
  ) {
    emit({ kind: 'infrastructure-failure', detail: 'Task dispatch arguments are invalid.' }, 2);
  }
  const taskPath = path.resolve(taskFile);
  const projectRoot = path.resolve(workspace);
  const route = await resolveDispatchRoute({
    taskMarkdown: fs.readFileSync(taskPath, 'utf8'),
    taskFile: taskPath,
    currentHarness,
    workspace: projectRoot,
    strikethrooRoot: path.join(projectRoot, '.ai', 'strikethroo'),
    planId,
    taskId,
  });
  emit(route, route.kind === 'infrastructure-failure' ? 2 : 0);
};

main().catch(error => {
  emit(
    {
      kind: 'infrastructure-failure',
      detail: `Task dispatch infrastructure failed: ${errorMessage(error)}`,
    },
    2
  );
});
