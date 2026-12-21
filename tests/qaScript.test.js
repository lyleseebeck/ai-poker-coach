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

// The receipt block of qa.sh, extracted and run in a throwaway git repo like qa.sh does:
// start, then the body, then finish with the body's exit code.
const qaLines = readFileSync(QA, 'utf8').split('\n');
const receiptBlock = qaLines.slice(
  qaLines.findIndex((l) => l.startsWith('# receipt:begin')),
  qaLines.findIndex((l) => l.startsWith('# receipt:end')) + 1,
).join('\n');

function receiptRepo() {
  const repo = mkdtempSync(path.join(tmpdir(), 'qa-receipt-test-'));
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8' }).stdout.trim();
  git('init', '-q', '-b', 'main');
  git('config', 'user.email', 't@example.com');
  git('config', 'user.name', 't');
  git('config', 'commit.gpgsign', 'false');
  writeFileSync(path.join(repo, 'a.txt'), 'a');
  git('add', '.');
  git('commit', '-q', '-m', 'init');
  const pass = path.join(repo, '.git', 'stop-check', 'pass');
  const seed = () => { mkdirSync(path.dirname(pass), { recursive: true }); writeFileSync(pass, 'old\n'); };
  const run = (body, quick = true) => spawnSync('bash', ['-c',
    `cd "$1"\nquick=${quick ? 1 : 0}\n${receiptBlock}\n` +
    'trap \'rc=$?; [ "$quick" = 0 ] || receipt_finish $rc\' EXIT\n' +
    `[ "$quick" = 0 ] || receipt_start\n${body}\n`, '_', repo], { encoding: 'utf8' });
  return { repo, git, pass, seed, run, exists: () => { try { readFileSync(pass); return true; } catch { return false; } } };
}

test('qa.sh declares the receipt marker and uses the receipt block', () => {
  const text = readFileSync(QA, 'utf8');
  assert.match(text, /^# stop-check: writes receipt$/m);
  assert.ok(receiptBlock.includes('receipt_finish'));
  assert.match(text.split('# receipt:end')[1], /receipt_start[\s\S]*receipt_finish|receipt_finish[\s\S]*receipt_start/);
});

test('receipt: a clean pass writes HEAD; failure and tracked edits delete it', () => {
  const r = receiptRepo();
  try {
    assert.equal(r.run('true').status, 0);
    assert.equal(readFileSync(r.pass, 'utf8').trim(), r.git('rev-parse', 'HEAD'));
    assert.equal(r.run('exit 1').status, 1);
    assert.equal(r.exists(), false);
    r.seed();
    writeFileSync(path.join(r.repo, 'a.txt'), 'changed');
    assert.equal(r.run('true').status, 0);
    assert.equal(r.exists(), false);
  } finally { rmSync(r.repo, { recursive: true, force: true }); }
});

test('receipt: a staged edit with a clean working copy deletes it', () => {
  const r = receiptRepo();
  try {
    r.seed();
    writeFileSync(path.join(r.repo, 'a.txt'), 'staged');
    r.git('add', 'a.txt');
    writeFileSync(path.join(r.repo, 'a.txt'), 'a'); // working copy matches HEAD again; the index does not
    assert.equal(r.run('true').status, 0);
    assert.equal(r.exists(), false);
  } finally { rmSync(r.repo, { recursive: true, force: true }); }
});

test('receipt: a run stopped by a signal writes no receipt', () => {
  const r = receiptRepo();
  try {
    r.seed();
    assert.notEqual(r.run('kill -TERM $$; sleep 5').status, 0);
    assert.equal(r.exists(), false);
  } finally { rmSync(r.repo, { recursive: true, force: true }); }
});

test('receipt: HEAD moving during the run deletes it', () => {
  const r = receiptRepo();
  try {
    r.seed();
    assert.equal(r.run('git -c commit.gpgsign=false commit -q --allow-empty -m moved').status, 0);
    assert.equal(r.exists(), false);
  } finally { rmSync(r.repo, { recursive: true, force: true }); }
});

test('receipt: a full run leaves it alone', () => {
  const r = receiptRepo();
  try {
    r.seed();
    assert.equal(r.run('true', false).status, 0);
    assert.equal(readFileSync(r.pass, 'utf8'), 'old\n');
    assert.equal(r.run('exit 1', false).status, 1);
    assert.equal(readFileSync(r.pass, 'utf8'), 'old\n');
  } finally { rmSync(r.repo, { recursive: true, force: true }); }
});

test('receipt: an unwritable path prints "receipt not saved:" and exits 0', (t) => {
  const r = receiptRepo();
  const dir = path.dirname(r.pass);
  try {
    r.seed();
    chmodSync(r.pass, 0o400);
    chmodSync(dir, 0o500);
    if (spawnSync('test', ['-w', dir]).status === 0) { t.skip('permissions are ignored for this user'); return; }
    const result = r.run('true');
    assert.equal(result.status, 0);
    assert.match(result.stdout, /receipt not saved:/);
  } finally {
    chmodSync(dir, 0o700);
    rmSync(r.repo, { recursive: true, force: true });
  }
});
