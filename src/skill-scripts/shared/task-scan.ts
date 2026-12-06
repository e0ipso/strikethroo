import * as fs from 'fs';
import * as path from 'path';
import { validateComplexityScore } from './complexity-score';
import { markdownFileIds, nextIdAfter } from './frontmatter';
import { readYamlFrontmatter } from './task-frontmatter';

const tasksDirOf = (planDir: string): string => path.join(planDir, 'tasks');

export const computeNextTaskId = (planDir: string): number => {
  const tasksDir = tasksDirOf(planDir);
  return nextIdAfter(fs.existsSync(tasksDir) ? markdownFileIds(tasksDir) : []);
};

/** Sorted `.md` names in the tasks directory; empty unless it is a plain directory. */
const taskFileNames = (planDir: string): string[] => {
  const tasksDir = tasksDirOf(planDir);
  try {
    if (!fs.lstatSync(tasksDir).isDirectory()) return [];
    return fs
      .readdirSync(tasksDir)
      .filter(f => f.endsWith('.md'))
      .sort();
  } catch {
    return [];
  }
};

export const countTaskFiles = (planDir: string): number => taskFileNames(planDir).length;

export const validateTaskComplexityScores = (planDir: string): string[] => {
  const invalid: string[] = [];
  for (const file of taskFileNames(planDir)) {
    let content: string;
    try {
      content = fs.readFileSync(path.join(tasksDirOf(planDir), file), 'utf8');
    } catch {
      invalid.push(`${file}: unreadable`);
      continue;
    }
    const frontmatter = readYamlFrontmatter(content);
    if (frontmatter.kind !== 'data') {
      invalid.push(
        `${file}: ${frontmatter.kind === 'invalid' ? frontmatter.reason : 'missing complexity_score'}`
      );
      continue;
    }
    if (!Object.prototype.hasOwnProperty.call(frontmatter.data, 'complexity_score')) {
      invalid.push(`${file}: missing complexity_score`);
      continue;
    }
    const raw = frontmatter.data.complexity_score;
    const result = validateComplexityScore(raw);
    if (result.valid) continue;
    invalid.push(
      result.reason === 'non-integer'
        ? `${file}: non-integer complexity_score "${String(raw)}"`
        : `${file}: complexity_score ${result.value} out of range 1-10`
    );
  }
  return invalid;
};
