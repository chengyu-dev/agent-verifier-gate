import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import {
  evaluateDiffRisk,
  extractFilesFromDiff,
  parseVerifierVerdict,
  evaluateCircuitBreaker,
  buildVerificationRequest,
  requestModelVerification
} from "../src/index.mjs";

test("extractFilesFromDiff parses unified git diff headers accurately", () => {
  const diff = [
    "diff --git a/src/utils/math.js b/src/utils/math.js",
    "--- a/src/utils/math.js",
    "+++ b/src/utils/math.js",
    "@@ -1 +1 @@",
    "-export const a = 1;",
    "+export const a = 2;",
    "--- a/src/auth/guard.ts",
    "+++ b/src/auth/guard.ts"
  ].join("\n");

  assert.deepEqual(extractFilesFromDiff(diff), ["src/utils/math.js", "src/auth/guard.ts"]);
});

test("evaluateDiffRisk skips low-risk UI/doc edits to preserve API quota", () => {
  const diff = [
    "--- a/docs/readme.md",
    "+++ b/docs/readme.md",
    "@@ -1 +1 @@",
    "+Updated typo in documentation"
  ].join("\n");

  const res = evaluateDiffRisk(diff);
  assert.equal(res.requiresReview, false);
  assert.equal(res.hasSecretLeak, false);
  assert.deepEqual(res.matchedHighRiskFiles, []);
});

test("evaluateDiffRisk flags auth, agent rules, and CI workflows as high-risk", () => {
  const res = evaluateDiffRisk("", ["AGENTS.md", "src/payment/checkout.ts", "src/ui/button.tsx"]);
  assert.equal(res.requiresReview, true);
  assert.deepEqual(res.matchedHighRiskFiles, ["AGENTS.md", "src/payment/checkout.ts"]);
});

test("evaluateDiffRisk catches accidental plaintext API keys in added lines only", () => {
  const fakeKey = "xai-" + "A9b8C7d6E5f4G3h2I1j0K9l8M7n6";
  const addedLeak = `+++ b/src/config.js\n+const key = "${fakeKey}";`;
  const removedOnly = `+++ b/src/config.js\n-const key = "${fakeKey}";`;

  assert.equal(evaluateDiffRisk(addedLeak).hasSecretLeak, true);
  assert.equal(evaluateDiffRisk(removedOnly).hasSecretLeak, false);
});

test("parseVerifierVerdict enforces fail-closed semantics on ambiguous or rubber-stamp replies", () => {
  assert.equal(parseVerifierVerdict("Looks good to me! Ship it.").status, "INCOMPLETE");
  assert.equal(parseVerifierVerdict("").status, "INCOMPLETE");
  assert.equal(parseVerifierVerdict("[PASS] and [REJECT] both mentioned").status, "INCOMPLETE");

  const pass = parseVerifierVerdict("[PASS] Verified auth boundary and unit tests.");
  assert.equal(pass.status, "PASS");

  const reject = parseVerifierVerdict("[REJECT]\n1. Missing signature check in auth.ts:42\n2. Race condition on nonce");
  assert.equal(reject.status, "REJECT");
  assert.equal(reject.findings.length, 2);
});

test("evaluateCircuitBreaker halts infinite agent review loops after maxRounds", () => {
  const r1 = evaluateCircuitBreaker({ round: 1, maxRounds: 2, verdictStatus: "REJECT" });
  assert.equal(r1.action, "BLOCK_AND_RETRY");
  assert.equal(r1.escalated, false);

  const r2 = evaluateCircuitBreaker({ round: 2, maxRounds: 2, verdictStatus: "REJECT" });
  assert.equal(r2.action, "ESCALATE_TO_HUMAN");
  assert.equal(r2.escalated, true);

  const ok = evaluateCircuitBreaker({ round: 2, maxRounds: 2, verdictStatus: "PASS" });
  assert.equal(ok.action, "ALLOW");
});

test("buildVerificationRequest builds xAI Grok, OpenAI, Anthropic, and Gemini payloads", () => {
  const grokReq = buildVerificationRequest({
    provider: "grok",
    apiKey: "test-token",
    diffText: "+const x = 1;"
  });
  assert.equal(grokReq.url, "https://api.x.ai/v1/chat/completions");
  assert.equal(grokReq.body.model, "grok-3");
  assert.match(grokReq.body.messages[0].content, /\[AUTO-VERIFIER-CHILD\]/);

  const openaiReq = buildVerificationRequest({
    provider: "openai",
    model: "gpt-4.1-mini",
    apiKey: "test-token",
    diffText: "+const x = 1;"
  });
  assert.equal(openaiReq.url, "https://api.openai.com/v1/chat/completions");
  assert.equal(openaiReq.body.model, "gpt-4.1-mini");

  const claudeReq = buildVerificationRequest({
    provider: "anthropic",
    apiKey: "test-token",
    diffText: "+const x = 1;"
  });
  assert.equal(claudeReq.headers["anthropic-version"], "2023-06-01");

  const geminiReq = buildVerificationRequest({
    provider: "gemini",
    apiKey: "test-token",
    diffText: "+const x = 1;"
  });
  assert.match(geminiReq.url, /gemini-2\.5-pro:generateContent$/);
});

test("requestModelVerification parses xAI Grok response via injected fetch mock", async () => {
  const mockFetch = async () => ({
    ok: true,
    json: async () => ({
      choices: [{ message: { content: "[PASS] Clean diff, no regressions found." } }]
    })
  });

  const text = await requestModelVerification(
    { provider: "grok", apiKey: "mock-key", diffText: "+const safe = true;" },
    mockFetch
  );
  assert.equal(parseVerifierVerdict(text).status, "PASS");
});

test("CLI --dry-run --json executes cleanly with exit code 0", () => {
  const stdout = execFileSync("node", ["./src/cli.mjs", "--dry-run", "--provider", "grok", "--json"], {
    cwd: new URL("..", import.meta.url),
    encoding: "utf8"
  });
  const parsed = JSON.parse(stdout);
  assert.equal(parsed.gate, "DRY_RUN_READY");
  assert.equal(parsed.provider, "xAI Grok");
});
