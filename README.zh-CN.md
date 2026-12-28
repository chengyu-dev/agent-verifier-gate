# agent-verifier-gate（跨模型只读交叉验收门禁）

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](./LICENSE)

[English Documentation (`README.md`)](./README.md)

**绝不让同一个 AI 编程助手自己批改自己的作业。**

`agent-verifier-gate` 是一个**零运行时外部依赖**的多模型只读交叉验收与熔断门禁工具（原生适配 **xAI Grok**、**OpenAI**、**Anthropic Claude**、**Google Gemini**），专为自治 AI 编程工作流与 Git 提交前门禁设计。

## 核心特性

1. **高风险路径按需触发（省 Token 额度）**：普通文档或低风险样式修改直接放行；仅当 Diff 触碰 `auth/`、`security/`、`payment/`、`.github/workflows/` 或核心 Agent 规则（`AGENTS.md` / `CLAUDE.md` / `GEMINI.md`）时自动触发跨模型只读复核。
2. **本地明文密钥预拦截**：在发往任何外部大模型 API 前，先在本地扫描新增行中的 `xai-`、`sk-`、`ghp_`、私钥等凭据特征，命中即刻本地阻断，杜绝密钥外泄。
3. **Fail-Closed 严格裁决解析**：强制要求独立审阅模型输出明确的 `[PASS]` 或 `[REJECT]` 及编号缺陷清单；敷衍回复（如 `"Looks good to me"`）一律按 `INCOMPLETE` 保守拦截。
4. **2 轮自动熔断器（Circuit Breaker）**：默认最多允许 2 轮自动打回重修，达到上限仍存在分歧时自动触发 `ESCALATE_TO_HUMAN` 交由人工拍板，彻底杜绝多 Agent 死循环烧空额度。

## 快速上手

```bash
# 运行全部单元测试（基于 Node.js 原生 node:test）
npm test

# 离线 Dry-Run 自检（默认使用 xAI Grok 适配器，不消耗 API 额度）
node ./src/cli.mjs --dry-run --provider grok --json

# 实战校验当前 Git 暂存区变更
export XAI_API_KEY="xai-..."
node ./src/cli.mjs --staged --provider grok
```

## 开源协议

MIT © ZCY Labs
