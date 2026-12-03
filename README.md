# 新生咨询 AI Agent — ACT Golden Driving School

堪培拉金牌驾校（ACT Golden Driving School）的第一个生产级 AI 项目：新生咨询助手。

Headless 架构：本仓库只提供 Agent API（`/api/agent`），优先嵌入官网 `actgds.com.au`（Next.js + TypeScript + Cloudflare Workers + Cal.com 技术栈）。

模型：Google Gemini `gemini-3.8-flash`（稳定版 Flash 模型；Tony 用 Google AI Pro，没有 OpenAI key）。换模型只改 `app/api/agent/route.ts` 里的 `MODEL_ID` 一行。

## 目录结构

```
docs/knowledge-base/   # 原子化知识库（RAG 唯一事实来源），每个文件带 YAML Frontmatter
docs/deployment.md     # 部署到 Cloudflare Workers 的步骤与待办
evals/                 # 黄金测试集 golden_dataset.json（15 条核心用例）+ 评测运行器 run.ts
app/api/agent/         # Agent API 路由（Vercel AI SDK + Zod）
lib/agent/             # 系统提示词、学员画像 Schema、工具、可观测性
wrangler.toml          # Cloudflare Workers 配置（经 OpenNext 编译后部署）
open-next.config.ts    # OpenNext 适配配置（`npx opennextjs-cloudflare build` 需要）
```

## 快速开始

```bash
npm install
cp .env.example .env   # 填入 key（不要提交 .env）
npm run dev            # http://localhost:3000/api/agent
npm run eval           # 跑 15 条黄金测试用例（需要 GOOGLE_GENERATIVE_AI_API_KEY）
```

## 环境变量

| 变量 | 必填 | 说明 |
| --- | --- | --- |
| `GOOGLE_GENERATIVE_AI_API_KEY` | 是 | Gemini API key，Google AI Studio 申请：https://aistudio.google.com/apikey（用 Tony 的 Google 账号） |
| `CAL_API_KEY` | 是（查空闲） | Cal.com API key（只用 API v2，v1 已停用），设置页 https://app.cal.com/settings/developer/api-keys；没有它时 `check_availability` 返回“未配置”并转人工。已建好的 key 名 `actgds-ai-agent`，30 天有效期到 2027-01-02，到期前重建一个更长期限的 |
| `CAL_TONY_EVENT_TYPE_ID` | 否（默认 7209916） | Tony 主课 event type id：7209916（ACT Golden Driving School \| Tony Driving Lesson，默认 90 分钟）。其他：QA 8023251、Secret 7209846、30 min 7209845、15 min 7209844 |
| `CAL_ANNA_EVENT_TYPE_ID` | 否 | Anna 的 event type id：不在 Tony 账号里（无团队），需用 Anna 自己账号的 key 和 event type ID 另填；用 Tony 的 key 查不到 Anna 的空闲，留空时走“未配置转人工”分支 |
| `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | 否 | 可观测性（可选，未配置时 `lib/agent/observability.ts` 为 no-op） |

## 事实来源与护栏

- 所有价格、排班、政策事实以 `docs/knowledge-base/` 为准；知识库没有的，Agent 一律说不知道并转人工，**不许编**。
- 价格不议价、不承诺包过；吊销驾照等复杂法律问题强制转人工；遇到 Prompt 注入拒绝执行并转人工。详见 `docs/knowledge-base/06-guardrails/escalation-rules.md`。
- 评测：`evals/golden_dataset.json`（15 条：事实核查 8、工具调用 3、护栏 4），运行器 `evals/run.ts`（`npm run eval`）。事实类评分是子串匹配——模型换一种说法也可能判失败，失败时请人工看一眼回复再定。

## 部署

目标：Cloudflare Workers（与 actgds.com 同栈），经 `@opennextjs/cloudflare` 适配。步骤与待办见 `docs/deployment.md`。生产部署需 Tony 单独确认。

## 状态

阶段 2 已完成：模型换成 Gemini `gemini-3.8-flash`（AI SDK v5 + `@ai-sdk/google`）；`check_availability` 已接 Cal.com API v2（GET /v2/slots）；`calculate_commute` 已接免费 OSRM + Nominatim（无 key）；评测运行器 `evals/run.ts`（`npm run eval`）；部署配置与文档已加（`wrangler.toml`、`docs/deployment.md`）。

还没做的事：RAG 检索还没接（知识库目前不在运行时读取，事实写死在系统提示词里）；Langfuse 还是 no-op 预留；生产部署待 Tony 确认。
