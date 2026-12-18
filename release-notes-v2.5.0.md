mmdx 2.5.0：HTML 文档可在浏览器里预览、改字、批注，并把反馈交给下一轮 AI；同时支持 HTML 直接导出 PDF。

## 亮点

- **HTML → PDF**：`mmdx report.html -f pdf`（或 `-f both` 同时出 PNG 与 PDF）。复用同一套 Chromium 打印管线，页内 `@page` 与 `@media print` 生效，默认 A4（12mm 页边距），`--preset slide` 出 16:9、`--preset square` 出方形；`-o` 可指定精确 `.pdf` 文件名。非 `.html` 输入用 `-f pdf` 会直接报错
- **本地预览工作台 `mmdx preview report.html`**：在 `127.0.0.1` 起临时服务（随机端口 + 每次运行的一次性 token），文档在 opaque-origin 沙箱 iframe 里原样运行，页面自身样式 / 脚本 / 背景不受影响
  - **改文字**：双击正文段落，或点「编辑文字」再点选；只改文本叶子，失焦 / `Esc` 提交
  - **批注**：划选文字加引文批注，或切到「元素批注」点选元素；右侧列表可写评论、标 resolved，刷新后按锚点重新定位
  - **反馈给 AI**：「复制反馈」得到结构化 Markdown（open 批注 + 全部文字修改 before/after），直接贴给下一轮 AI；同时写入输入旁的 `.mmdx/<file>.review.json`
  - **回写与导出**：「保存 HTML」（`Ctrl+S`）把编辑后的 DOM 写回源文件，并剥离编辑器注入的属性与桥接脚本；「导出 PDF」按 `--preset` 直接出 PDF
- **与 `mmdx edit` 并存**：画布编辑（v2.2.0）处理图表微调，`mmdx preview` 处理整页 HTML 文档的审阅与导出，互不依赖
- **零新增运行时依赖**：沿用 Bun + puppeteer-core + 系统 Edge/Chrome；未引入 React / Tiptap / Paged.js 等前端工程
- **调研留档**：[docs/research-html-pdf-preview.md](https://github.com/daidaiJ/mmdx/blob/main/docs/research-html-pdf-preview.md) 记录了对 Gemini / Codex 电子文档式 HTML 的基线对比、各编辑器 / 分页 / 导出方案评估、许可证红线与本轮取舍；EPUB 暂缓

## 测试与产物

- 测试 **242/242**，`typecheck` 通过；浏览器端到端验证覆盖改字、文字 / 元素批注、resolved、复制反馈、A4 分页 PDF、保存 HTML 无注入泄漏、sidecar 持久化、刷新重锚与编辑保留、桌面与移动布局
- mmdx-windows-x64.exe — 单文件二进制（免 Node；需系统 Edge/Chrome）
- mmdx-dynamic-v2.5.0.zip — 动态运行时（需 bun）
- mmdx-skill-v2.5.0.zip — skill 目录 + 内嵌 CLI（`bin/mmdx.exe`）

三个包都随附 `THIRD_PARTY_NOTICES.md` 与 `licenses/`。完整变更见 [CHANGELOG.md](https://github.com/daidaiJ/mmdx/blob/main/CHANGELOG.md)。

## 依赖环境

Windows 10/11 自带 Microsoft Edge 即可运行。
