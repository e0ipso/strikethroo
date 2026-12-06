/**
 * Profile package contract and import preparation. Everything here runs before
 * any workspace write. Validation only reads the package; cloning and staging
 * write only to temp directories, removed on every exit path.
 */

import { execFile } from 'child_process';
import * as fs from 'fs-extra';
import * as os from 'os';
import * as path from 'path';
import { URL } from 'url';
import { promisify } from 'util';
import * as yaml from 'js-yaml';
import { ProfileError } from './types';
import { getConfigFiles } from './conflict-detector';
import { errorMessage, isObjectRecord } from './skill-scripts/shared/primitives';

const execFileAsync = promisify(execFile);

/** Profiles live in repositories the CLI cannot migrate, so any other version is refused. */
export const PROFILE_MANIFEST_SCHEMA_VERSION = 1;

/** Informational only: printed at import, never probed, executed, or installed. */
export interface ProfileRequirement {
  kind: 'skill' | 'tool';
  name: string;
  install?: string;
}

export interface ProfileManifest {
  schema_version: number;
  name: string;
  description: string;
  purpose?: string;
  tags?: string[];
  /** Hard prerequisites. */
  requires?: ProfileRequirement[];
  /** Soft pairings. */
  recommends?: ProfileRequirement[];
  author?: string;
}

export const KEBAB_CASE_PATTERN = /^[a-z0-9]+(-[a-z0-9]+)*$/;

/** Directories allowed directly under `config/`, each holding only flat `*.md` files. */
const ALLOWED_CONFIG_SUBDIRS: readonly string[] = ['hooks', 'templates', 'shared'];

const ALLOWED_CONFIG_ROOT_FILES: readonly string[] = ['config.yaml', 'STRIKETHROO.md'];

/**
 * Top-level entries other than `profile.yaml` and `config/` are ignored, so a
 * repository may carry `README.md` or `.git`.
 *
 * @throws ProfileError naming the offending field or file
 */
export async function validateProfilePackage(profileDir: string): Promise<ProfileManifest> {
  const manifest = await readManifest(profileDir);
  await validateConfigSurface(profileDir);
  return manifest;
}

const GITHUB_SHORTHAND_PATTERN = /^[A-Za-z0-9](?:[A-Za-z0-9-]*[A-Za-z0-9])?\/[A-Za-z0-9._-]+$/;

const PROFILE_TEMP_PREFIX = 'strikethroo-profile-';

/** An absolute package path read in place (`local`), or a clone URL (`git`). */
export interface ResolvedProfileSource {
  kind: 'local' | 'git';
  location: string;
}

export interface PreparedProfileImport {
  /** Temp copy of `templates/strikethroo/` with the profile's `config/` overlaid. */
  stagingDir: string;
  manifest: ProfileManifest;
  /** Sorted `config/` paths the package supplies, relative to the workspace root. */
  configFiles: string[];
  /** Clone URL or absolute package path, credentials removed. */
  source: string;
  /** Removes every temp directory of this import; idempotent. */
  cleanup: () => Promise<void>;
}

/**
 * The order is the contract: an existing directory, then the GitHub
 * `<user>/<repo>` shorthand, then a verbatim git URL. A relative path that
 * looks like `user/repo` therefore resolves as the folder.
 *
 * @throws ProfileError when the value names an existing non-directory path
 */
export async function resolveProfileSource(value: string): Promise<ResolvedProfileSource> {
  const localPath = path.resolve(value);

  if (await fs.pathExists(localPath)) {
    const stat = await fs.stat(localPath);
    if (!stat.isDirectory()) {
      throw new ProfileError(
        `Profile path exists but is not a directory: ${localPath}. ` +
          `A profile source must be a package folder, a <user>/<repo> GitHub shorthand, ` +
          `or a git URL.`
      );
    }
    // A repository without profile.yaml (such as a bare `profile.git`) is cloned, not read in place.
    if (await isGitRepoWithoutManifest(localPath)) return { kind: 'git', location: localPath };
    return { kind: 'local', location: localPath };
  }

  // Defense in depth with the `--` in cloneRemoteProfile.
  if (value.startsWith('-')) {
    throw new ProfileError(
      `Profile source must not start with "-": '${value}' is not an existing directory and ` +
        `would be handed to git as an option. Use a package folder path, a <user>/<repo> ` +
        `GitHub shorthand, or a git URL.`
    );
  }

  if (GITHUB_SHORTHAND_PATTERN.test(value)) {
    return { kind: 'git', location: `https://github.com/${value}.git` };
  }

  if (/^[a-z][a-z\d+.-]*:\/\//i.test(value)) {
    try {
      new URL(value);
    } catch {
      throw new ProfileError('Profile source URL is invalid. Check its scheme, host, and port.');
    }
  }

  return { kind: 'git', location: value };
}

/** The password, and for every scheme but ssh the user name, where `https://<token>@host` puts a token. */
const sourceCredentials = (location: string): { url: URL; secrets: string[] } | null => {
  let url: URL;
  try {
    url = new URL(location);
  } catch {
    return null;
  }
  const secrets = [url.password, url.protocol === 'ssh:' ? '' : url.username].filter(Boolean);
  return secrets.length === 0 ? null : { url, secrets };
};

/** The source safe to print or record. Only git ever sees the raw value. */
export function redactSourceCredentials(location: string): string {
  const credentials = sourceCredentials(location);
  if (!credentials) return location;
  const { url } = credentials;
  url.password = '';
  if (url.protocol !== 'ssh:') url.username = '';
  return url.toString();
}

const scrubSourceCredentials = (text: string, location: string): string => {
  const credentials = sourceCredentials(location);
  if (!credentials) return text;
  let scrubbed = text.split(location).join(redactSourceCredentials(location));
  for (const secret of credentials.secrets) {
    scrubbed = scrubbed.split(secret).join('***');
    // URL components are percent-encoded; git may echo either spelling.
    try {
      scrubbed = scrubbed.split(decodeURIComponent(secret)).join('***');
    } catch {
      // Not a valid escape sequence, so the encoded spelling is the only one.
    }
  }
  return scrubbed;
};

/**
 * Resolve, clone if remote, validate, then stage. On success the caller must
 * call `cleanup` once it has consumed `stagingDir`.
 *
 * @throws ProfileError after removing every temp directory
 */
export async function prepareProfileImport(
  profileValue: string,
  shippedTemplateDir: string
): Promise<PreparedProfileImport> {
  const tempDirs: string[] = [];
  const cleanup = async (): Promise<void> => {
    await Promise.all(tempDirs.map(dir => fs.remove(dir)));
  };

  try {
    const source = await resolveProfileSource(profileValue);
    const profileDir =
      source.kind === 'local'
        ? source.location
        : await cloneRemoteProfile(source.location, tempDirs);

    const manifest = await validateProfilePackage(profileDir);
    const stagingDir = await stageEffectiveTemplates(shippedTemplateDir, profileDir, tempDirs);
    const configFiles = await getConfigFiles(profileDir);

    return {
      stagingDir,
      manifest,
      configFiles,
      source: redactSourceCredentials(source.location),
      cleanup,
    };
  } catch (error) {
    await cleanup();
    throw error;
  }
}

async function cloneRemoteProfile(url: string, tempDirs: string[]): Promise<string> {
  const cloneDir = await makeTempDir(tempDirs);

  try {
    // `--` ends option parsing, so the source is never read as a git option.
    await execFileAsync('git', ['clone', '--depth', '1', '--', url, cloneDir]);
  } catch (error) {
    const shown = redactSourceCredentials(url);
    if (isEnoentError(error)) {
      throw new ProfileError(
        `Cannot clone profile from ${shown}: 'git' was not found on PATH. ` +
          `Install git to import remote profiles, or import the profile from a ` +
          `local folder — local-folder imports need no git.`,
        error
      );
    }
    throw new ProfileError(
      `Failed to clone profile from ${shown}: ${scrubSourceCredentials(errorMessage(error), url)}. ` +
        `Check that the URL is correct and reachable; local-folder imports need no git.`,
      error
    );
  }

  return cloneDir;
}

/** Shipped templates with the profile's `config/` overlaid, so init needs only a source path. */
async function stageEffectiveTemplates(
  shippedTemplateDir: string,
  profileDir: string,
  tempDirs: string[]
): Promise<string> {
  const stagingDir = await makeTempDir(tempDirs);

  try {
    await fs.copy(shippedTemplateDir, stagingDir);
    await fs.copy(path.join(profileDir, 'config'), path.join(stagingDir, 'config'), {
      overwrite: true,
    });
  } catch (error) {
    throw new ProfileError(
      `Failed to stage the effective template tree for the profile: ${errorMessage(error)}`,
      error
    );
  }

  return stagingDir;
}

/** Registers the directory in `tempDirs` before use, so cleanup covers a half-written clone. */
async function makeTempDir(tempDirs: string[]): Promise<string> {
  try {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), PROFILE_TEMP_PREFIX));
    tempDirs.push(dir);
    return dir;
  } catch (error) {
    throw new ProfileError(
      `Failed to create a temporary directory under ${os.tmpdir()}: ${errorMessage(error)}`,
      error
    );
  }
}

async function isGitRepoWithoutManifest(dirPath: string): Promise<boolean> {
  if (await fs.pathExists(path.join(dirPath, 'profile.yaml'))) return false;
  return (
    (await fs.pathExists(path.join(dirPath, 'HEAD'))) ||
    (await fs.pathExists(path.join(dirPath, '.git')))
  );
}

function isEnoentError(error: unknown): boolean {
  return (
    typeof error === 'object' && error !== null && (error as { code?: string }).code === 'ENOENT'
  );
}

/** Throws `missing` when the entry does not exist and `failure: <cause>` on other errors. */
async function lstatPackageEntry(
  entryPath: string,
  missing: string,
  failure: string
): Promise<fs.Stats> {
  try {
    return await fs.lstat(entryPath);
  } catch (error) {
    if (isEnoentError(error)) {
      throw new ProfileError(missing);
    }
    throw new ProfileError(`${failure}: ${errorMessage(error)}`, error);
  }
}

async function readManifest(profileDir: string): Promise<ProfileManifest> {
  const manifestPath = path.join(profileDir, 'profile.yaml');
  const readFailure = `Failed to read profile.yaml in ${profileDir}`;

  const manifestStat = await lstatPackageEntry(
    manifestPath,
    `Profile manifest not found: expected profile.yaml at the package root (${profileDir})`,
    readFailure
  );
  if (manifestStat.isSymbolicLink()) {
    throw new ProfileError(
      `Profile package entry profile.yaml is a symbolic link (${manifestPath}). ` +
        `Replace it with a regular file; a package must carry its own manifest.`
    );
  }
  if (!manifestStat.isFile()) {
    throw new ProfileError(
      `Profile package entry profile.yaml must be a regular file (${manifestPath})`
    );
  }

  let rawContent: string;
  try {
    rawContent = await fs.readFile(manifestPath, 'utf-8');
  } catch (error) {
    throw new ProfileError(`${readFailure}: ${errorMessage(error)}`, error);
  }

  let parsed: unknown;
  try {
    parsed = yaml.load(rawContent);
  } catch (error) {
    throw new ProfileError(
      `Failed to parse profile.yaml in ${profileDir} as YAML: ${errorMessage(error)}`,
      error
    );
  }

  if (!isObjectRecord(parsed)) {
    throw new ProfileError(
      `Invalid profile.yaml in ${profileDir}: expected a YAML mapping of manifest fields, ` +
        `got ${describeType(parsed)}`
    );
  }

  return validateManifestFields(parsed);
}

function invalidField(
  field: string,
  expected: string,
  value: unknown,
  required = false
): ProfileError {
  return new ProfileError(
    `Invalid profile.yaml: ${required ? 'required ' : ''}field '${field}' must be ${expected}, ` +
      `got ${describeType(value)}`
  );
}

function optionalString(value: unknown, field: string): string | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw invalidField(field, 'a string', value);
  return value;
}

function validateManifestFields(data: Record<string, unknown>): ProfileManifest {
  const schemaVersion = data.schema_version;
  if (schemaVersion === undefined || schemaVersion === null) {
    throw new ProfileError(
      "Invalid profile.yaml: required field 'schema_version' is missing " +
        `(this CLI supports schema v${PROFILE_MANIFEST_SCHEMA_VERSION})`
    );
  }
  if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion)) {
    throw invalidField('schema_version', 'an integer', schemaVersion);
  }
  if (schemaVersion > PROFILE_MANIFEST_SCHEMA_VERSION) {
    throw new ProfileError(
      `Profile manifest schema v${schemaVersion} is newer than this CLI supports ` +
        `(v${PROFILE_MANIFEST_SCHEMA_VERSION}). Update the strikethroo CLI to import this profile.`
    );
  }
  if (schemaVersion < PROFILE_MANIFEST_SCHEMA_VERSION) {
    throw new ProfileError(
      `Profile manifest schema v${schemaVersion} is older than this CLI supports ` +
        `(v${PROFILE_MANIFEST_SCHEMA_VERSION}). Update the profile to manifest schema ` +
        `v${PROFILE_MANIFEST_SCHEMA_VERSION}.`
    );
  }

  const name = data.name;
  if (typeof name !== 'string' || name.length === 0) {
    throw invalidField('name', 'a non-empty string', name, true);
  }
  if (!KEBAB_CASE_PATTERN.test(name)) {
    throw new ProfileError(
      `Invalid profile.yaml: field 'name' must be kebab-case ` +
        `(lowercase letters, digits, and single hyphens), got '${name}'`
    );
  }

  const description = data.description;
  if (typeof description !== 'string' || description.trim().length === 0) {
    throw invalidField('description', 'a non-empty string', description, true);
  }

  const manifest: ProfileManifest = { schema_version: schemaVersion, name, description };

  const purpose = optionalString(data.purpose, 'purpose');
  if (purpose !== undefined) manifest.purpose = purpose;
  const author = optionalString(data.author, 'author');
  if (author !== undefined) manifest.author = author;

  if (data.tags !== undefined && data.tags !== null) {
    if (!Array.isArray(data.tags)) throw invalidField('tags', 'a list of strings', data.tags);
    for (const [index, tag] of data.tags.entries()) {
      if (typeof tag !== 'string') throw invalidField(`tags[${index}]`, 'a string', tag);
    }
    manifest.tags = data.tags as string[];
  }

  const requires = validateRequirementList(data, 'requires');
  if (requires !== undefined) manifest.requires = requires;
  const recommends = validateRequirementList(data, 'recommends');
  if (recommends !== undefined) manifest.recommends = recommends;

  return manifest;
}

function validateRequirementList(
  data: Record<string, unknown>,
  field: 'requires' | 'recommends'
): ProfileRequirement[] | undefined {
  const value = data[field];
  if (value === undefined || value === null) return undefined;
  if (!Array.isArray(value)) {
    throw invalidField(field, 'a list of {kind, name, install?} entries', value);
  }

  return value.map((entry, index) => {
    const at = `${field}[${index}]`;
    if (!isObjectRecord(entry)) {
      throw invalidField(at, "a mapping with 'kind' and 'name'", entry);
    }
    const { kind, name } = entry;
    if (kind !== 'skill' && kind !== 'tool') {
      throw invalidField(`${at}.kind`, "'skill' or 'tool'", kind);
    }
    if (typeof name !== 'string' || name.trim().length === 0) {
      throw invalidField(`${at}.name`, 'a non-empty string', name);
    }
    const requirement: ProfileRequirement = { kind, name };
    const install = optionalString(entry.install, `${at}.install`);
    if (install !== undefined) requirement.install = install;
    return requirement;
  });
}

/** Anything outside the allowlist, including dotfiles and `schemas/`, rejects the whole package. */
async function validateConfigSurface(profileDir: string): Promise<void> {
  const configDir = path.join(profileDir, 'config');

  const configStat = await lstatPackageEntry(
    configDir,
    `Profile package is missing its config/ directory: expected ${configDir}`,
    `Failed to inspect profile package config/ at ${configDir}`
  );
  if (configStat.isSymbolicLink()) {
    throw new ProfileError(
      `Profile package entry config/ is a symbolic link (${configDir}). Replace it with a ` +
        `regular directory; a package must carry its own copies of every file.`
    );
  }
  if (!configStat.isDirectory()) {
    throw new ProfileError(`Profile package config/ must be a directory: ${configDir}`);
  }

  const rootEntries = await readEntries(configDir);
  for (const entry of rootEntries) {
    rejectUnsafeEntry(entry, entry.name);

    if (entry.isFile()) {
      if (!ALLOWED_CONFIG_ROOT_FILES.includes(entry.name)) {
        throw new ProfileError(
          `Profile package contains a file outside the allowed config surface: ` +
            `config/${entry.name} (allowed at config/ root: ` +
            `${ALLOWED_CONFIG_ROOT_FILES.join(', ')})`
        );
      }
      continue;
    }

    if (entry.isDirectory()) {
      if (!ALLOWED_CONFIG_SUBDIRS.includes(entry.name)) {
        throw new ProfileError(
          `Profile package contains a directory outside the allowed config surface: ` +
            `config/${entry.name}/ (allowed directories: ` +
            `${ALLOWED_CONFIG_SUBDIRS.join(', ')})`
        );
      }
      await validateMarkdownOnlyDir(path.join(configDir, entry.name), entry.name);
      continue;
    }

    throw new ProfileError(
      `Profile package contains an unsupported entry (not a regular file or directory): ` +
        `config/${entry.name}`
    );
  }
}

async function validateMarkdownOnlyDir(dirPath: string, relDir: string): Promise<void> {
  const entries = await readEntries(dirPath);
  for (const entry of entries) {
    const relPath = `${relDir}/${entry.name}`;
    rejectUnsafeEntry(entry, relPath);

    if (entry.isDirectory()) {
      throw new ProfileError(
        `Profile package contains a nested directory outside the allowed config surface: ` +
          `config/${relPath}/ (config/${relDir}/ may only contain .md files)`
      );
    }
    if (!entry.isFile() || !entry.name.endsWith('.md')) {
      throw new ProfileError(
        `Profile package contains a file outside the allowed config surface: ` +
          `config/${relPath} (config/${relDir}/ may only contain .md files)`
      );
    }
  }
}

async function readEntries(dirPath: string): Promise<fs.Dirent[]> {
  try {
    return await fs.readdir(dirPath, { withFileTypes: true });
  } catch (error) {
    throw new ProfileError(
      `Failed to read profile package directory ${dirPath}: ${errorMessage(error)}`,
      error
    );
  }
}

/** Rejects traversal, separator-bearing, dotfile, and link entries. */
function rejectUnsafeEntry(entry: fs.Dirent, relPath: string): void {
  const segment = entry.name;
  if (segment === '..' || segment === '.') {
    throw new ProfileError(
      `Profile package contains a path-traversal entry name in its config surface: ` +
        `config/${relPath}`
    );
  }
  if (segment.includes('/') || segment.includes('\\') || segment.includes('\0')) {
    throw new ProfileError(
      `Profile package contains an entry name with a path separator in its config surface: ` +
        `config/${relPath}`
    );
  }
  if (segment.startsWith('.')) {
    throw new ProfileError(
      `Profile package contains a dotfile inside its config surface: config/${relPath}`
    );
  }
  if (entry.isSymbolicLink()) {
    throw new ProfileError(
      `Profile package entry config/${relPath} is a symbolic link. Replace it with a regular ` +
        `file or directory; a package must carry its own copies of every file.`
    );
  }
}

function describeType(value: unknown): string {
  if (value === null) return 'null';
  if (value === undefined) return 'missing';
  if (Array.isArray(value)) return 'a list';
  // Never serialize a mapping: YAML aliases can expand a tiny document enormously.
  if (typeof value === 'object') return 'a mapping';
  const shown = JSON.stringify(value) ?? String(value);
  return `${typeof value} (${shown.length > 80 ? `${shown.slice(0, 77)}...` : shown})`;
}
