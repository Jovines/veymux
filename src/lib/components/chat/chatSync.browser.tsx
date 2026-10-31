import { afterEach, expect, it, vi } from 'vitest';
import { page } from 'vitest/browser';
import { createRoot, type Root } from 'react-dom/client';
import { SessionChatView } from './SessionChatView';
import { useTerminalStore } from '../../stores/useTerminalStore';
import { clearChatSnapshots } from './chatSnapshot';
import { clearChatViewingUpdates } from './chatViewedMessages';
import '../../../index.css';
const renderer = vi.hoisted(() => ({ load: vi.fn(), get: vi.fn() }));
vi.mock('./chatRenderers', () => ({ loadChatRichContent: renderer.load, getChatRichContent: renderer.get }));
let root: Root | undefined;
afterEach(() => {
  root?.unmount(); root = undefined; clearChatSnapshots(); clearChatViewingUpdates();
  useTerminalStore.getState().clearAllTerminalSessions();
  renderer.load.mockReset(); renderer.get.mockReset(); vi.unstubAllGlobals();
  document.body.replaceChildren(); sessionStorage.clear(); localStorage.clear();
});
it.each([1280,390])('keeps received prose usable during delayed interactive loading at width %i', async width => {
  await page.viewport(width,844);
  let ready!: () => void;
  renderer.load.mockReturnValue(new Promise<void>(resolve => { ready = resolve; }));
  renderer.get.mockReturnValue(undefined);
  const id = `slow-rich-${width}`;
  const messages = [
    {id:'rich',role:'assistant',content:'交互消息说明',createdAt:1,status:'stored',ui:{version:1,code:'example'}},
    {id:'plain',role:'assistant',content:'后续文字已到达，可以直接阅读。',createdAt:2,status:'stored'},
  ];
  const seen = new Set<string>();
  const index = () => ({conversationId:'conversation',messageIds:messages.map(message=>message.id),viewedMessageIds:[...seen]});
  useTerminalStore.getState().setSessionChatIndex(id,index());
  vi.stubGlobal('fetch',vi.fn(async (url:unknown,init?:RequestInit) => {
    if(String(url).endsWith('/viewed')) {
      for(const messageId of JSON.parse(String(init?.body)).messageIds)seen.add(messageId);
      return Response.json({chatIndex:index()});
    }
    return Response.json({agentAvailable:true,chatIndex:index(),messages,page:{hasOlder:false,hasNewer:false,mode:'latest'}});
  }));
  const host=document.createElement('main');host.style.cssText='height:100vh;display:flex;flex-direction:column';document.body.append(host);
  root=createRoot(host);root.render(<SessionChatView sessionId={id} onTerminal={()=>{}} />);
  await expect.element(page.getByText('正在加载交互内容…')).toBeVisible();
  await expect.element(page.getByText('后续文字已到达，可以直接阅读。')).toBeVisible();
  await page.getByRole('textbox').fill('继续输入不会被加载挡住');
  await new Promise(resolve=>setTimeout(resolve,650));
  expect(seen.has('rich')).toBe(false);
  renderer.get.mockReturnValue(()=> <button type="button" onClick={event=>{event.currentTarget.textContent='操作完成';}}>选择结果</button>);
  ready();
  await page.getByRole('button',{name:'选择结果'}).click();
  await expect.element(page.getByRole('button',{name:'操作完成'})).toBeVisible();
  await expect.element(page.getByRole('textbox')).toHaveTextContent('继续输入不会被加载挡住');
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width+1);
  await page.screenshot({path:`/tmp/veymux-chat-sync-${width}.png`});
});
