import * as fs from 'fs';
import * as path from 'path';
import { execGit, isCommitSha, isGitRepository, readBaseCommit } from './shared/git-utils';
import { resolvePlan } from './shared/plan-resolve';
import { emitJsonLine } from './shared/primitives';

type CaptureResult =
  | { kind: 'captured'; baseCommit: string; file: string }
  | { kind: 'already-captured'; baseCommit: string; file: string }
  | { kind: 'skipped'; reason: 'not-a-git-repository' | 'no-commits' }
  | { kind: 'error'; detail: string };

function emit(result: CaptureResult, exitCode: number): never {
  emitJsonLine(result, exitCode);
}

const main = (startPath: string = process.cwd()): void => {
  if (!isGitRepository()) {
    emit({ kind: 'skipped', reason: 'not-a-git-repository' }, 0);
  }

  const head = execGit(['rev-parse', 'HEAD']);
  if (!isCommitSha(head)) {
    emit({ kind: 'skipped', reason: 'no-commits' }, 0);
  }

  const inputId = process.argv[2] ?? '';
  const resolved = resolvePlan(inputId, startPath);
  if (!resolved) {
    emit({ kind: 'error', detail: `Plan "${inputId}" not found or invalid` }, 2);
  }

  const { planDir } = resolved;
  const reviewDir = path.join(planDir, 'review');
  const filePath = path.join(reviewDir, 'base-commit.json');

  const existing = readBaseCommit(filePath);
  if (existing) {
    emit({ kind: 'already-captured', baseCommit: existing, file: filePath }, 0);
  }

  fs.mkdirSync(reviewDir, { recursive: true });
  const record = {
    version: 1,
    baseCommit: head,
    capturedAt: new Date().toISOString(),
  };
  fs.writeFileSync(filePath, `${JSON.stringify(record)}\n`, 'utf8');

  emit({ kind: 'captured', baseCommit: head, file: filePath }, 0);
};

if (require.main === module) {
  main();
}
