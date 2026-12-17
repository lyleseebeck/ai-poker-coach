# AI Poker Coach

## Shared workflow portability

Keep shared workflows, instructions, and deliverables agent- and tool-agnostic whenever a provider-neutral approach can meet the same intent and quality. Do not make canonical development behavior depend unnecessarily on Claude, Codex, or another provider-specific feature.

Use provider-specific mechanics only when Lyle explicitly requests them or no credible portable equivalent exists. State why they are necessary, preserve the strongest portable fallback, and keep those mechanics separate from the canonical workflow.

OpenRouter, Upstash, and Resend are application integrations, not agent-workflow requirements. Preserve their provider adapters where the product needs them without making the repository's development workflow depend on a particular coding agent.

`CLAUDE.md` exists only as a runtime entrypoint for tools that read that filename; `AGENTS.md` remains the portable source of repository instructions.

## How to QA here

Use the shared `qa` skill before opening or updating a PR. During iteration, run the affected tests with `node --test <test-file>` or the full `npm test` suite. Include a build or preview check when the change affects bundling or app startup.

- Fresh worktree: install locked dependencies with `npm ci` using Node.js 26 to match CI.
- For final Level 1 verification, count CI tests, build, and HTTP 200 preview only when the checkout or command evidence shows that they ran on the exact PR head. The current PR workflow tests the proposed merge. Keep that integration check and run the unmatched checks on the PR head. `bash scripts/qa.sh` runs the full local suite, build, and HTTP 200 preview. Use it for the full local fallback when the shared billing exception applies, and record secret-scan evidence separately under that policy. Read the exit code and the last ~20 lines for local QA.
- Level 2 (user-facing changes only): open the changed screen once in the browser and confirm the expected result. Use at most about 10 actions, and make no live coaching or model calls unless Lyle asks.
- Never print `.env` contents.
