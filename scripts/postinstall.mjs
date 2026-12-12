#!/usr/bin/env node

/** Migrate existing data and check the system tmux dependency. */

import { createRequire } from 'module';

const require_ = createRequire(import.meta.url);
require_('./migrate-user-data.cjs').migrateUserData();

const { checkTmux } = require_('./install-utils.cjs');
// Terminal I/O uses tmux control mode over pipes, with no Node PTY addon.
console.log('\n=== Checking tmux ===');
const tmux = checkTmux();
if (tmux.ok) console.log(`  ✓ ${tmux.version}${tmux.installed ? ' (just installed)' : ''}`);
else console.log(`  ⚠ ${tmux.error}\n  Install or repair tmux before creating a session.`);
console.log('\n✓ Veymux postinstall complete\n');
