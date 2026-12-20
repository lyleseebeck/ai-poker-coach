import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const QA = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'scripts', 'qa.sh');

// Runs a copy of qa.sh with a stub npm that records its arguments instead of testing or building.
function runQa(...args) {
  const root = mkdtempSync(path.join(tmpdir(), 'qa-script-test-'));
  try {
    mkdirSync(path.join(root, 'scripts'));
    mkdirSync(path.join(root, 'bin'));
    copyFileSync(QA, path.join(root, 'scripts', 'qa.sh'));
    const calls = path.join(root, 'npm-calls');
    const npm = path.join(root, 'bin', 'npm');
    writeFileSync(npm, `#!/bin/sh\necho "$*" >> "${calls}"\necho "ℹ pass 1"\n`);
    chmodSync(npm, 0o755);
    const result = spawnSync('bash', ['scripts/qa.sh', ...args], {
      cwd: root,
      encoding: 'utf8',
      env: { ...process.env, PATH: `${path.join(root, 'bin')}${path.delimiter}${process.env.PATH}` },
    });
    let recorded = '';
    try { recorded = readFileSync(calls, 'utf8'); } catch { /* npm never ran */ }
    return { ...result, calls: recorded };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('qa.sh --quick runs the unit tests and skips the build and preview', () => {
  const result = runQa('--quick');
  assert.equal(result.status, 0, result.stdout + result.stderr);
  assert.equal(result.calls, 'test\n');
  assert.match(result.stdout, /QUICK PASS/);
  assert.doesNotMatch(result.stdout, /build|preview/);
});

test('qa.sh refuses unknown arguments', () => {
  const result = runQa('--fast');
  assert.equal(result.status, 2);
  assert.match(result.stderr, /usage/);
  assert.equal(result.calls, '');
});

test('qa.sh declares --quick support for the global Stop hook', () => {
  assert.match(readFileSync(QA, 'utf8'), /^# stop-check: supports --quick$/m);
});
