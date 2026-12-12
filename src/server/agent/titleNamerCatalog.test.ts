import { describe, expect, it } from 'vitest';
import {
  buildPluginTitleArgs,
  executeTitleCommand,
  nativeTitleCommandEnv,
  normalizeDiscoveredModelCatalog,
  parseClaudeSupportedModels,
  parsePiSupportedModels,
  recommendTitleModel,
  shouldRunPluginTitleCommands,
} from './titleNamerCatalog.js';

describe('title namer catalog', () => {
  it('isolates native title CLIs from Veymux and tmux hook routing', () => {
    expect(nativeTitleCommandEnv({
      PATH: '/bin',
      OPENAI_API_KEY: 'keep-auth',
      VEYMUX: '1',
      TMUX: '/tmp/tmux,1,2',
      TMUX_PANE: '%4',
    })).toEqual(expect.objectContaining({
      PATH: '/bin',
      OPENAI_API_KEY: 'keep-auth',
      NO_COLOR: '1',
      TERM: 'dumb',
    }));
    const env = nativeTitleCommandEnv({ VEYMUX: '1', TMUX: 'x', TMUX_PANE: '%1' });
    expect(env).not.toHaveProperty('VEYMUX');
    expect(env).not.toHaveProperty('TMUX');
    expect(env).not.toHaveProperty('TMUX_PANE');
  });

  it('closes title CLI stdin so commands waiting for EOF can finish', async () => {
    const stdout = await executeTitleCommand(process.execPath, [
      '-e',
      "process.stdin.on('end', () => process.stdout.write('stdin-closed')); process.stdin.resume();",
    ], { env: process.env, timeoutMs: 2_000 });
    expect(stdout).toBe('stdin-closed');
  });

  it('does not authorize plugin commands merely because the package is installed', () => {
    expect(shouldRunPluginTitleCommands('orbit', 'auto', [])).toBe(false);
    expect(shouldRunPluginTitleCommands('orbit', 'codex', ['orbit'])).toBe(false);
    expect(shouldRunPluginTitleCommands('orbit', 'orbit', [])).toBe(true);
    expect(shouldRunPluginTitleCommands('orbit', 'auto', ['orbit'])).toBe(true);
  });

  it('extracts the current provider model list from Claude CLI validation', () => {
    const models = parseClaudeSupportedModels(
      'The supported API model names are small-fast, balanced.v2, and strong:latest, but you passed invalid.',
    );
    expect(models.map((model) => model.id)).toEqual(['small-fast', 'balanced.v2', 'strong:latest']);
  });

  it('does not invent Claude models when the CLI gives no catalog', () => {
    expect(parseClaudeSupportedModels('Unknown model')).toEqual([]);
  });

  it('parses provider/model rows from pi --list-models output', () => {
    const models = parsePiSupportedModels([
      'provider      model               context  max-out  thinking  images',
      'local         qwen4-35b           524.3K   16.4K    yes       yes',
      'openai        gpt-5.4-mini        272K     128K     yes       yes',
      'local         qwen4-35b           524.3K   16.4K    yes       yes',
      'invalid       ../escape           100K     10K      no        no',
    ].join('\n'));
    expect(models).toEqual([
      {
        id: 'local/qwen4-35b',
        displayName: 'local/qwen4-35b',
        description: 'context 524.3K, max-out 16.4K',
        isDefault: false,
        isEconomical: false,
      },
      {
        id: 'openai/gpt-5.4-mini',
        displayName: 'openai/gpt-5.4-mini',
        description: 'context 272K, max-out 128K',
        isDefault: false,
        isEconomical: false,
      },
    ]);
  });

  it('uses explicit economical metadata and never guesses price from descriptions', () => {
    expect(recommendTitleModel([
      { id: 'strong', displayName: 'Strong', description: 'Frontier model', isDefault: true },
      { id: 'small', displayName: 'Small', description: 'Fast and affordable model', isDefault: false, isEconomical: true },
    ])).toBe('small');
    expect(recommendTitleModel([
      { id: 'default', displayName: 'Default', description: '', isDefault: true },
      { id: 'marketing', displayName: 'Marketing', description: 'Affordable', isDefault: false },
    ])).toBe('default');
  });

  it('deduplicates and bounds untrusted model metadata', () => {
    const catalog = normalizeDiscoveredModelCatalog({
      models: [
        { name: ' custom-agent-fast ', displayName: 'x'.repeat(300), description: 'y'.repeat(2_000) },
        { id: 'custom-agent-fast', displayName: 'duplicate' },
      ],
    });
    expect(catalog.models).toHaveLength(1);
    expect(catalog.models[0]).toMatchObject({ id: 'custom-agent-fast' });
    expect(catalog.models[0].displayName).toHaveLength(160);
    expect(catalog.models[0].description).toHaveLength(1_000);
    expect(catalog.ignoredEntries).toBe(1);
  });

  it('normalizes native name fields and an explicit recommendation without hardcoding models', () => {
    const catalog = normalizeDiscoveredModelCatalog({
      models: [
        { name: 'custom-agent-fast', description: 'Fast model', is_economical: true },
        { name: 'custom-agent-pro', display_name: 'custom-agent Pro', is_default: true },
        { description: 'missing identifier' },
      ],
      recommendedModel: 'custom-agent-fast',
    });
    expect(catalog.models).toEqual([
      expect.objectContaining({ id: 'custom-agent-fast', displayName: 'custom-agent-fast', isEconomical: true }),
      expect.objectContaining({ id: 'custom-agent-pro', displayName: 'custom-agent Pro', isDefault: true }),
    ]);
    expect(catalog.recommendedModel).toBe('custom-agent-fast');
    expect(catalog.ignoredEntries).toBe(1);
  });

  it('treats modelArgs as an atomic optional group', () => {
    const config = {
      command: 'custom-agent',
      modelArgs: ['-c', 'model="{model}"'],
      args: ['-p', '{prompt}'],
    };
    expect(buildPluginTitleArgs(config, '/plugin', 'title this')).toEqual(['-p', 'title this']);
    expect(buildPluginTitleArgs(config, '/plugin', 'title this', 'custom-agent-fast')).toEqual([
      '-c', 'model="custom-agent-fast"', '-p', 'title this',
    ]);
  });

  it('heals legacy paired model flags when automatic mode passes no model', () => {
    expect(buildPluginTitleArgs({
      command: 'custom-agent',
      args: ['-c', 'model="{model}"', '-p', '{prompt}'],
    }, '/plugin', 'title this')).toEqual(['-p', 'title this']);
  });
});
