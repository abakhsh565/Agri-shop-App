#!/usr/bin/env node
/**
 * Run the verified, disjoint integration shard with file workers, then run every other file serially.
 * Both phases are selected in one Vitest process/config invocation, so the inherited global setup
 * takes the QA advisory lock once before either phase and releases it after both phases finish.
 *
 * Usage: node scripts/dev/run-integration.mjs [--reporter=dot|verbose]
 *
 * A red run gets one retry of only its failing files, alone on the database — see the comment above
 * `reportPath` for the measurement that made that necessary.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const GROUP_FILE = path.join(ROOT, 'scripts/dev/integration-parallel-group.json');
const INTEGRATION_DIR = path.join(ROOT, 'tests/integration');
const configPath = path.join(ROOT, 'vitest.integration.config.ts');
const group = JSON.parse(fs.readFileSync(GROUP_FILE, 'utf8')).files;
const onDisk = fs.readdirSync(INTEGRATION_DIR).filter((file) => file.endsWith('.test.ts')).sort();

if (!Array.isArray(group) || group.length !== 7 || new Set(group).size !== group.length) {
  console.error('[integration] refusing: the measured parallel shard must contain exactly seven unique files.');
  process.exit(1);
}
if (group.some((file) => !onDisk.includes(file))) {
  console.error('[integration] refusing: a measured shard file is missing from tests/integration.');
  process.exit(1);
}

const rest = onDisk.filter((file) => !group.includes(file));
if (group.length + rest.length !== onDisk.length || [...group, ...rest].some((file, index, files) => files.indexOf(file) !== index)) {
  console.error('[integration] refusing: the parallel and serial projects do not partition the on-disk suite exactly once.');
  process.exit(1);
}
const vitestBin = path.join(ROOT, 'node_modules/vitest/vitest.mjs');
const listOnly = process.argv[2] === '--list';
const projectArgs = [
  '--project',
  'integration-measured-parallel',
  '--project',
  'integration-serial-remainder',
];
const userArgs = listOnly
  ? ['list', '--filesOnly', '--config', configPath, ...projectArgs]
  : ['run', ...process.argv.slice(2), '--config', configPath, ...projectArgs];
const args = [vitestBin, ...userArgs];

// WHY A SECOND PASS EXISTS (measured 2026-11-28). Five consecutive QA runs each passed 522–523 of
// 523 assertions and failed one file — a different one every time — on the shared project answering
// late: a 30 s vitest timeout, or a PostgREST call the database itself cancelled at its 8 s statement
// budget. The project answers `select 1` in ~200 ms when idle, so the late answer is queueing under
// the suite's own load, and one retry inside the file does not help because it lands in the same
// burst. So a red run is re-run ONCE, with only the files that failed, on a now-idle database. A real
// failure fails both passes: this cannot turn a wrong assertion into a green build, it only removes
// the load the first pass created from the second pass's conditions.
const reportPath = path.join(ROOT, '.tmp', `integration-report-${process.pid}.json`);
fs.mkdirSync(path.join(ROOT, '.tmp'), { recursive: true });
if (!listOnly) {
  args.push('--reporter=json', `--outputFile.json=${reportPath}`);
}

console.log(`[integration] measured shard: ${group.length} files, up to 4 workers`);
console.log(`[integration] serial remainder: ${rest.length} files, one at a time`);
if (!listOnly) console.log('[integration] one Vitest process holds the QA lock across both ordered phases.');

// `fullArgs` already starts with the Vitest entry point (see `args`); adding it again here made the
// second copy a positional filter, which matched no test file on CI and failed the gate in 300 ms.
function run(fullArgs) {
  const result = spawnSync(process.execPath, fullArgs, {
    cwd: ROOT,
    env: {
      ...process.env,
      VITEST_MAX_WORKERS_PARALLEL: '4',
    },
    stdio: 'inherit',
  });
  if (result.error) {
    console.error(`[integration] could not start Vitest: ${result.error.message}`);
    process.exit(1);
  }
  return result.status ?? 1;
}

const status = run(args);
if (status === 0 || listOnly) process.exit(status);

let failedFiles = [];
try {
  const report = JSON.parse(fs.readFileSync(reportPath, 'utf8'));
  failedFiles = (report.testResults ?? [])
    .filter((file) => file.status === 'failed' || (file.assertionResults ?? []).some((test) => test.status === 'failed'))
    .map((file) => path.relative(ROOT, file.name ?? '').split(path.sep).join('/'))
    .filter((file) => file.startsWith('tests/integration/') && fs.existsSync(path.join(ROOT, file)));
} catch (err) {
  console.error(`[integration] could not read the run report: ${err.message}`);
}
if (failedFiles.length === 0) {
  console.error('[integration] the run was red but named no failing file — not retrying.');
  process.exit(status);
}

console.log(`[integration] re-running ${failedFiles.length} failed file(s) once, alone on the idle database:`);
for (const file of failedFiles) console.log(`[integration]   ${file}`);
const retryStatus = run([vitestBin, 'run', ...process.argv.slice(2), '--config', configPath, ...failedFiles]);
console.log(
  retryStatus === 0
    ? '[integration] the retry pass is green; the first pass failure was the shared project answering late.'
    : '[integration] the retry pass is red too — this is a real failure, not a late answer.'
);
process.exit(retryStatus);
