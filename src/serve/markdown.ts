import { parseComplexityScore } from '../skill-scripts/shared/complexity-score';
import { parseInteger } from '../skill-scripts/shared/frontmatter';
import { readYamlFrontmatter, splitFrontmatter } from '../skill-scripts/shared/task-frontmatter';

/** Tolerant display parse; `extra` holds the remaining scalar keys. */
export interface ParsedFrontmatter {
  id?: number;
  summary?: string;
  created?: string;
  status?: string;
  group?: string;
  complexity_score?: number;
  dependencies: Array<number | string>;
  skills: string[];
  extra: Record<string, string>;
}

export interface MarkdownSection {
  heading: string;
  /** From after the heading line to the next `## ` or EOF. */
  content: string;
  /** Offsets within the body; `end` is exclusive. */
  start: number;
  end: number;
}

export interface SectionedBody {
  rawBody: string;
  sections: MarkdownSection[];
}

export interface MermaidBlock {
  source: string;
  isArchitecturalApproach: boolean;
}

/** Displays scalars without interpreting YAML syntax a second time. */
const scalarText = (value: unknown): string | undefined =>
  value === null
    ? ''
    : typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
      ? String(value)
      : undefined;
const list = (value: unknown): unknown[] =>
  value === null || value === undefined ? [] : Array.isArray(value) ? value : [value];

const KNOWN_KEYS = new Set([
  'id',
  'summary',
  'created',
  'status',
  'group',
  'complexity_score',
  'dependencies',
  'skills',
]);

/** Malformed documents render without metadata; the Markdown body remains available. */
export const parseFrontmatter = (content: string): ParsedFrontmatter => {
  const result: ParsedFrontmatter = { dependencies: [], skills: [], extra: {} };
  const parsed = readYamlFrontmatter(content);
  if (parsed.kind !== 'data') return result;
  const data = parsed.data;
  result.id = parseInteger(data.id);
  for (const key of ['summary', 'created', 'status', 'group'] as const) {
    if (Object.prototype.hasOwnProperty.call(data, key)) result[key] = scalarText(data[key]);
  }
  result.complexity_score = parseComplexityScore(data.complexity_score);
  result.dependencies = list(data.dependencies).flatMap(item => {
    const value = parseInteger(item) ?? scalarText(item);
    return value === undefined ? [] : [value];
  });
  result.skills = list(data.skills).flatMap(item => {
    const value = scalarText(item);
    return value ? [value] : [];
  });
  for (const [key, value] of Object.entries(data)) {
    const text = scalarText(value);
    if (!KNOWN_KEYS.has(key) && text !== undefined) result.extra[key] = text;
  }
  return result;
};

/** The body after the frontmatter fence, even when the YAML is malformed. */
export const extractBody = (content: string): string => {
  const block = splitFrontmatter(content);
  return block.kind === 'block' ? content.slice(block.bodyStart) : content;
};

export const sectionBody = (body: string): SectionedBody => {
  const headings = [...body.matchAll(/^##[ \t]+(.+?)[ \t]*$/gm)];
  const sections = headings.map((m, i): MarkdownSection => {
    const end = headings[i + 1]?.index ?? body.length;
    return {
      heading: (m[1] ?? '').trim(),
      content: body.slice(m.index + m[0].length, end).replace(/^\r?\n/, ''),
      start: m.index,
      end,
    };
  });
  return { rawBody: body, sections };
};

const ARCH_APPROACH_RE = /architectural\s+approach/i;

export const extractMermaidBlocks = (body: string): MermaidBlock[] => {
  const archSpans = sectionBody(body).sections.filter(s => ARCH_APPROACH_RE.test(s.heading));
  const fenceRe = /^[ \t]*```mermaid[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*```[ \t]*$/gm;
  return [...body.matchAll(fenceRe)].map(m => ({
    source: m[1] ?? '',
    isArchitecturalApproach: archSpans.some(span => m.index >= span.start && m.index < span.end),
  }));
};

export const extractTitle = (body: string): string | undefined =>
  body.match(/^#[ \t]+(.+?)[ \t]*$/m)?.[1]?.trim();
