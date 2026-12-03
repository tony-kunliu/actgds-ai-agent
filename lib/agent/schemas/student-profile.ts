import { z } from "zod";

// 学员画像（slots）— 对话中逐步提取，缺失项由 Agent 追问补齐。
// 评测集 evals/golden_dataset.json 的 tool-slot-extraction 用例以此 Schema 为准。

export const studentProfileSchema = z.object({
  // 学员首选语言：zh-CN（中文）/ en（英文）
  language: z.enum(["zh-CN", "en"]).describe("学员首选语言"),
  // 居住 suburb，例如 Belconnen、Gungahlin、Whitlam
  suburb: z.string().min(1).describe("学员居住的 suburb"),
  // 当前驾照情况：无驾照 / 中国驾照 / 其他国家驾照 / ACT 学习驾照 等
  currentLicense: z.string().min(1).describe("学员当前驾照情况"),
  // 目标：拿 ACT 驾照 / 换澳洲驾照 / 练车备考 / 换香港驾照 等
  goal: z.string().min(1).describe("学员目标"),
  // 想找的教练：Tony / Anna / 都可以
  preferredInstructor: z
    .enum(["Tony", "Anna", "either"])
    .describe("学员想找的教练"),
  // 紧急程度
  urgency: z.enum(["low", "normal", "high"]).describe("紧急程度"),
  // 是否需要转人工（复杂法律问题、投诉、学员明确要求真人等）
  needsHumanHandoff: z.boolean().describe("是否需要转人工"),
});

export type StudentProfile = z.infer<typeof studentProfileSchema>;
