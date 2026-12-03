import { tool } from "ai";
import { z } from "zod";

// check_availability — 查 Cal.com 实时空闲。
// 规则：预约时间绝不能凭记忆编造，必须调这个工具。
// TODO（阶段 2）：接 Cal.com API v2（CAL_API_KEY + event type id），
// 现在先返回未配置状态，避免返回编造的空闲时间。

const CAL_API_KEY = process.env.CAL_API_KEY;
const EVENT_TYPES: Record<string, string | undefined> = {
  Tony: process.env.CAL_TONY_EVENT_TYPE_ID,
  Anna: process.env.CAL_ANNA_EVENT_TYPE_ID,
};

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
    if (!CAL_API_KEY || !EVENT_TYPES[instructor]) {
      // 未配置时明确返回未配置，绝不编造“有空”。
      return {
        configured: false,
        instructor,
        date,
        available: null,
        slots: [],
        note: "Cal.com 未配置（缺 CAL_API_KEY 或 event type id），请转人工确认：Tony 0416 575 688 / Anna 0425 404 920。",
      };
    }
    // TODO: GET https://api.cal.com/v2/slots?eventTypeId=...&start=...&end=...
    // 用 date + durationMinutes 过滤，返回可约开始时间列表。
    return {
      configured: true,
      instructor,
      date,
      time: time ?? null,
      durationMinutes,
      available: null,
      slots: [],
      note: "TODO: Cal.com API 接入待实现。",
    };
  },
});
