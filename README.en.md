> [中文](README.md) · English

# mmdx

[![Release](https://img.shields.io/github/v/release/daidaiJ/mmdx)](https://github.com/daidaiJ/mmdx/releases/latest)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

**A diagram export CLI built for office agents**: batch-render mermaid and office fences (table / chart / kpi / compare / vs / funnel / task / progress / gauge / heatmap / swimlane …) in Markdown into PNG — themes, CJK fonts, layout engine, and padding are all built in. No MCP server, no browser extension, and the machine producing the output doesn't need Node.

![Rendering samples for twenty-one diagram types](tests/contact-sheet.png)

## 📖 Documentation

| Reader | Doc | What's inside |
|---|---|---|
| 🤖 AI Agent | [docs/AGENT_GUIDE.en.md](docs/AGENT_GUIDE.en.md) | Token-lean: env self-check, diagram picking, flag cheatsheet, JSON contract, error triage |
| 👤 Human user | [docs/HUMAN_GUIDE.en.md](docs/HUMAN_GUIDE.en.md) | Readable: install & deploy, full CLI reference, image metadata, theming, performance tuning, troubleshooting |
| 🖼 Extension blocks | [docs/EXTENSIONS.en.md](docs/EXTENSIONS.en.md) | One tool-rendered PNG + syntax per fence |
| 🎭 Style gallery | [docs/GALLERY.en.md](docs/GALLERY.en.md) | One case across eight themes: flowchart / KPI / cards / table |
| 🏗 Professional diagrams | [docs/ARCHITECTURE.en.md](docs/ARCHITECTURE.en.md) | `architecture-beta` / C4 / K8s cluster & service path / ChatGPT-style technical explainer syntax, palettes, limits and examples |
| 🧪 Quality gates | [docs/QUALITY.en.md](docs/QUALITY.en.md) | Pixel-lint coverage, known blind spots, pre-release license checklist |
| 📄 HTML preview & PDF export | [docs/research-html-pdf-preview.md](docs/research-html-pdf-preview.md) | Research plus landing record: Gemini / Codex baseline, preview workspace (edit text / annotate / feedback / write-back / export PDF), why EPUB waits |
| 🖋 Hand-drawn editorial specs | [skill/editorial/](skill/editorial/README.md) | Vendored diagram-design specs (MIT): hand-draw covers / proposal art per its specs and export with `mmdx file.html --scale 3` |
| 📃 Narrative explainer specs | [skill/explain/](skill/explain/README.md) | Vendored spec-only adaptation of visual-explainer (MIT): explainers / review pages / recaps / slide decks assembled from a starter, exported with the same command |
| 📚 Skill reference cards | [skill/references/](skill/references/) | Fence syntax, diagram examples, themes & Pele config, troubleshooting — read on demand |
| 📜 Changelog | [CHANGELOG.en.md](CHANGELOG.en.md) | Release history |

Every doc is Chinese-first with an English `.en.md` sibling of the same name.

## ✨ Highlights

- **Pele as the only engine**: Obsidian's Mermaid→SVG renderer, 1–50 ms per diagram; the input is still Mermaid syntax (fences / `.mmd` / stdin), but there is a single render path and no second layout engine
- **CSS-variable themes**: Pele exposes every color/font/radius as `--pele-*`; `-f svg` bakes hex by default, `--svg-themeable` keeps a re-themeable SVG; most of the eight presets share shape coding (blue = process, amber = decision, green = state, purple = storage, while `zed` / `zed-light` cycle the eight player colours by reading order)
- **Every font ships with the package**: GB2312 subsets of Noto Sans SC (general), Noto Serif SC (serif stacks) and LXGW WenKai (kai annotations), plus the per-theme display faces — Excalifont (hand-drawn), ZCOOL KuaiLe + Baloo 2 (rounded), Newsreader (e-paper serif) and JetBrains Mono (monospace) — about 7.3MB in total. Theme stacks name bundled families only, so installed system fonts cannot change a render; `lint/theme-fonts` keeps it that way and `scripts/subset-font.py` records the subsetting contract and sources
- **Pixel-level even padding**: every image is re-cropped to its ink bounding box; symmetric margins are a construction guarantee, not the engine's unreliable viewBox
- **Extension blocks**: ```table / ```list / ```card / ```chart / ```kpi / ```compare / ```vs / ```funnel / ```task / ```progress / ```gauge / ```heatmap / ```swimlane straight to PNG
- **Palette PNG output**: `--png-colors auto` (default) quantizes to an indexed PNG under measured per-theme gates; `--png-quality fast|balanced|best` chooses the effort. Typical output is ~41% of RGBA with p99 edge ΔE ≤0.035; `off` keeps RGBA and `2..256` fixes the palette
- **Image metadata**: every PNG / SVG carries creation time, title, theme, `mmdx <version>`, source and the project copyright; add `--author`, `--copyright`, repeatable `--meta key=value`, or disable with `--no-meta`. PNG gets `tEXt` / `iTXt` after quantization, SVG gets RDF/Dublin Core after svgo; info cards and editor exports share the path
- **Office delivery**: `--preset slide|a4|square|column`, title/source/unit chrome, `--brand` accent; agent-friendly `--json` (including `warnings`)
- **Whole-page HTML shots & PDF**: `mmdx page.html` screenshots the page as-is to PNG (fullPage) or exports PDF (`-f pdf` / `-f both`, Chromium print CSS and `@page` pagination) — system Edge, no Playwright, the page keeps its own styles/scripts/background; pairs with the vendored [diagram-design](skill/editorial/README.md) specs for hand-drawn editorial images
- **HTML preview workspace**: `mmdx preview page.html` serves a sandboxed iframe preview on localhost — double-click or toggle edit mode to change text, select text or pick an element to annotate, the sidebar collects annotations and edits, one click copies a structured Markdown feedback prompt for the next AI turn, and it writes the edited HTML back or exports PDF on the spot; state lives in `.mmdx/<file>.review.json` next to the input
- **Figure lint**: exporting a `.html` input inspects every figure — overflow (`figure-overflow`), text on shape/text (`figure-text-overlap`), adhesion (`figure-text-adhesion`), effective font size <11px (`figure-small-text`), missing caption (`figure-uncaptioned`), missing `aria-label` (`svg-aria-label`); messages carry coordinates and land in `--json.warnings`
- **explain narrative tier**: `skill/explain/` ships four register starters (instrument / blueprint / paper / editorial) with the kit design system and Latin fonts already inlined — copy one, edit the body, `mmdx name.html --scale 3`

## 🚀 Quick start

```bash
# Option A: Release binary (windows x64, no Node; rendering uses system Edge/Chrome)
#   Latest: https://github.com/daidaiJ/mmdx/releases/latest
#   Direct: https://github.com/daidaiJ/mmdx/releases/latest/download/mmdx-windows-x64.exe

# Option B: dynamic runtime (needs bun)
#   Download mmdx-dynamic-<tag>.zip, then:
unzip mmdx-dynamic-v*.zip && cd mmdx-dynamic && bun install && bun run src/cli.ts --help

# Option C: clone & build
bun run build && ./dist/mmdx-windows-x64.exe --help
```

### Browser dependency

The render kernel is a real Chromium. Windows 10/11 **ships with Microsoft Edge**, so the binary works out of the box; Chrome works too. Detection order is Edge → Chrome at their common install paths; pass `--browser <path>` for any other Chromium. If none is found it fails fast and lists the searched paths — **Chromium is never downloaded**.

### First image in 30 seconds

```bash
mmdx README.md                              # README-m1.(svg|png), README-m2.(png|svg) …
echo "graph LR; A-->B" | mmdx - -f svg      # single diagram from stdin
```

More (multi-file batches, exact naming, title injection) in the [HUMAN_GUIDE quick start](docs/HUMAN_GUIDE.en.md#quick-start).

The engine is always Pele — there is no `--engine` / `--layout` switch; syntax Pele cannot parse fails with `Parsing error` (exit 1), so rewrite the diagram per the message. `-f svg` bakes theme colors to hex; `--svg-themeable` keeps `--pele-*` CSS variables.

### Interactive editing / manual touch-ups (Phase 0)

```bash
mmdx edit docs/arch.md --index 2 -t openai
```

Use this when the user asks to "adjust this diagram by hand", "interactive render/export", or "let me refine the AI draft".
`edit` renders the draft through the normal Pele + theme pipeline, then opens a local browser canvas for marquee / multi-select, dragging, 8-handle resizing, in-place text editing, per-node fill / stroke / text colours on single selection (overrides persist with the working SVG, and "follow theme" restores the template palette), per-edge routing (auto / orthogonal / straight / curve), colour, width, line style (solid / dashed / dotted) and arrowhead (filled / open / none) on one or several selected edges, selecting an edge and dragging either endpoint (anywhere along a node side, or onto another node to reconnect), L/Z edge rerouting (endpoints on parallel sides within 14 px snap onto one coordinate to remove tiny jogs), live switching among the eight built-in themes (node positions, text, colours, edge styles, anchors and deleted edges survive the switch), background / grid / transparent canvas, undo/redo and SVG / PNG export (the PNG button has a balanced / best / fast quality dropdown, and both exports carry image metadata). The project lives in `.mmdx/<slug>/` beside the source (`draft.svg`, `working.svg`, scene JSON). "Restore draft" discards human edits without touching Markdown. Phase 0 covers flowchart / state; editor assets and the HTTP server are loaded only by the `edit` subcommand and stay out of the normal batch-render path.

## 🖼 Usage

```bash
mmdx a.md b.md other/*.md -o dist/          # multi-file batch, parallel
mmdx diagram.mmd -o out/arch.svg            # exact name; sibling .png written alongside
mmdx page.html -o out/page.png --scale 2    # whole-page HTML screenshot (Playwright-free)
mmdx diagram.mmd -f png --png-colors off    # keep RGBA (default auto quantizes per theme, ~1/3 size)
mmdx doc.md -f png --png-quality best       # quality first (slower, slightly larger)
mmdx report.html -f pdf                     # HTML to PDF (Chromium print pagination)
mmdx preview report.html                    # local preview: edit / annotate / copy feedback / write back / export PDF
mmdx report.md --index 2 --title "Architecture" --title-pos bottom
mmdx doc.md -t tech --background transparent -f png --json
mmdx doc.md --title "Architecture" --author "Zhang San" --copyright "© 2026 Acme"
```

### Image metadata (PNG / SVG)

PNG and SVG output carries image metadata by default: creation time, title, author (only when supplied), theme / tone, `mmdx <version>`, source and project copyright. PNG uses `tEXt` / `iTXt`; SVG uses an RDF/Dublin Core `<metadata>` block. Both are added after quantization / svgo, so compression cannot drop them.

```bash
mmdx doc.md --author "Zhang San" --copyright "© 2026 Acme" --meta project=payments
mmdx doc.md --meta created=2026-01-02T03:04:05Z --meta author=
mmdx doc.md --no-meta
```

`--meta key=value` is repeatable and `--no-meta` disables the set; `mmdx card` and `mmdx edit` exports share the same fields. See the [HUMAN_GUIDE image metadata section](docs/HUMAN_GUIDE.en.md#image-metadata) for the full field table and reading commands.

Fence languages: `mermaid` (diagrams) plus `table` / `list` / `card` / `chart` / `kpi` / `compare` / `vs` / `funnel` / `task` / `progress` / `gauge` / `heatmap` / `swimlane` (extension blocks, PNG only). For slides: `mmdx doc.md --preset slide --title "…" --source "…"`. For chat / a narrow column: `--preset column`. Standalone `.html` files can be screenshotted whole, exported to PDF, or opened in the local preview workspace (own styles and background kept, bundled CJK fonts fill the fallback chain) — see [HUMAN_GUIDE](docs/HUMAN_GUIDE.en.md#whole-page-html-screenshots-pdf-and-preview).

**Card wall** — a ```card fence, one card per line: `emoji | title | description` (emoji and description optional):

```card
🚀 | Render pipeline | single-browser page pool, lossless 2x PNG export
🎨 | Theme system | eight presets, customizable via theme-js, tone and css
```

![Card rendering sample](docs/ext-card.png)

## 🎨 Themes

| | |
| --- | --- |
| `tech` (default) | Design-doc style: white background, shape coding, thin borders, orthogonal edges |
| `openai` | Near-monochrome engineering look: white ground, ink text, mint (teal) accent, hairline borders; pair with `--tone paper` for serif captions and 16px block cards |
| `excalidraw` | Hand-drawn: pastel fills + rough ink strokes, Excalifont/LXGW; whiteboard-style blocks |
| `ios` | iOS system interface: **flat** grouped grey page, white cards, hairline separators, system colours (blue `#007AFF` / green / orange / purple), 12px radii; cards follow the iOS grouped-list recipe, with no backdrop and no shadows |
| `acnh` | Animal Crossing: cream paper, thick brown outlines, hard offset sticker shadows, rounded type and pill labels; block pages carry a dotted paper grid |
| `epaper` | E-ink: `#F5F1EB` stock with a paper grain, `#1A1A1A` hairline strokes, square corners, no shadow, no accent colour; shape families differ by grey level and shape. Block pages share the stock, with ink-bordered cards and monospace uppercase headers |
| `zed` | Zed editor dark (One Dark): `#282C33` canvas, hairlines, no shadow and no texture; flowchart / class / state nodes cycle the eight player colours by reading order (Zed's `node_counter % 8`), outline in the colour and filled with it at 15% over the page, so the diagram is multi-hue rather than shape-coded |
| `zed-light` | The same rotation rules on One Light (`#FAFAFA` canvas with `#EBEBEC` editor panels) |

`excalidraw` uses solid fills by default; add `--style-fill hachure` for hatched fills (about 1.5–2× larger SVG; keep solid for projectors).

`acnh` and `epaper` paint their own backdrop: the SVG gets an `mmdx-backdrop` layer (cream paper with a dotted grid for `acnh`, paper stock with a turbulence grain for `epaper`), and the PNG is captured full-bleed, so the SVG and the PNG look the same. `ios` is flat: no backdrop and no shadows. With `--background transparent` no backdrop is drawn.

`--tone paper|neutral|product` changes block structure (radius, shadow, display type, table headers); `paper` also repaints the diagram onto editorial stock (`#FAFAF8` sheet with a 24px fine / 96px bold grid, burnt-tangerine `#BF4520` accent) and gives block pages the same ruled sheet. `neutral` and `product` leave the diagram palette alone. Info cards are a standalone skill, [`info-card-designer`](skill/info-card-designer/SKILL.md), applying the same theme and tone to Markdown or a web article:

```bash
mmdx card --in note.md -t openai --tone neutral --width 600 -o note-card.png
mmdx card --url https://example.com/post -t openai --tone paper
```

Layering order: preset → `--brand` → `--theme-js` → `--config` → `--css`. v2 `--theme-js` receives a `ThemeSpec` (`theme.vars` / `theme.shapes` / `theme.css`); examples in the [HUMAN_GUIDE theming section](docs/HUMAN_GUIDE.en.md#theming).

Theme palettes also carry accessibility bars (body text ≥7:1, secondary text ≥4.5:1, every shape outline ≥3:1 against the page and against its own fill, shape families still distinguishable under simulated red-green colour blindness, and four families drawn as four different shapes). After editing a palette run `node --experimental-transform-types --no-warnings scripts/lint-a11y.ts`.

## 🖋 Hand-drawn HTML & explain

`mmdx page.html --scale 3` is the single export path for hand-authored HTML: the page is screenshotted as-is, keeping its own styles/scripts/background, with the three bundled CJK families filling the fallback. Two vendored specs (MIT) sit at different tiers:

| Tier | Spec | How to use |
| --- | --- | --- |
| Editorial cover / proposal art | [skill/editorial/](skill/editorial/README.md) (diagram-design) | Hand-draw a self-contained HTML per its general rules + `references/type-*.md`, then `mmdx name.html --scale 3` |
| Narrative explainer / review page / recap / slide deck | [skill/explain/](skill/explain/README.md) (spec-only adaptation of visual-explainer) | Copy `skill/explain/kit/starter-<register>.html` (instrument / blueprint / paper / editorial) → edit the body → `mmdx name.html --scale 3` |

Starters already inline the kit design system and that register's Latin fonts, so the head needs no edits; in-page mermaid is pre-rendered with `mmdx - -f svg` and inlined. Export runs figure lint automatically — fix `--json.warnings` to zero before shipping. The starter generator `scripts/explain-starter.ts` relies on bun's `import.meta.dir` and is only needed to regenerate starters.

## 🎭 Style gallery

The same “gray release retrospective” case in every built-in theme; the Markdown stays identical and only `-t` changes. The overview keeps one flowchart for a quick comparison:

[![The same case as a flowchart in eight themes](docs/gallery/overview.png)](docs/GALLERY.en.md)

Also see [two HTML scenario templates](docs/gallery/html-skills.en.md) (report cards and info cards across styles), [hand-drawn HTML templates](docs/gallery/vendored-html.en.md) (v1.4.2 editorial / visual-explainer), and the [info-card tone comparison](docs/gallery/card-tones.en.md) (paper / neutral / product).

The full five scenes (flowchart / pie / KPI / cards / table) live on one page per style. Selection guide and reproduce command: [docs/GALLERY.en.md](docs/GALLERY.en.md).

## ⚡ Pipeline & performance

One Chromium + page pool + bounded workers; observable via `--profile`:

```
browser-launch  ~0.5s ×1      pele-render     ~26ms ×diagram
page-init       ~1.0s ×page   screenshot      ~90ms ×diagram (incl. pixel-level re-crop)
```

- One engine asset only: the Pele bundle (~700 KB) is injected on demand; the binary no longer embeds the Mermaid (~3.5 MB) and ELK (~5 MB) bundles
- Screenshots serialized across pages (headless Chrome serves one active tab) + viewport fitted to content; a 2x hi-res diagram still lands around ~100 ms
- A hung render always errors after 60s instead of stalling the batch; each diagram is retried once
- PNG is lossless 2x and palette-quantized by default under measured per-theme gates (`balanced` ≈41% of RGBA, p99 edge ΔE ≤0.035); `--png-quality fast|best` trades speed for quality, `--png-colors off` keeps RGBA and `--png-colors 64` shrinks further. SVG is minified by svgo — the official browser build is embedded in the binary (self-contained ESM), so minified SVG is as turnkey as PNG. Both formats carry image metadata by default
- The editor's PNG quality dropdown maps to the same three tiers; its SVG and PNG exports carry the same metadata fields as the CLI

Tuning knobs (concurrency, viewport, scale) in the [HUMAN_GUIDE performance section](docs/HUMAN_GUIDE.en.md#performance-tuning).

## 🧪 Testing

`bun run tests/run.ts`, four layers — visual review only looks at items the script flags as suspicious:

1. **Library sweep**: 20 mermaid diagram types + table/list/card, rendered in one browser session, then pixel-analyzed (margin symmetry ±8px, content ratio, bottom blank band, blank-image detection)
2. **CLI behavior**: exit codes, `--index` naming, bad-block isolation, stdin, JSON contract, figure-lint warnings for `.html` input, multi-file 4-concurrency batch
3. **Info cards**: Markdown/web extraction, width, pixel-height splitting, tone structure differences
4. **Visual lint**: DOM overflow/outside elements/caption overlap, SVG label overflow, rendered contrast, PNG edge clipping, two-run determinism; rules in [docs/QUALITY.en.md](docs/QUALITY.en.md)

## License

[MIT](LICENSE). Third-party components, fonts, and design references are attributed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
