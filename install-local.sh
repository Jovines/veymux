#!/usr/bin/env bash

set -euo pipefail

if ! command -v npm >/dev/null 2>&1; then
  printf 'npm is required but was not found in PATH.\n' >&2
  exit 1
fi

printf 'Installing dependencies...\n'
npm install

printf 'Building veymux...\n'
npm run build

printf 'Installing veymux CLI globally from local source...\n'
npm install -g .

printf '\nDone. Veymux installed globally.\n'
printf '\n'
printf 'Quick start:\n'
printf '  veymux                       Start server in background\n'
printf '  veymux --foreground          Run in foreground (for debugging)\n'
printf '  veymux --status              Show running server status\n'
printf '  veymux --stop                Stop background server\n'
printf '  veymux --help                Show all options\n'
printf '  veymux --help          Legacy long command still works\n'
printf '\n'
printf 'After starting, inspect URLs with:\n'
printf '  veymux --status\n'
printf '\n'
printf 'Logs: ~/.veymux/server.log\n'
