# 新生咨询 AI Agent — 设计文档

- 项目：ACT Golden Driving School 新生咨询 AI Agent（Tony 第一个生产级 AI 项目）
- 仓库：https://github.com/tony-kunliu/actgds-ai-agent（公开，2026-12-05 由 Tony 批准公开，公开前已全库排查无密钥）
- 线上地址：https://actgds-ai-agent.kunliu-work.workers.dev/
- 文档版本：2026-12-05（已上线，限额重置后待冒烟测试）
- 语言：内部文档用中文；对外给学员的回复中英双语，事实以知识库为准

## 1. 项目目标

给官网 actgds.com.au 接一个新生咨询入口。学员在网页上问问题，Agent 回答，并做到：

- 答得出：价格、课时、教练时间、车型、ACT/NSW 牌照路径、理论题库、NAATI 翻译。
- 查得到：Tony 的真实空闲（Cal.com），学员住址到 Whitlam 的通勤时间。
- 不编答案：知识库里没有的事实一律转人工，不许猜。
- 接得住：套餐只卖周中、1.5 小时起等规则不能讲错。

## 2. 整体架构

```
学员浏览器 (actgds.com.au)
  → POST /api/agent  { messages, profile }
  → Next.js 15 App Router (app/api/agent/route.ts)
  → Vercel AI SDK v5 generateText + 工具调用（最多 5 步）
  → Google Gemini gemini-3.8-flash
  → 返回 { reply, knownProfile, toolCalls }
```

- 运行环境：Cloudflare Workers。Next.js 需 Node 运行时，Workers 是 V8 隔离环境，所以用 `@opennextjs/cloudflare` 编译（`npx opennextjs-cloudflare build`），再部署。
- 部署：Cloudflare Workers Builds 直连 GitHub 仓库，推 main 分支自动重新部署。构建命令 `npx opennextjs-cloudflare build`，部署命令 `npx opennextjs-cloudflare deploy`，项目名 `actgds-ai-agent`。
- 模型调用层：Vercel AI SDK。换模型只改 `MODEL_ID` 一行 + 对应 provider 包和 key，架构不用动。

## 3. 目录结构

```
actgds-ai-agent/
├── app/api/agent/route.ts        # 唯一接口：POST /api/agent
├── lib/agent/
│   ├── system-prompt.ts          # 系统提示词（事实目前写死在这里）
│   ├── schemas/student-profile.ts # 学员画像 Zod schema（姓名/区域/牌照状态/目标等槽位）
│   ├── tools/
│   │   ├── check-availability.ts # 查 Cal.com 空闲
│   │   ├── calculate-commute.ts  # 算通勤时间
│   │   ├── escalate-to-human.ts  # 转人工
│   │   └── update-student-profile.ts # 更新学员画像
│   └── observability.ts          # 埋点预留接口（Langfuse 未接，目前是 no-op）
├── docs/
│   ├── design.md                 # 本文档
│   ├── deployment.md             # 部署步骤与待办
│   └── knowledge-base/           # 知识库（RAG 语料，见第 5 节）
├── evals/
│   ├── golden_dataset.json       # 17 条黄金评测用例
│   └── run.ts                    # 评测运行器（npm run eval）
├── wrangler.toml                 # Worker 名称、兼容日期、nodejs_compat
├── open-next.config.ts
├── package.json / tsconfig.json  # 单行 JSON，保持原样
└── .env.example                  # 需要的密钥清单（不含真实值）
```

`package-lock.json` 不进仓库（太大，`npm install` 会重新生成）。构建产物（`.next/`、`.open-next/`、`node_modules/`）不进仓库。

## 4. 对话流程

1. 前端把 `messages`（对话历史）和 `profile`（已提取的学员画像槽位）POST 到 `/api/agent`。浏览器先发 OPTIONS 预检，路由返回白名单 CORS 头（`https://actgds.com`、`https://actgds.com.au`、`http://localhost:3000`），所有响应都带 CORS 头。
2. 路由先检查 `GOOGLE_GENERATIVE_AI_API_KEY` 是否配置，未配置返回 500 中文提示。
3. 请求体用 Zod 校验：`messages` 最多 20 条、单条内容最多 1000 字符，`profile` 用 `studentProfileSchema.partial()` 校验；JSON 不合法或校验失败返回 400。
4. `profile` 校验后得到 `knownProfile`，拼进系统提示词（模型不再重复追问已有信息）；对话中模型提取到新槽位时调 `update_student_profile` 合并，最新画像随响应返回给前端。
5. `generateText`：模型 + 系统提示词 + 四个工具，多步调用最多 5 步（先查空闲/通勤，再组织回复）。
6. 成功返回 `{ reply, knownProfile, toolCalls }`；`toolCalls` 供前端判断是否已转人工。
7. 失败处理（2026-12-05 已加）：`generateText` 包在 try/catch 里，失败返回 502 + 一句中文提示（配额满 / 模型忙 / 其他各一句，均附电话 0416 575 688），原始错误写进日志。重试只 1 次（默认 2 次太烧免费额度）。

## 5. 知识库（事实来源）

位置：`docs/knowledge-base/`，共 6 大类 14 个文件，每个文件带 YAML frontmatter（id、category、jurisdiction、last_updated、strict_facts）。不确定的事实只写在「待核实」里，绝不编进正文。

| 类别 | 文件 | 内容 |
| --- | --- | --- |
| 01-school-profile | instructors-and-schedule、vehicles-and-safety | 两位教练时间、两台车 |
| 02-pricing-and-policies | rates-and-packages、cancellation-and-booking、service-areas | 价格、套餐、取消政策、服务区域 |
| 03-act-licensing | cbta-logbook-guide、government-road-test、overseas-license-conversion、china-to-hk-conversion | CBT&A 22 项能力、路考、海外牌照转换、中国牌照过期 12 个月内可换香港牌照 |
| 04-nsw-queanbeyan | queanbeyan-test-guide | Queanbeyan 考试 |
| 05-study-resources | theory-bank-and-hpt、naati-translation | 377 道理论题（中英双语，免费）、NAATI 翻译 $50/份 |
| 06-guardrails | escalation-rules | 转人工规则 |

关键事实（Tony 2026-12-03 确认，以此为准）：

- 价格：平时 $99/小时，周六 $118，周日 $128，公共假日 $148；1.5 小时 = $148.50/$177/$192/$222。套餐 10 小时 $948、20 小时 $1,878，**仅限周中（周一至周五）**。10 个教练小时 = 30 个 logbook 小时（20 小时的 logbook 换算数未公开，不许编）。考试当天用车按正常时薪，不足 1 小时按 1 小时算，通常 1.5 小时。不议价。
- 时间：Tony 周一至周四 9:45–16:45，周五 9:45–13:45，周六休息，周日 6:00–18:00。Anna 周一至周四 9:00–17:00，周五 9:00–14:00，周六 8:00–17:00，周日休息。
- 车辆：2023 Toyota Corolla SX Hybrid、2022 Toyota Corolla ZR Hybrid，均为自动挡。
- 指导学时：25 岁以下约 70 小时，25 岁以上约 30 小时。服务区域：Canberra + Queanbeyan。CBT&A 共 22 项能力。
- 联系方式：Tony 0416 575 688，Anna 0425 404 920，info@actgds.com.au，官网 actgds.com.au，约课走 Cal.com /book。
- 取消政策（Tony 2026-11-22 待最终确认，写在知识库「待核实」里）：提前 24 小时以上免费取消/改期，24 小时内收 50%，no-show 收全款，紧急情况凭证明可酌情免除；PayID/银行转账优先，Stripe 链接备选。

## 6. 工具

### check_availability（查空闲）
- 调 Cal.com API v2：`GET /v2/slots`，请求头 `cal-api-version: 2024-09-04`。
- 默认查 Tony 的主课 event type 7209916（ACT Golden Driving School | Tony Driving Lesson，默认 90 分钟）。
- 任何错误都失败闭合：返回 configured:false + 转人工提示，绝不编一个时间给学员。

### calculate_commute（算通勤）
- 免费方案，无 key：Nominatim 做地址解析 + OSRM 公共演示服务器算驾车时间。
- 实测通过：Gungahlin → Whitlam 约 18 分钟。地理编码会试多种查询写法，并按 Nominatim 政策节流（每次间隔 ≥1.1 秒）。
- 流量大了要自建 OSRM 或换付费地图 API。

### escalate_to_human（转人工）
- 知识库没有答案、或学员要求真人时调用，返回 Tony/Anna 的电话和邮箱。
- Prompt 注入不走这里：礼貌拒绝即可，不转人工（防止恶意脚本刷爆人工通知）。

### update_student_profile（更新学员画像）
- 模型在对话中提取到新的学员信息时调用，入参复用 `studentProfileSchema.partial()`，只传本轮新提取的字段。
- 路由把新槽位合并进 `knownProfile`，随响应返回给前端；下次请求前端带回，模型不再重复追问。

## 7. 模型与限额

- 模型：Google Gemini `gemini-3.8-flash`。Google 官方模型页 2026-12-03 核实为 Stable。`gemini-2.5-flash` 已弃用，`gemini-3-flash` 仍是 Preview，所以不用。
- 为什么选 Gemini：Tony 有 Google AI Pro，没有 OpenAI key；Vercel AI SDK 换模型成本低。
- **限额（关键约束）**：现在这把 key 是免费档，`gemini-3.8-flash` 每天每个项目只能调 20 次。2026-12-05 凌晨实测：部署后的测试把当天 20 次用完了（先是模型过载 503，随后配额耗尽 `RATE_LIMIT_EXCEEDED`），接口一度只返回空 500——已加 try/catch 修复。限额每天美国午夜重置（约澳洲东部时间晚上 7 点）。
- **决议（Tony 2026-12-05）**：继续用 Gemini，给 Google Cloud 项目开按量付费。Flash 模型很便宜，每天几十次咨询也就几分钱。
- 注意：Google AI Pro 是 Gemini App 的订阅，**不提升 API 限额**，API 计费是另一套。开付费后限额会大幅提高，够真学生用。
- 备选：以后想换 OpenAI 或 Claude 也行，改一行模型 + 换一把 key 即可，但每家免费额度都不够真学生用，都要花钱。

## 8. 部署与密钥

- Worker：`actgds-ai-agent.kunliu-work.workers.dev`，2026-12-03 部署成功（构建 #8537b92f，4 分 42 秒，全绿）。验证：GET / 返回应用自己的 404（无首页路由，正常），GET /api/agent 返回 405（仅 POST，正常）。
- 密钥（存在 Cloudflare Worker 设置 → Variables and Secrets，不进代码；值从不写进任何文档）：
  - `GOOGLE_GENERATIVE_AI_API_KEY`：现成的 "Default Gemini API Key"，kunliu.work@gmail.com 账号，项目 "Default Gemini Project"（gen-lang-client-0206166092），2026-09-05 创建，免费档。Tony 已于 2026-12-05 02:20 粘贴。
  - `CAL_API_KEY`：Tony 账号（Kun Liu，kun-liu-xvc97t）下名 `actgds-ai-agent` 的 key，2026-12-03 创建，**30 天有效期，到 2027-01-02，到期前重建一个更长期限的**。Tony 已于 2026-12-05 02:21 粘贴。设置页是 https://app.cal.com/settings/developer/api-keys（旧地址已 404）。API v1 已停用，只用 v2。
- Tony 的 event type ID（API v2 返回的数字 ID，新版界面显示的是字母链接 UID，别混淆）：主课 7209916，QA 测试约课 8023251，Secret meeting 7209846，30 分钟 7209845，15 分钟 7209844。
- Anna 的 event type 在 Tony 账号里看不到（没有团队），需 Anna 自己账号的 key 和 event type ID，或加团队共享后才能接。在此之前查 Anna 空闲一律转人工。

## 9. 评测

- `evals/golden_dataset.json`：17 条用例（9 条知识问答 / 4 条工具调用 / 4 条护栏），含 2 条 en-AU 英文用例（价格与车型、英文约课查空闲），已在 GitHub 核实完整。
- 运行器 `evals/run.ts`（`npm run eval`）：没有 key 时明确报错，绝不伪造结果。槽位用例双重验证：模型经 `update_student_profile` 合并后的画像 + 独立结构化提取（generateObject）。
- 状态：尚未对真模型跑过。等限额恢复（或开付费）后跑；评测本身要烧 17–35 次调用，一天额度内跑不完要分两天。

## 10. 已知限制与待办

- **RAG 检索还没接**：`docs/knowledge-base/` 目前不在运行时读取，事实是写死在 `lib/agent/system-prompt.ts` 里的。下一步是把知识库编入索引（或直接读文件做检索），再让路由在回答前检索相关片段拼进提示词。
- **Langfuse 还是 no-op**：`lib/agent/observability.ts` 只是预留接口，没装真正的 client。
- **评测只在本地跑**：`npm run eval` 需要 key，不在 CI 里跑。
- **免费地图服务**：通勤估算用 OSRM 公共演示服务器 + Nominatim，流量大了要换。
- **Workers Observability 未启用**：日志页显示 Disabled，历史报错查不到，只能看实时日志。开不开等 Tony 定。
- **Cal.com key 2027-01-02 到期**：到期前重建更长期限的。
- **取消政策待最终确认**：见第 5 节。
- **冒烟测试**：限额重置后（2026-12-05 19:05 已设一次检查）用两个真问题测线上接口：价格 + Tony 周日空闲。

## 11. 决策记录

- 新独立仓库（Tony 2026-12-03 确认），不混进 actgds.com 或 Instructor Assistant。
- 模型选 Gemini（有 AI Pro、无 OpenAI key）；模型 ID 以 Google 官方模型页核实为准，不凭记忆写。
- 上传走 Tony 电脑 Chrome 网页编辑器逐个粘贴（GitHub MCP 的 OAuth 已坏；批量上传 /upload 有问题，禁用）。
- 生产部署规则：仓库推 main 自动部署；只有生产部署需要 Tony 当场点头，本 Agent 的上线已于 2026-12-03 11:44 得 Tony 批准（"动手"）。
- 生产数据库绝不动：与 Instructor Assistant 的生产库 `instructor-assistant-db-production` 无关，本项目不连任何数据库。
- 密钥值永不写进报告、文件或记忆。
