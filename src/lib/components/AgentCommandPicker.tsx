import { useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Plus, Trash2, Zap } from 'lucide-react';
import { useI18n } from '../i18n';
import { useKeyboardLayer } from '../hooks/useKeyboardLayer';
import {
  BUILTIN_NORMAL_PRESET_ID,
  BUILTIN_YOLO_PRESET_ID,
  deleteAgentCommand,
  saveAgentCommand,
  selectAgentCommand,
  setDefaultAgentMode,
  useAgentCommandPresets,
  useDefaultAgentMode,
} from '../terminal/launchCommands';
import type { AgentLauncherInfo } from '../terminal/api';

const field = 'min-h-11 w-full min-w-0 rounded-lg border border-border/40 bg-surface-2 px-3 py-2 text-base text-foreground outline-none focus:border-primary sm:text-sm';
export function AgentCommandPicker({ agent, value, onChange }: { agent: Pick<AgentLauncherInfo, 'slug' | 'command' | 'yoloCommand'>; value: string; onChange: (command: string) => void }) {
  const { t } = useI18n(), id = useId(), dialogRef = useRef<HTMLElement>(null), groupRef = useRef<HTMLDivElement>(null);
  const yoloCommand = agent.yoloCommand?.trim() || undefined;
  const defaultMode = useDefaultAgentMode();
  const { presets, selectedId } = useAgentCommandPresets(agent.slug, agent.command, yoloCommand);
  const trimmedValue = value.trim();
  const isYolo = !!yoloCommand && (trimmedValue === yoloCommand || (!trimmedValue && (selectedId === BUILTIN_YOLO_PRESET_ID || (selectedId === null && defaultMode === 'yolo'))));
  const isNormal = !isYolo && (!trimmedValue || trimmedValue === agent.command.trim());
  const matched = isNormal || isYolo ? undefined
    : presets.find(p => p.id === selectedId && p.command === trimmedValue) ?? presets.find(p => p.command === trimmedValue);
  const [draft, setDraft] = useState<{ id?: string; name: string; command: string } | null>(null);
  const [error, setError] = useState(false);
  const close = () => { setDraft(null); setError(false); };
  useKeyboardLayer(dialogRef, !!draft, close, () => groupRef.current?.querySelector<HTMLElement>('button[aria-checked="true"]') ?? groupRef.current);
  const selection = matched?.id ?? (isYolo ? BUILTIN_YOLO_PRESET_ID : isNormal ? BUILTIN_NORMAL_PRESET_ID : '__current__');
  const choose = (next: string) => {
    setError(false);
    if (next === '__new__') { setDraft({ name: '', command: value || agent.command }); return; }
    if (next === BUILTIN_YOLO_PRESET_ID && yoloCommand) {
      onChange(yoloCommand);
      try { selectAgentCommand(agent.slug, agent.command, BUILTIN_YOLO_PRESET_ID, yoloCommand); } catch { setError(true); }
      return;
    }
    if (next === BUILTIN_NORMAL_PRESET_ID) {
      onChange(agent.command);
      try { selectAgentCommand(agent.slug, agent.command, BUILTIN_NORMAL_PRESET_ID, yoloCommand); } catch { setError(true); }
      return;
    }
    const preset = presets.find(p => p.id === next);
    onChange(preset?.command ?? agent.command);
    try { selectAgentCommand(agent.slug, agent.command, preset?.id ?? null, yoloCommand); } catch { setError(true); }
  };
  const showDefaultModeHint = !!yoloCommand && (
    (selection === BUILTIN_YOLO_PRESET_ID && defaultMode !== 'yolo')
    || (selection === BUILTIN_NORMAL_PRESET_ID && defaultMode !== 'normal')
  );
  const defaultModeLabel = defaultMode === 'yolo' ? t('sidebar.agentModeYolo') : t('sidebar.agentModeNormal');
  const makeDefaultMode = () => {
    const nextMode = selection === BUILTIN_YOLO_PRESET_ID ? 'yolo' : 'normal';
    try { setDefaultAgentMode(nextMode); setError(false); } catch { setError(true); }
  };
  return <div className="min-w-0 space-y-1.5 text-sm">
    <div className="flex items-center justify-between gap-2">
      <span id={`${id}-label`} className="text-[11px] text-muted-foreground">{t('sidebar.commandPreset')}</span>
      <button type="button" className="min-h-8 shrink-0 px-1 text-xs text-muted-foreground hover:text-foreground" onClick={() => { setError(false); setDraft({ id: matched?.id, name: matched?.name ?? '', command: value || agent.command }); }}>{t('sidebar.changeStartupCommand')}</button>
    </div>
    <div ref={groupRef} role="radiogroup" aria-labelledby={`${id}-label`} className="flex flex-wrap items-center gap-1">
      <button type="button" role="radio" aria-checked={selection === BUILTIN_NORMAL_PRESET_ID} onClick={() => choose(BUILTIN_NORMAL_PRESET_ID)}
        className={`inline-flex min-h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium transition ${selection === BUILTIN_NORMAL_PRESET_ID ? 'bg-surface-2 text-foreground ring-1 ring-inset ring-primary/50' : 'bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground'}`}>
        <span>{t('sidebar.agentModeNormal')}</span>
        {yoloCommand && defaultMode === 'normal' && <span className="text-[9px] font-normal text-muted-foreground">{t('sidebar.defaultAgent')}</span>}
      </button>
      {yoloCommand && <button type="button" role="radio" aria-checked={selection === BUILTIN_YOLO_PRESET_ID} title={t('sidebar.agentModeYoloHint')} onClick={() => choose(BUILTIN_YOLO_PRESET_ID)}
        className={`inline-flex min-h-8 items-center gap-1 rounded-md px-2.5 text-xs font-medium transition ${selection === BUILTIN_YOLO_PRESET_ID ? 'bg-surface-2 text-[var(--warning)] ring-1 ring-inset ring-[var(--warning)]/50' : 'bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground'}`}>
        <Zap size={12} className="shrink-0" />
        <span>{t('sidebar.agentModeYolo')}</span>
        {defaultMode === 'yolo' && <span className="text-[9px] font-normal text-muted-foreground">{t('sidebar.defaultAgent')}</span>}
      </button>}
      {presets.map(p => {
        const selected = selection === p.id;
        return <span key={p.id} className="inline-flex max-w-full items-center gap-0.5">
          <button type="button" role="radio" aria-checked={selected} title={p.command} onClick={() => choose(p.id)}
            className={`inline-flex min-h-8 max-w-[11rem] items-center rounded-md px-2.5 text-xs font-medium transition ${selected ? 'bg-surface-2 text-foreground ring-1 ring-inset ring-primary/50' : 'bg-surface text-muted-foreground hover:bg-surface-2 hover:text-foreground'}`}>
            <span className="truncate">{p.name}</span>
          </button>
          {selected && <button type="button" aria-label={t('sidebar.deleteStartupCommand')} title={t('sidebar.deleteStartupCommand')}
            className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-surface-2 hover:text-destructive"
            onClick={() => {
              try {
                deleteAgentCommand(agent.slug, agent.command, p.id, yoloCommand);
                onChange(defaultMode === 'yolo' && yoloCommand ? yoloCommand : agent.command);
                setError(false);
              } catch { setError(true); }
            }}><Trash2 size={14} /></button>}
        </span>;
      })}
      {selection === '__current__' && <button type="button" role="radio" aria-checked title={trimmedValue}
        className="inline-flex min-h-8 max-w-[11rem] items-center rounded-md bg-surface-2 px-2.5 text-xs font-medium text-foreground ring-1 ring-inset ring-primary/50">
        <span className="truncate">{t('sidebar.currentAgentCommand')}</span>
      </button>}
      <button type="button" onClick={() => choose('__new__')}
        className="inline-flex min-h-8 items-center gap-0.5 rounded-md bg-surface px-2 text-xs font-medium text-muted-foreground transition hover:bg-surface-2 hover:text-foreground">
        <Plus size={12} className="shrink-0" />
        <span>{t('sidebar.addAgentCommand')}</span>
      </button>
    </div>
    {showDefaultModeHint && <div className="flex min-h-7 items-center justify-between gap-2 px-0.5 text-[10px]">
      <span className="truncate text-muted-foreground">{t('sidebar.currentDefaultMode', { mode: defaultModeLabel })}</span>
      <button type="button" onClick={makeDefaultMode} className="shrink-0 rounded-md px-2 py-1 font-medium text-primary transition hover:bg-primary/10">{t('sidebar.makeDefault')}</button>
    </div>}
    {selection === BUILTIN_YOLO_PRESET_ID && yoloCommand && <p className="flex items-center gap-1 text-[11px] text-[var(--warning)]" title={`${t('sidebar.agentModeYoloHint')}: ${yoloCommand}`}><Zap size={11} className="shrink-0" /><span className="truncate font-mono">{yoloCommand}</span></p>}
    {matched && <p className="truncate font-mono text-[11px] text-muted-foreground" title={matched.command}>{matched.command}</p>}
    {error && !draft && <p role="alert" className="text-xs text-destructive">{t('sidebar.saveStartupCommandFailed')}</p>}
    {draft && createPortal(<div data-sidebar-composer-popover="sidebar-launch-options">
      <button type="button" className="fixed inset-0 z-modal-backdrop bg-[var(--app-backdrop)] backdrop-blur-sm" onClick={close} aria-label={t('common.cancel')} />
      <section ref={dialogRef} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={`${id}-title`}
        className="fixed bottom-[max(0.75rem,env(safe-area-inset-bottom,0px))] left-3 right-3 z-modal-panel flex max-h-[calc(100svh-2rem)] flex-col overflow-hidden rounded-2xl border border-border/30 bg-surface text-foreground shadow-xl sm:bottom-auto sm:left-1/2 sm:right-auto sm:top-1/2 sm:w-[28rem] sm:max-w-[calc(100vw-2rem)] sm:-translate-x-1/2 sm:-translate-y-1/2">
        <header className="shrink-0 border-b border-border/20 px-5 py-4"><h2 id={`${id}-title`} className="text-base font-semibold">{t('sidebar.customStartupCommand')}</h2></header>
        <form className="flex min-h-0 flex-col" onSubmit={e => {
          e.preventDefault(); e.stopPropagation();
          try { const saved = saveAgentCommand(agent.slug, agent.command, draft, yoloCommand); onChange(saved.command); close(); } catch { setError(true); }
        }}>
          <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain px-5 py-4">
            <label className="block space-y-2 text-sm text-muted-foreground">{t('sidebar.commandPresetName')}<input className={field} maxLength={80} value={draft.name} placeholder={t('sidebar.commandPresetName')} onChange={e => setDraft({ ...draft, name: e.target.value })} /></label>
            <label className="block space-y-2 text-sm text-muted-foreground">{t('sidebar.startupCommand')}<input required className={`${field} font-mono`} value={draft.command} placeholder={agent.command} autoCapitalize="none" autoCorrect="off" autoComplete="off" spellCheck={false} onChange={e => { setDraft({ ...draft, command: e.target.value }); setError(false); }} /></label>
            <p className="text-xs leading-6 text-muted-foreground">{t('sidebar.sharedAgentCommandsHint')}</p>
            {error && <p role="alert" className="text-sm text-destructive">{t('sidebar.saveStartupCommandFailed')}</p>}
          </div>
          <footer className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border/20 px-4 py-3">
            {draft.id && <button type="button" className="mr-auto min-h-11 px-2 text-xs text-muted-foreground hover:text-destructive" onClick={() => {
              try {
                deleteAgentCommand(agent.slug, agent.command, draft.id!, yoloCommand);
                onChange(defaultMode === 'yolo' && yoloCommand ? yoloCommand : agent.command);
                close();
              } catch { setError(true); }
            }}>{t('sidebar.deleteStartupCommand')}</button>}
            <button type="button" onClick={close} className="min-h-11 rounded-lg px-3 text-sm text-muted-foreground hover:bg-surface-2">{t('common.cancel')}</button>
            <button type="submit" disabled={!draft.command.trim()} className="min-h-11 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground disabled:opacity-40">{t('sidebar.saveStartupCommand')}</button>
          </footer>
        </form>
      </section>
    </div>, document.body)}
  </div>;
}
