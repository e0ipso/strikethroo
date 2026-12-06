import * as fs from 'fs';
import * as path from 'path';
import { extractPlanId, idFromName, markdownFileIds, nextIdAfter } from './frontmatter';
import { readTextOrNull } from './primitives';
import { splitFrontmatter } from './task-frontmatter';

export interface PlanEntry {
  id: number;
  file: string;
  dir: string;
  isArchive: boolean;
  name: string;
}

/** Discovery can recover a named plan; validation still rejects its malformed metadata. */
export const discoverPlanId = (content: string, file: string): number | null => {
  const id = extractPlanId(content, file);
  if (id !== null) return id;
  const name = path.basename(file);
  if (!/^plan(?:-.*)?\.md$/.test(name) || splitFrontmatter(content).kind !== 'block') return null;
  return idFromName(path.basename(path.dirname(file))) ?? idFromName(name);
};

const entriesOf = (dir: string): fs.Dirent[] => {
  try {
    return fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return [];
  }
};

const scanPlanDir = (planDirPath: string, dirName: string, isArchive: boolean): PlanEntry[] =>
  entriesOf(planDirPath)
    .filter(e => e.isFile() && e.name.endsWith('.md'))
    .flatMap(e => {
      const filePath = path.join(planDirPath, e.name);
      const content = readTextOrNull(filePath);
      const id = content === null ? null : discoverPlanId(content, filePath);
      return id === null
        ? []
        : [{ id, file: filePath, dir: planDirPath, isArchive, name: dirName }];
    });

export const getAllPlans = (taskManagerRoot: string): PlanEntry[] => {
  const sources = [
    { dir: path.join(taskManagerRoot, 'plans'), isArchive: false },
    { dir: path.join(taskManagerRoot, 'archive'), isArchive: true },
  ];

  return sources.flatMap(({ dir, isArchive }) =>
    entriesOf(dir)
      .filter(e => e.isDirectory())
      .flatMap(e => scanPlanDir(path.join(dir, e.name), e.name, isArchive))
  );
};

export const computeNextPlanId = (taskManagerRoot: string): number => {
  const ids: number[] = [];
  for (const source of ['plans', 'archive']) {
    const dir = path.join(taskManagerRoot, source);
    if (!fs.existsSync(dir)) continue;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue;
      const id = idFromName(entry.name);
      if (id !== null) ids.push(id);
      ids.push(...markdownFileIds(path.join(dir, entry.name)));
    }
  }
  return nextIdAfter(ids);
};
