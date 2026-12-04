import { google } from "@ai-sdk/google";
import { generateText, stepCountIs } from "ai";
import { SYSTEM_PROMPT } from "@/lib/agent/system-prompt";
import { studentProfileSchema } from "@/lib/agent/schemas/student-profile";
import { checkAvailabilityTool } from "@/lib/agent/tools/check-availability";
import { calculateCommuteTool } from "@/lib/agent/tools/calculate-commute";
import { escalateToHumanTool } from "@/lib/agent/tools/escalate-to-human";
import { traceAgentCall } from "@/lib/agent/observability";

// 新生咨询 AI Agent — Headless API。
// 嵌入 actgds.com.au：官网前端把学员消息 POST 到这里，返回 Agent 回复。
// 事实来源：docs/knowledge-base/（RAG 语料）；不知道的事实一律转人工，不许编。
// 模型：Google Gemini（Tony 用 Google AI Pro，没有 OpenAI key）。
// 模型 ID 只改下面 MODEL_ID 一行；当前是稳定版 Flash 模型 gemini-3.8-flash
// （Google 官方模型页 2026-12-03：Stable；gemini-2.5-flash 已弃用，gemini-3-flash 仍是 Preview）。
// 免费 key 的日限额只有 20 次（gemini-3.8-flash），超了会返回配额错误；
// 正式用建议给 Google Cloud 项目开按量付费，见 docs/deployment.md。

const MODEL_ID = "gemini-3.8-flash";

export async function POST(req: Request) {
  if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
    return Response.json(
      {
        error:
          "GOOGLE_GENERATIVE_AI_API_KEY 未配置。请在 .env 或部署环境的 secrets 里设置（Google AI Studio 申请，见 .env.example）。",
      },
      { status: 500 },
    );
  }

  const { messages, profile } = await req.json();

  // 学员画像：用 Zod 校验前端传来的已提取槽位（缺失项由 Agent 在对话中追问补齐）。
  const parsedProfile = studentProfileSchema.partial().safeParse(profile ?? {});
  const knownProfile = parsedProfile.success ? parsedProfile.data : {};

  try {
    const result = await traceAgentCall("new-student-consultation", async () => {
      return generateText({
        model: google(MODEL_ID),
        system: SYSTEM_PROMPT,
        messages,
        tools: {
          check_availability: checkAvailabilityTool,
          calculate_commute: calculateCommuteTool,
          escalate_to_human: escalateToHumanTool,
        },
        // 多步工具调用：先查空闲/通勤，再组织回复
        stopWhen: stepCountIs(5),
        // 失败只重试 1 次：免费 key 日限额只有 20 次，重试白白烧额度
        maxRetries: 1,
        // 已知画像随系统提示词一起给模型，避免重复追问
        experimental_telemetry: { isEnabled: false },
      });
    });

    return Response.json({
      reply: result.text,
      knownProfile,
      // 工具调用记录（供前端判断是否已转人工）
      toolCalls: result.steps.flatMap((s) => s.toolCalls.map((c) => c.toolName)),
    });
  } catch (err) {
    // 模型调用失败时不要返回空 500：把原因写进日志，并给前端一句能看懂的话。
    const raw = err instanceof Error ? err.message : String(err);
    console.error("Agent 调用失败：", raw);
    const friendly = /quota|RATE_LIMIT_EXCEEDED|配额/i.test(raw)
      ? "今天的咨询量已满，请明天再试，或直接打电话 0416 575 688 联系我们。"
      : /high demand|overloaded/i.test(raw)
        ? "模型现在比较忙，请过一会儿再试，或直接打电话 0416 575 688。"
        : "服务暂时不可用，请稍后再试，或直接打电话 0416 575 688 联系我们。";
    return Response.json({ error: friendly }, { status: 502 });
  }
}
