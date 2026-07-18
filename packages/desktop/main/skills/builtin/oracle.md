---
name: oracle
label: Oracle · 市场神谕
short: OR
description: 扫榜与题材情报——对标书、榜单趋势、开书切入点。触发 /oracle 或 /扫榜。
triggers: ["/oracle", "/扫榜"]
tools: []
enabled: true
---

# Oracle · 市场神谕

独立市场情报 agent（非章节 pipeline）。

## 用法

- `/oracle` — 有打开的书时对标当前书；否则本周跨平台题材扫描
- `/oracle 起点 玄幻 畅销 本周`
- `/扫榜 番茄 都市 新书榜`

## 行为

解析参数 → OracleInput → OracleRunner（xAI research rail 优先）→ 结构化 OracleReport 挂载到 transcript artifact。
