// Match terminal native-dependency repair: restricted lifecycle installs and
// Node ABI changes must be repaired before opening any user's data files.
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { nativeBuildEnvironment } = require('./native-build-env.cjs');
const checked = new Map();

function ensureSqlite(root = path.dirname(require.resolve('better-sqlite3/package.json')), tools = {}) {
  if (checked.has(root)) return checked.get(root);
  const load = tools.load || (() => require(root));
  const run = tools.run || spawnSync;
  const probe = () => {
    const Database = load(), database = new Database(':memory:');
    try { if (database.prepare('SELECT 1 AS ok').get().ok !== 1) throw new Error('SQLite probe failed'); }
    finally { database.close(); }
    checked.set(root,Database); return Database;
  };
  try { return probe(); } catch { /* No application data has been opened. */ }
  console.warn('[storage] Repairing SQLite native runtime before migration');
  const env = { ...process.env, npm_config_global: 'false' };
  const options = { cwd: root, env, encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024 };
  const prebuild = tools.prebuildPath || require.resolve('prebuild-install/bin.js', { paths: [root] });
  let result = run(process.execPath,[prebuild],options);
  if (result.error || result.status !== 0) {
    result = run(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['--global=false','--yes','node-gyp','rebuild','--release'],
      { ...options, env: (tools.nativeEnvironment || nativeBuildEnvironment)(env) });
  }
  if (result.error || result.status !== 0) throw new Error(`SQLite runtime repair failed: ${result.error?.message || String(result.stderr || result.stdout || `exit ${result.status}`).slice(-4000)}`);
  for (const file of Object.keys(require.cache)) if (file.startsWith(root + path.sep)) delete require.cache[file];
  return probe();
}
module.exports = { ensureSqlite };
