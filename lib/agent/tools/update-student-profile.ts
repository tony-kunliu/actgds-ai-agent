import { tool } from "ai";
import {
  studentProfileSchema,
  type StudentProfile,
} from "../schemas/student-profile";

// update_student_profile — 更新学员画像。
// 模型在对话中提取到新的学员信息（语言、suburb、驾照、目标、教练、紧急程度）时调用，
// 把新槽位合并进 knownProfile；路由把合并后的最新画像返回给前端，
// 前端下次请求带上它，Agent 就不再重复追问已知信息。
// 入参复用 studentProfileSchema.partial()：只传本轮新提取到的字段，未传的保持原值。

export function createUpdateStudentProfileTool(
  onUpdate: (patch: Partial<StudentProfile>) => void,
) {
  return tool({
    description:
      "提取到新的学员信息时调用，把新槽位合并进学员画像。只传本轮新提取到的字段，未传的保持原值。不要重复传已经知道的信息。",
    inputSchema: studentProfileSchema.partial(),
    execute: async (patch) => {
      onUpdate(patch);
      return { updated: true, profilePatch: patch };
    },
  });
}
