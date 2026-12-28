/**
 * Deterministic policy engine, verdict parser, and 2-round circuit breaker
 * for cross-model read-only verification of AI agent diffs.
 */

export const DEFAULT_HIGH_RISK_PATTERNS = [
  /(^|\/)(\.env|.*credentials.*|.*secret.*|.*token.*)/i,
  /(^|\/)(auth|security|payment|billing|wallet|crypto|permissions)(\/|\.|$)/i,
  /(^|\/)(AGENTS\.md|CLAUDE\.md|GEMINI\.md|\.cursorrules)(\/|$)/i,
  /(^|\/)(\.github\/workflows\/|Dockerfile|docker-compose)/i,
  /(^|\/)(schema\.prisma|migrations\/)/i
];

export const SECRET_LEAK_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{20,}\b/,
  /\bxai-[A-Za-z0-9_-]{20,}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}\b/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----/
];

/**
 * Classify changed file paths and raw diff text to decide whether cross-model
 * verification is mandatory and detect accidental plaintext secret leaks.
 */
export function evaluateDiffRisk(diffText = "", changedFiles = [], customPatterns = []) {
  const patterns = [...DEFAULT_HIGH_RISK_PATTERNS, ...customPatterns];
  const matchedHighRiskFiles = [];

  const inferredFiles = changedFiles.length > 0 ? changedFiles : extractFilesFromDiff(diffText);

  for (const file of inferredFiles) {
    if (patterns.some((rx) => rx.test(file))) {
      matchedHighRiskFiles.push(file);
    }
  }

  const secretHits = [];
  const addedLines = diffText
    .split(/\r?\n/)
    .filter((line) => line.startsWith("+") && !line.startsWith("+++"));

  for (const line of addedLines) {
    for (const rx of SECRET_LEAK_PATTERNS) {
      if (rx.test(line)) {
        secretHits.push(rx.source);
      }
    }
  }

  const requiresReview = matchedHighRiskFiles.length > 0 || secretHits.length > 0;
  return {
    requiresReview,
    inferredFiles,
    matchedHighRiskFiles,
    hasSecretLeak: secretHits.length > 0,
    secretPatternsMatched: [...new Set(secretHits)]
  };
}

/**
 * Extract normalized file paths from unified git diff headers.
 */
export function extractFilesFromDiff(diffText = "") {
  const files = new Set();
  const regex = /^\+\+\+\s+b\/(.+)$/gm;
  let match;
  while ((match = regex.exec(diffText)) !== null) {
    files.add(match[1].trim());
  }
  return [...files];
}

/**
 * Strictly parse a verifier response. Ambiguous or missing verdict tokens
 * fail closed (`INCOMPLETE`) so an unverified change never slips through.
 */
export function parseVerifierVerdict(rawText = "") {
  if (typeof rawText !== "string" || rawText.trim().length === 0) {
    return { status: "INCOMPLETE", findings: [], summary: "Empty verifier output." };
  }

  const hasPass = /\[PASS\]|\[通过\]/i.test(rawText);
  const hasReject = /\[REJECT\]|\[打回\]/i.test(rawText);

  if (hasPass && hasReject) {
    return {
      status: "INCOMPLETE",
      findings: ["Conflicting verdict tokens ([PASS] and [REJECT] both present)."],
      summary: rawText.trim().slice(0, 280)
    };
  }

  const findings = [];
  for (const line of rawText.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (/^(\d+\.|[-*])\s+\S+/.test(trimmed)) {
      findings.push(trimmed.replace(/^(\d+\.|[-*])\s+/, ""));
    }
  }

  if (hasReject) {
    return {
      status: "REJECT",
      findings,
      summary: rawText.trim().slice(0, 400)
    };
  }

  if (hasPass) {
    return {
      status: "PASS",
      findings,
      summary: rawText.trim().slice(0, 400)
    };
  }

  return {
    status: "INCOMPLETE",
    findings: ["Missing explicit [PASS] or [REJECT] token."],
    summary: rawText.trim().slice(0, 280)
  };
}

/**
 * Enforce a strict max-round circuit breaker (default 2 rounds) to prevent
 * runaway token drain between disagreeing writer and reviewer models.
 */
export function evaluateCircuitBreaker({ round = 1, maxRounds = 2, verdictStatus }) {
  if (round < 1 || maxRounds < 1) {
    throw new RangeError("round and maxRounds must be >= 1");
  }

  if (verdictStatus === "PASS") {
    return { action: "ALLOW", escalated: false, reason: `Verified PASS on round ${round}.` };
  }

  if (round >= maxRounds) {
    return {
      action: "ESCALATE_TO_HUMAN",
      escalated: true,
      reason: `Max verification rounds (${maxRounds}) reached with status ${verdictStatus}. Halting loop for human decision.`
    };
  }

  return {
    action: "BLOCK_AND_RETRY",
    escalated: false,
    reason: `Round ${round}/${maxRounds} returned ${verdictStatus}. Fix reported findings and re-verify.`
  };
}
