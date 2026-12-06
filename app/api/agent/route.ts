import { google } from "@ai-sdk/google";
import { generateText, stepCountIs } from "ai";
import { z } from "zod";
import { SYSTEM_PROMPT } from "@/lib/agent/system-prompt";
import {
  studentProfileSchema,
  type StudentProfile,
} from "@/lib/agent/schemas/student-profile";
import { checkAvailabilityTool } from "@/lib/agent/tools/check-availability";
import { calculateCommuteTool } from "@/lib/agent/tools/calculate-commute";
import { escalateToHumanTool } from "@/lib/agent/tools/escalate-to-human";
import { createUpdateStudentProfileTool } from "@/lib/agent/tools/update-student-profile";
import { traceAgentCall } from "@/lib/agent/observability";

// 新生咨询 AI Agent — Headless API。
// 嵌入 actgds.com.au：官网前端把学员消息 POST 到这里，返回 Agent 回复。
// 事实来源：docs/knowledge-base/（RAG 语料）；不知道的事实一律转人工，不许编。
// 模型：Google Gemini（Tony 用 Google AI Pro，没有 OpenAI key）。
// 计费：Google AI Pro 账号，付费 Tier 1 + AI Studio Prepay 已充值 $8（2026-12-05）；
// 额度与充值见 docs/deployment.md。
// 防刷：CORS 只防浏览器，防不住脚本/curl 直调——真正的门是下面的内部密钥头
// x-gds-internal（值取 Worker secret INTERNAL_AGENT_SECRET；没配该 secret 时
// 不拦截，方便本地开发；正式站配好后，无密钥头的直连请求一律 403）。

// 默认模型：gemini-3.5-flash-lite（默认 MINIMAL thinking、低延迟、Free tier 有独立限额）；
// 原 gemini-3.8-flash 在当前 Free tier 项目上服务端真实延迟 p50 约 101 秒，远超 45 秒超时。
// 支持通过环境变量 GEMINI_MODEL_ID 在运行时覆盖（在请求内读取，确保 Workers/OpenNext 生效）。
const DEFAULT_MODEL_ID = "gemini-3.5-flash-lite";

function getModelId(): string {
  return process.env.GEMINI_MODEL_ID?.trim() || DEFAULT_MODEL_ID;
}

// generateText 总超时：网站代理约 60 秒超时，Worker 必须先返回明确错误。
// AI SDK v5 的 generateText 本身不设超时；上游（Gemini）一旦停滞，fetch
// 永远不 resolve，catch 永远不会执行，Worker 会一直挂起。AbortSignal.timeout
// 让它在超时后快速失败，而不是无限等待。
const GENERATE_TIMEOUT_MS = 45_000;

// CORS 白名单：只有官网和本地开发能调这个接口。
const CORS_ALLOWLIST = [
  "https://actgds.com",
  "https://actgds.com.au",
  "http://localhost:3000",
];

// 请求体校验：messages 最多 20 条，单条内容最多 1000 字符，
// 防止畸形请求或超长文本刷爆额度。
const requestSchema = z.object({
  messages: z
    .array(
      z.object({
        role: z.enum(["user", "assistant", "system"]),
        content: z.string().min(1).max(1000),
      }),
    )
    .min(1)
    .max(20),
  profile: studentProfileSchema.partial().optional(),
});

function corsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get("origin");
  const headers: Record<string, string> = { Vary: "Origin" };
  if (origin && CORS_ALLOWLIST.includes(origin)) {
    headers["Access-Control-Allow-Origin"] = origin;
  }
  return headers;
}

function jsonWithCors(req: Request, data: unknown, status: number): Response {
  return Response.json(data, { status, headers: corsHeaders(req) });
}

// 浏览器跨域预检：官网前端在 POST 之前会先发 OPTIONS。
export async function OPTIONS(req: Request) {
  return new Response(null, {
    status: 204,
    headers: {
      ...corsHeaders(req),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, X-Gds-Internal",
      "Access-Control-Max-Age": "86400",
    },
  });
}

export async function POST(req: Request) {
  // 内部密钥头：官网代理（Service Binding）每次调用都带；没配 secret 时不拦截。
  const internalSecret = process.env.INTERNAL_AGENT_SECRET;
  if (internalSecret) {
    if (req.headers.get("x-gds-internal") !== internalSecret) {
      return jsonWithCors(req, { error: "未授权。" }, 403);
    }
  }

  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return jsonWithCors(
      req,
      {
        error:
          "GOOGLE_GENERATIVE_AI_API_KEY 未配置。请在 .env 或部署环境的 secrets 里设置（Google AI Studio 申请，见 .env.example）。",
      },
      500,
    );
  }

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return jsonWithCors(req, { error: "请求体不是合法的 JSON。" }, 400);
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return jsonWithCors(
      req,
      {
        error:
          "请求格式不正确：messages 需为 1–20 条、单条内容不超过 1000 字符。",
      },
      400,
    );
  }

  const { messages } = parsed.data;

  // 学员画像：前端传来的已提取槽位 + 本轮模型新提取的（经 update_student_profile 合并）。
  let knownProfile: Partial<StudentProfile> = {
    ...(parsed.data.profile ?? {}),
  };
  const updateProfileTool = createUpdateStudentProfileTool((patch) => {
    knownProfile = { ...knownProfile, ...patch };
  });

  // 已知画像拼进系统提示词，避免模型重复追问已有信息。
  const profileBlock =
    Object.keys(knownProfile).length > 0
      ? `\n\n## 已知学员画像（已有信息不要重复追问；新信息用 update_student_profile 更新）\n${JSON.stringify(knownProfile)}`
      : "";

  // 当前日期（澳大利亚悉尼时间）：模型没有“今天”的概念，必须显式给，
  // 否则“这周日/明天/下周”等相对日期算不准，check_availability 会拿到错误的日期。
  const today = new Date().toLocaleDateString("zh-CN", {
    timeZone: "Australia/Sydney",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "long",
  });
  const dateBlock = `\n\n今天是 ${today}（澳大利亚悉尼时间）。计算“今天/明天/本周日/下周”等相对日期时以此为准；传给工具的日期用 YYYY-MM-DD 格式。`;

  const t0 = Date.now();
  try {
    const result = await traceAgentCall("new-student-consultation", async () => {
      return generateText({
        model: google(getModelId()),
        system: SYSTEM_PROMPT + dateBlock + profileBlock,
        messages,
        tools: {
          check_availability: checkAvailabilityTool,
          calculate_commute: calculateCommuteTool,
          escalate_to_human: escalateToHumanTool,
          update_student_profile: updateProfileTool,
        },
        // 多步工具调用：先查空闲/通勤，再组织回复
        stopWhen: stepCountIs(5),
        // 失败只重试 1 次：重试白白烧额度
        maxRetries: 1,
        experimental_telemetry: { isEnabled: false },
        // 总超时（含重试）：超时后 generateText 以 AbortError 失败，
        // 走下方 catch 返回 502，不再无限挂起。
        abortSignal: AbortSignal.timeout(GENERATE_TIMEOUT_MS),
      });
    });

    const toolCalls = result.steps.flatMap((s) =>
      s.toolCalls.map((c) => c.toolName),
    );
    // 匿名计时日志（只记时长、步数、工具名，不记对话内容）：用于定位慢查询，
    // 把响应压到 5–10 秒量级；工具内部的耗时见各工具文件的 [check_availability] /
    // [calculate_commute] 日志。
    console.log("[agent-timing]", {
      totalMs: Date.now() - t0,
      steps: result.steps.length,
      toolCalls,
    });

    return jsonWithCors(
      req,
      {
        reply: result.text,
        knownProfile,
        // 工具调用记录（供前端判断是否已转人工）
        toolCalls,
      },
      200,
    );
  } catch (err) {
    // 模型调用失败时不要返回空 500：把原因写进日志，并给前端一句能看懂的话。
    const raw = err instanceof Error ? err.message : String(err);
    // 超时要单独识别：AbortSignal.timeout 触发时 generateText 以 AbortError
    // 失败；超时说明上游一直没有返回，和配额/过载是两回事，日志和返回
    // 文案都要区分开，否则下次挂起还是定位不到。
    const timedOut =
      err instanceof Error &&
      (err.name === "AbortError" ||
        err.name === "TimeoutError" ||
        /abort/i.test(raw));
    console.error("Agent 调用失败：", raw);
    console.log("[agent-timing]", {
      totalMs: Date.now() - t0,
      failed: true,
      timedOut,
    });
    const friendly = timedOut
      ? "请求超时了，请稍后再试一次，或直接打电话 0416 575 688 联系我们。"
      : /quota|RATE_LIMIT_EXCEEDED|配额/i.test(raw)
      ? "今天的咨询量已满，请明天再试，或直接打电话 0416 575 688 联系我们。"
      : /high demand|overloaded/i.test(raw)
      ? "模型现在比较忙，请过一会儿再试，或直接打电话 0416 575 688。"
      : "服务暂时不可用，请稍后再试，或直接打电话 0416 575 688 联系我们。";
    return jsonWithCors(req, { error: friendly }, 502);
  }
}
