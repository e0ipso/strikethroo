/** The serve API's JSON model: synchronous, read-only scans of the workspace. */

import * as fs from 'fs';
import * as path from 'path';
import { getAllPlans, PlanEntry } from '../skill-scripts/shared/plan-scan';
import { resolveContained, readContainedFile } from '../skill-scripts/shared/safe-fs';
import {
  parseFrontmatter,
  extractBody,
  sectionBody,
  extractMermaidBlocks,
  MarkdownSection,
  MermaidBlock,
  ParsedFrontmatter,
} from './markdown';
import {
  scanTasks,
  scanTaskMeta,
  deriveState,
  resolvePhases,
  DerivedState,
  Task,
  Phase,
  PlanState,
} from './derivation';

export type { Task, Phase, PlanState } from './derivation';
export type { MarkdownSection, MermaidBlock, ParsedFrontmatter } from './markdown';

export interface PlanSummary {
  id: number;
  /** Composite directory name, e.g. `83--workspace-data-layer`. */
  name: string;
  summary?: string;
  created?: string;
  state: PlanState;
  done: number;
  total: number;
  phaseCount: number;
  archived: boolean;
}

export interface PlanDetail extends PlanSummary {
  /** Absolute paths. */
  file: string;
  dir: string;
  rawBody: string;
  sections: MarkdownSection[];
  mermaid: MermaidBlock[];
  tasks: Task[];
  phases: Phase[];
}

export interface ConfigFile {
  /** Basename without `.md`, e.g. `PRE_PHASE`. */
  id: string;
  /** Absolute. */
  file: string;
  /** Relative to the workspace root. */
  relPath: string;
  content: string;
}

export interface WorkspaceConfig {
  hooks: ConfigFile[];
  templates: ConfigFile[];
  /** `config/config.yaml`. */
  workspace: ConfigFile | null;
}

/** An unreadable file reads as empty. */
const readPlanFile = (entry: PlanEntry): string => {
  try {
    return fs.readFileSync(entry.file, 'utf8');
  } catch {
    return '';
  }
};

/** Shared by both plan reads so the list cannot disagree with the detail. */
const toSummary = (
  entry: PlanEntry,
  fm: ParsedFrontmatter,
  derived: DerivedState,
  phaseCount: number
): PlanSummary => ({
  id: entry.id,
  name: entry.name,
  summary: fm.summary,
  created: fm.created,
  state: derived.state,
  done: derived.done,
  total: derived.total,
  phaseCount,
  archived: entry.isArchive,
});

const buildSummary = (entry: PlanEntry): PlanSummary => {
  const content = readPlanFile(entry);
  const tasks = scanTaskMeta(entry.dir);
  const phaseCount = resolvePhases(extractBody(content), tasks).length;
  return toSummary(entry, parseFrontmatter(content), deriveState(tasks), phaseCount);
};

const buildDetail = (entry: PlanEntry): PlanDetail => {
  const content = readPlanFile(entry);
  const body = extractBody(content);
  const { rawBody, sections } = sectionBody(body);
  const tasks = scanTasks(entry.dir);
  const phases = resolvePhases(body, tasks);

  return {
    ...toSummary(entry, parseFrontmatter(content), deriveState(tasks), phases.length),
    file: entry.file,
    dir: entry.dir,
    rawBody,
    sections,
    mermaid: extractMermaidBlocks(body),
    tasks,
    phases,
  };
};

/** A linked directory yields [] and linked or special files are omitted. */
const enumerateConfigDir = (root: string, relDir: string): ConfigFile[] => {
  const dir = resolveContained(root, relDir, { expect: 'directory' });
  if ('error' in dir) return [];

  let entries: fs.Dirent[];
  try {
    entries = fs.readdirSync(dir.path, { withFileTypes: true });
  } catch {
    return [];
  }

  const files: ConfigFile[] = [];
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isFile() || !e.name.endsWith('.md')) continue;
    const relPath = path.join(relDir, e.name);
    const read = readContainedFile(root, relPath);
    if ('error' in read) continue;
    files.push({
      id: e.name.replace(/\.md$/, ''),
      file: path.join(root, relPath),
      relPath,
      content: read.content,
    });
  }
  return files;
};

/** A link out of the workspace reads as absent. */
const readWorkspaceConfigFile = (root: string): ConfigFile | null => {
  const relPath = path.join('config', 'config.yaml');
  const read = readContainedFile(root, relPath);
  if ('error' in read) return null;
  return { id: 'config', file: path.join(root, relPath), relPath, content: read.content };
};

export const getConfig = (root: string): WorkspaceConfig => ({
  hooks: enumerateConfigDir(root, path.join('config', 'hooks')),
  templates: enumerateConfigDir(root, path.join('config', 'templates')),
  workspace: readWorkspaceConfigFile(root),
});

/**
 * Matches `name` against the directory listing; no path is built from it. On a
 * name in both trees, the active plan wins.
 */
export const getPlanDetail = (root: string, name: string): PlanDetail | undefined => {
  const entry = getAllPlans(root).find(p => p.name === name);
  return entry && buildDetail(entry);
};

export const getPlanSummaries = (root: string): PlanSummary[] =>
  getAllPlans(root).map(buildSummary);
