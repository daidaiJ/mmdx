> English · [中文](EXTENSIONS.md)

# Extension-block gallery

One PNG **rendered by this tool** per fence (`bun scripts/make-review.ts`). Extension blocks are PNG-only. All of them take `--title` / `--subtitle` / `--source` / `--unit` chrome; accent color follows `--brand`. Their PNGs also carry image metadata by default (time, title, theme, `mmdx <version>`, project copyright, source); customize with `--author` / `--copyright` / `--meta key=value`, or disable with `--no-meta`. Field table: [HUMAN_GUIDE image metadata](HUMAN_GUIDE.en.md#image-metadata).

Twenty-one mermaid types: [contact-sheet-pele.png](../tests/contact-sheet-pele.png) (`bun scripts/make-contact-sheet.ts` writes `tests/contact-sheet.png`; the `-pele` file is an identical copy, kept for older links — Pele is the only engine, so there is no per-engine pair anymore).

Canvas: chat / narrow columns use `--preset column` (800px@2, 18px type, 200px label wrap — about 1/3 of a 2K screen), and extension blocks lay out to that canvas. In `--json.warnings`, `column-shrink` (a mermaid diagram or ` ```chart ` whose intrinsic width exceeds 800px, so CSS scales it down) and `column-landscape` (source is `flowchart LR/RL`) are this canvas telling you it is over budget. Slides use `--preset slide`, Word/PDF `a4`, Feishu cards `square`.

A standalone `.html` file is not an extension block: it is screenshotted whole as PNG or exported to PDF through a different path — see [Whole-page HTML screenshots, PDF and preview](HUMAN_GUIDE.en.md#whole-page-html-screenshots-pdf-and-preview).

---

## table

GFM pipe table. Alignment, inline `**bold**`, and `` `code` `` are supported.

````markdown
```table
| 阶段 | 负责人 | 工时 | 状态 |
|:-----|:------:|-----:|:----|
| 需求评审 | 张三 | 3h | ✅ done |
| 核心开发 | 李四 | **16h** | 🔄 in progress |
| `code review` | 王五 | 4h | pending |
```
````

![table](ext-table.png)

## list

Nested Markdown lists (unordered and ordered may mix).

````markdown
```list
- 渲染管线
  - 检测浏览器（Edge/Chrome）
  - 复用页面池
- 主题系统
  - 内置 8 套预设
  - `--theme-js` 与 `--css` 自定义
- 导出
  1. SVG（svgo 压缩）
  2. PNG（2x 高清）
```
````

![list](ext-list.png)

## card

One card per line: `emoji | title | description` (emoji and description optional). Two-column grid.

````markdown
```card
🚀 | 渲染管线 | 单浏览器页池复用，PNG 2x 无损导出
🎨 | 主题系统 | tech/openai/excalidraw/ios/acnh/epaper/zed/zed-light 八套预设
🧩 | 扩展语法 | 表格、列表、卡片均可独立成图
📦 | 二进制分发 | Release 直接下载，免 Node 运行时
```
````

![card](ext-card.png)

## chart

`type: bar | line | pie` plus CSV or a GFM table. ≤6 categories × ≤2 series; over-limit fails and points at [AntV mcp-server-chart](https://github.com/antvis/mcp-server-chart). **Do not hand-write `xychart-beta`.** Fence `title` / `unit` / `source` print on the caption chrome.

````markdown
```chart
type: bar
title: 各区销量
unit: 万元
source: 销量表
华东, 120
华南, 86
华北, 64
```
````

![chart](ext-chart.png)

## kpi

Big numbers, ≤4 rows. Delta column is red-up / green-down; only the first value uses the accent color.

````markdown
```kpi
GMV | 1.28 亿 | +12%
订单 | 8.6 万 | -3%
客单 | 149 元 | +6%
```
````

![kpi](ext-kpi.png)

## compare

Two columns exactly: `name | subtitle | points`.

````markdown
```compare
方案 A | 自建渲染 | 可控、无外网、中文一致
方案 B | 远程图表 MCP | 图型全、有网络依赖
```
````

![compare](ext-compare.png)

## funnel

Conversion funnel, ≤6 layers: `stage, value`. Labels sit outside the bars; bar width follows quantity.

````markdown
```funnel
访问, 10000
下单, 1200
支付, 860
```
````

![funnel](ext-funnel.png)

## task

Status snapshot (not a schedule). Statuses: 未开始 / 设计 / 开发 / 测试 / 已上线 / 已取消, ≤10 rows. Use mermaid `gantt` for schedules and `kanban` for multi-column boards.

Syntax: `name | status | date | effort | optional tag`

````markdown
```task
用户中心改版 | 开发 | 09-08 | 5人天 | 卡点
支付对账 | 未开始 | 09-15 | 3人天
数据迁移 | 测试 | 09-01 | 8人天
旧版下线 | 已上线
短信通道切换 | 已取消
视觉稿 | 设计
```
````

![task](ext-task.png)

## progress

Concentric rings, ≤4. `name, percent` or `name, value, target`. Absolute values belong on kpi.

````markdown
```progress
Q1 收入, 87
交付里程碑, 4300, 5000
采纳率, 62
```
````

![progress](ext-progress.png)

## gauge

Side-by-side semicircle dials (sports-watch style), ≤4. Same syntax as progress: `name, percent` or `name, value, target`. Digits sit in the arc, names below. Use this for several metrics side by side; stacked attainment stays on progress.

````markdown
```gauge
覆盖率, 87
SLO, 99
采纳率, 62
```
````

![gauge](ext-gauge.png)

## vs

Two numeric columns on the same metrics (before/after, us/them), ≤6 rows. Optional header `, left, right`. Qualitative option compare stays on compare; multi-category bars stay on chart bar.

````markdown
```vs
, 优化前, 优化后
构建耗时, 42, 11
镜像体积, 1.8, 0.6
CI 分钟, 8, 3
单测, 12, 12
```
````

![vs](ext-vs.png)

## heatmap

Week-column calendar heatmap (office card, not a GitHub widget). `YYYY-MM-DD, count`; missing days are 0; weeks start Monday; span ≤12 weeks. Cell size grows when the span is short; non-zero days show the count. Full-year or hourly heatmaps go to AntV.

````markdown
```heatmap
2026-09-01, 2
2026-09-02, 5
2026-09-03, 1
2026-09-05, 8
2026-09-08, 12
2026-09-09, 4
2026-09-10, 7
2026-09-11, 3
2026-09-15, 6
2026-09-16, 9
2026-09-18, 1
2026-09-22, 4
2026-09-23, 2
2026-09-25, 11
```
````

![heatmap](ext-heatmap.png)

## swimlane

Cross-team handoff: `step | lane | next`, ≤5 lanes ≤8 steps. Loops, parallelism, and decisions stay on flowchart.

````markdown
```swimlane
提需求 | 产品 | 评审
评审 | 产品 | 开发
开发 | 研发 | 联调
联调 | 测试 | 上线
上线 | 运维
```
````

![swimlane](ext-swimlane.png)

---

## Regenerating samples

```bash
bun scripts/make-contact-sheet.ts   # twenty-one-type collage → tests/contact-sheet.png (Pele is the only engine; contact-sheet-pele.png is an identical copy)
bun scripts/make-review.ts          # extension samples → docs/ext-*.png
```
