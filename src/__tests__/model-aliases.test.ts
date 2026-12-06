import { describe, expect, it } from 'vitest';

import {
  collectModelRequests,
  matchModelFromList,
  modelMappingPrompt,
  modelRequestKey,
  modelRequestsHash,
  parseCodexModelsOutput,
  parseCursorModelsOutput,
  parseModelMapping,
  resolveModel,
  resolveModelsFromList,
  MODEL_MAP_FILE,
  type ListedModel,
  type ModelRequest,
} from '../skill-scripts/shared/model-aliases';
import type { RoutingConfig } from '../skill-scripts/shared/execution-routing';

const config: RoutingConfig = {
  allowExternalHarnessExecution: true,
  profiles: [
    {
      name: 'a',
      description: 'A',
      targets: [
        { model: 'gpt-sol', harness: 'codex', reasoning_effort: 'high' },
        { model: 'opus', harness: 'claude', reasoning_effort: 'medium' },
        { model: 'grok', harness: 'cursor', reasoning_effort: 'xhigh' },
      ],
    },
    {
      name: 'b',
      description: 'B',
      targets: [
        { model: 'gpt-sol', harness: 'codex', reasoning_effort: 'high' },
        { model: 'gpt-terra', harness: 'codex' },
        { model: 'unbound' },
      ],
    },
  ],
};

const requests: ModelRequest[] = [
  { model: 'gpt-sol', reasoningEffort: 'high' },
  { model: 'gpt-terra' },
  { model: 'gpt-6-luna' },
];

const answer = (value: unknown): string => JSON.stringify(value);

describe('model aliases', () => {
  it('collects distinct requests per harness and none for claude', () => {
    expect(collectModelRequests(config, 'codex')).toEqual([
      { model: 'gpt-sol', reasoningEffort: 'high' },
      { model: 'gpt-terra' },
    ]);
    expect(collectModelRequests(config, 'cursor')).toEqual([
      { model: 'grok', reasoningEffort: 'xhigh' },
    ]);
    expect(collectModelRequests(config, 'claude')).toEqual([]);
  });

  it('changes the requests hash when the request set changes', () => {
    expect(modelRequestsHash(requests)).toBe(modelRequestsHash([...requests]));
    expect(modelRequestsHash(requests)).not.toBe(modelRequestsHash(requests.slice(1)));
  });

  it('asks for the list command, the file, and every numbered request', () => {
    const prompt = modelMappingPrompt('codex', requests);
    expect(prompt).toContain(MODEL_MAP_FILE);
    expect(prompt).toContain('Then run `codex debug models` to list the models');
    expect(modelMappingPrompt('gemini', requests)).toContain(
      'run the command your harness provides to list the models'
    );
    expect(prompt).toContain('1: "gpt-sol", reasoning effort "high"');
    expect(prompt).toContain('2: "gpt-terra"');
    expect(prompt).toContain('3: "gpt-6-luna"');
  });

  it('accepts only listed ids, and an exact listed id maps to itself', () => {
    const map = parseModelMapping(
      answer({
        listCommand: 'codex debug models',
        models: ['gpt-6.1-sol', 'gpt-6-sol', 'gpt-6.1-terra', 'gpt-6-luna', 'bad id; rm -rf'],
        aliases: { '1': 'gpt-6.1-sol', '2': 'gpt-7-terra', '3': 'gpt-6-sol' },
      }),
      requests
    );
    expect(map.source).toBe('list');
    expect(map.resolved).toEqual({
      [modelRequestKey(requests[0]!)]: 'gpt-6.1-sol',
      [modelRequestKey(requests[2]!)]: 'gpt-6-luna',
    });
  });

  it.each([
    ['invalid JSON', '{'],
    ['a non-object answer', '[]'],
  ])('reports no answer for %s', (_label, content) => {
    expect(parseModelMapping(content, requests)).toEqual({ source: 'none', resolved: {} });
  });

  it.each([
    ['no models array', { aliases: { '1': 'gpt-6.1-sol' } }],
    ['an empty list', { listCommand: '', models: [], aliases: { '1': 'gpt-6.1-sol' } }],
    ['only invalid ids', { models: ['two words', ''], aliases: { '1': 'gpt-6.1-sol' } }],
  ])('accepts mappings from knowledge on shape alone for %s', (_label, value) => {
    const map = parseModelMapping(
      answer({ ...value, aliases: { ...value.aliases, '2': 'bad id; rm -rf' } }),
      requests
    );
    expect(map).toEqual({
      source: 'knowledge',
      resolved: { [modelRequestKey(requests[0]!)]: 'gpt-6.1-sol' },
    });
  });

  it('asks for a knowledge mapping when the list command fails', () => {
    expect(modelMappingPrompt('codex', requests)).toContain(
      'map each request from what you know about the model ids your harness accepts'
    );
  });

  it('resolves, passes through, or refuses a request', () => {
    const map = {
      source: 'list' as const,
      resolved: { [modelRequestKey(requests[0]!)]: 'gpt-6.1-sol' },
    };
    expect(resolveModel('codex', map, requests[0]!)).toEqual({
      kind: 'resolved',
      model: 'gpt-6.1-sol',
      verified: true,
    });
    expect(resolveModel('codex', { ...map, source: 'knowledge' }, requests[0]!)).toEqual({
      kind: 'resolved',
      model: 'gpt-6.1-sol',
      verified: false,
    });
    expect(resolveModel('codex', { ...map, source: 'knowledge' }, requests[1]!)).toEqual({
      kind: 'pass-through',
      model: 'gpt-terra',
    });
    expect(resolveModel('codex', map, requests[1]!)).toMatchObject({
      kind: 'unresolved',
      detail: expect.stringContaining('"gpt-terra"'),
    });
    expect(resolveModel('codex', { source: 'none', resolved: {} }, requests[1]!)).toEqual({
      kind: 'pass-through',
      model: 'gpt-terra',
    });
    expect(resolveModel('codex', undefined, requests[1]!)).toEqual({
      kind: 'pass-through',
      model: 'gpt-terra',
    });
    expect(resolveModel('claude', map, { model: 'opus' })).toEqual({
      kind: 'pass-through',
      model: 'opus',
    });
  });

  it('parses codex debug models JSON including visibility and priority', () => {
    const parsed = parseCodexModelsOutput(
      JSON.stringify({
        models: [
          { slug: 'gpt-6.2-sol', visibility: 'list', priority: 1, model_messages: { x: 'big' } },
          { slug: 'gpt-6.1-terra', visibility: 'list', priority: 3 },
          { slug: 'gpt-5.6-sol', visibility: 'hide', priority: 9 },
          { slug: 'bad id; rm -rf', visibility: 'list', priority: 2 },
          { slug: 'gpt-6.2-sol', visibility: 'hide', priority: 99 },
        ],
      })
    );
    expect(parsed).toEqual([
      { id: 'gpt-6.2-sol', visible: true, priority: 1 },
      { id: 'gpt-6.1-terra', visible: true, priority: 3 },
      { id: 'gpt-5.6-sol', visible: false, priority: 9 },
    ]);
    expect(parseCodexModelsOutput('{')).toBeNull();
    expect(parseCodexModelsOutput(JSON.stringify({ models: [] }))).toBeNull();
  });

  it('parses cursor-agent --list-models output and ignores error/tip text', () => {
    const stdout = [
      'Available models',
      '\u001b[32mauto\u001b[0m - Auto (default)',
      '  grok-4.7-xhigh - Grok 4.7 (xhigh) (current)',
      '  grok-4.7-high - Grok 4.7 (high)',
      '  grok-4.7-xhigh - Duplicate ignored',
    ].join('\n');
    expect(parseCursorModelsOutput(stdout)).toEqual([
      { id: 'auto', visible: true },
      { id: 'grok-4.7-xhigh', visible: true },
      { id: 'grok-4.7-high', visible: true },
    ]);
    expect(
      parseCursorModelsOutput(
        'Tip: You can start the Cursor CLI with `agent`.\nError: Authentication required.\n'
      )
    ).toBeNull();
  });

  it('matches families deterministically to newest visible listed versions and efforts', () => {
    const codexModels: ListedModel[] = [
      { id: 'gpt-7-sol', visible: false, priority: 0 },
      { id: 'gpt-6.2-sol', visible: true, priority: 1 },
      { id: 'gpt-6.1-sol', visible: true, priority: 5 },
      { id: 'gpt-6-sol', visible: true, priority: 7 },
      { id: 'gpt-6.1-terra', visible: true, priority: 3 },
      { id: 'gpt-5.6-terra', visible: false, priority: 10 },
      { id: 'gpt-6-luna', visible: true, priority: 8 },
      { id: 'gpt-reserve', visible: false, priority: 4 },
      { id: 'gpt-6-2026-01-15', visible: true, priority: 12 },
      { id: 'gpt-6.10-astra', visible: true, priority: 2 },
      { id: 'gpt-6.2-astra', visible: true, priority: 6 },
    ];
    expect(matchModelFromList(codexModels, { model: 'gpt-sol', reasoningEffort: 'high' })).toBe(
      'gpt-6.2-sol'
    );
    expect(matchModelFromList(codexModels, { model: 'GPT-SOL' })).toBe('gpt-6.2-sol');
    expect(matchModelFromList(codexModels, { model: 'gpt-terra', reasoningEffort: 'low' })).toBe(
      'gpt-6.1-terra'
    );
    expect(matchModelFromList(codexModels, { model: 'GPT-TERRA' })).toBe('gpt-6.1-terra');
    expect(matchModelFromList(codexModels, { model: 'gpt-luna' })).toBe('gpt-6-luna');
    // Numeric comparison: 6.10 > 6.2.
    expect(matchModelFromList(codexModels, { model: 'gpt-astra' })).toBe('gpt-6.10-astra');
    // Exact ids map to themselves, even older or hidden ones.
    expect(matchModelFromList(codexModels, { model: 'gpt-6.1-sol' })).toBe('gpt-6.1-sol');
    expect(matchModelFromList(codexModels, { model: 'gpt-reserve' })).toBe('gpt-reserve');
    // Pinned versioned id not in list is not rewritten to another version.
    expect(matchModelFromList(codexModels, { model: 'gpt-5.9-sol' })).toBeUndefined();
    // Dated snapshots do not hijack the base family.
    expect(matchModelFromList(codexModels, { model: 'gpt' })).toBeUndefined();
    // Custom/unknown ids do not match.
    expect(matchModelFromList(codexModels, { model: 'native/model' })).toBeUndefined();

    const cursorModels: ListedModel[] = [
      { id: 'grok-4.6-xhigh', visible: true },
      { id: 'grok-4.7', visible: true },
      { id: 'grok-4.7-high', visible: true },
      { id: 'grok-4.7-xhigh', visible: true },
      { id: 'claude-3-5-sonnet', visible: true },
      { id: 'claude-3-7-sonnet', visible: true },
    ];
    expect(matchModelFromList(cursorModels, { model: 'grok', reasoningEffort: 'xhigh' })).toBe(
      'grok-4.7-xhigh'
    );
    expect(matchModelFromList(cursorModels, { model: 'grok', reasoningEffort: 'low' })).toBe(
      'grok-4.7'
    );
    expect(matchModelFromList(cursorModels, { model: 'grok-xhigh' })).toBe('grok-4.7-xhigh');
    expect(matchModelFromList(cursorModels, { model: 'claude-sonnet' })).toBe('claude-3-7-sonnet');

    const map = resolveModelsFromList(codexModels, [
      { model: 'gpt-sol', reasoningEffort: 'high' },
      { model: 'gpt-terra', reasoningEffort: 'low' },
    ]);
    expect(map).toEqual({
      source: 'list',
      resolved: {
        [modelRequestKey({ model: 'gpt-sol', reasoningEffort: 'high' })]: 'gpt-6.2-sol',
        [modelRequestKey({ model: 'gpt-terra', reasoningEffort: 'low' })]: 'gpt-6.1-terra',
      },
    });
  });

  it('accepts unambiguous model-name alias keys and object model entries', () => {
    const distinctRequests: ModelRequest[] = [
      { model: 'gpt-sol', reasoningEffort: 'high' },
      { model: 'gpt-terra', reasoningEffort: 'low' },
    ];
    expect(
      parseModelMapping(
        answer({
          models: [{ slug: 'gpt-6.2-sol' }, { slug: 'gpt-6.1-terra' }],
          aliases: { 'gpt-sol': 'gpt-6.2-sol', 'gpt-terra': 'gpt-6.1-terra' },
        }),
        distinctRequests
      )
    ).toEqual({
      source: 'list',
      resolved: {
        [modelRequestKey(distinctRequests[0]!)]: 'gpt-6.2-sol',
        [modelRequestKey(distinctRequests[1]!)]: 'gpt-6.1-terra',
      },
    });

    // Ambiguous model-name keys (same model with two efforts) are ignored when unindexed.
    const sameModelRequests: ModelRequest[] = [
      { model: 'grok', reasoningEffort: 'low' },
      { model: 'grok', reasoningEffort: 'xhigh' },
    ];
    expect(
      parseModelMapping(
        answer({ models: ['grok-4.7-low', 'grok-4.7-xhigh'], aliases: { grok: 'grok-4.7-xhigh' } }),
        sameModelRequests
      )
    ).toEqual({ source: 'list', resolved: {} });
  });
});
