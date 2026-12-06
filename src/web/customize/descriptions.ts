import descriptions from './descriptions.yaml';

/** Keyed by config `id`, the basename without `.md`. */
const registry = descriptions as Record<string, string>;

export function descriptionFor(id: string): string | undefined {
  return registry[id];
}
