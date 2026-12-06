/**
 * Checks `.init-metadata.json` and reports deleted tracked files. Hash drift is
 * not a finding: it is how user customization is detected.
 */

import * as fs from 'fs';
import * as path from 'path';
import { CURRENT_WORKSPACE_SCHEMA_VERSION } from '../metadata';
import { Finding } from './types';

const METADATA_FILENAME = '.init-metadata.json';

/** Deleting one turns its feature off, so absence is not a finding. */
const OPTIONAL_BY_ABSENCE = new Set([
  'config/hooks/CODE_REVIEW.md',
  'config/schemas/self-review-v2.xsd',
  'config/templates/UPDATE_NOTICE_TEMPLATE.md',
]);

/** `null` when unreadable or not a JSON object. Every field is untrusted. */
const readMetadata = (root: string): Record<string, unknown> | null => {
  try {
    const parsed: unknown = JSON.parse(
      fs.readFileSync(path.join(root, METADATA_FILENAME), 'utf-8')
    );
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
};

export function metadataGate(root: string): Finding[] {
  const findings: Finding[] = [];
  const metadata = readMetadata(root);

  if (metadata === null) {
    findings.push({
      check: 'metadata/unreadable',
      path: METADATA_FILENAME,
      message: `${METADATA_FILENAME} is missing, unreadable, or not a JSON object. Run \`npx strikethroo init\` to initialize the workspace.`,
    });
    return findings;
  }

  const recordedVersion = metadata.workspaceSchemaVersion;
  if (recordedVersion !== CURRENT_WORKSPACE_SCHEMA_VERSION) {
    const shown = recordedVersion === undefined ? 'absent' : JSON.stringify(recordedVersion);
    findings.push({
      check: 'metadata/schema-version-skew',
      path: METADATA_FILENAME,
      message: `workspaceSchemaVersion is ${shown}, but this build expects ${CURRENT_WORKSPACE_SCHEMA_VERSION}. Re-run \`npx strikethroo init\` to bring the workspace to current shape.`,
    });
  }

  const files = metadata.files;
  if (typeof files !== 'object' || files === null || Array.isArray(files)) {
    findings.push({
      check: 'metadata/files-map-absent',
      path: METADATA_FILENAME,
      message: `${METADATA_FILENAME} has no \`files\` map, so tracked-file deletions cannot be detected. Re-run \`npx strikethroo init\` to record it.`,
    });
    return findings;
  }

  for (const relativePath of Object.keys(files)) {
    // `files` keys come from `path.relative`, so they carry the host separator.
    if (OPTIONAL_BY_ABSENCE.has(relativePath.split(path.sep).join('/'))) continue;
    if (!fs.existsSync(path.join(root, relativePath))) {
      findings.push({
        check: 'metadata/file-deleted',
        path: relativePath,
        message: `${relativePath} is recorded in .init-metadata.json but no longer exists on disk. Restore it or re-run \`npx strikethroo init\`.`,
      });
    }
  }

  return findings;
}
