/** Types shared by the CLI commands and the skill runtime. */

export const SUPPORTED_HARNESSES = [
  'claude',
  'codex',
  'cursor',
  'gemini',
  'copilot',
  'opencode',
] as const;

export type Harness = (typeof SUPPORTED_HARNESSES)[number];

export interface UpdateOptions {
  // Field meanings: the option help in cli.ts.
  harnesses?: string;
  destinationDirectory?: string;
  force?: boolean;
  ignore?: boolean;
  profile?: string;
}

export interface InitOptions extends UpdateOptions {
  /** `update` refreshes an existing workspace with update-specific messaging. */
  mode?: 'init' | 'update';
}

export interface CommandResult {
  success: boolean;
  message: string;
  data?: unknown;
  error?: Error;
}

/** Contents of `.ai/strikethroo/.init-metadata.json`. */
export interface InitMetadata {
  version: string;
  workspaceSchemaVersion: number;
  timestamp: string;
  /** SHA-256 by path relative to `.ai/strikethroo/`. */
  files: Record<string, string>;
  /** Provenance of the imported profile, for display only. Absent when none was used. */
  profile?: {
    name: string;
    /** Clone URL or absolute local package path, credentials removed. */
    source: string;
    importedAt: string;
    /**
     * `config/` paths the profile supplied that still hold its version. A
     * refresh without `--profile` asks before it replaces one.
     */
    files?: string[];
  };
  /** Last installed harness selection. Absent on legacy workspaces. */
  harnesses?: Harness[];
  /** SHA-256 of files written outside `config/`, by project-relative path. */
  managedFiles?: Record<string, string>;
}

export interface FileConflict {
  /** Relative to `.ai/strikethroo/`. */
  relativePath: string;
  userFileContent: string;
  newFileContent: string;
  /** Recorded hash, or `NO_RECORDED_BASELINE` when untracked. */
  originalHash: string;
}

export type ConflictResolution = 'keep' | 'overwrite' | 'keep-all' | 'overwrite-all';

/** A path is a link where a regular entry must be, or a write would leave its root. */
export class FileSystemError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FileSystemError';
  }
}

/** A profile failed resolution, validation, or import. Thrown before any workspace write. */
export class ProfileError extends Error {
  public readonly cause?: unknown;

  constructor(message: string, cause?: unknown) {
    super(message);
    this.name = 'ProfileError';
    this.cause = cause;
  }
}
