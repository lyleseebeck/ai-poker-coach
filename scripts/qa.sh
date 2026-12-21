#!/usr/bin/env bash
# Token-light QA: run the checks below and print only a short verdict.
# On failure, prints the last 20 lines of the failing step and exits non-zero.
# Usage: bash scripts/qa.sh [--quick]
#   --quick: unit tests only (no build or preview server). For iterating; a PR's QA result needs the full run.
# stop-check: writes receipt
# On a --quick pass with no tracked edits and an unchanged HEAD it also writes the receipt
# `<git-dir>/stop-check/pass` (the commit SHA) that the Claude Stop hook looks for; any other quick
# result deletes it. A full run neither writes nor clears it.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
quick=0
case "$*" in
  --quick) quick=1 ;;
  "") ;;
  *) echo "usage: bash scripts/qa.sh [--quick]" >&2; exit 2 ;;
esac
# receipt:begin (the same step as in the other repos' qa.sh; tests extract this block)
receipt_head="" receipt_dirty=1 receipt_dir=""
receipt_state() {
  receipt_head="$(git rev-parse HEAD 2>/dev/null || true)"
  receipt_dirty=1
  # Working tree and index both match HEAD (a staged edit counts as dirty).
  git diff --quiet HEAD 2>/dev/null && git diff --cached --quiet 2>/dev/null && receipt_dirty=0
  return 0
}
receipt_interrupted=0
receipt_start() {
  # A run stopped by a signal is not a pass, whatever status the EXIT trap sees.
  trap 'receipt_interrupted=1; exit 130' INT TERM HUP
  receipt_state
  local gd
  gd="$(git rev-parse --absolute-git-dir 2>/dev/null || true)"
  receipt_dir="${gd:+$gd/stop-check}"
}
# receipt_finish EXIT_CODE: write the receipt on a clean pass, otherwise delete it.
receipt_finish() {
  local rc="$1" start_head="$receipt_head" start_dirty="$receipt_dirty" reason
  [ -n "$receipt_dir" ] || { [ "$rc" = 0 ] && echo "receipt not saved: not inside a git repository"; return 0; }
  receipt_state
  if [ "$rc" = 0 ] && [ "$receipt_interrupted" = 0 ] && [ -n "$receipt_head" ] && [ "$start_head" = "$receipt_head" ] \
    && [ "$start_dirty" = 0 ] && [ "$receipt_dirty" = 0 ]; then
    if reason="$({ mkdir -p "$receipt_dir" && printf '%s\n' "$receipt_head" >"$receipt_dir/pass"; } 2>&1)"; then
      return 0
    fi
    rm -f "$receipt_dir/pass" 2>/dev/null || true
    echo "receipt not saved: ${reason:-could not write $receipt_dir/pass}"
    return 0
  fi
  rm -f "$receipt_dir/pass" 2>/dev/null || true
  return 0
}
# receipt:end
on_exit() {
  local rc=$?
  if [ "$quick" = 1 ]; then receipt_finish "$rc"; fi
  exit "$rc"
}
trap on_exit EXIT
[ "$quick" = 0 ] || receipt_start
log="$(mktemp)"
step() {
  local name="$1"; shift
  if "$@" >"$log" 2>&1; then
    echo "ok: $name $(grep -E "^(Ran |OK|FAILED|ℹ (pass|fail) )" "$log" | tr "
" " ")"
  else
    echo "FAIL: $name"; tail -20 "$log"; exit 1
  fi
}

step unittest npm test
if [ "$quick" = 1 ]; then
  echo "QUICK PASS (not valid for QA result; run bash scripts/qa.sh before the PR)"
  exit 0
fi
step build npm run build
port="$(python3 -c 'import socket; s=socket.socket(); s.bind(("127.0.0.1", 0)); print(s.getsockname()[1])')"
npx vite preview --host 127.0.0.1 --port "$port" --strictPort >"$log.preview" 2>&1 &
server=$!
trap 'kill "$server" 2>/dev/null || true' EXIT
for _ in $(seq 1 30); do
  code="$(curl -s -o /dev/null -w '%{http_code}' "http://127.0.0.1:$port/" || true)"
  [ "$code" = "200" ] && break
  sleep 0.5
done
if [ "$code" = "200" ]; then echo "ok: preview 200 on :$port"; else echo "FAIL: preview returned ${code:-none}"; tail -20 "$log.preview"; exit 1; fi
