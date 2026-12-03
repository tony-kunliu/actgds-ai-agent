// 可观测性 — 预留 Langfuse 接入点。
// 未配置 LANGFUSE_* 时为 no-op，不影响 Agent 运行；
// 配置后 traceAgentCall 会把每次 Agent 调用记成一条 Langfuse trace，
// 用于回看对话、评测与成本统计。
// TODO（阶段 2）：npm i langfuse 后把 no-op 换成真正的 Langfuse client。

const LANGFUSE_ENABLED = Boolean(
  process.env.LANGFUSE_PUBLIC_KEY && process.env.LANGFUSE_SECRET_KEY,
);

export async function traceAgentCall<T>(
  name: string,
  fn: () => Promise<T>,
): Promise<T> {
  if (!LANGFUSE_ENABLED) {
    return fn();
  }
  // TODO: langfuse.trace({ name }) 包裹 fn，并在结果里记 input/output 与用量。
  return fn();
}

export function isObservabilityEnabled(): boolean {
  return LANGFUSE_ENABLED;
}
