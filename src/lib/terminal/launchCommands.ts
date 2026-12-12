import { useSyncExternalStore } from 'react';
import { chatProgramName } from '../../server/shared/chatProgramPolicy';

const KEY = 'veymux:agent-command-presets:v1';
export const LEGACY_COMMANDS_KEY = 'veymux:new-session-commands:v1';
const DEFAULT_MODE_KEY = 'veymux:default-agent-mode:v1';
export const BUILTIN_NORMAL_PRESET_ID = '__normal__';
export const BUILTIN_YOLO_PRESET_ID = '__yolo__';
export type DefaultAgentLaunchMode = 'normal' | 'yolo';
const CHANGED = 'veymux:launch-commands-changed';
export interface AgentCommandPreset { id: string; name: string; command: string }
interface AgentCommands { presets: AgentCommandPreset[]; selectedId: string | null }
type Commands = Record<string, AgentCommands>;
function raw(key: string): string { try { return localStorage.getItem(key) || ''; } catch { return ''; } }
export function readDefaultAgentMode(): DefaultAgentLaunchMode {
  return raw(DEFAULT_MODE_KEY) === 'yolo' ? 'yolo' : 'normal';
}
export function setDefaultAgentMode(mode: DefaultAgentLaunchMode) {
  localStorage.setItem(DEFAULT_MODE_KEY, mode);
  const redundant = mode === 'yolo' ? BUILTIN_YOLO_PRESET_ID : BUILTIN_NORMAL_PRESET_ID;
  const stored = readAll();
  let changed = false;
  const cleaned = Object.fromEntries(Object.entries(stored).map(([slug, item]) => {
    if (item.selectedId === redundant) {
      changed = true;
      return [slug, { ...item, selectedId: null }];
    }
    return [slug, item];
  }));
  if (changed) {
    try { localStorage.setItem(KEY, JSON.stringify(cleaned)); } catch { /* Best-effort cleanup of redundant overrides. */ }
  }
  window.dispatchEvent(new Event(CHANGED));
}
export function readLegacyLaunchCommands(): Record<string, string> {
  try {
    const value: unknown = JSON.parse(raw(LEGACY_COMMANDS_KEY) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch { return {}; }
}
function readAll(): Commands {
  try {
    const value: unknown = JSON.parse(raw(KEY) || '{}');
    if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value).flatMap(([slug, item]) => {
      if (!item || typeof item !== 'object' || !Array.isArray(item.presets)) return [];
      const presets = item.presets.filter((p: unknown): p is AgentCommandPreset => !!p && typeof p === 'object'
        && 'id' in p && typeof p.id === 'string' && 'name' in p && typeof p.name === 'string'
        && 'command' in p && typeof p.command === 'string' && !!p.command.trim());
      const selectedId = item.selectedId === BUILTIN_NORMAL_PRESET_ID
        || item.selectedId === BUILTIN_YOLO_PRESET_ID
        || presets.some((p: AgentCommandPreset) => p.id === item.selectedId)
        ? item.selectedId : null;
      return [[slug, { presets, selectedId }]];
    }));
  } catch { return {}; }
}
export function readAgentCommandPresets(slug: string, defaultCommand: string, yoloCommand?: string): AgentCommands {
  const stored = readAll()[slug];
  if (stored) {
    if (stored.selectedId === BUILTIN_YOLO_PRESET_ID && !yoloCommand?.trim()) {
      return { ...stored, selectedId: null };
    }
    return stored;
  }
  const legacy = readLegacyLaunchCommands()[slug]?.trim();
  if (legacy && yoloCommand?.trim() && legacy === yoloCommand.trim()) {
    return { presets: [], selectedId: BUILTIN_YOLO_PRESET_ID };
  }
  return legacy && legacy !== defaultCommand.trim()
    ? { presets: [{ id: 'legacy', name: legacy, command: legacy }], selectedId: 'legacy' }
    : { presets: [], selectedId: null };
}
export function resolveAgentLaunchCommand(
  state: AgentCommands,
  defaultCommand: string,
  yoloCommand?: string,
  defaultMode: DefaultAgentLaunchMode = readDefaultAgentMode(),
): string {
  if (state.selectedId === BUILTIN_NORMAL_PRESET_ID) return defaultCommand;
  if (state.selectedId === BUILTIN_YOLO_PRESET_ID) return yoloCommand?.trim() || defaultCommand;
  const preset = state.presets.find(p => p.id === state.selectedId);
  if (preset) return preset.command;
  if (defaultMode === 'yolo' && yoloCommand?.trim()) return yoloCommand.trim();
  return defaultCommand;
}
export function getAgentLaunchCommand(slug: string, defaultCommand: string, yoloCommand?: string): string {
  const state = readAgentCommandPresets(slug, defaultCommand, yoloCommand);
  return resolveAgentLaunchCommand(state, defaultCommand, yoloCommand);
}
export function hasAgentCommandSelection(slug: string): boolean {
  return Object.prototype.hasOwnProperty.call(readAll(), slug) || Object.prototype.hasOwnProperty.call(readLegacyLaunchCommands(), slug);
}
/** Explicit per-Agent presets count as configured Agent launchers; shell presets do not. */
export function isConfiguredAgentCommand(command: string): boolean {
  const exact = command.trim();
  return configuredAgentCommands().some(value => value.trim() === exact);
}
function configuredAgentCommands(): string[] {
  const stored = readAll();
  return [...Object.values(stored).flatMap(value => value.presets.map(preset => preset.command)),
    ...Object.entries(readLegacyLaunchCommands()).filter(([key]) => !key.startsWith('__') && !Object.hasOwn(stored, key)).map(([, value]) => value)];
}
export function isConfiguredAgentProgram(program: string): boolean {
  return configuredAgentCommands().some(command => chatProgramName(command) === program);
}
function write(slug: string, state: AgentCommands, defaultCommand: string, yoloCommand?: string) {
  // Keep the legacy per-Agent override current without disturbing standalone shell commands.
  const legacy = { ...readLegacyLaunchCommands(), [slug]: resolveAgentLaunchCommand(state, defaultCommand, yoloCommand) };
  localStorage.setItem(KEY, JSON.stringify({ ...readAll(), [slug]: state }));
  // The preset document is authoritative. A failed compatibility mirror must
  // neither corrupt an old-only installation nor hide a successful mutation.
  try { localStorage.setItem(LEGACY_COMMANDS_KEY, JSON.stringify(legacy)); } catch { /* Older clients may not receive this optional mirror. */ }
  window.dispatchEvent(new Event(CHANGED));
}
export function selectAgentCommand(slug: string, defaultCommand: string, id: string | null, yoloCommand?: string) {
  const state = readAgentCommandPresets(slug, defaultCommand, yoloCommand);
  const defaultMode = readDefaultAgentMode();
  let nextId = id;
  if (id === BUILTIN_NORMAL_PRESET_ID) {
    nextId = defaultMode === 'normal' ? null : BUILTIN_NORMAL_PRESET_ID;
  } else if (id === BUILTIN_YOLO_PRESET_ID) {
    if (!yoloCommand?.trim()) throw new Error('YOLO mode unavailable');
    nextId = defaultMode === 'yolo' ? null : BUILTIN_YOLO_PRESET_ID;
  } else if (id !== null && !state.presets.some(p => p.id === id)) {
    throw new Error('Command preset unavailable');
  }
  write(slug, { ...state, selectedId: nextId }, defaultCommand, yoloCommand);
}
export function saveAgentCommand(slug: string, defaultCommand: string, input: { id?: string; name: string; command: string }, yoloCommand?: string): AgentCommandPreset {
  const command = input.command.trim();
  if (!command) throw new Error('Command required');
  const state = readAgentCommandPresets(slug, defaultCommand, yoloCommand);
  if (input.id && !state.presets.some(p => p.id === input.id)) throw new Error('Command preset was deleted; reopen the editor');
  const preset = { id: input.id || crypto.randomUUID(), name: input.name.trim() || command, command };
  const presets = state.presets.filter(p => p.id !== preset.id);
  write(slug, { presets: [...presets, preset], selectedId: preset.id }, defaultCommand, yoloCommand);
  return preset;
}
export function deleteAgentCommand(slug: string, defaultCommand: string, id: string, yoloCommand?: string) {
  const state = readAgentCommandPresets(slug, defaultCommand, yoloCommand);
  write(slug, { presets: state.presets.filter(p => p.id !== id), selectedId: state.selectedId === id ? null : state.selectedId }, defaultCommand, yoloCommand);
}
/** A launch remembers its exact command without replacing other saved variants. */
export function rememberAgentCommand(slug: string, defaultCommand: string, command: string, yoloCommand?: string) {
  const trimmed = command.trim();
  const state = readAgentCommandPresets(slug, defaultCommand, yoloCommand);
  if (!trimmed || trimmed === defaultCommand.trim()) {
    selectAgentCommand(slug, defaultCommand, BUILTIN_NORMAL_PRESET_ID, yoloCommand);
    return;
  }
  if (yoloCommand?.trim() && trimmed === yoloCommand.trim()) {
    selectAgentCommand(slug, defaultCommand, BUILTIN_YOLO_PRESET_ID, yoloCommand);
    return;
  }
  const preset = state.presets.find(p => p.id === state.selectedId && p.command === trimmed) ?? state.presets.find(p => p.command === trimmed);
  if (preset) selectAgentCommand(slug, defaultCommand, preset.id, yoloCommand);
  else saveAgentCommand(slug, defaultCommand, { name: trimmed, command: trimmed }, yoloCommand);
}
function subscribe(callback: () => void) {
  window.addEventListener(CHANGED, callback);
  window.addEventListener('storage', callback);
  return () => { window.removeEventListener(CHANGED, callback); window.removeEventListener('storage', callback); };
}
export function useDefaultAgentMode(): DefaultAgentLaunchMode {
  useSyncExternalStore(subscribe, () => raw(DEFAULT_MODE_KEY), () => 'normal');
  return readDefaultAgentMode();
}
export function useAgentCommandPresets(slug: string, defaultCommand: string, yoloCommand?: string): AgentCommands {
  useSyncExternalStore(subscribe, () => `${raw(KEY)}\n${raw(LEGACY_COMMANDS_KEY)}\n${raw(DEFAULT_MODE_KEY)}`, () => '');
  return readAgentCommandPresets(slug, defaultCommand, yoloCommand);
}
