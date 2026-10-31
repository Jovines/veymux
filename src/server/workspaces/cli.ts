import fs from 'node:fs';
import type { AutomationCliIO } from '../agent/automationCli.js';
export const WORKSPACE_HELP = `veymux workspace — persistent Agent workspaces
  list | show <workspace-id>
  create --name <name> --goal <goal> (--session <session-id> | --self) [--every <minutes>]
  run <workspace-id> --key <unique-request-id>
  publish <run-id> --file <standalone.html> --summary <summary>
  report <run-id> --status complete|failed|cancelled --summary <summary>
  restore <workspace-id> --version <version-id> --expected <current-version-id>
  --text prints readable JSON. Published HTML is immutable and sandboxed.
A workspace reuses the selected running Agent. Delivery is not completion.
Publish/report closes a run. Scheduling uses server time; overlapping runs are blocked.
Cancellation fences publication; it does not terminate the Agent process.`;
export async function executeWorkspaceCommand(argv: string[], io: AutomationCliIO): Promise<number> {
  try {
    if (!argv.length || argv.includes('--help') || argv[0] === 'help') { io.write(WORKSPACE_HELP); return 0; }
    const args = [...argv]; const action = args.shift(); const options: Record<string, string | boolean> = {}; const positions: string[] = [];
    while (args.length) { const a = args.shift()!; if (!a.startsWith('--')) { positions.push(a); continue; } const k = a.slice(2); if (k in options) throw new Error(`Duplicate --${k}`); if (['text', 'self'].includes(k)) options[k] = true; else { if (!['name','goal','session','every','key','file','summary','status','version','expected'].includes(k)) throw new Error(`Unknown --${k}`); const v = args.shift(); if (!v || v.startsWith('--')) throw new Error(`Missing --${k}`); options[k] = v; } }
    const id = positions[0]; if (positions.length > 1) throw new Error('Unexpected arguments');
    const get = (k: string) => { const v = options[k]; if (typeof v !== 'string' || !v.trim()) throw new Error(`--${k} is required`); return v; };
    const base = '/api/terminal/operations/workspaces'; let endpoint = base, method: 'GET' | 'POST' = 'GET', body: unknown;
    if (action === 'create') {
      if (options.self && options.session) throw new Error('Choose --self or --session');
      const every = options.every === undefined ? null : Number(get('every')); if (every !== null && (!Number.isInteger(every) || every < 1 || every > 43200)) throw new Error('Invalid interval');
      method = 'POST'; body = { name: get('name'), goal: get('goal'), sessionId: options.self ? await io.self() : get('session'), schedule: every === null ? null : { kind: 'interval', everyMinutes: every }, enabled: every !== null };
    } else if (action !== 'list') {
      if (!id) throw new Error('An ID is required'); const encoded = encodeURIComponent(id);
      if (action === 'show') endpoint += `/${encoded}`;
      else { method = 'POST';
        if (action === 'run') { endpoint += `/${encoded}/run`; body = { idempotencyKey: get('key') }; }
        else if (action === 'publish') { endpoint += `/runs/${encoded}/publish`; const file = get('file'); if (fs.statSync(file).size > 2 * 1024 * 1024) throw new Error('HTML exceeds 2 MiB'); body = { html: fs.readFileSync(file, 'utf8'), summary: get('summary') }; }
        else if (action === 'report') { endpoint += `/runs/${encoded}/report`; body = { status: get('status'), summary: get('summary') }; }
        else if (action === 'restore') { endpoint += `/${encoded}/restore`; body = { versionId: get('version'), expectedVersionId: get('expected') }; }
        else throw new Error('Unknown command; see veymux workspace --help');
      }
    }
    const response = await io.request(method, endpoint, body); const result = JSON.parse(response.body);
    if (response.statusCode >= 300) throw new Error(result.error || `Request failed (${response.statusCode})`);
    io.write(JSON.stringify(result, null, options.text ? 2 : undefined)); return 0;
  } catch (e) { io.write(JSON.stringify({ error: e instanceof Error ? e.message : String(e) })); return 1; }
}
