# agent-verifier-gate

[![CI & Pages](https://img.shields.io/badge/tests-passing-3fb950)](./.github/workflows/ci.yml)
[![Node.js](https://img.shields.io/badge/node-%3E%3D18.0.0-339933)](./package.json)
[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

**Never let an AI coding agent grade its own homework.**

`agent-verifier-gate` is a zero-dependency cross-model read-only verification gate and deterministic circuit-breaker CLI/library for autonomous coding workflows (**Claude Code**, **Codex CLI**, **Grok Build**, **Gemini / Antigravity**, and Git hooks).

[Live Interactive Playground](https://grainnecortez72708-png.github.io/agent-verifier-gate/) &bull; [中文文档 (`README.zh-CN.md`)](./README.zh-CN.md)

---

## Why This Exists

When a single LLM writes code, edits security configs, or modifies agent instructions (`AGENTS.md`, `CLAUDE.md`, `GEMINI.md`) and then self-reviews in the same context window, two failure modes appear repeatedly:

1. **Same-model blind spots & sycophancy** — the model rationalizes its own buggy assumptions or rubber-stamps `"Looks good to me!"`.
2. **Infinite review loops** — multi-agent setups burn hundreds of thousands of tokens arguing past each other without converging.

`agent-verifier-gate` solves both with four deterministic primitives:

- **Risk-Scoped Routing** — skips cross-model API calls on low-risk docs/UI edits to save quota; automatically triggers verification when diffs touch `auth/`, `security/`, `payment/`, `.github/workflows/`, `AGENTS.md`, or `.env` boundaries.
- **Pre-Flight Secret Blocker** — scans added diff lines locally and aborts before sending any leaked `xai-`, `sk-`, `ghp_`, or AWS keys over the network.
- **Fail-Closed Cross-Model Verdict Parsing** — sends a read-only diff review to a *different* model family (**xAI Grok**, **OpenAI**, **Anthropic Claude**, or **Google Gemini**) and requires an explicit `[PASS]` or `[REJECT]` verdict (vague replies fail closed as `INCOMPLETE`).
- **2-Round Circuit Breaker** — caps automated fix/re-verify cycles at `maxRounds` (default `2`) and escalates unresolved disagreements cleanly to a human decision.

---

## Quickstart

No `npm install` bloat — uses pure Node.js built-ins (`fetch`, `node:test`, `node:child_process`).

```bash
git clone https://github.com/grainnecortez72708-png/agent-verifier-gate.git
cd agent-verifier-gate

# Run the unit test suite
npm test

# Inspect a local dry-run targeting xAI Grok without spending API credits
node ./src/cli.mjs --dry-run --provider grok --json
```

### Live Verification with xAI Grok / OpenAI / Anthropic / Gemini

```bash
# Verify staged git changes using xAI Grok (grok-3)
export XAI_API_KEY="xai-..."
node ./src/cli.mjs --staged --provider grok

# Or verify against OpenAI / Anthropic / Gemini
export OPENAI_API_KEY="sk-..."
node ./src/cli.mjs --staged --provider openai --model gpt-4.1

# Force cross-model verification even on non-sensitive file paths
node ./src/cli.mjs --staged --provider grok --force --round 1 --max-rounds 2
```

---

## Architecture

```text
  git diff / agent patch
            │
            ▼
 ┌──────────────────────┐     Added plaintext key?
 │ 1. Local Pre-Flight  │ ──── Yes ───► HARD BLOCK (0 network calls)
 └──────────┬───────────┘
            │ Clean
            ▼
 ┌──────────────────────┐     Low-risk files only?
 │ 2. Risk Path Router  │ ──── Yes ───► ALLOW & save API quota
 └──────────┬───────────┘
            │ Touches auth / billing / CI / AGENTS.md
            ▼
 ┌──────────────────────┐
 │ 3. Cross-Model Gate  │ ───► xAI Grok | OpenAI | Anthropic | Gemini
 │   (Read-Only Prompt) │      (Fail-closed parser: [PASS] vs [REJECT])
 └──────────┬───────────┘
            │
            ▼
 ┌──────────────────────┐
 │ 4. Circuit Breaker   │ ───► Round 1 REJECT → BLOCK_AND_RETRY
 │   (Max 2 Rounds)     │ ───► Round 2 REJECT → ESCALATE_TO_HUMAN
 └──────────────────────┘
```

---

## Programmatic API

```js
import {
  evaluateDiffRisk,
  parseVerifierVerdict,
  evaluateCircuitBreaker,
  requestModelVerification
} from "agent-verifier-gate";

const risk = evaluateDiffRisk(diffText);
if (risk.requiresReview && !risk.hasSecretLeak) {
  const reply = await requestModelVerification({
    provider: "grok",
    diffText
  });
  const verdict = parseVerifierVerdict(reply);
  const decision = evaluateCircuitBreaker({
    round: 1,
    maxRounds: 2,
    verdictStatus: verdict.status
  });
  console.log(decision);
}
```

---

## License

MIT © ZCY Labs
