import { tool } from "ai";
import { z } from "zod";

// check_availability — 查 Cal.com 实时空闲。
// 规则：预约时间绝不能凭记忆编造，必须调这个工具。
// 接 Cal.com API v2（GET /v2/slots，cal-api-version: 2024-09-04），v1 已停用。
// API key 设置页：https://app.cal.com/settings/developer/api-keys
// （旧地址 /settings/my-account/api-keys 已 404）。
// Tony 的主课 event type ID 默认 7209916（ACT Golden Driving School |
// Tony Driving Lesson，默认 90 分钟）；其他：QA 8023251、Secret 7209846、
// 30 min 7209845、15 min 7209844。
// Anna 的 event type 不在 Tony 账号里（无团队）：用 Anna 自己账号的
// CAL_ANNA_API_KEY + CAL_ANNA_EVENT_TYPE_ID；Tony 的 key 查不到 Anna
// 的空闲。任一教练的 key 或 event type 未配置时走下面的“未配置转人工”
// 分支，不报错、不编造。
// 未配置或查询失败时返回 configured: false，绝不编造“有空”。

// 每位教练用自己账号的 API key：Tony 用 CAL_API_KEY，Anna 用
// CAL_ANNA_API_KEY（未设置时回退到 CAL_API_KEY，仅用于兼容旧配置）。
const CAL_API_KEYS: Record<string, string | undefined> = {
  Tony: process.env.CAL_API_KEY,
  Anna: process.env.CAL_ANNA_API_KEY ?? process.env.CAL_API_KEY,
};
const EVENT_TYPES: Record<string, string | undefined> = {
  Tony: process.env.CAL_TONY_EVENT_TYPE_ID ?? "7209916",
  Anna: process.env.CAL_ANNA_EVENT_TYPE_ID,
};

const CONTACT_NOTE =
  "请转人工确认：Tony 0416 575 688 / Anna 0425 404 920。";
const TIME_ZONE = "Australia/Sydney";

// Cal.com 查询超时：上游偶尔会停滞；fetch 本身没有超时，挂起的查询会
// 拖住整轮 generateText。超时后走下面 catch 返回 configured: false，
// 模型照常回答，不会整轮 502。
const FETCH_TIMEOUT_MS = 8_000;

interface CalSlotsResponse {
  status?: string;
  data?: Record<string, Array<{ start: string; end: string }>>;
}

export const checkAvailabilityTool = tool({
  description:
    "查询某位教练在指定日期与时间段的实时空闲。预约前必须调用。返回 availability 为 true/false，以及可约的开始时间列表。",
  inputSchema: z.object({
    instructor: z.enum(["Tony", "Anna"]).describe("教练"),
    date: z.string().describe("日期，YYYY-MM-DD"),
    time: z.string().optional().describe("希望的开始时间，HH:mm（可选）"),
    durationMinutes: z
      .number()
      .default(90)
      .describe("课时长度（分钟），默认 90"),
  }),
  execute: async ({ instructor, date, time, durationMinutes }) => {
    if (!CAL_API_KEYS[instructor] || !EVENT_TYPES[instructor]) {
      // 未配置时明确返回未配置，绝不编造“有空”。
      return {
        configured: false,
        instructor,
        date,
        available: null,
        slots: [],
        note: `Cal.com 未配置（缺 API key 或 event type id）。${CONTACT_NOTE}`,
      };
    }

    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
      return {
        configured: false,
        instructor,
        date,
        available: null,
        slots: [],
        note: `日期格式不对，需要 YYYY-MM-DD。${CONTACT_NOTE}`,
      };
    }

    try {
      const params = new URLSearchParams({
        eventTypeId: EVENT_TYPES[instructor] as string,
        start: date,
        end: date,
        timeZone: TIME_ZONE,
        format: "range",
        duration: String(durationMinutes),
      });
      const fetchT0 = Date.now();
      const res = await fetch(`https://api.cal.com/v2/slots?${params}`, {
        headers: {
          Authorization: `Bearer ${CAL_API_KEYS[instructor]}`,
          "cal-api-version": "2024-09-04",
        },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });

      if (!res.ok) {
        console.log("[check_availability]", {
          fetchMs: Date.now() - fetchT0,
          status: res.status,
        });
        return {
          configured: false,
          instructor,
          date,
          available: null,
          slots: [],
          note: `Cal.com 查询失败（HTTP ${res.status}），请稍后重试或转人工确认：Tony 0416 575 688 / Anna 0425 404 920。`,
        };
      }

      const body = (await res.json()) as CalSlotsResponse;
      if (
        body.status !== "success" ||
        typeof body.data !== "object" ||
        body.data === null
      ) {
        return {
          configured: false,
          instructor,
          date,
          available: null,
          slots: [],
          note: `Cal.com 返回了无法识别的结果。${CONTACT_NOTE}`,
        };
      }

      // data 按日期分组；只取所查那天的时段（format=range 返回 {start, end}）。
      const daySlots = body.data[date] ?? [];
      console.log("[check_availability]", {
        fetchMs: Date.now() - fetchT0,
        status: res.status,
        slots: daySlots.length,
      });
      const matching = time
        ? daySlots.filter((s) => s.start.slice(11, 16) === time)
        : daySlots;
      const slots = matching.map((s) => s.start);
      const available = slots.length > 0;

      return {
        configured: true,
        instructor,
        date,
        time: time ?? null,
        durationMinutes,
        available,
        slots: slots.slice(0, 10),
        note: available
          ? `${date} ${time ? `${time} 有空` : `共有 ${slots.length} 个可约时段`}（${durationMinutes} 分钟，以 Cal.com 实时日历为准）。`
          : `${date}${time ? ` ${time}` : ""} 已约满（已查过 Cal.com 实时日历，当天没有可约时段，不是系统故障）。请直接告诉学员当天已满，并问他想换哪天；不要说系统读不到日历，也不要马上转人工——只有学员明确要求找真人，或连续两次都约不上，才调 escalate_to_human。`,
      };
    } catch (err) {
      // 超时（AbortSignal.timeout）与其它网络失败要区分：超时说明 Cal.com
      // 一直没有返回，下次定位能直接看到。
      const timedOut =
        err instanceof Error &&
        (err.name === "AbortError" || /abort/i.test(err.message));
      console.log("[check_availability]", { failed: true, timedOut });
      return {
        configured: false,
        instructor,
        date,
        available: null,
        slots: [],
        note: timedOut
          ? `Cal.com 查询超时（${FETCH_TIMEOUT_MS / 1000} 秒内没有返回）。${CONTACT_NOTE}`
          : `Cal.com 查询出错（网络或服务异常）。${CONTACT_NOTE}`,
      };
    }
  },
});
