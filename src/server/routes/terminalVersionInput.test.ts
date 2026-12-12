// @vitest-environment node
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import { expect, it, vi } from 'vitest';
import { serializeTerminalInput } from '../agent/terminalInput.js';
import { TerminalPasteBuffer } from '../utils/terminalPasteBuffer.js';
import { filterTerminalVersionReplies } from '../utils/terminalVersionReplies.js';

// Exercise the production entry points without booting persistent user state.
const source = fs.readFileSync(new URL('./terminal.ts', import.meta.url), 'utf8');
const ast = ts.createSourceFile('terminal.ts', source, ts.ScriptTarget.Latest, true);
const httpRoute = ast.statements.find(node => ts.isExpressionStatement(node)
  && ts.isCallExpression(node.expression) && node.expression.expression.getText(ast) === 'router.post'
  && node.expression.arguments[0]?.getText(ast) === "'/:sessionId/input'")!.getText(ast);
const version = '\x1bP>|xterm.js(6.1.0-beta.315)\x1b\\';

function fixture() {
  let httpInput!: (req: unknown, res: unknown) => Promise<void>;
  const write = vi.fn();
  const session = { mode: 'tmux', ptyProcess: { write } };
  const context = vm.createContext({
    console, TerminalPasteBuffer, filterTerminalVersionReplies, serializeTerminalInput,
    mouseInputFor: () => ({ filter: (data: string) => data }),
    router: { post: (_path: string, _parser: unknown, handler: typeof httpInput) => { httpInput = handler; } },
    express: { text: () => null }, terminalSessions: new Map([['backend', session]]),
  });
  vm.runInContext(ts.transpileModule(httpRoute, { compilerOptions: { target: ts.ScriptTarget.ES2022 } }).outputText, context);
  return { write, http: async (data: string) => {
    const response = { json: vi.fn(), status: vi.fn().mockReturnThis() };
    await httpInput({ params: { sessionId: 'backend' }, body: data }, response);
    expect(response.status).not.toHaveBeenCalled();
    expect(response.json).toHaveBeenCalledWith({ success: true });
  } };
}

it('protects tmux HTTP input while preserving literal paste and keys', async () => {
  const probe = fixture();
  await probe.http(version + version);
  await probe.http('typed');
  await probe.http('\x1b[200~' + version + '\x1b[201~');
  await probe.http('\x1b[1;2R');
  expect(probe.write.mock.calls.map(([data]) => data)).toEqual([
    'typed', '\x1b[200~' + version + '\x1b[201~', '\x1b[1;2R',
  ]);
});
