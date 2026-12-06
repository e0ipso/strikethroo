import { isPlainRecord, unknownKeys } from './primitives';
import { readContainedFile } from './safe-fs';
import { WORKSPACE_CONFIG_RELPATH, parseWorkspaceConfiguration } from './workspace-configuration';

export type CodeReviewConfiguration =
  | { kind: 'config'; enabled: boolean }
  | { kind: 'invalid'; detail: string };

/** Only an explicit boolean true authorizes review. */
export const loadCodeReviewConfiguration = (strikethrooRoot: string): CodeReviewConfiguration => {
  const read = readContainedFile(strikethrooRoot, WORKSPACE_CONFIG_RELPATH);
  if ('error' in read) {
    if (read.error === 'not-found') return { kind: 'config', enabled: false };
    return { kind: 'invalid', detail: `config.yaml could not be read: ${read.message}` };
  }

  const parsed = parseWorkspaceConfiguration(read.content);
  if (parsed.kind === 'invalid') return parsed;
  const { document } = parsed;
  if (!isPlainRecord(document)) {
    return { kind: 'invalid', detail: 'config.yaml must be a YAML mapping.' };
  }
  if (!Object.prototype.hasOwnProperty.call(document, 'code_review')) {
    return { kind: 'config', enabled: false };
  }

  const section = document.code_review;
  if (!isPlainRecord(section)) {
    return { kind: 'invalid', detail: 'config.yaml code_review must be a YAML mapping.' };
  }
  const unsupported = unknownKeys(section, ['enabled'])[0];
  if (unsupported !== undefined) {
    return { kind: 'invalid', detail: `config.yaml code_review.${unsupported} is not supported.` };
  }
  if (!Object.prototype.hasOwnProperty.call(section, 'enabled')) {
    return { kind: 'config', enabled: false };
  }
  if (typeof section.enabled !== 'boolean') {
    return { kind: 'invalid', detail: 'config.yaml code_review.enabled must be a boolean.' };
  }
  return { kind: 'config', enabled: section.enabled };
};
