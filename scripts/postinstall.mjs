#!/usr/bin/env node

/** Ensure native modules work even when installed with a restricted lifecycle
 * environment. --ignore-scripts/policy skips are repaired at first CLI start. */

import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
require_('./migrate-user-data.cjs').migrateUserData();

const { checkTmux } = require_('./install-utils.cjs');
// Terminal I/O uses tmux control mode over pipes, with no Node PTY addon.
require_('./ensure-sqlite.cjs').ensureSqlite();
console.log('\n=== Checking tmux ===');
const tmux = checkTmux();
if (tmux.ok) console.log(`  ✓ ${tmux.version}${tmux.installed ? ' (just installed)' : ''}`);
else console.log(`  ⚠ ${tmux.error}\n  Install or repair tmux before creating a session.`);
console.log('\n✓ Veymux postinstall complete\n');
