/**
 * Overwrites one existing allowlisted config file: `config/{hooks,templates}/<id>.md`
 * or `config/config.yaml` (kind `workspace`, id `config`). Never creates,
 * deletes, or renames. A linked or non-regular target reads as `not-found`.
 */

import * as path from 'path';
import { writeFileAtomic } from '../skill-scripts/shared/safe-fs';

export type ConfigWriteResult =
  | { ok: true }
  | {
      ok: false;
      reason: 'invalid-kind' | 'invalid-id' | 'not-found' | 'fs-error';
      message: string;
    };

const KINDS = new Set(['hooks', 'templates']);

const INVALID_ID: ConfigWriteResult = {
  ok: false,
  reason: 'invalid-id',
  message: 'Invalid config file id.',
};

export const writeConfigFile = async (
  root: string,
  kind: string,
  id: string,
  content: string
): Promise<ConfigWriteResult> => {
  let relTarget: string;
  if (kind === 'workspace') {
    if (id !== 'config') return INVALID_ID;
    relTarget = path.join('config', 'config.yaml');
  } else {
    if (!KINDS.has(kind)) {
      return { ok: false, reason: 'invalid-kind', message: `Unknown config kind: ${kind}.` };
    }
    const dir = path.resolve(root, 'config', kind);
    const target = path.resolve(dir, `${id}.md`);
    // Lexical containment; `writeFileAtomic` rejects links and special files.
    const unsafe =
      id === '' ||
      id.includes('/') ||
      id.includes('\\') ||
      id.includes('..') ||
      !target.startsWith(dir + path.sep) ||
      path.dirname(target) !== dir;
    if (unsafe) return INVALID_ID;
    relTarget = path.join('config', kind, `${id}.md`);
  }

  const written = await writeFileAtomic(root, relTarget, content, { mustExist: true });
  if (!('error' in written)) return { ok: true };
  // Anything refused (missing, linked, special, escaped) reads as absent.
  if (written.error === 'fs-error' || written.error === 'too-large') {
    return { ok: false, reason: 'fs-error', message: 'Failed to write config file.' };
  }
  return { ok: false, reason: 'not-found', message: 'Config file not found.' };
};
