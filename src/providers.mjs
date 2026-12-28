/**
 * Multi-provider read-only verifier adapters.
 * Supports xAI Grok, OpenAI, Anthropic Claude, and Google Gemini via native fetch.
 */

export const PROVIDERS = {
  grok: {
    id: "grok",
    name: "xAI Grok",
    envKey: "XAI_API_KEY",
    defaultModel: "grok-3",
    endpoint: "https://api.x.ai/v1/chat/completions",
    protocol: "openai-compatible"
  },
  openai: {
    id: "openai",
    name: "OpenAI",
    envKey: "OPENAI_API_KEY",
    defaultModel: "gpt-4.1",
    endpoint: "https://api.openai.com/v1/chat/completions",
    protocol: "openai-compatible"
  },
  anthropic: {
    id: "anthropic",
    name: "Anthropic Claude",
    envKey: "ANTHROPIC_API_KEY",
    defaultModel: "claude-sonnet-4-20250514",
    endpoint: "https://api.anthropic.com/v1/messages",
    protocol: "anthropic"
  },
  gemini: {
    id: "gemini",
    name: "Google Gemini",
    envKey: "GEMINI_API_KEY",
    defaultModel: "gemini-2.5-pro",
    endpoint: "https://generativelanguage.googleapis.com/v1beta/models",
    protocol: "gemini"
  }
};

export const READ_ONLY_SYSTEM_PROMPT = `[AUTO-VERIFIER-CHILD] You are an independent, strictly read-only security and correctness verifier.
Rules:
1. Evaluate the provided git diff objectively without sycophancy or rubber-stamping.
2. Check for logic bugs, security regressions, auth/permission bypasses, edge cases, and leaked credentials.
3. Never suggest unrelated refactoring or scope creep.
4. Begin your response with EXACTLY [PASS] or [REJECT].
5. If [REJECT], provide a numbered list of concrete, actionable defects with file paths and line context.`;

/**
 * Build the HTTP request payload for a given provider without sending it
 * (useful for dry-runs, unit tests, and transparent auditing).
 */
export function buildVerificationRequest({
  provider = "grok",
  model,
  apiKey,
  diffText,
  contextNote = ""
}) {
  const spec = PROVIDERS[provider];
  if (!spec) {
    throw new Error(`Unsupported provider "${provider}". Choose one of: ${Object.keys(PROVIDERS).join(", ")}`);
  }

  const chosenModel = model || spec.defaultModel;
  const userMessage = [
    contextNote ? `Context:\n${contextNote}\n` : "",
    "Review the following unified diff strictly in read-only mode:",
    "```diff",
    diffText.slice(0, 48000),
    "```"
  ]
    .filter(Boolean)
    .join("\n");

  if (spec.protocol === "openai-compatible") {
    return {
      url: spec.endpoint,
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey || `<${spec.envKey}>`}`
      },
      body: {
        model: chosenModel,
        temperature: 0.1,
        messages: [
          { role: "system", content: READ_ONLY_SYSTEM_PROMPT },
          { role: "user", content: userMessage }
        ]
      }
    };
  }

  if (spec.protocol === "anthropic") {
    return {
      url: spec.endpoint,
      headers: {
        "Content-Type": "application/json",
        "x-api-key": apiKey || `<${spec.envKey}>`,
        "anthropic-version": "2023-06-01"
      },
      body: {
        model: chosenModel,
        max_tokens: 1500,
        temperature: 0.1,
        system: READ_ONLY_SYSTEM_PROMPT,
        messages: [{ role: "user", content: userMessage }]
      }
    };
  }

  // Google Gemini REST format
  const keyParam = apiKey || `<${spec.envKey}>`;
  return {
    url: `${spec.endpoint}/${chosenModel}:generateContent`,
    headers: {
      "Content-Type": "application/json",
      "x-goog-api-key": keyParam
    },
    body: {
      systemInstruction: { parts: [{ text: READ_ONLY_SYSTEM_PROMPT }] },
      generationConfig: { temperature: 0.1 },
      contents: [{ role: "user", parts: [{ text: userMessage }] }]
    }
  };
}

/**
 * Execute live cross-model verification against the chosen provider API.
 */
export async function requestModelVerification(options, fetchImpl = globalThis.fetch) {
  const spec = PROVIDERS[options.provider || "grok"];
  if (!spec) {
    throw new Error(`Unsupported provider: ${options.provider}`);
  }
  const apiKey = options.apiKey || process.env[spec.envKey];
  if (!apiKey) {
    throw new Error(`Missing API key. Set ${spec.envKey} in your environment.`);
  }

  const req = buildVerificationRequest({ ...options, apiKey });
  const res = await fetchImpl(req.url, {
    method: "POST",
    headers: req.headers,
    body: JSON.stringify(req.body)
  });

  if (!res.ok) {
    const errBody = await res.text();
    throw new Error(`${spec.name} API error (${res.status}): ${errBody.slice(0, 300)}`);
  }

  const data = await res.json();
  if (spec.protocol === "openai-compatible") {
    return data.choices?.[0]?.message?.content || "";
  }
  if (spec.protocol === "anthropic") {
    return data.content?.map((c) => c.text || "").join("\n") || "";
  }
  return data.candidates?.[0]?.content?.parts?.map((p) => p.text || "").join("\n") || "";
}
