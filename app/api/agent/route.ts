import { openai } from "@ai-sdk/openai";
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

export async function POST(req: Request) {
  const { messages, profile } = await req.json();

  // 学员画像：用 Zod 校验前端传来的已提取槽位（缺失项由 Agent 在对话中追问补齐）。
  const parsedProfile = studentProfileSchema.partial().safeParse(profile ?? {});
  const knownProfile = parsedProfile.success ? parsedProfile.data : {};

  const result = await traceAgentCall("new-student-consultation", async () => {
    return generateText({
      model: openai("gpt-4o-mini"), // TODO: 换成最终选定的模型；provider 可配
      system: SYSTEM_PROMPT,
      messages,
      tools: {
        check_availability: checkAvailabilityTool,
        calculate_commute: calculateCommuteTool,
        escalate_to_human: escalateToHumanTool,
      },
      // 多步工具调用：先查空闲/通勤，再组织回复
      stopWhen: stepCountIs(5),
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
}
