# 知识库（Knowledge Base）— 新生咨询 AI Agent

本目录是新生咨询 AI Agent 的唯一事实来源（RAG 语料）。Agent 回答学员问题时，只能引用这里写明的事实；没有写明的，一律说不知道并转人工，**不许编**。

## Frontmatter 规范

每个 Markdown 文件顶部必须有 YAML Frontmatter：

```yaml
---
id: rates-and-packages            # 全库唯一，kebab-case
category: pricing-and-policies    # 所属模块
jurisdiction: ACT                  # ACT / NSW / AU / CN-HK 等
last_updated: 2026-12-03          # YYYY-MM-DD
strict_facts:
  - 工作日 $99/小时               # 每条都是可直接引用的硬事实
  - 套餐 10 小时 $948，仅周一至周五
---
```

## 更新规则

1. **事实变了，先改这里，再改评测集**（`evals/golden_dataset.json`），最后才动代码。
2. `strict_facts` 只写已经核实过的事实。没核实的写进正文的「待核实」小节，不要放进 `strict_facts`。
3. 价格、排班、政策类事实，改动后必须在 `last_updated` 更新日期，并在提交说明里写清楚改了什么。
4. 涉及法律、政府考试规则的内容，标注管辖地（`jurisdiction`），并注明来源（官网链接或文件）。
5. 不要在这里放学员个人信息、密码、密钥。

## 目录结构

- `01-school-profile/` — 学校与教练介绍
- `02-pricing-and-policies/` — 价格、套餐、取消与预约、服务范围
- `03-act-licensing/` — ACT 驾照（CBT&A、logbook、政府路考、海外驾照转换、中换港）
- `04-nsw-queanbeyan/` — NSW / Queanbeyan 相关
- `05-study-resources/` — 理论题库、HPT、NAATI 翻译
- `06-guardrails/` — 护栏与转人工规则（Agent 必须遵守）
