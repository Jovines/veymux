import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { commands, page } from 'vitest/browser';
import '../../../index.css';
import PersistentWorkspaces from './PersistentWorkspaces';
import { useCollaborationNavigation } from '../../stores/useCollaborationNavigation';
import { useSessionDirectoryStore } from '../../stores/useSessionDirectory';
import type { WorkspaceSnapshot } from '../../../server/workspaces/types';
const fixture = vi.hoisted(() => ({ data: { workspaces: [], runs: [], versions: [], timezone: 'UTC' } as WorkspaceSnapshot, fail: false, calls: [] as string[] }));
vi.mock('../../federation/browserIntegration', async original => ({ ...await original<typeof import('../../federation/browserIntegration')>(), savedConnection: () => null, getActiveClient: async () => ({ fetch: (path: string, init?: RequestInit) => fetch(path, init) }) }));
vi.mock('../../terminal/api', async original => ({ ...await original<typeof import('../../terminal/api')>(), operationsRequest: async (url: string, init?: RequestInit) => {
  fixture.calls.push(url); if(fixture.fail) throw new Error('连接已断开'); const b=init?.body?JSON.parse(String(init.body)):{};
  if(!init)return structuredClone(fixture.data);
  if(url==='/workspaces') { const workspace={...b,id:'workspace-demo',directory:'/tmp/workspace-demo/work',revision:1,createdAt:Date.now(),currentVersionId:null,nextRunAt:null};fixture.data.workspaces.push(workspace);return {workspace}; }
  if(url.endsWith('/config')) { const w=fixture.data.workspaces[0];Object.assign(w,b,{revision:w.revision+1});return {workspace:w}; }
  if(url.endsWith('/restore')) { fixture.data.workspaces[0].currentVersionId=b.versionId;return {ok:true}; }
  if(url.endsWith('/report')) { Object.assign(fixture.data.runs[0],{status:b.status,summary:b.summary,finishedAt:Date.now()});return {}; }
  if(url.endsWith('/run')) { fixture.data.runs.push({id:'run-demo',workspaceId:'workspace-demo',sessionId:'test-session',key:'demo',status:'delivered',startedAt:Date.now(),finishedAt:null,summary:'',versionId:null});return {run:fixture.data.runs[0]}; }
  throw new Error('Unexpected request');
} }));
let root:Root;
beforeEach(async()=>{
  useCollaborationNavigation.getState().selectWorkspace(null);
  fixture.data={workspaces:[],runs:[],versions:[],timezone:'UTC'};fixture.fail=false;fixture.calls=[];
  useSessionDirectoryStore.getState().replace([{sessionId:'test-session',name:'Example',customName:true,cwd:'/path/to/project',lastActivity:1}]);
  await commands.filePreviewPolicy('desktop');
  vi.stubGlobal('fetch',vi.fn(async(input:RequestInfo|URL)=>{ const url=String(input);const token='abcdef0123456789abcdef0123456789';if(!url.includes(token))return new Response(null,{status:302,headers:{location:url.replace('/preview/',`/preview/${token}/`)}});return new Response('<!doctype html><h1>Published report</h1><button onclick="this.textContent=\'Done\'">Try</button>',{headers:{'content-type':'text/html'}}); }));
});
afterEach(()=>{root?.unmount();vi.unstubAllGlobals();document.body.replaceChildren();});
function mount(){const host=document.createElement('div');host.style.height='100dvh';document.body.append(host);root=createRoot(host);root.render(<PersistentWorkspaces activeSessionId="test-session" onOpenSidebar={()=>{}}/>);}
for(const width of [1440,390])it(`creates, dispatches, fences cancellation and configures a workspace at ${width}px`,async()=>{
 await page.viewport(width,844);mount();await page.getByRole('button',{name:'新建',exact:true}).click();
 await page.getByLabelText('名称',{exact:true}).fill('持续研究');await page.getByLabelText('希望持续完成什么',{exact:true}).fill('整理来源并发布一份 HTML 报告');
 await page.getByRole('button',{name:'创建工作空间',exact:true}).click();await expect.element(page.getByText('准备好第一份成果')).toBeVisible();
 await page.getByRole('button',{name:'执行一次',exact:true}).click();await expect.element(page.getByRole('heading',{name:'等待回报',exact:true})).toBeVisible();
 await expect.element(page.getByRole('button',{name:'等待回报',exact:true})).toBeDisabled();
 await page.getByText('结束这一轮',{exact:true}).click();await page.getByRole('button',{name:'结束本轮',exact:true}).click();await expect.element(page.getByText('本轮已结束',{exact:true})).toBeVisible();
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByText('定时更新',{exact:true}).click();await page.getByLabelText('触发方式',{exact:true}).selectOptions('daily');await page.getByLabelText('服务时区时间',{exact:true}).fill('10:30');await page.getByRole('button',{name:'保存设置',exact:true}).click();
 await page.getByRole('button',{name:'设置',exact:true}).click();await page.getByRole('button',{name:'暂停计划',exact:true}).click();await expect.element(page.getByRole('button',{name:'恢复计划',exact:true})).toBeVisible();
 expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
 expect(fixture.data.workspaces[0].schedule).toMatchObject({kind:'daily',time:'10:30'});
});
it('shows a published HTML frame and supports selecting and restoring old versions',async()=>{
 fixture.data.workspaces.push({id:'workspace-demo',name:'Report',goal:'Research',sessionId:'test-session',directory:'/tmp/workspace-demo/work',revision:1,createdAt:1,currentVersionId:'v2',schedule:null,enabled:true,nextRunAt:null});
 fixture.data.versions.push(...['v1','v2'].map((id,i)=>({id,workspaceId:'workspace-demo',runId:`r${i}`,createdAt:i+1,summary:`Version ${i+1}`,path:`/tmp/workspace-demo/${id}/index.html`,digest:id})));
 await page.viewport(390,844);mount();await page.getByRole('button',{name:/Report/}).click();
 await expect.poll(()=>document.querySelector('iframe')?.getAttribute('sandbox')).toBe('allow-scripts');
 await expect.poll(async()=>(await commands.filePreviewAction('state'))?.text).toContain('Published report');
 await page.getByRole('tab',{name:/版本.*2/}).click();await page.getByRole('button',{name:'设为当前',exact:true}).click();expect(fixture.data.workspaces[0].currentVersionId).toBe('v1');
 await page.getByRole('tab',{name:'成果',exact:true}).click();await expect.poll(()=>document.querySelector('iframe')).not.toBeNull();
 await expect.poll(async()=>(await commands.filePreviewAction('state'))?.text).toContain('Published report');
 root.unmount();document.body.replaceChildren();mount();
 await expect.element(page.getByRole('heading',{name:'Report',exact:true})).toBeVisible();
 await expect.poll(async()=>(await commands.filePreviewAction('state'))?.text).toContain('Published report');
});
it('shows disconnected state and recovers through retry',async()=>{fixture.fail=true;mount();await expect.element(page.getByText('连接已断开',{exact:false})).toBeVisible();fixture.fail=false;await page.getByRole('button',{name:'重新加载',exact:true}).click();await expect.element(page.getByText('从一件想持续做的事开始')).toBeVisible();});
it('filters attention, searches goals, and exposes failure recovery',async()=>{
 for(const [id,name,goal] of [['a','Research','Source comparison'],['b','Weekly report','Project changes']])fixture.data.workspaces.push({id,name,goal,sessionId:'test-session',directory:'/tmp/example/work',revision:1,createdAt:1,currentVersionId:null,schedule:null,enabled:true,nextRunAt:null});
 fixture.data.runs.push({id:'failed-run',workspaceId:'b',sessionId:'test-session',key:'example',status:'failed',startedAt:2,finishedAt:3,summary:'Source unavailable',versionId:null});
 await page.viewport(390,844);mount();await page.getByRole('button',{name:/需处理/}).click();
 await expect.element(page.getByRole('button',{name:/Research/})).not.toBeInTheDocument();
 await page.getByRole('button',{name:/全部/}).click();await page.getByLabelText('搜索工作空间').fill('source comparison');
 await expect.element(page.getByRole('button',{name:/Research/})).toBeVisible();await expect.element(page.getByRole('button',{name:/Weekly report/})).not.toBeInTheDocument();
 await page.getByLabelText('搜索工作空间').fill('');await page.getByRole('button',{name:/Weekly report/}).click();await page.getByRole('button',{name:'查看原因'}).click();
 await expect.element(page.getByRole('button',{name:'查看关联会话'})).toBeVisible();await page.getByRole('button',{name:'检查执行设置'}).click();await expect.element(page.getByRole('dialog')).toBeVisible();
});
it('offers editable examples and keeps the submit action visible on a short mobile screen',async()=>{
 await page.viewport(390,640);mount();await page.getByRole('button',{name:'新建',exact:true}).click();await page.getByRole('button',{name:'技术简报',exact:true}).click();
 await expect.element(page.getByLabelText('名称',{exact:true})).toHaveValue('技术简报');
 const submit=Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='创建工作空间')!;
 expect(submit.getBoundingClientRect().bottom).toBeLessThanOrEqual(640);expect(submit.getBoundingClientRect().top).toBeGreaterThan(0);
 await page.getByRole('button',{name:'取消',exact:true}).click();expect(fixture.data.workspaces).toHaveLength(0);
});
it('keeps an interactive result mounted when polling discovers a new publication',async()=>{
 fixture.data.workspaces.push({id:'workspace-demo',name:'Stable report',goal:'Research',sessionId:'test-session',directory:'/tmp/example/work',revision:1,createdAt:1,currentVersionId:'v1',schedule:null,enabled:true,nextRunAt:null});
 fixture.data.versions.push({id:'v1',workspaceId:'workspace-demo',runId:'r1',createdAt:1,summary:'First',path:'/tmp/example/v1/index.html',digest:'v1'});
 await page.viewport(390,844);mount();await page.getByRole('button',{name:/Stable report/}).click();await expect.poll(async()=>(await commands.filePreviewAction('state'))?.text).toContain('Published report');
 const original=document.querySelector('iframe');const section=document.querySelector('[aria-label="持续工作空间"]')!;
 expect(document.querySelector('[data-html-preview-frame]')!.getBoundingClientRect().top-section.getBoundingClientRect().top).toBeLessThanOrEqual(120);
 fixture.data.versions.push({id:'v2',workspaceId:'workspace-demo',runId:'r2',createdAt:2,summary:'Second',path:'/tmp/example/v2/index.html',digest:'v2'});fixture.data.workspaces[0].currentVersionId='v2';
 await expect.element(page.getByRole('button',{name:'查看最新成果'}),{timeout:8000}).toBeVisible();expect(document.querySelector('iframe')).toBe(original);
 await page.getByRole('button',{name:'查看最新成果'}).click();await expect.poll(()=>document.querySelector('iframe')).not.toBe(original);
 await expect.poll(async()=>(await commands.filePreviewAction('state'))?.text).toContain('Published report');
});
