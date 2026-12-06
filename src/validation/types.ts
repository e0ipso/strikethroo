/** No severity: every finding is an error, so `validate` fails on any. */
export interface Finding {
  /** Stable id, e.g. `metadata/files-map-absent`; consumers depend on it. */
  check: string;
  message: string;
  /** Workspace-relative, in its source's separator. */
  path?: string;
}

export interface ValidationResult {
  findings: Finding[];
}
