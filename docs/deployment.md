# 部署到 Cloudflare Workers

目标：把 Agent API 跑在 Cloudflare Workers 上（与正式站 actgds.com.au 同栈）。

## 为什么要用 OpenNext

Next.js 需要 Node.js 运行时，Workers 是 V8 隔离环境，不能直接跑 `next start`。
`@opennextjs/cloudflare` 会把 Next.js 应用编译成 Workers 能跑的形式（`.open-next/`），
再用 Wrangler 部署。

## 部署步骤（不要在没确认的情况下跑）

1. `npm install`
2. `npx opennextjs-cloudflare build`（本地先编一遍，确认能编过）
3. 设置密钥（只设一次，存在 Cloudflare，不进代码）：
   ```bash
   npx wrangler secret put GOOGLE_GENERATIVE_AI_API_KEY
   npx wrangler secret put CAL_API_KEY
   npx wrangler secret put CAL_TONY_EVENT_TYPE_ID
   npx wrangler secret put CAL_ANNA_EVENT_TYPE_ID
   # 可选：LANGFUSE_PUBLIC_KEY / LANGFUSE_SECRET_KEY
   ```
   密钥清单与来源见 README 的环境变量表。注意两点 Cal.com 的实情：
   - 只用 API v2（v1 已停用）；key 设置页是 https://app.cal.com/settings/developer/api-keys。
   - 已建好的 key（名 `actgds-ai-agent`）30 天有效期到 2027-01-02，到期前重建一个更长期限的；
     Tony 主课 event type 默认 7209916，Anna 的需用她自己账号的 key 和 event type ID 另填。
4. `npx opennextjs-cloudflare deploy`
5. 验证：`curl -X POST https://<worker 子域名>/api/agent -H "Content-Type: application/json" -d '{"messages":[{"role":"user","content":"你们学车多少钱一个小时？"}]}'`

生产部署需 Tony 单独确认（仓库规则）。

## 配置文件

- `wrangler.toml`：Worker 名称、兼容日期、`nodejs_compat`。
  部署后如需自定义域名，在 Cloudflare 控制台把 `actgds.com.au/api/agent` 路由到这个 Worker，
  或等官网接入时再定。

## 还没做完的事

- **免费 key 日限额只有 20 次**：`gemini-3.8-flash` 免费档每天每个项目只能调 20 次，超了接口就返回配额错误，要等到美国午夜（约澳洲东部时间晚上 7 点）重置。正式接学生之前，建议给 Google Cloud 项目开按量付费（Flash 模型很便宜，每天几十次咨询也就几分钱），或换一个有单独限额的模型。2026-12-05 凌晨实测：部署后的测试把当天 20 次用完了（先是模型过载 503，随后配额耗尽），接口返回空 500——已加 try/catch，失败时返回中文提示和 502。
- **RAG 检索还没接**：`docs/knowledge-base/` 目前不在运行时读取，事实是写死在
  `lib/agent/system-prompt.ts` 里的。下一步是把知识库编入索引（或直接读文件做检索），
  再让路由在回答前检索相关片段拼进提示词。
- **Langfuse 还是 no-op**：`lib/agent/observability.ts` 只是预留接口，没装真正的 client。
- **评测只在本地跑**：`npm run eval` 需要 `GOOGLE_GENERATIVE_AI_API_KEY`，不在 CI 里跑。
- **免费地图服务**：通勤估算用的是 OSRM 公共演示服务器 + Nominatim（无 key、免费），
  流量大了要自建 OSRM 或换付费地图 API。
