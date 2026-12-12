import { lazy, Suspense, useCallback, useEffect, useRef } from 'react';
import { captureReferenceInsertionScope } from '../sidebar/requestReferenceInsertion';
import { useCollaborationPanelDock } from '../../stores/useCollaborationPanelDock';
import { getSettings, uploadFiles } from '../../terminal/api';
import type { AndroidRecording } from '../../android/api';
import { insertAndroidPath, insertAndroidText, useAndroidRecordingDelivery } from '../../android/captureDelivery';
import { ANDROID_DOCK_GROUP } from './dockGroup';

const AndroidMirrorView = lazy(() => import('./AndroidMirrorView').then(module => ({ default: module.AndroidMirrorView })));
const RecordingSaveDialog = lazy(() => import('./RecordingSaveDialog').then(module => ({ default: module.RecordingSaveDialog })));

/** 分屏模式下由 App 顶层持有投屏实例，关闭侧栏不会中断分屏。 */
export function AndroidMirrorDock({ sessionId }: { sessionId?: string | null }) {
  const dock = useCollaborationPanelDock(state => state.docks[ANDROID_DOCK_GROUP]);
  const docked = Boolean(dock);
  const targetSession = dock?.sessionId ?? sessionId ?? null;
  const pending = useAndroidRecordingDelivery(state => state.pending);
  const first = pending[0];
  const insertScreenshot = useCallback(async (file: File, source?: HTMLElement) => {
    const inScope = captureReferenceInsertionScope(source);
    if (!targetSession) throw new Error('没有可接收截图的终端');
    const result = await uploadFiles('/tmp', [file]);
    const path = result.files[0]?.path;
    if (!path) throw new Error('截图上传未返回文件路径');
    if (!inScope()) throw new Error('截图尚未插入，请返回原投屏面板重试');
    await insertAndroidPath(path, targetSession, source);
  }, [targetSession]);
  const receiveRecording = useCallback((file: AndroidRecording) => {
    useAndroidRecordingDelivery.getState().enqueue(file, targetSession);
  }, [targetSession]);
  const hostReady = useCollaborationPanelDock(state => Boolean(state.hosts[ANDROID_DOCK_GROUP]));
  const restored = useRef(false);
  // 刷新后从服务端恢复上次的 dock 位置，效果与 agent 面板一致。
  useEffect(() => {
    if (restored.current) return;
    restored.current = true;
    void getSettings().then(settings => {
      const saved = settings.androidPanel?.docked;
      if (!saved) return;
      if (!useCollaborationPanelDock.getState().docks[ANDROID_DOCK_GROUP]) {
        useCollaborationPanelDock.getState().setDock(ANDROID_DOCK_GROUP, saved);
      }
    }).catch(() => { /* 读取失败则不恢复分屏 */ });
  }, []);
  return <Suspense fallback={null}>
    {docked && hostReady && <AndroidMirrorView sessionId={targetSession} dockOnly
      onInsertFile={targetSession ? insertScreenshot : undefined}
      onInsertPrompt={targetSession ? (text, source) => insertAndroidText(text, targetSession, source) : undefined}
      onRecordingComplete={receiveRecording} />}
    {first && <RecordingSaveDialog key={first.file.id} file={first.file} initialPath={first.initialPath}
      onInsert={(path, source) => first.insert ? first.insert(path, source) : insertAndroidPath(path, first.sessionId, source)}
      onDone={() => useAndroidRecordingDelivery.getState().remove(first.file.id)} />}
  </Suspense>;
}

