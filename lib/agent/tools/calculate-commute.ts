import { tool } from "ai";
import { z } from "zod";

// calculate_commute — 估算学员住处到上课地点的通勤时间。
// TODO（阶段 2）：接入地图 API（例如 Google Maps Distance Matrix），
// 按实时路况返回驾车时间。现在只做输入校验与结构化返回，不编造分钟数。

export const calculateCommuteTool = tool({
  description:
    "估算学员从居住 suburb 到上课地点的通勤时间。返回 estimateMinutes（分钟，约数）与备注；不确定时返回 null 并建议向教练确认。",
  inputSchema: z.object({
    suburb: z.string().min(1).describe("学员居住的 suburb，例如 Gungahlin"),
    destination: z
      .string()
      .default("Whitlam")
      .describe("上课地点，默认 Whitlam（学校所在地）"),
    mode: z.enum(["driving", "bus"]).default("driving").describe("出行方式"),
  }),
  execute: async ({ suburb, destination, mode }) => {
    // TODO: 接入地图 API 后按 suburb + destination 实时计算。
    return {
      suburb,
      destination,
      mode,
      estimateMinutes: null,
      note: "通勤时间估算尚未接入地图 API，请以教练确认为准；一般建议预留充足时间提前到达。",
    };
  },
});
