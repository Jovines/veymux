import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowLeft, Menu, Plus, Play, Settings, Maximize2, MessageSquare, Search, ArrowUpRight, Layers, Clock, Check, AlertCircle, X } from 'lucide-react';
import { operationsRequest, buildHtmlPreviewUrl } from '../../terminal/api';
import { HtmlPreviewFrame, type HtmlPreviewFrameHandle } from '../sidebar/HtmlPreviewFrame';
import { useSessionDirectory } from '../../stores/useSessionDirectory';
import { useCollaborationNavigation } from '../../stores/useCollaborationNavigation';
import { savedConnection, SECURE_STATE_EVENT } from '../../federation/browserIntegration';
import { startVisiblePolling } from '../sidebar/startVisiblePolling';
import type { PersistentWorkspace, WorkspaceSnapshot } from '../../../server/workspaces/types';
import { planLabel, shortTime, runLabels as status } from './workspacePresentation';
const quiet = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg px-3 text-sm text-muted-foreground hover:bg-surface-2 hover:text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const primary = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg bg-primary px-3 text-sm font-medium text-primary-foreground hover:opacity-90 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring';
const button = 'inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-lg border border-border px-3 text-sm hover:bg-surface-2 disabled:opacity-40';
const field = 'mt-1 min-h-11 w-full rounded-lg border border-border bg-surface p-2 text-sm';
const request = <T,>(suffix = '', body?: unknown) => operationsRequest<T>(`/workspaces${suffix}`, body === undefined ? undefined : { method: 'POST', body: JSON.stringify(body) });
const stamp = (v: number | null) => v ? new Date(v).toLocaleString() : '—';
const WORKSPACE_EXAMPLES: ReadonlyArray<readonly [string, string]> = [
  ['旅行观察', '持续观察合适的旅行方案，保存历史与来源，并发布便于比较的成果页。'],
  ['技术简报', '定期整理我关注的技术进展，附原始来源，持续更新简报页面。'],
  ['项目周报', '根据项目的实际变化整理周报，保留验证依据和需要处理的事项。'],
];
export default function PersistentWorkspaces({ activeSessionId, onOpenSidebar, leftSidebarVisible = false }: { activeSessionId: string | null; onOpenSidebar: () => void; leftSidebarVisible?: boolean }) {
  const directory = useSessionDirectory();
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const selected = useCollaborationNavigation(state => state.workspaceId);
  const select = useCollaborationNavigation(state => state.selectWorkspace);
  const [tab, setTab] = useState<'result' | 'history' | 'runs'>('result'), [versionId, setVersion] = useState<string | null>(null);
  const [query, setQuery] = useState(''), [filter, setFilter] = useState<'all' | 'attention' | 'published'>('all');
  const [loadError, setLoadError] = useState('');
  const [error, setError] = useState(''), [notice, setNotice] = useState(''), [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<PersistentWorkspace | 'new' | null>(null);
  const [name, setName] = useState(''), [goal, setGoal] = useState(''), [session, setSession] = useState(''), [frequency, setFrequency] = useState('manual'), [time, setTime] = useState('09:00');
  const dialog = useRef<HTMLDialogElement>(null), frame = useRef<HtmlPreviewFrameHandle>(null), mounted = useRef(true), fetching = useRef(false), pending = useRef(false), generation = useRef(0);
  const service = useRef(savedConnection()?.targetPeerId);
  const current = () => mounted.current && service.current === savedConnection()?.targetPeerId;
  const refresh = useCallback(async (force = false) => {
    if (fetching.current && !force) return; fetching.current = true; const sequence = ++generation.current;
    try { const data = await request<WorkspaceSnapshot>(); if (current() && sequence === generation.current) { setSnapshot(data); setLoadError(''); } }
    catch (e) { if (current() && sequence === generation.current) setLoadError(e instanceof Error ? e.message : '加载失败，请重试'); }
    finally { if (sequence === generation.current) fetching.current = false; }
  }, []);
  useEffect(() => {
    mounted.current = true;
    const stop = startVisiblePolling(() => { void refresh(); }, 5000);
    const change = () => { if (!current()) { useCollaborationNavigation.getState().selectWorkspace(null); useCollaborationNavigation.getState().terminal(); } };
    window.addEventListener(SECURE_STATE_EVENT, change);
    return () => { mounted.current = false; stop(); window.removeEventListener(SECURE_STATE_EVENT, change); };
  }, [refresh]);
  useEffect(() => { if (editing) dialog.current?.showModal(); else dialog.current?.close(); }, [editing]);
  const act = async (fn: () => Promise<void>) => {
    if (pending.current || !current()) return; pending.current = true; setBusy(true); setError(''); setNotice('');
    try { await fn(); if (current()) await refresh(true); } catch (e) { if (current()) setError(e instanceof Error ? e.message : '操作失败，请重试'); }
    finally { pending.current = false; if (current()) setBusy(false); }
  };
  const w = snapshot?.workspaces.find(w => w.id === selected);
  const versions = snapshot?.versions.filter(v => v.workspaceId === selected).sort((a, b) => b.createdAt - a.createdAt) ?? [];
  const runs = snapshot?.runs.filter(r => r.workspaceId === selected).sort((a, b) => b.startedAt - a.startedAt) ?? [];
  const active = runs.find(r => r.status === 'dispatching' || r.status === 'delivered');
  const version = versions.find(v => v.id === (versionId ?? w?.currentVersionId));
  useEffect(() => { if (!versionId && w?.currentVersionId) setVersion(w.currentVersionId); }, [w?.currentVersionId, versionId]);
  useEffect(() => { if (!notice) return; const timer = window.setTimeout(() => setNotice(''), 5000); return () => window.clearTimeout(timer); }, [notice]);
  const edit = (item?: PersistentWorkspace, preset?: readonly [string, string]) => { setName(preset?.[0] ?? item?.name ?? ''); setGoal(preset?.[1] ?? item?.goal ?? ''); setSession(item?.sessionId ?? activeSessionId ?? directory[0]?.sessionId ?? ''); setFrequency(item?.schedule?.kind ?? 'manual'); setTime(item?.schedule?.kind === 'daily' ? item.schedule.time : item?.schedule?.kind === 'interval' ? String(item.schedule.everyMinutes) : '09:00'); setEditing(item ?? 'new'); setError(''); };
  const pick = (id: string) => { select(id); setVersion(null); setTab('result'); setNotice(''); };
  const save = async (event: React.FormEvent) => {
    event.preventDefault(); const old = editing === 'new' ? null : editing;
    await act(async () => { const data = await request<{ workspace: PersistentWorkspace }>(old ? `/${old.id}/config` : '', { name, goal, sessionId: session, revision: old?.revision, enabled: old?.schedule ? old.enabled : true, schedule: frequency === 'manual' ? null : frequency === 'daily' ? { kind: 'daily', time, weekdays: [0,1,2,3,4,5,6] } : { kind: 'interval', everyMinutes: Number(time) } }); if (current()) { setEditing(null); pick(data.workspace.id); setNotice(old ? '设置已保存' : '已创建，点击「执行一次」开始。'); } });
  };
  const latest = runs[0];
  const needsAttention = latest?.status === 'failed';
  const openSession = () => { if (w) window.dispatchEvent(new CustomEvent('switch-terminal-session', { detail: w.sessionId })); };
  const start = () => void act(async () => {
    await request(`/${w!.id}/run`, { idempotencyKey: crypto.randomUUID() });
    setNotice('已发起，完成后成果会保存在这里。');
    if (!version) setTab('runs');
  });
  const overview = (snapshot?.workspaces ?? []).map(item => ({ item,
    run: snapshot?.runs.filter(r => r.workspaceId === item.id).sort((a,b) => b.startedAt-a.startedAt)[0],
    result: snapshot?.versions.find(v => v.id === item.currentVersionId),
  }));
  const shown = overview.filter(({ item, run, result }) =>
    (!query.trim() || `${item.name} ${item.goal}`.toLowerCase().includes(query.trim().toLowerCase()))
    && (filter === 'all' || (filter === 'attention' ? run?.status === 'failed' : !!result)));
  const formError = error || loadError;
  const setExample = (name: string, goal: string) => { setName(name); setGoal(goal); };

  return <section className="flex h-full min-h-0 w-full flex-col overflow-hidden bg-[var(--chrome-bg)] text-foreground" aria-label="持续工作空间">
    <header data-workspace-header className="flex min-h-16 shrink-0 items-center gap-1 px-2 sm:gap-2 sm:px-4">
      {(w || !leftSidebarVisible) && (
        <button className={quiet} aria-label={w ? '返回工作空间列表' : '打开侧栏'} title={w ? '所有工作空间' : '打开侧栏'} onClick={() => w ? select(null) : onOpenSidebar()}>{w ? <ArrowLeft size={18}/> : <Menu size={18}/>}</button>
      )}
      <div className="min-w-0 flex-1"><h1 className="truncate text-sm font-semibold sm:text-base">{w?.name ?? '工作空间'}</h1>
        <p className="truncate text-xs text-muted-foreground" title={w ? `${w.goal} · ${planLabel(w)} · ${snapshot?.timezone}` : undefined}>
          {w ? active ? status[active.status] : version ? `更新于 ${shortTime(version.createdAt)}` : '等待首次成果' : '目标、成果与每一次更新'}
        </p>
      </div>
      {w ? <><button className={quiet} aria-label="继续对话" title="与执行 Agent 继续对话" onClick={openSession}><MessageSquare size={17}/><span className="hidden sm:inline">继续对话</span></button>
        <button disabled={busy || !!active} className={primary} title={active ? '本轮已投递，等待 Agent 回报；可在记录中查看' : '把目标发给关联的 Agent'} onClick={start}><Play size={14}/>{active ? '等待回报' : '执行一次'}</button></> :
        <><button className={quiet} onClick={() => useCollaborationNavigation.getState().terminal()}>会话</button><button className={primary} onClick={() => edit()}><Plus size={16}/>新建</button></>}
    </header>
    {(error || loadError) && !editing && <div role="alert" className="flex shrink-0 items-center gap-2 bg-surface-2 px-4 py-2 text-sm"><AlertCircle size={16} className="shrink-0 text-destructive"/><span className="min-w-0 flex-1 break-words">{error || loadError}</span><button className={quiet} onClick={() => { setError(''); void refresh(true); }}>重新加载</button></div>}
    {notice && <div role="status" className="flex shrink-0 items-center gap-2 px-4 py-2 text-xs text-primary"><Check size={14}/><span className="flex-1">{notice}</span><button aria-label="关闭提示" className="min-h-11 min-w-11" onClick={() => setNotice('')}><X size={14}/></button></div>}
    {!snapshot ? <div className="p-6 text-sm text-muted-foreground" role="status">{loadError ? '暂时无法加载工作空间，请重试。' : '正在加载工作空间…'}</div> : !w ?
      <div className="min-h-0 flex-1 overflow-auto px-4 pb-6 sm:px-6">
        {!snapshot.workspaces.length ? <div className="mx-auto max-w-xl py-10 sm:py-16"><Layers size={32} className="mb-5 text-primary"/><h2 className="text-2xl font-semibold">从一件想持续做的事开始</h2><p className="mb-6 mt-3 text-sm leading-6 text-muted-foreground">给 Agent 一个目标。每次完成后的成果，都留在这里。</p><div className="mb-6 flex flex-wrap gap-2">{WORKSPACE_EXAMPLES.map(([title, exampleGoal]) => <button key={title} type="button" onClick={() => edit(undefined, [title, exampleGoal])} className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-surface-2 px-3.5 py-1.5 text-xs font-medium text-foreground transition hover:bg-surface-elevated hover:text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><Plus size={12} className="text-primary" />{title}</button>)}</div><p className="text-sm text-muted-foreground">点击上方模板或右上角「新建」，选择一个 Agent 会话即可开始。</p></div> : <>
          <div className="mb-4 mt-2 flex flex-wrap items-center justify-between gap-3">
            <div className="flex gap-1" aria-label="筛选工作空间">{([['all','全部',overview.length],['attention','需处理',overview.filter(x=>x.run?.status==='failed').length],['published','有成果',overview.filter(x=>!!x.result).length]] as const).map(([value,label,count]) => <button key={value} aria-pressed={filter===value} className={`${quiet} ${filter===value?'bg-surface-2 text-foreground':''}`} onClick={()=>setFilter(value)}>{label}<span className="text-xs tabular-nums text-muted-foreground">{count}</span></button>)}</div>
            <label className="flex min-h-11 w-full items-center gap-2 rounded-lg bg-surface px-3 sm:w-60"><Search size={15} className="text-muted-foreground"/><input aria-label="搜索工作空间" type="search" value={query} onChange={e=>setQuery(e.target.value)} placeholder="搜索名称或目标" className="min-w-0 flex-1 bg-transparent py-2 text-sm outline-none focus-visible:ring-1 focus-visible:ring-ring"/></label>
          </div>
          {!shown.length && <div className="py-12 text-center"><p className="text-sm text-muted-foreground">{query ? '没有匹配的工作空间' : filter==='attention' ? '目前没有需要处理的事项' : '还没有发布成果的工作空间'}</p><button className={`${quiet} mt-3`} onClick={()=>{setQuery('');setFilter('all');}}>查看全部</button></div>}
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">{shown.map(({item,run,result})=><button key={item.id} onClick={()=>pick(item.id)} className="group flex min-w-0 flex-col rounded-xl border border-border/50 bg-surface p-4 text-left transition-colors hover:border-primary/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
            <div className="mb-3 flex w-full items-center justify-between gap-2"><span className={`inline-flex items-center gap-1.5 text-xs ${run?.status==='failed'?'text-destructive':run?.status==='delivered'||run?.status==='dispatching'?'text-primary':'text-muted-foreground'}`}><span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-current"/>{run?status[run.status]:'尚未执行'}</span><ArrowUpRight size={15} className="text-muted-foreground group-hover:text-primary"/></div>
            <h3 className="w-full truncate text-base font-semibold">{item.name}</h3><p className="mb-4 mt-1 line-clamp-2 min-h-10 text-sm text-muted-foreground">{run?.status==='failed'?run.summary:result?.summary||item.goal}</p>
            <div className="mt-auto flex w-full flex-wrap items-center justify-between gap-2 border-t border-border/30 pt-3 text-xs text-muted-foreground"><span>{result?`更新 ${shortTime(result.createdAt)}`:'等待首次成果'}</span><span className="inline-flex items-center gap-1"><Clock size={12}/>{planLabel(item)}</span></div>
          </button>)}</div>
        </>}
      </div> : <>
        <div className="flex shrink-0 items-center gap-1 border-b border-border/40 px-3" data-workspace-viewbar>
          <div className="flex min-w-0 flex-1 items-center gap-1" role="tablist" aria-label="工作空间内容">{(['result','history','runs'] as const).map(t=><button key={t} role="tab" aria-selected={tab===t} className={`${quiet} relative rounded-none border-b-2 ${tab===t?'border-primary text-foreground':'border-transparent'}`} onClick={()=>{setTab(t);if(t==='result')setVersion(w.currentVersionId);}}>{t==='result'?'成果':t==='history'?'版本':'记录'}{t!=='result'&&<span className="text-xs tabular-nums text-muted-foreground">{t==='history'?versions.length:runs.length}</span>}</button>)}</div>
          <button className={quiet} aria-label="设置" title={`${planLabel(w)} · 设置`} onClick={()=>edit(w)}><Settings size={16}/><span className="hidden lg:inline">{planLabel(w)}</span></button>
          {tab==='result'&&version&&<button className={quiet} aria-label="全屏成果" title="全屏成果" onClick={()=>void frame.current?.toggleFullscreen()}><Maximize2 size={16}/></button>}
        </div>
        {needsAttention&&tab==='result'&&<div className="flex shrink-0 flex-wrap items-center gap-2 bg-surface-2 px-4 py-2 text-xs"><AlertCircle size={14} className="text-destructive"/><span className="flex-1">最近一次更新未完成{version?'，仍显示上次成果':''}</span><button className={quiet} onClick={()=>setTab('runs')}>查看原因</button></div>}
        {tab==='result' ? version ? <div className="flex min-h-0 flex-1 flex-col">
          {version.id!==w.currentVersionId&&<div className="flex shrink-0 items-center justify-between gap-2 bg-surface-2 px-4 text-xs"><span>正在查看历史版本 · {shortTime(version.createdAt)}</span><button className={`${quiet} text-primary`} onClick={()=>setVersion(w.currentVersionId)}>查看最新成果</button></div>}
          <div className="min-h-0 flex-1"><HtmlPreviewFrame key={version.id} ref={frame} src={buildHtmlPreviewUrl(version.path)} title={`${w.name}成果`} exitFullscreenLabel="退出全屏"/></div>
        </div> : <div className="min-h-0 flex-1 overflow-auto p-6"><div className="mx-auto max-w-lg py-8 sm:py-14"><Layers size={32} className="mb-5 text-primary"/><h2 className="text-xl font-semibold">准备好第一份成果</h2><p className="mt-3 whitespace-pre-wrap text-sm leading-6 text-muted-foreground">{w.goal}</p><ol className="mt-6 space-y-4 text-sm"><li className="flex gap-3"><span className="text-primary">01</span><span>点击右上角「执行一次」</span></li><li className="flex gap-3"><span className="text-primary">02</span><span>Agent 接收目标，完成后发布成果</span></li><li className="flex gap-3"><span className="text-primary">03</span><span>回到这里，查看结果和历史版本</span></li></ol><button className={`${quiet} mt-6 px-0 text-primary`} onClick={openSession}><MessageSquare size={16}/>先与 Agent 讨论</button><details className="mt-5 text-xs text-muted-foreground"><summary className="min-h-11 cursor-pointer py-3">工作目录与发布方式</summary><p className="break-all">{w.directory}</p><p className="mt-2">CLI：veymux workspace --help</p></details></div></div> :
          <div className="min-h-0 flex-1 overflow-auto p-4 sm:p-6"><div className="mx-auto max-w-3xl space-y-3">{tab==='history' ? <>
            <p className="mb-4 text-xs text-muted-foreground">每次发布独立保存。切换展示版本不会删除历史。</p>{!versions.length&&<p className="py-8 text-sm text-muted-foreground">尚未发布版本。</p>}{versions.map((v,index)=><article key={v.id} className="rounded-xl border border-border/50 bg-surface p-4"><div className="flex items-start gap-3"><span className="pt-1 text-xs tabular-nums text-muted-foreground">{String(versions.length-index).padStart(2,'0')}</span><div className="min-w-0 flex-1"><div className="flex flex-wrap items-center gap-2"><h3 className="break-words text-sm font-medium">{v.summary}</h3>{v.id===w.currentVersionId&&<span className="rounded bg-primary/10 px-2 py-0.5 text-xs text-primary">当前展示</span>}</div><p className="mt-1 text-xs text-muted-foreground" title={stamp(v.createdAt)}>{shortTime(v.createdAt)}</p><div className="mt-3 flex flex-wrap gap-2"><button className={button} onClick={()=>{setVersion(v.id);setTab('result');}}>查看</button>{v.id!==w.currentVersionId&&<button disabled={busy} className={quiet} onClick={()=>void act(async()=>{await request(`/${w.id}/restore`,{versionId:v.id,expectedVersionId:w.currentVersionId});setVersion(v.id);setNotice('已切换展示版本，历史仍保留。');})}>设为当前</button>}</div></div></div></article>)}</> : <>
            {!runs.length&&<p className="py-8 text-sm text-muted-foreground">尚未执行。点击右上角「执行一次」开始。</p>}{runs.map(r=><article key={r.id} className="rounded-xl border border-border/50 bg-surface p-4"><div className="flex flex-wrap items-center justify-between gap-2"><h3 className={`flex items-center gap-2 text-sm font-medium ${r.status==='failed'?'text-destructive':''}`}>{r.status==='failed'?<AlertCircle size={15}/>:r.finishedAt?<Check size={15}/>:<Clock size={15}/>} {status[r.status]}</h3><span className="text-xs text-muted-foreground" title={stamp(r.startedAt)}>{shortTime(r.startedAt)}</span></div><p className="mt-2 whitespace-pre-wrap break-words text-sm leading-6 text-muted-foreground">{r.summary||'提示词已投递，等待 Agent 发布成果或回报结果。'}</p>{r.status==='failed'&&<div className="mt-3 flex flex-wrap gap-2"><button className={button} onClick={openSession}>查看关联会话</button><button className={quiet} onClick={()=>edit(w)}>检查执行设置</button></div>}{(r.status==='dispatching'||r.status==='delivered')&&<details className="mt-2 text-xs"><summary className="min-h-11 cursor-pointer py-3 text-muted-foreground">结束这一轮</summary><p className="mb-2 leading-6 text-muted-foreground">结束后拒绝本轮发布，不会终止原 Agent。请核对会话后再开始新一轮。</p><button disabled={busy} className={button} onClick={()=>void act(async()=>{await request(`/runs/${r.id}/report`,{status:'cancelled',summary:'用户结束本轮；原 Agent 未被终止'});})}>结束本轮</button></details>}</article>)}</>}</div></div>}
      </>}
    <dialog ref={dialog} aria-labelledby="workspace-form-title" onCancel={()=>setEditing(null)} onClose={()=>{if(!dialog.current?.open)setEditing(null);}} onClick={e=>{if(e.target===e.currentTarget){const rect=e.currentTarget.getBoundingClientRect();if(e.clientX<rect.left||e.clientX>rect.right||e.clientY<rect.top||e.clientY>rect.bottom)setEditing(null);}}} className="m-auto max-h-[90dvh] w-[min(560px,94vw)] overflow-hidden rounded-2xl border border-border bg-surface p-0 text-foreground backdrop:bg-[var(--app-backdrop)]">
      <form onSubmit={event=>void save(event)} className="flex max-h-[90dvh] flex-col">
        <div className="flex shrink-0 items-center justify-between px-5 py-3"><h2 id="workspace-form-title" className="text-lg font-semibold">{editing==='new'?'新建工作空间':'工作空间设置'}</h2><button type="button" className={quiet} onClick={()=>setEditing(null)}>取消</button></div>
        <div className="min-h-0 flex-1 overflow-auto px-5 pb-4">
          {editing==='new'&&<div className="mb-4"><p className="mb-2 text-xs text-muted-foreground">从一个例子开始，也可以自由填写</p><div className="flex flex-wrap gap-2">{WORKSPACE_EXAMPLES.map(([title,goal])=><button type="button" key={title} className="min-h-11 rounded-full bg-surface-2 px-3 text-xs hover:text-primary" onClick={()=>setExample(title,goal)}>{title}</button>)}</div></div>}
          <label className="block text-sm">名称<input required maxLength={120} value={name} onChange={e=>setName(e.target.value)} className={field} placeholder="例如：旅行观察"/></label>
          <label className="mt-3 block text-sm">希望持续完成什么<textarea required maxLength={20000} rows={3} value={goal} onChange={e=>setGoal(e.target.value)} className={field} placeholder="写下目标和偏好，方法交给 Agent。"/></label>
          <label className="mt-3 block text-sm">执行会话<select aria-label="执行会话" required className={field} value={session} onChange={e=>setSession(e.target.value)}><option value="">选择一个 Agent 会话</option>{!directory.some(s=>s.sessionId===session)&&session&&<option value={session}>原会话 · 当前不在目录中</option>}{directory.map(s=><option key={s.sessionId} value={s.sessionId}>{s.displayName}{s.displaySubtitle?` · ${s.displaySubtitle}`:''}</option>)}</select></label><p className="mt-1 text-xs text-muted-foreground">会话中需有运行中的 Agent；关闭网页后计划仍可执行。</p>
          <details key={editing==='new'?'new':editing?.id} open={editing!=='new'&&!!editing?.schedule} className="mt-3 rounded-lg bg-surface-2 px-3"><summary className="flex min-h-11 cursor-pointer items-center gap-2 text-sm"><Clock size={14}/><span className="flex-1">定时更新</span><span className="text-xs text-muted-foreground">{frequency==='manual'?'默认手动':frequency==='daily'?`每天 ${time}`:`每 ${time} 分钟`}</span></summary><div className="pb-3"><div className="grid grid-cols-2 gap-3"><label className="text-sm">触发方式<select aria-label="触发方式" className={field} value={frequency} onChange={e=>{setFrequency(e.target.value);setTime(e.target.value==='daily'?'09:00':'60');}}><option value="manual">手动</option><option value="daily">每天</option><option value="interval">固定间隔</option></select></label>{frequency!=='manual'&&<label className="text-sm">{frequency==='daily'?'服务时区时间':'间隔（分钟）'}<input className={field} required type={frequency==='daily'?'time':'number'} min={frequency==='interval'?1:undefined} max={frequency==='interval'?43200:undefined} value={time} onChange={e=>setTime(e.target.value)}/></label>}</div><p className="mt-2 text-xs text-muted-foreground">{snapshot?.timezone} · 服务与 Agent 需保持在线</p>{editing&&editing!=='new'&&editing.schedule&&<button type="button" disabled={busy} className={`${quiet} mt-2 px-0 text-primary`} onClick={()=>void act(async()=>{const data=await request<{workspace:PersistentWorkspace}>(`/${editing.id}/config`,{...editing,enabled:!editing.enabled});if(current()){setEditing(data.workspace);setNotice(data.workspace.enabled?'计划已恢复':'计划已暂停');}})}>{editing.enabled?'暂停计划':'恢复计划'}</button>}</div></details>
          {editing&&editing!=='new'&&<p className="mt-3 text-xs text-muted-foreground">{editing.enabled&&editing.schedule?`下一次：${stamp(editing.nextRunAt)}`:editing.schedule?'计划已暂停':'目前仅手动执行'}</p>}
          {formError&&editing&&<p role="alert" className="mt-3 text-sm text-destructive">{formError}</p>}
        </div>
        <div className="shrink-0 border-t border-border/40 p-4"><button disabled={busy} className={`${primary} w-full`} type="submit">{busy?'正在保存…':editing==='new'?'创建工作空间':'保存设置'}</button></div>
      </form>
    </dialog>
  </section>;
}
