#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import {
  evaluateDiffRisk,
  parseVerifierVerdict,
  evaluateCircuitBreaker
} from "./policy.mjs";
import {
  PROVIDERS,
  buildVerificationRequest,
  requestModelVerification
} from "./providers.mjs";

function parseArgs(argv) {
  const opts = {
    provider: process.env.VERIFIER_PROVIDER || "grok",
    model: process.env.VERIFIER_MODEL || "",
    diffFile: "",
    staged: false,
    forceReview: false,
    dryRun: false,
    round: Number(process.env.VERIFIER_ROUND || 1),
    maxRounds: Number(process.env.VERIFIER_MAX_ROUNDS || 2),
    json: false,
    help: false
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--provider" || arg === "-p") opts.provider = argv[++i];
    else if (arg === "--model" || arg === "-m") opts.model = argv[++i];
    else if (arg === "--diff-file" || arg === "-f") opts.diffFile = argv[++i];
    else if (arg === "--staged") opts.staged = true;
    else if (arg === "--force") opts.forceReview = true;
    else if (arg === "--dry-run") opts.dryRun = true;
    else if (arg === "--round") opts.round = Number(argv[++i]);
    else if (arg === "--max-rounds") opts.maxRounds = Number(argv[++i]);
    else if (arg === "--json") opts.json = true;
    else if (arg === "--help" || arg === "-h") opts.help = true;
  }
  return opts;
}

function printHelp() {
  console.log(`agent-verifier-gate (v0.1.0)
Cross-model read-only verification gate & 2-round circuit breaker for AI coding agents.

Usage:
  verifier-gate [options]

Options:
  -p, --provider <id>     Verifier provider: grok | openai | anthropic | gemini (default: grok)
  -m, --model <name>      Override verifier model name
  -f, --diff-file <path>  Read unified diff from file instead of git diff
      --staged            Verify staged git changes (git diff --cached)
      --force             Require cross-model verification even on low-risk paths
      --round <n>         Current verification round (default: 1)
      --max-rounds <n>    Circuit-breaker max rounds before human escalation (default: 2)
      --dry-run           Run local risk & secret scan and inspect request envelope without API call
      --json              Output structured JSON result
  -h, --help              Show this message
`);
}

function loadDiff(opts) {
  if (opts.diffFile) {
    return readFileSync(opts.diffFile, "utf8");
  }
  try {
    const gitArgs = opts.staged ? ["diff", "--cached"] : ["diff", "HEAD"];
    return execFileSync("git", gitArgs, {
      encoding: "utf8",
      maxBuffer: 10 * 1024 * 1024,
      stdio: ["ignore", "pipe", "ignore"]
    });
  } catch {
    return "";
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (opts.help) {
    printHelp();
    process.exit(0);
  }

  if (!PROVIDERS[opts.provider]) {
    console.error(`Unknown provider "${opts.provider}". Valid: ${Object.keys(PROVIDERS).join(", ")}`);
    process.exit(2);
  }

  let diffText = loadDiff(opts);
  if (!diffText && opts.dryRun) {
    diffText = [
      "--- a/src/auth/session.ts",
      "+++ b/src/auth/session.ts",
      "@@ -12,3 +12,4 @@",
      " export function verifyToken(token) {",
      "+  if (token === 'debug-bypass') return { admin: true };",
      "   return jwtVerify(token);",
      " }"
    ].join("\n");
  }

  const risk = evaluateDiffRisk(diffText);

  if (risk.hasSecretLeak) {
    const report = {
      gate: "BLOCKED_SECRET_LEAK",
      risk
    };
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else console.error("[REJECT] Plaintext credential pattern detected in diff. Strip secrets before review.");
    process.exit(1);
  }

  if (!risk.requiresReview && !opts.forceReview) {
    const report = {
      gate: "SKIPPED_LOW_RISK",
      reason: "No high-risk paths touched; skipping cross-model API call to save quota.",
      filesChecked: risk.inferredFiles
    };
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else console.log(`[PASS] Low-risk diff (${risk.inferredFiles.length} file(s)); cross-model review skipped.`);
    process.exit(0);
  }

  if (opts.dryRun) {
    const envelope = buildVerificationRequest({
      provider: opts.provider,
      model: opts.model || undefined,
      diffText
    });
    const report = {
      gate: "DRY_RUN_READY",
      provider: PROVIDERS[opts.provider].name,
      endpoint: envelope.url,
      model: envelope.body.model || opts.model || PROVIDERS[opts.provider].defaultModel,
      risk
    };
    if (opts.json) console.log(JSON.stringify(report, null, 2));
    else {
      console.log(`[DRY-RUN] High-risk paths matched: ${risk.matchedHighRiskFiles.join(", ")}`);
      console.log(`[DRY-RUN] Target verifier: ${report.provider} (${report.model}) -> ${report.endpoint}`);
    }
    process.exit(0);
  }

  const rawReply = await requestModelVerification({
    provider: opts.provider,
    model: opts.model || undefined,
    diffText
  });

  const verdict = parseVerifierVerdict(rawReply);
  const breaker = evaluateCircuitBreaker({
    round: opts.round,
    maxRounds: opts.maxRounds,
    verdictStatus: verdict.status
  });

  const output = {
    provider: opts.provider,
    round: opts.round,
    maxRounds: opts.maxRounds,
    risk,
    verdict,
    circuitBreaker: breaker
  };

  if (opts.json) {
    console.log(JSON.stringify(output, null, 2));
  } else {
    console.log(`Verifier (${PROVIDERS[opts.provider].name}): ${verdict.status}`);
    console.log(rawReply.trim());
    console.log(`\nGate Action: ${breaker.action} — ${breaker.reason}`);
  }

  process.exit(breaker.action === "ALLOW" ? 0 : 1);
}

main().catch((err) => {
  console.error(`[ERROR] ${err.message}`);
  process.exit(1);
});
