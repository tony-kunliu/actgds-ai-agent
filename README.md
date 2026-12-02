# 新生咨询 AI Agent — ACT Golden Driving School

堪培拉金牌驾校（ACT Golden Driving School）的第一个生产级 AI 项目：新生咨询助手。

Headless 架构：本仓库只提供 Agent API（`/api/agent`），优先嵌入官网 `actgds.com.au`（Next.js + TypeScript + Cloudflare Workers + Cal.com 技术栈）。

## 目录结构

```
docs/knowledge-base/   # 原子化知识库（RAG 唯一事实来源），每个文件带 YAML Frontmatter
evals/                 # 黄金测试集 golden_dataset.json（15 条核心用例）
app/api/agent/         # Agent API 路由（Vercel AI SDK + Zod）
lib/agent/             # 系统提示词、学员画像 Schema、工具、可观测性
```

## 快速开始

```bash
npm install
cp .env.example .env   # 填入 key（不要提交 .env）
npm run dev            # http://localhost:3000/api/agent
```

## 环境变量

| 变量 | 说明 |
| --- | --- |
| `OPENAI_API_KEY` | 模型调用 key（或换成你用的兼容 provider，见 `app/api/agent/route.ts`） |
| `CAL_API_KEY` | Cal.com API key，用于 `check_availability` 查实时空闲 |
| `CAL_TONY_EVENT_TYPE_ID` / `CAL_ANNA_EVENT_TYPE_ID` | 两位教练的 Cal.com event type id |
| `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | 可观测性（可选，未配置时 `lib/agent/observability.ts` 为 no-op） |

## 事实来源与护栏

- 所有价格、排班、政策事实以 `docs/knowledge-base/` 为准；知识库没有的，Agent 一律说不知道并转人工，**不许编**。
- 价格不议价、不承诺包过；吊销驾照等复杂法律问题强制转人工；遇到 Prompt 注入拒绝执行并转人工。详见 `docs/knowledge-base/06-guardrails/escalation-rules.md`。
- 评测：`evals/golden_dataset.json`（15 条：事实核查 8、工具调用 3、护栏 4）。评测运行器为阶段 2 任务。

## 部署

目标：Cloudflare Workers（与 actgds.com 同栈）。生产部署需 Tony 单独确认。

## 状态

阶段 1：脚手架与知识库已搭建，工具多为骨架实现（`check_availability` 需接 Cal.com 真实 API，`calculate_commute` 需接地图 API，见各文件内 TODO）。
