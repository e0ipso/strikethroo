import * as path from 'path';
import {
  checkWorkspaceSchema,
  discoverStrikethrooRoot,
  findStrikethrooRoot,
  isStrikethrooRootDir,
} from './root';
import { getAllPlans, discoverPlanId } from './plan-scan';
import { readTextOrNull } from './primitives';

export interface ResolvedPlan {
  planFile: string;
  planDir: string;
  strikethrooRoot: string;
  planId: number;
}

export type PlanInput =
  | { readonly kind: 'path'; readonly planFile: string }
  | { readonly kind: 'id'; readonly planId: number }
  | { readonly kind: 'invalid' };

/** An absolute path, else an integer plan id. `isAbsolute` is injectable for cross-platform tests. */
export const _classifyPlanInput = (
  input: string | number | null | undefined,
  isAbsolute: (candidate: string) => boolean = path.isAbsolute
): PlanInput => {
  if (input === null || input === undefined || input === '') return { kind: 'invalid' };
  const candidate = String(input);
  if (isAbsolute(candidate)) return { kind: 'path', planFile: candidate };
  const planId = parseInt(candidate, 10);
  return Number.isNaN(planId) ? { kind: 'invalid' } : { kind: 'id', planId };
};

/** Locator for the standard `<project>/.ai/strikethroo/{plans,archive}/<plan>/` layout. */
const checkStandardRootShortcut = (filePath: string): string | null => {
  const planDir = path.dirname(filePath);
  const parentDir = path.dirname(planDir);
  const possibleRoot = path.dirname(parentDir);

  const parentBase = path.basename(parentDir);
  if (parentBase !== 'plans' && parentBase !== 'archive') return null;
  if (path.basename(possibleRoot) !== 'strikethroo') return null;
  const dotAiDir = path.dirname(possibleRoot);
  if (path.basename(dotAiDir) !== '.ai') return null;

  return isStrikethrooRootDir(possibleRoot, false) ? possibleRoot : null;
};

const discoverRootForPlanFile = (planFile: string): string | null =>
  checkStandardRootShortcut(planFile) ?? discoverStrikethrooRoot(path.dirname(planFile));

/** The layout shortcut passes the same schema gate as `findStrikethrooRoot`. */
const locateRootForPlanFile = (planFile: string): string | null => {
  const root = discoverRootForPlanFile(planFile);
  if (root) checkWorkspaceSchema(root);
  return root;
};

const resolveByPath = (absolutePath: string): ResolvedPlan | null => {
  const content = readTextOrNull(absolutePath);
  if (content === null) return null;
  const planId = discoverPlanId(content, absolutePath);
  if (planId === null) return null;

  const tmRoot = locateRootForPlanFile(absolutePath);
  if (!tmRoot) return null;

  return {
    planFile: absolutePath,
    planDir: path.dirname(absolutePath),
    strikethrooRoot: tmRoot,
    planId,
  };
};

/**
 * Plan ids address the nearest discovered workspace and nothing beyond it; an
 * explicit absolute path is the deliberate route to another workspace.
 */
const resolveById = (planId: number, startPath: string): ResolvedPlan | null => {
  const tmRoot = findStrikethrooRoot(startPath);
  if (!tmRoot) return null;

  const match = getAllPlans(tmRoot).find(p => p.id === planId);
  if (!match) return null;

  return {
    planFile: match.file,
    planDir: match.dir,
    strikethrooRoot: tmRoot,
    planId,
  };
};

/** The workspace `resolvePlan` would address, without the schema gate or reading the plan. */
export const discoverPlanWorkspace = (
  input: string | number,
  startPath: string = process.cwd()
): string | null => {
  const classified = _classifyPlanInput(input);
  return classified.kind === 'path'
    ? discoverRootForPlanFile(classified.planFile)
    : discoverStrikethrooRoot(startPath);
};

export const resolvePlan = (
  input: string | number,
  startPath: string = process.cwd()
): ResolvedPlan | null => {
  const classified = _classifyPlanInput(input);
  switch (classified.kind) {
    case 'path':
      return resolveByPath(classified.planFile);
    case 'id':
      return resolveById(classified.planId, startPath);
    case 'invalid':
      return null;
  }
};
