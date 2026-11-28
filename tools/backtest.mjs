// tools/backtest.mjs — grade this bot on the kit's dev window and record it.
//
// Usage: node tools/backtest.mjs /path/to/unpacked-kit [extra grade-local args...]
// Runs the kit's own grader (grade-local, process driver: no Docker needed) on
// the current commit and prints the dev score. With --save it also writes the
// machine-readable report the grader returns.
//
// The dev window is one small sample: run with --stress afterwards to see the
// spread over rebuilt copies of it (see BACKTEST.md for how to read that).

import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const kit = process.argv[2];
if (!kit) {
  console.error('usage: node tools/backtest.mjs /path/to/unpacked-kit [--stress [n]]');
  process.exit(2);
}
const repo = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const extra = process.argv.slice(3);
const args = ['cli/makefun.mjs', 'grade-local', '--kit', '.', '--bot', repo, '--driver', 'process', ...extra];
const run = spawnSync('node', args, { cwd: kit, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
process.stdout.write(run.stdout ?? '');
process.stderr.write(run.stderr ?? '');
process.exit(run.status ?? 1);
