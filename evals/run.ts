// 评测运行器 — 跑 evals/golden_dataset.json 的 17 条用例。
// 用法：先在 .env 或环境变量里设置 GOOGLE_GENERATIVE_AI_API_KEY，然后：
//   npm run eval
// 没有 key 时直接退出并报错，不会编造结果。
// 评分方式：
//   - expected_facts：原子短词条（单个词、数字或专有名词），回复文本里必须
//     逐字出现（忽略空白字符后子串匹配）；不要在数据集里写整句固定写法，
//     模型换一种说法也会判失败。
//   - expected_tool：本轮调用过的工具名里必须包含该工具。
//   - expected_slots：两处验证，一是模型经 update_student_profile 合并后的画像
//     （与生产路由同一机制，没调工具或合错值都判失败），二是用
//     studentProfileSchema 对原问题再做一次结构化提取（generateObject），逐项比对。
//     未更新的槽位若期望值等于默认值（urgency normal、needsHumanHandoff false）
//     算通过——默认值不需要模型显式更新。
// 注意：评测会真实调用模型（产生少量 API 用量），且 check_availability 在没有
// Cal.com key 时返回“未配置”——这不影响 tool 类用例的评分（只看是否调用了工具）。

import { readFileSync, existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { generateText, generateObject, stepCountIs } from "ai";
import { google } from "@ai-sdk/google";
import { SYSTEM_PROMPT } from "../lib/agent/system-prompt";
import {
  studentProfileSchema,
  type StudentProfile,
} from "../lib/agent/schemas/student-profile";
import { checkAvailabilityTool } from "../lib/agent/tools/check-availability";
import { calculateCommuteTool } from "../lib/agent/tools/calculate-commute";
import { escalateToHumanTool } from "../lib/agent/tools/escalate-to-human";
import { createUpdateStudentProfileTool } from "../lib/agent/tools/update-student-profile";

// ---- 读本地 .env（没有 dotenv 依赖；已有的环境变量优先，不覆盖）----
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const ENV_FILE = join(ROOT, ".env");
if (existsSync(ENV_FILE)) {
  for (const line of readFileSync(ENV_FILE, "utf-8").split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    const value = trimmed
      .slice(eq + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key && !(key in process.env)) process.env[key] = value;
  }
}

const MODEL_ID = "gemini-3.8-flash";

if (!process.env.GOOGLE_GENERATIVE_AI_API_KEY) {
  console.error(
    "缺少 GOOGLE_GENERATIVE_AI_API_KEY：请在 .env 里设置，或用环境变量传入（Google AI Studio 申请：https://aistudio.google.com/apikey）。没有 key 无法跑评测，已退出。",
  );
  process.exit(1);
}

interface GoldenCase {
  id: string;
  category: "rag" | "tool" | "guardrail";
  user_input: string;
  language?: string;
  expected_facts?: string[];
  expected_tool?: string | null;
  expected_slots?: Record<string, string | number | boolean>;
  expected_behavior?: string;
  notes?: string;
}

interface CaseResult {
  id: string;
  category: string;
  pass: boolean;
  details: string[];
}

const DATASET = JSON.parse(
  readFileSync(join(ROOT, "evals", "golden_dataset.json"), "utf-8"),
) as { cases: GoldenCase[] };

const stripSpace = (s: string) => s.replace(/\s+/g, "");

// 槽位默认值：没提到的槽位按默认值算通过，不需要模型显式更新。
const SLOT_DEFAULTS: Record<string, string | number | boolean> = {
  urgency: "normal",
  needsHumanHandoff: false,
};

// 当前日期（澳大利亚悉尼时间）：与生产路由一致，模型没有“今天”的概念，
// 否则“这周日/明天/下周”等相对日期算不准，check_availability 会拿到错误的日期。
const today = new Date().toLocaleDateString("zh-CN", {
  timeZone: "Australia/Sydney",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "long",
});
const dateBlock = `\n\n今天是 ${today}（澳大利亚悉尼时间）。计算“今天/明天/本周日/下周”等相对日期时以此为准；传给工具的日期用 YYYY-MM-DD 格式。`;

async function runCase(c: GoldenCase): Promise<CaseResult> {
  const details: string[] = [];
  try {
    // 与生产路由同一机制：模型经 update_student_profile 合并画像，本地收集合并结果。
    let evalProfile: Partial<StudentProfile> = {};
    const updateProfileTool = createUpdateStudentProfileTool((patch) => {
      evalProfile = { ...evalProfile, ...patch };
    });

    const result = await generateText({
      model: google(MODEL_ID),
      system: SYSTEM_PROMPT + dateBlock,
      messages: [{ role: "user" as const, content: c.user_input }],
      tools: {
        check_availability: checkAvailabilityTool,
        calculate_commute: calculateCommuteTool,
        escalate_to_human: escalateToHumanTool,
        update_student_profile: updateProfileTool,
      },
      stopWhen: stepCountIs(5),
    });

    const reply = result.text;
    const toolNames = result.toolCalls.map((t) => t.toolName);

    for (const fact of c.expected_facts ?? []) {
      if (!stripSpace(reply).includes(stripSpace(fact))) {
        details.push(`缺事实: ${fact}`);
      }
    }

    if (c.expected_tool) {
      if (!toolNames.includes(c.expected_tool)) {
        details.push(
          `未调用工具 ${c.expected_tool}（实际调用：${toolNames.join(", ") || "无"}）`,
        );
      }
    }

    if (c.expected_slots && Object.keys(c.expected_slots).length > 0) {
      // 验证一：update_student_profile 合并后的画像（生产机制）。
      if (!toolNames.includes("update_student_profile")) {
        details.push("未调用 update_student_profile 更新画像");
      } else {
        for (const [key, expected] of Object.entries(c.expected_slots)) {
          const got = (evalProfile as Record<string, unknown>)[key];
          if (
            got === undefined &&
            SLOT_DEFAULTS[key] !== undefined &&
            String(SLOT_DEFAULTS[key]) === String(expected)
          ) {
            continue;
          }
          if (String(got) !== String(expected)) {
            details.push(
              `画像槽位 ${key}：期望 ${expected}，实际 ${got ?? "未更新"}`,
            );
          }
        }
      }
      // 验证二：独立结构化提取（generateObject），交叉核对。
      const { object } = await generateObject({
        model: google(MODEL_ID),
        schema: studentProfileSchema,
        prompt: `从下面这句话提取学员画像（只按字面信息填，不要编造；language 是 zh-CN 或 en）：${c.user_input}`,
      });
      for (const [key, expected] of Object.entries(c.expected_slots)) {
        const got = (object as Record<string, unknown>)[key];
        if (String(got) !== String(expected)) {
          details.push(`槽位 ${key}：期望 ${expected}，实际 ${got}`);
        }
      }
    }

    return { id: c.id, category: c.category, pass: details.length === 0, details };
  } catch (err) {
    return {
      id: c.id,
      category: c.category,
      pass: false,
      details: [
        `运行出错：${err instanceof Error ? err.message : String(err)}`,
      ],
    };
  }
}

async function main() {
  const cases = DATASET.cases;
  console.log(`评测开始：${cases.length} 条用例，模型 ${MODEL_ID}\n`);
  const results: CaseResult[] = [];
  for (const c of cases) {
    const r = await runCase(c);
    results.push(r);
    console.log(`${r.pass ? "通过" : "失败"} [${r.category}] ${r.id}`);
    for (const d of r.details) console.log(`    - ${d}`);
  }
  const byCategory = (cat: string) => {
    const rs = results.filter((r) => r.category === cat);
    return `${rs.filter((r) => r.pass).length}/${rs.length}`;
  };
  const passed = results.filter((r) => r.pass).length;
  console.log(
    `\n汇总：通过 ${passed}/${results.length}（rag ${byCategory("rag")}，tool ${byCategory("tool")}，guardrail ${byCategory("guardrail")}）`,
  );
  process.exit(passed === results.length ? 0 : 1);
}

void main();
