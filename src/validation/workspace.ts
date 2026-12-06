/** Resolved root in, findings out; the CLI owns discovery (see `src/serve/root.ts`) and exit. */

import { metadataGate } from './metadata-gate';
import { strictPass } from './strict-pass';
import { graphChecks } from './graph-checks';
import { Finding, ValidationResult } from './types';

/** Directory order varies by filesystem (CI runs on Windows), so sort for stable output. */
const compareFindings = (a: Finding, b: Finding): number =>
  a.check.localeCompare(b.check) ||
  (a.path ?? '').localeCompare(b.path ?? '') ||
  a.message.localeCompare(b.message);

export function validateWorkspace(root: string): ValidationResult {
  const findings: Finding[] = [...metadataGate(root), ...strictPass(root), ...graphChecks(root)];
  return { findings: findings.sort(compareFindings) };
}
