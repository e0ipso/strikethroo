import * as fs from 'fs';
import * as path from 'path';

declare const EXPECTED_WORKSPACE_SCHEMA_VERSION: number;

// esbuild `define` substitutes this in bundles; under Vitest it is undefined.
const EXPECTED_SCHEMA: number =
  typeof EXPECTED_WORKSPACE_SCHEMA_VERSION !== 'undefined' ? EXPECTED_WORKSPACE_SCHEMA_VERSION : 4;

/**
 * Structural checks only; the schema verdict belongs to `checkWorkspaceSchema`.
 * `lstat`, so a symlinked workspace root is refused.
 */
export const isStrikethrooRootDir = (strikethrooPath: string, requireVersion = true): boolean => {
  try {
    if (!fs.lstatSync(strikethrooPath).isDirectory()) return false;
    const metadataPath = path.join(strikethrooPath, '.init-metadata.json');
    const metadata: unknown = JSON.parse(fs.readFileSync(metadataPath, 'utf8'));
    return (
      typeof metadata === 'object' &&
      metadata !== null &&
      (!requireVersion || 'version' in metadata)
    );
  } catch {
    return false;
  }
};

const getStrikethrooAt = (directory: string): string | null => {
  const strikethrooPath = path.join(directory, '.ai', 'strikethroo');
  return isStrikethrooRootDir(strikethrooPath) ? strikethrooPath : null;
};

/** The one workspace-schema gate, reached by every plan-resolution route. Exits on skew. */
export const checkWorkspaceSchema = (strikethrooRoot: string): void => {
  let metadata: { workspaceSchemaVersion?: unknown };
  try {
    metadata = JSON.parse(
      fs.readFileSync(path.join(strikethrooRoot, '.init-metadata.json'), 'utf8')
    );
  } catch {
    return;
  }
  const actual =
    typeof metadata.workspaceSchemaVersion === 'number' ? metadata.workspaceSchemaVersion : 1;
  if (actual === EXPECTED_SCHEMA) return;
  if (actual < EXPECTED_SCHEMA) {
    process.stderr.write(
      `Workspace schema v${actual} is older than this skill requires (v${EXPECTED_SCHEMA}). ` +
        'Re-run `npx strikethroo init` with the latest CLI to update.\n'
    );
  } else {
    process.stderr.write(
      `This skill (built for workspace schema v${EXPECTED_SCHEMA}) is older than the workspace (v${actual}). ` +
        'Re-run `npx skills add e0ipso/strikethroo` to update skills.\n'
    );
  }
  process.exit(1);
};

/** Discovery only, for gates that must decide whether schema-dependent work is enabled. */
export const discoverStrikethrooRoot = (startPath: string = process.cwd()): string | null => {
  let directory = path.resolve(startPath);
  for (;;) {
    const root = getStrikethrooAt(directory);
    if (root) return root;
    const parent = path.dirname(directory);
    if (parent === directory) return null;
    directory = parent;
  }
};

export const findStrikethrooRoot = (startPath: string = process.cwd()): string | null => {
  const root = discoverStrikethrooRoot(startPath);
  if (root) checkWorkspaceSchema(root);
  return root;
};
