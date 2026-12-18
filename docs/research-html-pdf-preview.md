# 调研：AI 写 HTML → 预览 / 交互编辑 / 批注 / 导出 PDF（+ EPUB）

> 对象：**效果对标 Gemini App 的电子文档风格 HTML（AI 写 HTML 文档 → 预览 / 改字 / 批注 / 渲染导出 PDF、EPUB）**，不接入 Gemini 或 Codex 的接口（2026-12-18 核实）
> 约束：mmdx 是 Bun + TypeScript、单文件 exe、puppeteer-core 复用本机 Edge/Chrome、离线中文一致、面向 AI agent 的 CLI
> 结论先行：**没有单一开源库能整包满足「预览 + 交互改字 + 批注反馈 + PDF + EPUB」**，但拼装成本很低，而且 mmdx 的 Chromium 管线已经覆盖最难的一段：
> 1. **PDF 导出**：直接复用现有 `puppeteer-core` 的 `Page.pdf()`，零新依赖、零新运行时；PDF 的版面与预览同引擎。需要分页头尾/目录页码时再加 Paged.js（MIT）。
> 2. **预览 + 改字 + 批注**：没有合适的可嵌入组件，自己写一个 ~1–2k 行的本地预览壳（`Bun.serve` + 沙箱 iframe + postMessage）最稳；标注层可直接移植 `html-annotated-preview`（MIT，~700 行 vanilla JS）的交互与「复制为 prompt」格式；批注数据模型照 W3C Web Annotation 的 selector + text quote，方便 agent 精确回到源码位置。
> 3. **EPUB**：成本低（约 1–2 天），用 `@voidberg/quarto`（MIT、零原生依赖、纯内存、Bun 可用、CI 跑 EPUBCheck）；针对 reflowable 单独写一套 EPUB CSS 与章节切分即可，不追求与分页预览同像素。
> 不建议打包：Vivliostyle CLI / Stagewise（AGPL-3.0）、Agentation（PolyForm Shield，非 OSI 许可）、GenOffice / Open Design / Open CoDesign / Atelier（完整 Electron/Next 应用，不是库）。

---

## 1. 效果基线：Gemini 文档风格与 Codex 交付链（仅对标体验，不接入）

| 能力 | Gemini Canvas（Gemini Enterprise 文档口径） | Codex Desktop |
| --- | --- | --- |
| 产物形态 | 单文件自包含 HTML，实时预览；文档/幻灯片/应用同屏 | 能写本地 HTML/CSS 交付物 |
| 直接编辑 | 手动增删改文字、标题/粗斜体/列表，自动保存；应用内「选中预览元素再提问」 | 无内置 HTML 预览/编辑 UI |
| 选区改字 | 划选文本弹「Ask Gemini」框或主输入框下指令；应用走**搜索替换式局部更新**，不重写整文件 | — |
| 批注/版本 | undo/redo；应用版本历史可对比 | — |
| 导出 | Docs / Slides / PDF / 下载 HTML；2026-10-29 起在聊天内直接创建、预览、编辑 PDF/Docs/Sheets，可划选段落/表格让 Gemini 只改该处 | **缺口**：issue [#30900](https://github.com/openai/codex/issues/30900)（2026-07-02）记录 projectless 会话里 HTML 写好但无稳定本地渲染/预览/导出路径，期望链路是「写 HTML → 本地渲染 → 导出 PNG/PDF」 |

结论：这类体验的核心不是「生成 HTML」，而是最后一段交付链——**实时预览、就地改、指哪改哪、版本可退、一键导出**。这正是 mmdx 可以用「CLI + 本机 Chromium」补上的位置，也是 Codex 目前留下的空档。

## 2. 开源近似项目（可参考/可复用部分）

| 项目 | 许可 | 形态 | 与本需求相关的关键实现 | 能否直接集成进 mmdx |
| --- | --- | --- | --- | --- |
| [Open CoDesign](https://github.com/OpenCoworkAI/open-codesign) | MIT | Electron 桌面应用（BYOK，多模型） | 沙箱 iframe 预览；**Comment 模式**：点任意元素落 pin、留言，模型只重写该区域；AI 生成的 Tweaks 滑杆；导出 HTML / **PDF（本地 Chrome）** / PPTX / ZIP / MD | 应用整体不嵌入；MIT 可借代码与交互模式 |
| [Open Design](https://github.com/nexu-io/open-design) | Apache-2.0 | Next.js 16 + 守护进程 + Electron | 单页 HTML 在沙箱 iframe 渲染；设计系统 `DESIGN.md`；decks 导出 HTML / **PDF（浏览器打印）** / PPTX / ZIP / MD；`od mcp install <agent>` 接 20+ CLI | 同上；架构与 token 文件思路可借 |
| [Atelier](https://github.com/liush2yuxjtu/atelier) | MIT | 可自托管 Next.js 应用 | **opaque-origin iframe**（`sandbox="allow-scripts"` 且不给 `allow-same-origin`）+ 带 per-board nonce 的 postMessage；框内 Edit / Inspect / **Comment** 三模式；pin 评论排队进入下一轮 agent turn 并按 id resolve；PDF 按 artboard 页面尺寸导出 | 同上；iframe 隔离协议是现成范本 |
| [GenOffice](https://github.com/genspark-ai/genoffice) | Apache-2.0 | Electron AI Office 套件 | HTML 应用：**单击元素改样式、双击改文字、可切 CodeMirror 源码**；Markdown 块编辑器选中文字弹 **Ask AI**；导出 PDF / Word；PDF 用 PDFium 原位改字 | 应用整体过重；交互细节参考 |
| [html-annotated-preview](https://github.com/myttttttt/html-annotated-preview) | MIT | Claude Code skill，纯 vanilla JS/CSS（~700 行） | 注入静态 HTML 的标注层：划选文字高亮 + 框选区域 + 评论；**状态机**（suggested/active/exported/done，不重复导出）；**CSS 实时修改**；「Copy N new」生成结构化 Markdown prompt；localStorage 持久化；打印时隐藏工具栏保留浅色高亮；支持 AI 预标注 | **交互与复制格式可移植**，最贴近「静态 HTML 批注」场景 |
| [Agentation](https://github.com/benjitaylor/agentation) | PolyForm Shield 1.0.0（源码可见，非 OSI） | React 工具栏 npm 包 + 可选 MCP | 点元素 / 选文字 / 多选 / 框选；输出带 selector、位置、上下文的 Markdown；支持 shadow root 与同源 iframe；可接 MCP 直传 agent | **许可不适合随 MIT 单文件分发**；只参考数据字段 |
| [Stagewise](https://github.com/stagewise-io/stagewise) | AGPL-3.0 | 浏览器工具栏 + 开源 agentic IDE | 点元素拿 HTML/关键样式/包围盒/选择器路径，直接发 Cursor / Claude Code | 不打包（AGPL） |
| [Onlook](https://github.com/onlook-dev/onlook) | Apache-2.0 | React/Next 可视化编辑器 | 在真实 DOM 上选中编辑，右键跳到源码位置 | 绑定 React 工程，不适用于任意单文件 HTML |
| [Presenton](https://github.com/presenton/presenton) | 开源 | AI 演示文稿生成器/API | 可编辑幻灯片预览，导出 PPTX / PDF | 仅演示文稿域，不引入 |

**改字方案取舍**：结构化编辑器（Tiptap / ProseMirror / Lexical）适合 Markdown 或文档模型（GenOffice 的 Markdown 应用用 Tiptap）；面对 AI 手写的任意 HTML，**按文本叶子块开 `contenteditable`（双击进入、`plaintext-only`）+ DOM 补丁** 更轻且不破坏排版；复杂样式调整用「Tweaks」式参数面板或直接改 CSS 变量。Onlook / ProseMirror 这类重型编辑器都不适配单文件交付。

## 3. HTML → PDF 引擎对比

| 引擎 | 许可/运行时 | 预览一致性 | 分页能力 | 集成成本 | 结论 |
| --- | --- | --- | --- | --- | --- |
| **Chromium `Page.pdf()`**（puppeteer-core，mmdx 已有） | Apache-2.0，复用本机 Edge/Chrome | **最高**（预览与打印同一引擎） | `@page` 尺寸/边距、`break-*`、`printBackground`、`displayHeaderFooter` 模板；Chrome 131+ 支持 `@page` margin boxes（`@bottom-center { content: "Page " counter(page) " of " counter(pages) }`） | **近零**：新增一个 `renderPdf()` + 选项映射 | **主路径** |
| [Paged.js](https://github.com/pagedjs/pagedjs) + pagedjs-cli | MIT，npm / 浏览器 polyfill | 高（浏览器内先分页再打印，预览=分页后版面） | CSS Paged Media 补全：页框、页眉页脚、目录与交叉引用、书页级排版；CLI 用 Puppeteer 出 PDF | 中低：约 1 天接入预览壳；需处理编辑交互与分页重排 | 需要「翻页预览/页眉页脚/目录页码」时再加 |
| [Vivliostyle CLI](https://github.com/vivliostyle/vivliostyle-cli) | **AGPL-3.0**，Node + Chromium/Docker | 高（自带 `preview` 服务） | CSS Paged Media，PDF/EPUB/WebPub 同源输出 | 中：作为外部命令可用，但不是库 | 许可与单文件分发冲突，**不打包** |
| WeasyPrint | BSD-3，Python + Pango/GTK | 中（自研布局，不跑 JS） | 分页 CSS 最强（`target-counter` 目录页码） | 高：Windows 需 Python 与原生库，违背免运行时 | 不采用 |
| wkhtmltopdf | 已归档（2023），2012 年 WebKit | 低 | 旧，flex/grid/CSS 变量坏 | — | 淘汰 |
| Gotenberg | MIT，Docker 服务 | 高（Chromium） | 同 Chromium / LibreOffice | 需常驻服务 | 服务器形态才考虑，本地 CLI 不需要 |
| PrinceXML | 商业（$3,800/server） | 高 | 最强印刷级 | 成本高 | 不采用 |

补充：`Page.pdf()` 默认用 `print` 媒体类型打印、默认不印背景色（需 `printBackground: true`）；相对路径资源要 `page.goto(file://…)` 而非 `setContent`；Puppeteer 的 `outline` 可生成 PDF 书签。若批注必须落在 **PDF 文件本身**（审阅者只拿到 PDF），可用 pdf.js（Apache-2.0）+ pdf-annotate.js（MIT）在 PDF 坐标层标注；但坐标与源码无映射，改字反馈仍应发生在前一步的 HTML 预览里。

## 4. EPUB 导出对比

| 方案 | 许可 / 依赖 | 成本 | 限制 | 结论 |
| --- | --- | --- | --- | --- |
| **[@voidberg/quarto](https://github.com/voidberg/quarto)** | MIT；纯 JS + fflate，零原生依赖；Node/Deno/**Bun**/浏览器/Worker；返回 `Uint8Array` | **低**：`generateEpub({ title, author, language, chapters, css, cover, includeToc, … })` | 新项目（2026-07，星数少，CI 用 EPUBCheck 验证过约千篇网页）；章节由调用方切分；CSS 按 reflowable 子集写；无内嵌字体参数（可后处理 ZIP 补） | **主路径** |
| [epub-gen-memory](https://github.com/cpiber/epub-gen-memory) | 开源 npm，HTML → EPUB，自动下载图片 | 低 | 较老、生态依赖更多 | 备选 |
| Vivliostyle CLI | AGPL-3.0 | 中 | 能同源产出 PDF + EPUB + preview，但许可和体量不适合内置 | 不打包；可文档建议外挂 |
| Pandoc / Calibre `ebook-convert` | GPL 外部二进制 | 中 | 需用户另装，离线一致性差 | 不内置 |
| 手写 EPUB 3（zip: mimetype + container.xml + XHTML + OPF + nav + 资源） | 无依赖 | 中 | 规范化（XHTML 序列化、OPF 元数据、导航、图片 MIME）坑多 | 不值得重复造 |

背景：EPUB 3.3 核心媒体类型已包含 WOFF2/SFNT 字体，可内嵌字体；但阅读器对 CSS（无可靠 grid/flex、分页由阅读器决定）与字体回退差异大。mmdx 已有中文 WOFF2 子集，可作为可选内嵌资产；默认仍建议交给阅读器系统字体，避免体积膨胀。

## 5. 建议集成路线（mmdx）

保持三条底线：**离线、单文件 exe、不绑定具体 LLM（BYOA，agent 自己读结果）**。分四步，每步可独立验收：

### 阶段 1：PDF 导出（0.5–1 天代码 + 1 天测试）
- `src/render.ts` 加 `renderDocumentPdf(html, opts)`：沿用 `renderDocument` 的视口/字体/图片等待逻辑，最后调用 `page.pdf({ format, printBackground: true, preferCSSPageSize, margin, outline, displayHeaderFooter })`；也可以走 `@page` CSS（页边距、页眉页脚、页码）让 HTML 自描述。
- CLI：`.html` 输入与 markdown 文档支持 `-f pdf`（或 `--format pdf|html|png`）；映射现有预设：`a4`（纵向 A4）/ `slide`（16:9 横向）/ `square` / `column`；`--background` 影响打印底色与 `printBackground`。
- 默认注入打印 CSS：`* { -webkit-print-color-adjust: exact }`、`img, svg, table, tr, pre { break-inside: avoid }`、`h1,h2,h3 { break-after: avoid }` 等，作为可关的 baseline，不覆盖页面自带 `@media print`。
- 测试：`%PDF` 魔数、页数与 `/MediaBox` 尺寸、分页 fixture（长表格/长图/标题孤行）、`@page` 页码（用本机 Edge/Chrome 验证版本支持）。

### 阶段 2：`mmdx preview` 本地预览 + 批注（1–2 天）
- `mmdx preview file.html`（或 `--serve`）用 `Bun.serve` 绑 `127.0.0.1` 随机端口 + 随机 token，自动开浏览器；打包内嵌壳页面，不依赖外部 CDN。
- 页面结构：**宿主壳**（工具栏 + 侧栏 + 评论列表）包一个 `<iframe sandbox="allow-scripts">`（不给 `allow-same-origin`，防 AI 脚本访问宿主；用 postMessage + nonce，参考 Atelier）。宿主和 iframe 同源只由服务器 token 控制，iframe 内是隔离源。
- 功能（对标 Gemini/Codex + html-annotated-preview）：
  - 工具栏：预览 / 批注 / 导出 PDF / 复制反馈 / 刷新。
  - 批注：划选文字（TextQuote + 前后文）或框选区域 / 点元素（CSS 选择器 + 文本摘要 + 元素路径），编号 pin + 侧栏评论；状态机 `open → exported → resolved`；`localStorage` + 服务端落盘（`.mmdx/review.json`）双写。
  - 「复制反馈」：按 html-annotated-preview 的 Markdown 格式（来源路径、条数、每条引用原文 + 评论；框选带尺寸坐标），只导出新增/未处理批注；同时提供 `--json` 文件供 agent 读取。
- 数据模型建议用 W3C Web Annotation 的 selectors：`CssSelector`（DOM 路径）+ `TextQuoteSelector`（exact/prefix/suffix）+ `TextPositionSelector`（offset），再加 `elementPath` 与 `boundingBox` 作回退；这样即使 AI 后续改动 HTML，也能按文本 quote 重新定位。

### 阶段 3：预览内交互编辑 + 回写（1–2 天）
- 读取态：mmdx 在注入的脚本里自动识别文本叶子块（`p, h1-h6, li, td, th, figcaption, blockquote, dd, dt` 等带文本的元素），双击进入 `contenteditable`（`plaintext-only`），回车换段或退出；不直接开放整页 `designMode`，避免破坏布局。
- 编辑记录：每次失焦生成补丁 `{ selector, textQuote, before, after }` 进 undo 栈与 `.mmdx/review.json`；「保存回源码」按 text quote 在原始 HTML 里做精确替换（多处歧义时用 selector 消歧），失败则保留为待 agent 应用的补丁。
- 交互反馈：选中文字/元素时可弹「复制提问」（选区 + 上下文 + 你的指令），不改源码，直接交给用户粘回 AI；与「直接改字」两条路径并存。
- 可选：Tweaks 式参数面板（颜色/字号/间距写入 CSS 变量），比通用 CSS 面板便宜且不破坏版式。
- 可选：选区高亮可直接映射到 mmdx 门禁（复用 `lint.ts` 的对比度/溢出检查结果，在预览里标出问题）。

### 阶段 4：分页预览与 EPUB（各 1–2 天，可选）
- **分页预览**：在预览壳加「分页 / 连续」开关，分页模式用 Paged.js polyfill（MIT）在 iframe 内分页；此时预览即打印结果。连续模式继续用原生流式 + Chromium 打印。仅在确需页眉页脚变量、目录页码、跨页控制时引 Paged.js，否则阶段 1 的 Chromium 打印已够用。
- **EPUB**：`-f epub`，接入 `@voidberg/quarto`：
  - 章节切分：按 `<main>` 下的 `h1/h2` 分段，无标题时整页一章；`title/author/language` 取 `<title>` / meta / 参数。
  - 单独一套 EPUB CSS（reflowable、单列、无固定定位、图片 max-width:100%、不依赖 grid/flex）；mmdx 主题 token 只作为颜色/字体变量，不把分页样式带进去。
  - 封面用 title/author 生成或取首图（quarto 支持 `coverFromLeadImage`、`transformCover`）；图片本地/远程由 quarto 下载内嵌（离线约束下可关 `downloadImages`）。
  - 校验：测试断言 ZIP 首条为 `mimetype`（无压缩）、含 `META-INF/container.xml`、`content.opf`、`nav.xhtml` 与各章 XHTML；EPUBCheck 只在开发/CI 有 Java 时跑。
  - 预览：EPUB 是 reflowable，不存在与 PDF 同像素的预览；v1 导出后用系统阅读器打开即可（可选引入 epub.js 阅读器做页内预览，成本另计）。
- 明确不做：用 EPUB 承载幻灯片/固定分页版式（交 PDF）；EPUB 内批注（批注在 HTML 预览阶段完成，导出干净产物）。

### 命令形态（建议）
```
mmdx report.html -f pdf              # 导出 report.pdf
mmdx report.html --preview           # 起本地预览（批注/改字），工具栏里导出 PDF
mmdx report.html -f epub             # 导出 report.epub
mmdx --serve report.html             # 等价预览入口
```

## 6. 成本与风险

- **主要工作量**在预览壳与编辑/批注的 DOM 稳定性，不在 PDF/EPUB 引擎；总 MVP（PDF + 预览 + 批注 + 改字）约 4–6 个工作日，EPUB 追加 1–2 天，Paged.js 分页预览 1 天。
- **打印与屏幕差异**：`backdrop-filter`、阴影、渐变、动画、固定在视口的元素在 PDF 下会变；需 `@media print` 规范 + 样例回归。`printBackground: true` 必开，否则深色主题/卡片底色丢失。
- **AI 脚本改 DOM**：批注在页面加载后锚定，AI 脚本逻辑可能动态改内容；注入脚本需等 `document.fonts.ready` 与常见异步渲染后再允许切换批注模式，selector 失效时用 text quote 兜底。
- **安全**：iframe 必须隔离源；预览服务器只监听回环地址并带一次性 token；不执行未请求的外部链接跳转；`--allow-network` 之类的开关默认关。
- **打包体积**：Paged.js 与 quarto/fflate 都纯 JS，内联进单文件 exe 可行（mmdx 已有 Pele/rough/字体内联机制）；EPUB 字体默认不内嵌，按需选子集。
- **许可红线**：不打包 AGPL（Vivliostyle、Stagewise）与 PolyForm Shield（Agentation）；借用 MIT/Apache 项目（html-annotated-preview、Atelier 协议、Open CoDesign 交互）时保留署名与许可声明到 `THIRD_PARTY_NOTICES.md`。

## 7. 补充：另一套 Bun 技术栈逐项评估（电子文档风格 HTML）

> 背景补充：目标已澄清为**对标 Gemini App 里「电子文档风格」HTML 的预览、编辑、批注、导出体验**，不接入 Gemini/Codex。该场景的 HTML 以标题、正文、列表、表格、引用、代码块、公式为主，属于「结构化文档」，不是落地页/仪表盘式任意布局；下面评估用户另检索到的 Bun 生态组合。

### 7.1 逐项结论

| 组件 | 许可与现状 | 适配「AI 写文档 HTML」的判断 | 在 mmdx 里的用法 |
| --- | --- | --- | --- |
| **Tiptap** (`@tiptap/react`) | 核心 MIT；Comments / Track Changes 等 Pro 扩展为**付费**（Tiptap Cloud/Pro 约 $249/月档） | React headless 编辑器，UI 定制自由度最高；适合**做完整文档编辑器应用**。代价：需要把 AI HTML 解析进 ProseMirror schema，再 `getHTML()` 导出，未知标签/类名/内联样式会被规范化；批注需自己实现（或买 Pro） | 若只做 CLI 预览，**不需要**；若做「Gemini Canvas 式文档工作室」，是首选编辑内核；也可只接管文档内容区（见 7.3 混合模式） |
| **BlockNote** (`@blocknote/react`) | 核心 **MPL-2.0**（可用在闭源商业应用，改动源文件需回馈）；XL 包 **GPL-3.0 / 商业双许可** | 类 Notion 开箱即用：拖拽块、斜杠菜单、表格、主题；基于 ProseMirror + Tiptap，自带 HTML/Markdown 导出；上手最快，但块模型较固定，定制深度低于 Tiptap/Plate | 适合快速做文档编辑器原型；注意 XL 包许可，避免把 GPL 组件打进 MIT 单文件 |
| **Plate** (`@udecode/plate`) | 开源包 MIT；`@plate-pro/*` 与商业模板另收费 | 基于 Slate + shadcn/ui，源码可直接拷贝定制，插件化最深；前提是团队已押注 React + Tailwind + shadcn，否则引入一整套技术栈不划算 | 只有在新建 shadcn 技术栈应用时才选；不适合 mmdx 当前无 React 的 CLI |
| **Paged.js** | MIT，1.6k★ | 浏览器内按 CSS Paged Media 实时切页，生成页框、页眉页脚、页码；`pagedjs-cli` 用 Puppeteer 出 PDF。注意：对任意 HTML 的目录不是自动生成，需要锚点 + CSS `target-counter`；**编辑态与分页态同时开启体验很差**（每次输入都要重排），应「连续模式编辑 → 分页模式预览/打印」 | 阶段 4 可选：给预览壳加「分页预览」开关；不用于 EPUB（reflowable） |
| **Shiki** | MIT，14k★ | VS Code 同款 TextMate 语法引擎，输出**内联样式** HTML，导出 PDF/EPUB 颜色不丢；可在 Bun 端预渲染，浏览器端不必带运行时。注意 WASM/grammar 体积 | 文档含代码块时作为预处理（AI HTML 的 `<pre><code>` 重写为高亮 HTML）；否则不引 |
| **KaTeX** | MIT，20k★ | 同步渲染、服务端 `renderToString` 可用 Bun 直接编译成静态 HTML+CSS；**必须随包 KaTeX CSS 与字体文件**才能离线/PDF 一致；EPUB 阅读器对 HTML+CSS 公式支持参差，EPUB 输出优先考虑 SVG 或 MathML，并接受设备差异 | 文档含公式时用；打包时把 `katex/dist/fonts/*.woff2` 加入内联资产 |
| **Playwright** | Apache-2.0；Bun 1.4（2026-08）与 Playwright 1.65（2026-11）已支持 Bun 运行；注意需要 `playwright-core` + 本机 channel 才能避免下载浏览器 | `page.pdf()` 与 Puppeteer 同为 Chromium CDP，PDF 能力等价；「100% 像素一致」只在预览也用同一 print 媒体与分页规则时成立，屏幕样式与打印仍可能差在分页、背景、定位。mmdx 已有 `puppeteer-core@25` 且已验证多页池/截图门/浏览器探测，迁移只有 API 糖没有新能力 | **保留 puppeteer-core**，不为 PDF 迁移；新建项目才考虑 Playwright |
| **@react-pdf/renderer** | MIT | 纯 JS 生成 PDF，但不是 HTML/CSS 引擎：要用 `<Document>/<Page>/<View>/<Text>` 重写版面，中文字体需手动注册、表格/分页手写；与「AI 写 HTML 所见即所得」目标冲突 | **不采用**（适合结构化发票/报表，不适合 HTML 还原） |
| **epub-gen-memory** | MIT，60★，最近推送 2024-07 | API 简单、浏览器/Node 可用、支持 `css` 与 `fonts`（TTF）内嵌、自动下载图片；但维护停滞、依赖 JSZip 且编译为 CJS | 可作备选；**主推 `@voidberg/quarto`**：MIT、2026 活跃、零原生依赖、Bun 实测、EPUBCheck CI、XHTML 规范化/封面/TOC 齐全 |
| **Tailwind + @tailwindcss/typography** | MIT | 做 React 文档应用时与 Tiptap/BlockNote 配合出类 Notion/Gemini 阅读质感很顺；CLI 内没有 Tailwind 构建链，mmdx 已有 token/主题 CSS，可直接复用；EPUB 不要带 Tailwind 全量工具类 | 仅前端应用层使用 |

### 7.2 关键纠偏

1. **Tiptap / BlockNote / Plate 不是「AI 写任意 HTML」的预览组件，而是文档编辑器内核。** 它们把内容读进自己的 schema：标准文档元素（标题、段落、列表、表格、引用、代码、图片）往返稳定，自定义版式 div、内联样式、SVG/CSS 装饰会被丢弃或需逐个写自定义 node。目标既是「电子文档风格 HTML」，schema 往返风险比落地页场景小得多，但仍要约定 AI 输出的 HTML 白名单。
2. **「编辑器内核」和「HTML 产物」是两种架构：**
   - **HTML 为源（mmdx 现状最契合）**：AI 输出单文件 HTML；预览壳直接渲染；双击文字就地编辑（`contenteditable`）+ 批注锚点 + 回写 HTML；导出交给 Chromium 与 Quarto。预览与 AI 原始版式 100% 一致，不改写结构，适合 CLI/agent 交付。
   - **编辑器为源（Gemini 文档工作室形态）**：AI 输出按 schema 的文档（或先把 HTML 解析进 Tiptap/BlockNote）；用户像写 Notion/Gemini 文档一样编辑、拖块、加批注；`editor.getHTML()` 生成干净 HTML；再走 Paged.js 分页预览 + Chromium/Playwright 出 PDF + Quarto 出 EPUB。编辑体验最强，但需要 React/Vite/Tailwind 工程，且必须维护 HTML ⇄ schema 白名单。
3. **混合模式最省折中**：mmdx 负责文档外壳/主题（纸张、页边距、字体、页眉页脚、图块），Tiptap/BlockNote 只编辑正文内容区；AI 只写正文片段或按约定模板写整页。这样既保留 mmdx 的渲染与主题资产，又得到富文本编辑/斜杠命令/拖块能力；批注层仍建议自研或移植 `html-annotated-preview`（Tiptap 自带 Comments 收费）。
4. **PDF 一致性来自打印 CSS 与分页规则**：Playwright/Puppeteer 都只是把 Chromium 的 print 结果导成 PDF；需要 `printBackground`、`@page` 尺寸/页边距、`break-inside: avoid`，以及分页预览（Paged.js）来消除「屏幕好看、打印断行」的落差。若用 Paged.js 预览，导出尽量也走同一份分页后的 DOM（浏览器打印或 `pagedjs-cli`），避免两套分页。
5. **EPUB 是另一套版式**：Paged.js 的 `@page`、页眉页脚、固定分页都不进 EPUB；需要独立 reflowable CSS、按 `h1/h2` 切章节、图片内嵌与目录。Shiki 的内联样式对 EPUB 安全；KaTeX 公式在 EPUB 里优先 SVG/MathML；中文字体可用 `epub-gen-memory` 的 `fonts` 或 Quarto 后处理 ZIP 内嵌（WOFF2 是 EPUB 3.3 核心类型，但阅读器支持不一）。

### 7.3 两套落地组合

| 场景 | 组合 | 成本 |
| --- | --- | --- |
| **扩展 mmdx CLI（推荐先做）** | 沙箱 iframe 预览壳 + 文本叶子块 `contenteditable` + `html-annotated-preview` 式批注 + `puppeteer-core` `Page.pdf()` + 可选 Paged.js 分页预览 + `@voidberg/quarto` EPUB；Shiki/KaTeX 仅作文档内容预处理 | MVP 4–6 天；EPUB +1–2 天；Paged.js 预览 +1 天 |
| **另建 Gemini App 式文档工作室** | React + Vite/Next + Tailwind + `@tailwindcss/typography` + **Tiptap**（或 BlockNote 求快）+ 自研批注层（避开 Pro 付费）/Tiptap Comments（接受付费）+ Paged.js + Shiki + KaTeX + Playwright（`playwright-core` + 本机 channel）或复用 mmdx Chromium + `@voidberg/quarto` | 前端壳 1–2 周起（不含 AI 接入） |
| **混合（差异化路线）** | mmdx 文档模板/主题 + iframe 内嵌 Tiptap 仅管正文 schema + 宿主管工具条与批注；导出仍由 mmdx 的 Chromium/Quarto 完成 | 比纯 CLI 多 React 构建链，约 1–2 周 |

## 8. 落地记录（v2.2.0，2026-12-18）

- **已落地：** HTML 预览工作台（`src/preview.ts` + `src/preview-bridge.js` / `preview-host.js` / `preview-host.css`）与 HTML→PDF（`src/render.ts` 的 `renderDocumentPdf`，CLI `-f pdf` / `-f both`）。
- **实现形态：** 走本文 §7.3 第一行「扩展 mmdx CLI」的简化版——沙箱 iframe 原样渲染 HTML（不改写结构、不引入 Tiptap/React），文本叶子 `contenteditable="plaintext-only"` 就地改字，划选文字 / 点选元素批注，反馈以结构化 Markdown 输出并落 sidecar `.mmdx/<file>.review.json`；保存把编辑后的 DOM 回写源文件，PDF 复用现有 Chromium 打印管线。Paged.js、Shiki、KaTeX、Tiptap、BlockNote、Plate、Playwright、@react-pdf/renderer、epub-gen-memory 均未引入，运行时零新增依赖。
- **暂缓：** EPUB（需独立 reflowable CSS、章节切分、内嵌字体与目录，价值与成本另行评估）；分页预览（Paged.js）与完整富文本编辑器内核（混合模式）保留为后续选项。
- **验证：** `tests/run.ts` 新增 `PDF export + preview workspace` 段，总数 216/216；浏览器端到端验证覆盖改字、文字 / 元素批注、resolved、复制反馈、A4 分页 PDF、保存 HTML 剥离注入、sidecar、刷新重锚、桌面/移动布局。

## 9. 参考来源

- Gemini Enterprise Canvas 文档：https://docs.cloud.google.com/gemini/enterprise/docs/assistant-canvas
- Gemini 聊天内文件编辑（2026-10-29）：https://tech.yahoo.com/ai/gemini/articles/gemini-now-lets-create-preview-<SSN>.html
- Codex Desktop HTML 渲染/导出缺口：https://github.com/openai/codex/issues/30900
- Open CoDesign：https://github.com/OpenCoworkAI/open-codesign
- Open Design：https://github.com/nexu-io/open-design
- Atelier：https://github.com/liush2yuxjtu/atelier
- GenOffice：https://github.com/genspark-ai/genoffice
- html-annotated-preview：https://github.com/myttttttt/html-annotated-preview
- Agentation：https://github.com/benjitaylor/agentation
- Paged.js：https://github.com/pagedjs/pagedjs
- Vivliostyle CLI：https://github.com/vivliostyle/vivliostyle-cli
- @voidberg/quarto：https://github.com/voidberg/quarto
- epub-gen-memory：https://github.com/cpiber/epub-gen-memory
- Puppeteer `Page.pdf()`：https://pptr.dev/api/puppeteer.page.pdf
- Chrome `@page` margin boxes 与 Puppeteer 选项映射：https://apitemplate.io/blog/wkhtmltopdf-alternatives
- EPUB 3.3 core media types（含 WOFF2/SFNT）：https://www.w3.org/TR/epub-33/
- BlockNote 仓库与许可（MPL-2.0 核心 / XL GPL-3.0 或商业）：https://github.com/TypeCellOS/BlockNote
- Tiptap Pro / 付费 Comments 与 Track Changes：https://tiptap.dev/pricing 、https://tiptap.dev/pro-license
- Plate 仓库（MIT 开源包 / Plate Pro 商业）：https://github.com/udecode/plate
- Shiki（MIT）：https://github.com/shikijs/shiki
- KaTeX（MIT）：https://github.com/KaTeX/KaTeX
- epub-gen-memory（MIT，2024 后无推送）：https://github.com/cpiber/epub-gen-memory
- Playwright Bun 支持（Bun 1.4 / Playwright 1.65）：https://bun.com/blog/bun-v1.4 、https://playwright.dev/docs/release-notes
