import { tool } from "ai";
import { z } from "zod";

// calculate_commute — 估算学员住处到上课地点的通勤时间。
// 免费服务，无需 key：
// - 地理编码：Nominatim（OpenStreetMap），https://nominatim.openstreetmap.org
// - 路线时长：OSRM 公共演示服务器 https://router.project-osrm.org
// 两者都可能限流或不可用；失败时一律返回 estimateMinutes: null，不编造分钟数。

const NOMINATIM_URL = "https://nominatim.openstreetmap.org/search";
const OSRM_URL = "https://router.project-osrm.org/route/v1/driving";
const USER_AGENT = "actgds-ai-agent/0.1 (contact: info@actgds.com.au)";

// 每次外部查询超时：Nominatim/OSRM 都是免费服务，偶尔停滞；fetch 本身
// 没有超时，挂起的查询会拖住整轮 generateText。两个地点串行查、OSRM 再
// 查一次，最坏约 15 秒，仍在 route.ts 的 generateText 总超时（45 秒）之内。
const FETCH_TIMEOUT_MS = 5_000;

// Nominatim 使用政策：最多 1 请求/秒。串行查、两次请求之间至少间隔 1.1 秒。
let lastNominatimAt = 0;
async function nominatimFetch(url: string) {
  const wait = 1100 - (Date.now() - lastNominatimAt);
  if (wait > 0) await new Promise((r) => setTimeout(r, wait));
  lastNominatimAt = Date.now();
  return fetch(url, {
    headers: { "User-Agent": USER_AGENT, Accept: "application/json" },
    signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
  });
}

async function geocode(
  place: string,
): Promise<{ lat: number; lon: number } | null> {
  // 同一个地名换几种写法依次试：实测 "Whitlam, Canberra, ACT" 查不到，
  // "Whitlam, ACT" 和 "Whitlam, Australian Capital Territory" 能查到；
  // "Gungahlin, Australian Capital Territory" 比 "Gungahlin, Canberra" 更准（后者会命中 Gungahlin Drive）。
  const queries = [
    `${place}, Australian Capital Territory, Australia`,
    `${place}, ACT, Australia`,
    `${place}, Canberra, ACT, Australia`,
  ];
  for (const q of queries) {
    const url = `${NOMINATIM_URL}?${new URLSearchParams({
      format: "json",
      limit: "1",
      q,
    })}`;
    try {
      const res = await nominatimFetch(url);
      if (!res.ok) continue;
      const data = (await res.json()) as Array<{ lat: string; lon: string }>;
      if (!Array.isArray(data) || data.length === 0) continue;
      const lat = Number(data[0].lat);
      const lon = Number(data[0].lon);
      if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue;
      return { lat, lon };
    } catch (err) {
      // 超时说明 Nominatim 停滞了，换写法重试也没用，直接失败，让外层
      // 返回 estimateMinutes: null；不要把超时伪装成“查不到地名”。
      if (
        err instanceof Error &&
        (err.name === "AbortError" || /abort/i.test(err.message))
      ) {
        throw err;
      }
      continue;
    }
  }
  return null;
}

interface OsrmResponse {
  routes?: Array<{ duration?: number; distance?: number }>;
}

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
    if (mode !== "driving") {
      return {
        suburb,
        destination,
        mode,
        estimateMinutes: null,
        note: "目前只支持驾车通勤估算；公交请以教练确认为准。",
      };
    }

    try {
      // 串行查两个地点（Nominatim 限流 1 请求/秒，见上面节流）。
      const t0 = Date.now();
      const from = await geocode(suburb);
      const to = await geocode(destination);
      if (!from || !to) {
        return {
          suburb,
          destination,
          mode,
          estimateMinutes: null,
          note: "没找到该 suburb 的位置，请确认拼写或以教练确认为准。",
        };
      }

      const url =
        `${OSRM_URL}/${from.lon},${from.lat};${to.lon},${to.lat}?overview=false`;
      const res = await fetch(url, {
        headers: { "User-Agent": USER_AGENT },
        signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      });
      if (!res.ok) {
        return {
          suburb,
          destination,
          mode,
          estimateMinutes: null,
          note: "路线服务暂时不可用，请以教练确认为准。",
        };
      }

      const data = (await res.json()) as OsrmResponse;
      const durationSec = data.routes?.[0]?.duration;
      if (typeof durationSec !== "number" || !Number.isFinite(durationSec)) {
        return {
          suburb,
          destination,
          mode,
          estimateMinutes: null,
          note: "路线服务没有返回可用时长，请以教练确认为准。",
        };
      }

      const estimateMinutes = Math.round(durationSec / 60);
      console.log("[calculate_commute]", {
        ms: Date.now() - t0,
        estimateMinutes,
      });
      return {
        suburb,
        destination,
        mode,
        estimateMinutes,
        note: `驾车约 ${estimateMinutes} 分钟（按当前路况估算，约数；具体接送安排以教练确认为准）。`,
      };
    } catch (err) {
      console.log("[calculate_commute]", {
        failed: true,
        timedOut:
          err instanceof Error &&
          (err.name === "AbortError" || /abort/i.test(err.message)),
      });
      return {
        suburb,
        destination,
        mode,
        estimateMinutes: null,
        note: "通勤估算服务暂时不可用，请以教练确认为准。",
      };
    }
  },
});
