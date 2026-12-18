// mmdx acceptance test matrix. Run: bun run tests/run.ts
//
// Three layers:
//  1. library-level screening — all diagram fixtures rendered through ONE
//     browser session, then pixel-analyzed (margins symmetric? content
//     present? not blank?) so visual review is only needed for flagged items
//  2. CLI-level behavior — exit codes, naming, stdin, error paths
//  3. profile probes — Renderer.profile budgets catch page-reset / init
//     hotspots (e.g. re-injecting mermaid after every HTML block)

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { blockPage, htmlKindToInner, type BlockKind } from '../src/blocks.ts';
import { cardPage, extractCardHtml, parseCardMarkdown } from '../src/card.ts';
import { chartToMermaid, parseChart } from '../src/chart.ts';
import { loadAssets } from '../src/embed.ts';
import { scanColumnHints, scanLimits } from '../src/limits.ts';
import { blendOver, CVD_KINDS, perceptualDelta, simulateCvd } from '../src/color.ts';
import { BASE_FAMILY, BUNDLED_FONTS, DOC_FAMILIES, isBundledFamily, MONO_FAMILY } from '../src/fonts.ts';
import { bottomBlankLimit, diffPng } from '../src/lint.ts';
import {
  addPngMetadata, addSvgMetadata, buildImageMeta, htmlTitle, parseMetaOptions, readPngMetadata,
} from '../src/meta.ts';
import { parsePngColorMode, parsePngQuality, pngPolicy, quantizePng } from '../src/png-quant.ts';
import { optimizePngLossless } from '../src/png-opt.ts';
import { Renderer } from '../src/render.ts';
import { applyColumnDensity, applySlideDensity, DEFAULT_THEME, getTheme, peleCss, PRESETS, type ThemeSpec } from '../src/themes.ts';
import { accentTint, applyBrand, contrastRatio, normalizeHex, type Tokens } from '../src/tokens.ts';

const ROOT = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const CLI = path.join(ROOT, 'src', 'cli.ts');
const KEEP = path.join(ROOT, 'tests', 'artifacts');

/** The block-page tokens the CLI derives from a theme, so audits see its page. */
const tokensFor = (spec: ThemeSpec): Tokens => ({
  paper: spec.vars.bg,
  ink: spec.vars.fg,
  muted: spec.vars.muted,
  rule: spec.vars.border,
  accent: spec.vars.accent,
  accentTint: accentTint(spec.vars.accent, spec.vars.bg),
  paper2: spec.vars.surfaceAlt,
});
try {
  fs.rmSync(KEEP, { recursive: true, force: true });
} catch {
  // Windows: a stale browser handle can keep the dir busy; stale files are
  // overwritten per-case below, so just continue with the existing dir
}
fs.mkdirSync(KEEP, { recursive: true });

interface CaseResult {
  name: string;
  ok: boolean;
  detail: string;
}

const results: CaseResult[] = [];
const record = (name: string, ok: boolean, detail: string): void => {
  results.push({ name, ok, detail });
};

// ---------------------------------------------------------------------------
// 0. pure unit checks (no browser)
// ---------------------------------------------------------------------------

{
  const pie = `pie showData\n    "A" : 1\n    "B" : 2\n    "C" : 3\n    "D" : 4\n    "E" : 5\n    "F" : 6\n    "G" : 7`;
  const hits = scanLimits(pie);
  record('unit/pie-over-warn', hits.some((h) => h.code === 'pie-sectors'), hits.map((h) => h.code).join(',') || 'none');
  const okPie = scanLimits(fs.readFileSync(path.join(ROOT, 'tests', 'diagrams', 'pie.md'), 'utf8').match(/```mermaid\r?\n([\s\S]*?)```/)![1]);
  record('unit/pie-in-range', okPie.length === 0, okPie.map((h) => h.message).join('; ') || 'ok');
  try {
    parseChart('type: pie\nA,1\nB,2\nC,3\nD,4\nE,5\nF,6\nG,7');
    record('unit/chart-over-throws', false, 'did not throw');
  } catch (e) {
    record('unit/chart-over-throws', /mcp-server-chart/.test((e as Error).message), (e as Error).message.slice(0, 80));
  }
  const spec = parseChart('type: bar\n华东, 120\n华南, 86');
  record('unit/chart-bar', spec.categories.length === 2 && /y-axis 0 -->/.test(chartToMermaid(spec)), spec.type);
  record('unit/brand-hex', normalizeHex('4098fc') === '#4098FC', String(normalizeHex('4098fc')));
  {
    const c = JSON.parse(JSON.stringify(PRESETS.tech.config)) as Record<string, unknown>;
    applySlideDensity(c);
    const css = String(c.themeCSS ?? '');
    record(
      'unit/slide-density',
      c.fontSize === 18 && /stroke-width: 2px/.test(css),
      `fontSize=${String(c.fontSize)} css=${/stroke-width: 2px/.test(css)}`,
    );
  }
  {
    const c = JSON.parse(JSON.stringify(PRESETS.tech.config)) as Record<string, unknown>;
    applyColumnDensity(c);
    const fc = c.flowchart as { wrappingWidth?: number };
    record(
      'unit/column-density',
      c.fontSize === 18 && fc.wrappingWidth === 200,
      `fontSize=${String(c.fontSize)} wrap=${String(fc.wrappingWidth)}`,
    );
    const lr = scanColumnHints('flowchart LR\n  A-->B');
    const td = scanColumnHints('flowchart TD\n  A-->B');
    record('unit/column-landscape', lr.some((h) => h.code === 'column-landscape') && td.length === 0, lr.map((h) => h.code).join(',') || 'none');
  }
  record('unit/brand-bad', normalizeHex('nope') === null, 'null');
  const pale = applyBrand('#EEEEEE');
  record('unit/brand-contrast-warn', !!pale.warning, pale.warning || 'no warn');
  try {
    htmlKindToInner('vs', '构建, 42, 11, 3');
    record('unit/vs-cols', false, 'did not throw');
  } catch (e) {
    record('unit/vs-cols', /left, right/.test((e as Error).message), (e as Error).message.slice(0, 80));
  }
  try {
    htmlKindToInner('heatmap', '2026-01-01, 1\n2026-06-01, 1');
    record('unit/heatmap-span', false, 'did not throw');
  } catch (e) {
    record('unit/heatmap-span', /max 12/.test((e as Error).message), (e as Error).message.slice(0, 80));
  }
  try {
    htmlKindToInner('heatmap', '09-01, 2');
    record('unit/heatmap-date', false, 'did not throw');
  } catch (e) {
    record('unit/heatmap-date', /YYYY-MM-DD/.test((e as Error).message), (e as Error).message.slice(0, 80));
  }
  {
    const html = htmlKindToInner('heatmap', '2026-09-01, 2\n2026-09-08, 12');
    record('unit/heatmap-zh-range', /2026年9月1日/.test(html) && /hm-n2/.test(html), html.slice(0, 80));
  }
  try {
    htmlKindToInner('gauge', 'A, 10\nB, 20\nC, 30\nD, 40\nE, 50');
    record('unit/gauge-over', false, 'did not throw');
  } catch (e) {
    record('unit/gauge-over', /at most 4/.test((e as Error).message), (e as Error).message.slice(0, 80));
  }
}

// ---------------------------------------------------------------------------
// 0b. palette PNG output
// ---------------------------------------------------------------------------

const makePng = (
  width: number,
  height: number,
  paint: (x: number, y: number) => [number, number, number, number],
): Buffer => {
  const img = new PNG({ width, height });
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const p = 4 * (y * width + x);
      const [r, g, b, a] = paint(x, y);
      img.data[p] = r;
      img.data[p + 1] = g;
      img.data[p + 2] = b;
      img.data[p + 3] = a;
    }
  }
  return PNG.sync.write(img);
};

{
  record(
    'unit/png-colors-parse',
    parsePngColorMode('auto') === 'auto' && parsePngColorMode('near') === 'near' &&
      parsePngColorMode('off') === 'off' && parsePngColorMode('256') === 256,
    'auto/near/off/256',
  );
  let rejected = 0;
  for (const v of ['0', '1', '257', 'nope', '2.5']) {
    try {
      parsePngColorMode(v);
    } catch {
      rejected++;
    }
  }
  record('unit/png-colors-parse-bad', rejected === 5, `rejected=${rejected}/5`);
  const near = quantizePng(
    makePng(96, 96, (x, y) => [x * 2, y * 2, (x + y) & 255, 255]),
    { mode: 'near', theme: 'document', background: '#ffffff' },
  );
  const nearWrongTheme = quantizePng(
    makePng(96, 96, (x, y) => [x * 2, y * 2, (x + y) & 255, 255]),
    { mode: 'near', theme: 'tech', background: '#ffffff' },
  );
  record(
    'unit/png-colors-near',
    !!near && near.colors <= 256 && nearWrongTheme === null,
    `near=${near ? `${near.colors}c ${near.psnr.toFixed(1)}dB` : 'null'} tech=${nearWrongTheme === null}`,
  );
  record(
    'unit/png-quality-parse',
    parsePngQuality('fast') === 'fast' && parsePngQuality('balanced') === 'balanced' && parsePngQuality('best') === 'best',
    'fast/balanced/best',
  );
  let rejectedQuality = 0;
  for (const v of ['0', 'quick', '', 'FAST']) {
    try {
      parsePngQuality(v);
    } catch {
      rejectedQuality++;
    }
  }
  record('unit/png-quality-parse-bad', rejectedQuality === 4, `rejected=${rejectedQuality}/4`);
  const ep = pngPolicy('epaper');
  const techPolicy = pngPolicy('tech');
  const unknown = pngPolicy('no-such-theme');
  record(
    'unit/png-policy',
    ep.global === 53 && ep.edge === 41.4 && techPolicy.edge === 41.0 && unknown.global === 53,
    `epaper=${ep.global}/${ep.edge} tech=${techPolicy.global}/${techPolicy.edge}`,
  );
}

{
  const w = 64;
  const h = 64;
  const flat = makePng(w, h, (x) => (x < 20 ? [37, 99, 235, 255] : x < 42 ? [228, 87, 46, 255] : [255, 255, 255, 255]));
  const off = quantizePng(flat, { mode: 'off', theme: 'tech', background: '#ffffff' });
  const auto = quantizePng(flat, { mode: 'auto', theme: 'tech', background: '#ffffff' });
  const decoded = auto ? PNG.sync.read(auto.png) : null;
  const src = PNG.sync.read(flat);
  let exact = !!decoded && decoded.width === w && decoded.height === h;
  if (decoded) {
    for (let i = 0; exact && i < w * h; i++) {
      for (let q = 0; q < 4; q++) {
        if (decoded.data[4 * i + q] !== src.data[4 * i + q]) {
          exact = false;
          break;
        }
      }
    }
  }
  record(
    'unit/png-quant-indexed',
    off === null && !!auto && auto.used && auto.colors === 3 && auto.png[25] === 3 &&
      auto.png.includes(Buffer.from('PLTE')) && exact,
    `off=${off === null} colors=${auto?.colors} ct=${auto?.png[25]} exact=${exact}`,
  );
  record(
    'unit/png-quant-smaller',
    !!auto && auto.png.length < flat.length,
    `${auto?.png.length ?? 0}B vs ${flat.length}B`,
  );
  const again = quantizePng(flat, { mode: 'auto', theme: 'tech', background: '#ffffff' });
  record(
    'unit/png-quant-deterministic',
    !!auto && !!again && auto.png.equals(again.png),
    `${auto?.png.length ?? 0}B repeat=${again?.png.length ?? 0}B`,
  );
}

{
  const transparent = makePng(32, 32, (x) => (x < 16 ? [0, 0, 0, 0] : [37, 99, 235, 255]));
  const q = quantizePng(transparent, { mode: 'auto', theme: 'tech', background: 'transparent' });
  const decoded = q ? PNG.sync.read(q.png) : null;
  record(
    'unit/png-quant-transparent',
    !!q && q.png.includes(Buffer.from('tRNS')) && decoded?.data[3] === 0 &&
      decoded?.data[4 * 20 + 3] === 255 && decoded?.data[4 * 20] === 37,
    `tRNS=${!!q?.png.includes(Buffer.from('tRNS'))} alpha0=${decoded?.data[3]} fill=${decoded?.data[4 * 20]}`,
  );
}

{
  const two = makePng(64, 64, (x, y) => ((x + y) % 2 ? [0, 0, 0, 255] : [255, 255, 255, 255]));
  const q = quantizePng(two, { mode: 2, theme: 'tech', background: '#ffffff' });
  record(
    'unit/png-quant-fixed-2',
    !!q && q.used && q.colors === 2 && q.png[24] === 1 && q.png[25] === 3,
    `colors=${q?.colors} depth=${q?.png[24]} ct=${q?.png[25]}`,
  );
}

{
  // Random RGBA cannot meet the quality gates, so auto keeps the screenshot.
  let seed = 123456789;
  const rand = (): number => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed >>> 24;
  };
  const noise = makePng(48, 48, () => [rand(), rand(), rand(), 255]);
  const q = quantizePng(noise, { mode: 'auto', theme: 'tech', background: '#ffffff' });
  record('unit/png-quant-gate-fallback', q === null, q ? `${q.colors}c keep?` : 'null');
}

{
  const gradient = makePng(96, 96, (x, y) => [x * 2, y * 2, (x + y) & 255, 255]);
  const out = optimizePngLossless(new Uint8Array(gradient), 'fast');
  record(
    'unit/png-opt-uint8',
    Buffer.isBuffer(out) && out.length <= gradient.length && out.subarray(0, 8).equals(gradient.subarray(0, 8)),
    `${gradient.length}->${out.length}B buffer=${Buffer.isBuffer(out)}`,
  );
}

{
  const gradient = makePng(96, 96, (x, y) => [x * 2, y * 2, (x + y) & 255, 255]);
  const runs = (['fast', 'balanced', 'best'] as const).map((quality) =>
    quantizePng(gradient, { mode: 64, theme: 'tech', background: '#ffffff', quality }),
  );
  record(
    'unit/png-quality-tiers',
    runs.every((r) => !!r && r.colors === 64 && r.used),
    runs.map((r) => (r ? `${r.colors}c ${r.psnr.toFixed(1)}dB` : 'null')).join(' / '),
  );
  const repeat = quantizePng(gradient, { mode: 64, theme: 'tech', background: '#ffffff', quality: 'best' });
  record(
    'unit/png-quality-deterministic',
    !!runs[2] && !!repeat && runs[2].png.equals(repeat.png),
    `${runs[2]?.png.length ?? 0}B repeat=${repeat?.png.length ?? 0}B`,
  );
}

{
  const parsed = parseMetaOptions([
    'author=张三', 'creation-time=2026-01-02T03:04:05Z', 'project=demo', 'copyright=',
  ]);
  let rejected = 0;
  for (const bad of ['nokey', '=value', '作者=张三']) {
    try { parseMetaOptions([bad]); } catch { rejected++; }
  }
  record(
    'unit/meta-parse',
    parsed.Author === '张三' && parsed['Creation Time'] === '2026-01-02T03:04:05Z' &&
      parsed.project === 'demo' && parsed.Copyright === '' && rejected === 3,
    `keys=${Object.keys(parsed).join(',')} rejected=${rejected}/3`,
  );
}

{
  const meta = buildImageMeta({
    version: '9.9.9', title: '架构', author: '张三', theme: 'tech', tone: 'paper',
    source: 'tests/diagrams/flowchart.md', created: '2026-01-02T03:04:05Z',
    extra: { copyright: '© 2026 Acme', project: 'demo', author: '' },
  });
  const off = buildImageMeta({ version: '9.9.9', enabled: false });
  record(
    'unit/meta-build',
    meta.Title === '架构' && meta.Author === undefined && meta.Copyright === '© 2026 Acme' &&
      meta['Creation Time'] === '2026-01-02T03:04:05Z' &&
      meta.Software === 'mmdx 9.9.9' && meta.Version === '9.9.9' &&
      meta.Theme === 'tech' && meta.Tone === 'paper' && meta.project === 'demo' &&
      Object.keys(off).length === 0,
    `${Object.keys(meta).join(',')} off=${Object.keys(off).length}`,
  );
}

{
  const base = makePng(12, 8, (x, y) => [x * 10, y * 20, 40, 255]);
  const tagged = addPngMetadata(base, {
    Title: '架构总览', Author: '张三', 'Creation Time': '2026-01-02T03:04:05Z',
  });
  const read = readPngMetadata(tagged);
  const twice = addPngMetadata(tagged, { Title: '新标题' });
  const readTwice = readPngMetadata(twice);
  record(
    'unit/meta-png',
    read.Title === '架构总览' && read.Author === '张三' &&
      read['Creation Time'] === '2026-01-02T03:04:05Z' &&
      tagged.includes(Buffer.from('iTXt')) && tagged.includes(Buffer.from('tEXt')) &&
      tagged.readUInt32BE(16) === 12 && tagged.readUInt32BE(20) === 8 &&
      readTwice.Title === '新标题' && readTwice.Author === '张三',
    `bytes=${base.length}->${tagged.length} meta=${Object.keys(read).join(',')}`,
  );
}

{
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><rect width="10" height="10"/></svg>';
  const tagged = addSvgMetadata(svg, {
    Title: 'A & B', Author: '张三', Copyright: '© 2026 Acme', 'Creation Time': '2026-01-02T03:04:05Z',
    Software: 'mmdx 9.9.9', Version: '9.9.9', Theme: 'tech', Tone: 'paper', project: 'demo',
  });
  const twice = addSvgMetadata(tagged, { Title: '新标题' });
  record(
    'unit/meta-svg',
    tagged.includes('<metadata data-mmdx-meta="1">') &&
      tagged.includes('<dc:title>A &amp; B</dc:title>') &&
      tagged.includes('<dc:creator>张三</dc:creator>') &&
      tagged.includes('<dc:rights>© 2026 Acme</dc:rights>') &&
      tagged.includes('<xmp:CreatorTool>mmdx 9.9.9</xmp:CreatorTool>') &&
      tagged.includes('<mmdx:version>9.9.9</mmdx:version>') &&
      tagged.includes('<mmdx:theme>tech</mmdx:theme>') &&
      tagged.includes('<mmdx:meta mmdx:key="project">demo</mmdx:meta>') &&
      twice.match(/<metadata\b/g)?.length === 1 && twice.includes('<dc:title>新标题</dc:title>'),
    `bytes=${svg.length}->${tagged.length} blocks=${twice.match(/<metadata\b/g)?.length ?? 0}`,
  );
  record(
    'unit/meta-html-title',
    htmlTitle('<html><head><title>Q1 &amp; 复盘</title></head></html>') === 'Q1 & 复盘',
    htmlTitle('<html><head><title>Q1 &amp; 复盘</title></head></html>') ?? 'null',
  );
}

// ---------------------------------------------------------------------------
// 1. style contract
// ---------------------------------------------------------------------------

{
  const ex = getTheme('excalidraw');
  record('unit/excalidraw-contract',
    ex.style?.rough === true && ex.style?.fillStyle === 'solid' && ex.style?.seed === 41 && !!ex.blockCss,
    `rough=${ex.style?.rough} fill=${ex.style?.fillStyle} seed=${ex.style?.seed}`);
  const exCss = peleCss(ex, { strokeWidth: 1.5 });
  record('unit/excalidraw-shapes',
    /pele-shape-fr-rect/.test(exCss) && /pele-class > rect/.test(exCss) && /pele-state-start circle/.test(exCss),
    `frRect=${/pele-shape-fr-rect/.test(exCss)} class=${/pele-class > rect/.test(exCss)} stateStart=${/pele-state-start circle/.test(exCss)}`);
  const techCss = peleCss(getTheme('tech'), { strokeWidth: 1.5 });
  record('unit/tech-no-shape-expansion', !/pele-shape-fr-rect/.test(techCss), 'old theme keeps its shape rules');
  const page = blockPage('<div class="card">x</div>', { blockCss: '.card{outline:1px solid red}' });
  record('unit/block-css', page.includes('.card{outline:1px solid red}'), 'blockCss appended');

  const paperPage = blockPage('<div class="card">x</div>', { tone: 'paper' });
  const productPage = blockPage('<div class="card">x</div>', { tone: 'product' });
  record('unit/tone-css',
    paperPage.includes('--tone-heading-font') && paperPage.includes('16px') &&
    productPage.includes('--tone-heading-font') && productPage.includes('6px') &&
    paperPage !== productPage,
    `paper=${paperPage.length}B product=${productPage.length}B`);

  {
    const doc = parseCardMarkdown(fs.readFileSync(path.join(ROOT, 'tests', 'edge', 'card-info.md'), 'utf8'));
    record('unit/card-parse',
      doc.title === '发布复盘' && doc.kicker === '工程周报 · 2026-10' &&
      doc.blocks.some((b) => b.type === 'ul') && doc.blocks.some((b) => b.type === 'quote') &&
      doc.blocks.some((b) => b.type === 'code'),
      `${doc.title} blocks=${doc.blocks.map((b) => b.type).join(',')}`);
    const extracted = extractCardHtml(
      '<html><head><title>Fallback</title><meta property="og:title" content="页面标题">' +
      '<meta name="description" content="摘要文本"></head><body><nav>菜单</nav>' +
      '<article><h1>正文标题</h1><p>第一段内容。</p><ul><li>条目一</li></ul></article></body></html>',
    );
    record('unit/card-extract',
      extracted.title === '页面标题' && extracted.description === '摘要文本' &&
      extracted.markdown.includes('正文标题') && extracted.markdown.includes('条目一') &&
      !extracted.markdown.includes('菜单'),
      `${extracted.title} / ${extracted.description} / ${extracted.markdown.length}B`);
  }

  {
    const pages = [
      'GALLERY.md', 'GALLERY.en.md',
      ...fs.readdirSync(path.join(ROOT, 'docs', 'gallery'))
        .filter((f) => f.endsWith('.md'))
        .map((f) => `gallery/${f}`),
    ];
    const missing: string[] = [];
    let refs = 0;
    for (const rel of pages) {
      const text = fs.readFileSync(path.join(ROOT, 'docs', rel), 'utf8');
      const found = new Set(
        [...text.matchAll(/\]\(([^)]+)\)/g)]
          .map((m) => m[1].split('#')[0])
          .filter((ref) => /\.(md|png)$/.test(ref) && !/^https?:/.test(ref)),
      );
      refs += found.size;
      for (const ref of found) {
        const target = path.resolve(path.dirname(path.join(ROOT, 'docs', rel)), ref);
        if (!fs.existsSync(target)) missing.push(`${rel}:${ref}`);
      }
    }
    record('unit/gallery-links', pages.length >= 8 && refs >= 30 && missing.length === 0,
      `${pages.length} pages, ${refs} links, missing=${missing.join(',') || 'none'}`);
  }

  {
    const docs = ['THIRD_PARTY_NOTICES.md', 'docs/QUALITY.md', 'docs/QUALITY.en.md'];
    const missing: string[] = [];
    let refs = 0;
    for (const rel of docs) {
      const text = fs.readFileSync(path.join(ROOT, rel), 'utf8');
      const found = new Set(
        [...text.matchAll(/\]\(([^)]+)\)/g)]
          .map((m) => m[1].split('#')[0])
          .filter((ref) => ref && !/^https?:/.test(ref)),
      );
      refs += found.size;
      for (const ref of found) {
        if (!fs.existsSync(path.resolve(path.dirname(path.join(ROOT, rel)), ref))) {
          missing.push(`${rel}:${ref}`);
        }
      }
    }
    record('unit/notices-links', refs >= 10 && missing.length === 0,
      `${docs.length} docs, ${refs} links, missing=${missing.join(',') || 'none'}`);
  }
}

// ---------------------------------------------------------------------------
// 1. library-level screening
// ---------------------------------------------------------------------------

const assets = await loadAssets();
const renderer = await Renderer.create(assets, { scale: 2, width: 1200, profile: true });
const tech = PRESETS[DEFAULT_THEME].config;
const themeSpec = getTheme(DEFAULT_THEME);

const renderPng = (
  code: string,
  spec: ThemeSpec = themeSpec,
): Promise<{ svg: string; png?: Buffer }> =>
  renderer.render({
    code, background: spec.background, needPng: true, scale: 2, width: 1200,
    theme: spec, mermaidConfig: tech as Record<string, unknown>,
    fontSize: 15, padding: 0, svgThemeable: false, titlePos: 'top', titleText: '',
    remap: PRESETS[DEFAULT_THEME].remap,
  });

interface Analysis {
  w: number;
  h: number;
  margins: { l: number; r: number; t: number; b: number };
  ink: number;
}

function analyze(file: string): Analysis {
  const png = PNG.sync.read(fs.readFileSync(file));
  const { width, height, data } = png;
  const bgIdx = 0;
  const bg = [data[bgIdx], data[bgIdx + 1], data[bgIdx + 2], data[bgIdx + 3]];
  let minX = width, minY = height, maxX = -1, maxY = -1, ink = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const diff =
        Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) +
        Math.abs(data[i + 2] - bg[2]) + Math.abs(data[i + 3] - bg[3]);
      if (diff > 40) {
        ink++;
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
      }
    }
  }
  return {
    w: width,
    h: height,
    margins: { l: minX, r: width - 1 - maxX, t: minY, b: height - 1 - maxY },
    ink: ink / (width * height),
  };
}

// A long page must not bake the viewport height into the PNG. Fixed padding is
// fine; a large empty band below the last ink row is not.
const bottomBlankOk = (a: Analysis): boolean => a.margins.b <= bottomBlankLimit(a.h);
const edgeClipped = (a: Analysis): string | null => {
  const hit = (['l', 'r', 't', 'b'] as const).filter((k) => a.margins[k] <= 0);
  return hit.length ? hit.join('') : null;
};

const diagramFiles = fs.readdirSync(path.join(ROOT, 'tests', 'diagrams')).filter((f) => f.endsWith('.md'));
const source = (f: string): string =>
  /\S/.test(f) ? fs.readFileSync(path.join(ROOT, 'tests', 'diagrams', f), 'utf8').match(/```mermaid\r?\n([\s\S]*?)```/)![1] : '';

for (const f of diagramFiles) {
  const name = f.replace(/\.md$/, '');
  const file = path.join(KEEP, `${name}.png`);
  try {
    const { png } = await renderPng(source(f));
    fs.writeFileSync(file, png);
    const a = analyze(file);
    const lr = Math.abs(a.margins.l - a.margins.r);
    const tb = Math.abs(a.margins.t - a.margins.b);
    const problems: string[] = [];
    if (lr > 16) problems.push(`L/R margins ${a.margins.l}/${a.margins.r}`);
    if (tb > 16) problems.push(`T/B margins ${a.margins.t}/${a.margins.b}`);
    if (!bottomBlankOk(a)) problems.push(`bottom blank ${a.margins.b}px > ${bottomBlankLimit(a.h)}px`);
    const edge = edgeClipped(a);
    if (edge) problems.push(`edge clip ${edge}`);
    if (a.ink < 0.005) problems.push('near-blank');
    if (a.ink > 0.85 && name !== 'treemap') problems.push('overfull');
    record(`screen/${name}`, problems.length === 0, problems.join('; ') || `${a.w}x${a.h} ink=${(a.ink * 100).toFixed(1)}% margins L${a.margins.l} R${a.margins.r} T${a.margins.t} B${a.margins.b}`);
  } catch (e) {
    record(`screen/${name}`, false, (e as Error).message.slice(0, 120));
  }
}

const fenceSrc = (file: string, lang: string): string =>
  fs.readFileSync(path.join(ROOT, 'tests', 'edge', file), 'utf8').match(new RegExp('```' + lang + '\\r?\\n([\\s\\S]*?)```'))![1];

async function screenBlock(name: string, lang: BlockKind, file: string, lrMax = 8): Promise<void> {
  const inner = htmlKindToInner(lang, fenceSrc(file, lang));
  const out = path.join(KEEP, `${name}.png`);
  const png = await renderer.renderHtml(blockPage(inner), '#FFFFFF');
  fs.writeFileSync(out, png);
  const a = analyze(out);
  const lr = Math.abs(a.margins.l - a.margins.r);
  record(`screen/${name}`, lr <= lrMax && a.ink > 0.01 && bottomBlankOk(a),
    `${a.w}x${a.h} L/R diff=${lr} bottom=${a.margins.b}/${bottomBlankLimit(a.h)} ink=${(a.ink * 100).toFixed(1)}%`);
}

await screenBlock('table', 'table', 'table.md');
{
  const listSrc = fenceSrc('list.md', 'list');
  const file = path.join(KEEP, 'list.png');
  const png = await renderer.renderHtml(blockPage(htmlKindToInner('list', listSrc)), '#FFFFFF');
  fs.writeFileSync(file, png);
  const a = analyze(file);
  record('screen/list', a.ink > 0.005 && bottomBlankOk(a),
    `${a.w}x${a.h} ink=${(a.ink * 100).toFixed(1)}% bottom=${a.margins.b}/${bottomBlankLimit(a.h)}`);
}
{
  // taller than the initial viewport: catches viewport-height blank bands
  const longList = Array.from({ length: 40 }, (_, i) => `- 条目 ${i + 1}：一段用于撑高页面的说明文字`).join('\n');
  const file = path.join(KEEP, 'long-list.png');
  const png = await renderer.renderHtml(blockPage(htmlKindToInner('list', longList), { wrapWidth: 600 }), '#FFFFFF');
  fs.writeFileSync(file, png);
  const a = analyze(file);
  record('screen/long-list', a.h > 1600 && a.ink > 0.01 && bottomBlankOk(a),
    `${a.w}x${a.h} ink=${(a.ink * 100).toFixed(1)}% bottom=${a.margins.b}/${bottomBlankLimit(a.h)}`);
}
await screenBlock('card', 'card', 'card.md');
await screenBlock('kpi', 'kpi', 'kpi.md');
await screenBlock('compare', 'compare', 'compare.md');
await screenBlock('funnel', 'funnel', 'funnel.md');
await screenBlock('task', 'task', 'task.md', 16);
await screenBlock('progress', 'progress', 'progress.md', 16);
await screenBlock('progress-one', 'progress', 'progress-one.md', 16);
await screenBlock('swimlane', 'swimlane', 'swimlane.md', 16);
await screenBlock('gauge', 'gauge', 'gauge.md', 16);
await screenBlock('vs', 'vs', 'vs.md', 16);
await screenBlock('heatmap', 'heatmap', 'heatmap.md', 16);

{
  const spec = parseChart(fenceSrc('chart-bar.md', 'chart'));
  const file = path.join(KEEP, 'chart-bar.png');
  const { png } = await renderPng(chartToMermaid(spec));
  fs.writeFileSync(file, png);
  const a = analyze(file);
  record('screen/chart-bar', a.ink > 0.01 && bottomBlankOk(a),
    `${a.w}x${a.h} ink=${(a.ink * 100).toFixed(1)}% bottom=${a.margins.b}/${bottomBlankLimit(a.h)}`);
}

{
  const inner = htmlKindToInner('table', fenceSrc('caption-table.md', 'table'));
  const file = path.join(KEEP, 'caption-table.png');
  const png = await renderer.renderHtml(blockPage(inner, {
    caption: { title: 'Q1 销售构成', unit: '万元', source: '财务月报 2026-03' },
  }), '#FFFFFF');
  fs.writeFileSync(file, png);
  const a = analyze(file);
  const lr = Math.abs(a.margins.l - a.margins.r);
  record('screen/caption-table', lr <= 8 && a.ink > 0.01 && a.h > 80 && bottomBlankOk(a),
    `${a.w}x${a.h} L/R diff=${lr} bottom=${a.margins.b}/${bottomBlankLimit(a.h)}`);
}

{
  type Agg = { count: number; totalMs: number; maxMs: number; maxLabel: string };
  const agg: Record<string, Agg> = {};
  for (const e of renderer.profile) {
    const k = agg[e.stage] ?? (agg[e.stage] = { count: 0, totalMs: 0, maxMs: 0, maxLabel: '' });
    k.count++;
    k.totalMs += e.ms;
    if (e.ms > k.maxMs) {
      k.maxMs = e.ms;
      k.maxLabel = e.label || '';
    }
  }
  const ranked = Object.entries(agg).sort((a, b) => b[1].totalMs - a[1].totalMs);
  console.log('profile (library sweep):');
  for (const [stage, k] of ranked) {
    console.log(`  ${stage.padEnd(16)} n=${String(k.count).padEnd(4)} total=${String(k.totalMs).padEnd(6)}ms max=${k.maxMs}ms ${k.maxLabel}`);
  }

  // Generous walls: catch order-of-magnitude regressions (re-init every HTML
  // block, hung screenshot), not 10% jitter across machines.
  const BUDGET: Record<string, { maxMs: number; maxCount?: number }> = {
    'page-init': { maxMs: 20_000, maxCount: 2 },
    'init-pele': { maxMs: 8_000, maxCount: 3 },
    'init-mermaid': { maxMs: 8_000, maxCount: 3 },
    'init-font': { maxMs: 5_000, maxCount: 3 },
    'page-restore': { maxMs: 12_000, maxCount: 2 },
    'page-reset': { maxMs: 1_000, maxCount: 2 },
    'pele-render': { maxMs: 20_000 },
    'mermaid-render': { maxMs: 20_000 },
    'screenshot': { maxMs: 12_000 },
    'block-render': { maxMs: 8_000 },
  };
  for (const [stage, b] of Object.entries(BUDGET)) {
    const k = agg[stage];
    const count = k?.count ?? 0;
    const maxMs = k?.maxMs ?? 0;
    const ok = count <= (b.maxCount ?? Infinity) && maxMs <= b.maxMs;
    record(
      `perf/${stage}`,
      ok,
      `n=${count}${b.maxCount != null ? `/${b.maxCount}` : ''} max=${maxMs}ms/${b.maxMs}ms ${k?.maxLabel || ''}`.trim(),
    );
  }
  // mermaid → HTML → chart-bar: one cheap DOM reset, not a mermaid re-inject per HTML block
  record(
    'perf/page-reset-after-html',
    (agg['page-reset']?.count ?? 0) === 1 && (agg['init-pele']?.count ?? 0) <= 2,
    `reset=${agg['page-reset']?.count ?? 0} init-pele=${agg['init-pele']?.count ?? 0}`,
  );
}

// ---------------------------------------------------------------------------
// every preset: diagram + block geometry under Pele
// ---------------------------------------------------------------------------

for (const styleName of Object.keys(PRESETS)) {
  const spec = getTheme(styleName);
  for (const name of ['flowchart', 'state', 'class', 'er']) {
    try {
      const { png } = await renderPng(source(`${name}.md`), spec);
      const file = path.join(KEEP, `style-${styleName}-${name}.png`);
      fs.writeFileSync(file, png);
      const a = analyze(file);
      const lr = Math.abs(a.margins.l - a.margins.r);
      const tb = Math.abs(a.margins.t - a.margins.b);
      const edge = edgeClipped(a);
      record(
        `style/${styleName}/${name}`,
        lr <= 20 && tb <= 20 && !edge && a.ink > 0.005 && a.ink < 0.85 && bottomBlankOk(a),
        `${a.w}x${a.h} ink=${(a.ink * 100).toFixed(1)}% margins L${a.margins.l} R${a.margins.r} T${a.margins.t} B${a.margins.b}/${bottomBlankLimit(a.h)}${edge ? ` edge=${edge}` : ''}`,
      );
    } catch (e) {
      record(`style/${styleName}/${name}`, false, (e as Error).message.slice(0, 120));
    }
  }
  for (const [kind, file] of [['card', 'card.md'], ['kpi', 'kpi.md'], ['table', 'table.md']] as Array<[BlockKind, string]>) {
    try {
      const inner = htmlKindToInner(kind, fenceSrc(file, kind));
      // The theme's own page background, not white: several styles paint the
      // page (grouped grey, acrylic, cream) and only show their real contrast
      // against it.
      const png = await renderer.renderHtml(blockPage(inner, { blockCss: spec.blockCss, tokens: tokensFor(spec) }), spec.background);
      const out = path.join(KEEP, `style-${styleName}-${kind}.png`);
      fs.writeFileSync(out, png);
      const a = analyze(out);
      const lr = Math.abs(a.margins.l - a.margins.r);
      record(
        `style/${styleName}/block-${kind}`,
        lr <= 40 && a.ink > 0.01 && bottomBlankOk(a),
        `${a.w}x${a.h} ink=${(a.ink * 100).toFixed(1)}% L/R diff=${lr} bottom=${a.margins.b}/${bottomBlankLimit(a.h)}`,
      );
    } catch (e) {
      record(`style/${styleName}/block-${kind}`, false, (e as Error).message.slice(0, 120));
    }
  }
}

// ---------------------------------------------------------------------------
// 1b. visual lint: DOM geometry, determinism, contrast
// ---------------------------------------------------------------------------

{
  const problems: string[] = [];
  const clean: string[] = [];
  for (const name of Object.keys(PRESETS)) {
    const spec = getTheme(name);
    for (const [kind, file] of [['card', 'card.md'], ['kpi', 'kpi.md'], ['table', 'table.md']] as Array<[BlockKind, string]>) {
      const inner = htmlKindToInner(kind, fenceSrc(file, kind));
      const { issues } = await renderer.renderHtmlAudit(
        blockPage(inner, { blockCss: spec.blockCss, tokens: tokensFor(spec), tone: 'neutral' }),
        spec.background,
      );
      if (issues.length) {
        problems.push(`${name}/${kind}:${issues.slice(0, 3).map((i) => `${i.kind}@${i.selector}(${i.detail})`).join(',')}`);
      } else {
        clean.push(`${name}/${kind}`);
      }
    }
  }
  record('lint/layout-blocks', problems.length === 0,
    problems.join('; ') || `clean=${clean.join(',')}`);
}

{
  const html = blockPage(
    '<div class="card" style="width:400px"><div class="card-title">宽卡片</div></div>' +
    '<div style="width:40px;overflow:hidden;white-space:nowrap">这段文字一定会被裁切</div>',
    { wrapWidth: 200 },
  );
  const { issues } = await renderer.renderHtmlAudit(html, '#FFFFFF');
  const kinds = new Set(issues.map((i) => i.kind));
  record('lint/layout-detects-overflow',
    kinds.has('root-overflow') && kinds.has('text-overflow'),
    [...kinds].join(',') || 'no issues');
}

{
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{margin:0}.wrap{position:relative;width:240px;padding:16px}' +
    '.caption-head{position:absolute;top:0;left:16px}.card{padding:24px;border:1px solid #ddd}' +
    '</style></head><body><div class="wrap">' +
    '<header class="caption-head"><div class="caption-title">重叠标题</div></header>' +
    '<div class="card">正文内容</div></div></body></html>';
  const { issues } = await renderer.renderHtmlAudit(html, '#FFFFFF');
  record('lint/layout-detects-overlap',
    issues.some((i) => i.kind === 'caption-overlap'),
    issues.map((i) => i.kind).join(',') || 'no issues');
}

{
  const spec = getTheme('openai');
  const doc = parseCardMarkdown(fs.readFileSync(path.join(ROOT, 'tests', 'edge', 'card-info.md'), 'utf8'));
  const tokens = tokensFor(spec);
  const problems: string[] = [];
  for (const tone of ['paper', 'neutral', 'product'] as const) {
    const html = cardPage(doc, doc.blocks, tone, 600, spec.fontFamily ?? 'sans-serif', 0, tokens);
    const { issues } = await renderer.renderHtmlAudit(html, spec.background);
    if (issues.length) problems.push(`${tone}:${issues.slice(0, 2).map((i) => `${i.kind}@${i.selector}`).join(',')}`);
  }
  record('lint/card-layout', problems.length === 0, problems.join('; ') || 'paper/neutral/product clean');
}

{
  const reportInner = '<div style="display:flex;flex-direction:column;gap:22px;align-items:flex-start">' +
    htmlKindToInner('kpi', fenceSrc('kpi.md', 'kpi')) +
    htmlKindToInner('card', fenceSrc('card.md', 'card')) +
    htmlKindToInner('table', fenceSrc('table.md', 'table')) +
    '</div>';
  const problems: string[] = [];
  for (const name of Object.keys(PRESETS)) {
    const spec = getTheme(name);
    const { issues } = await renderer.renderHtmlAudit(
      blockPage(reportInner, {
        blockCss: spec.blockCss,
        tone: 'neutral',
        caption: { title: '发布复盘报告', subtitle: 'HTML 报告卡 skill', source: '示例' },
      }),
      spec.background,
    );
    if (issues.length) {
      problems.push(`${name}:${issues.slice(0, 2).map((i) => `${i.kind}@${i.selector}`).join(',')}`);
    }
  }
  record('lint/html-report', problems.length === 0, problems.join('; ') || 'all presets clean');
}

{
  const spec = getTheme('excalidraw');
  const { svg } = await renderPng(source('flowchart.md'), spec);
  const { issues } = await renderer.renderHtmlAudit(
    blockPage(`<div class="fig">${svg}</div>`, {
      tone: 'neutral',
      tokens: tokensFor(spec),
    }),
    spec.background,
  );
  const bad = issues.filter((i) => i.kind === 'text-overflow' || i.kind === 'low-contrast');
  record('lint/svg-labels-excalidraw', bad.length === 0,
    bad.slice(0, 3).map((i) => `${i.kind}:${i.detail}`).join('; ') || 'labels fit and pass 3:1');
}

{
  const html = '<!doctype html><html><head><meta charset="utf-8"><style>' +
    'body{margin:0;background:#fff}.wrap{padding:16px}' +
    '</style></head><body><div class="wrap"><svg width="200" height="80">' +
    '<g class="pele-node"><rect x="0" y="0" width="40" height="24"/>' +
    '<text x="2" y="18" font-size="14">THIS LABEL IS TOO LONG</text></g></svg></div></body></html>';
  const { issues } = await renderer.renderHtmlAudit(html, '#FFFFFF');
  record('lint/svg-text-detects-overflow',
    issues.some((i) => i.kind === 'text-overflow'),
    issues.map((i) => i.kind).join(',') || 'no issues');
}

for (const name of Object.keys(PRESETS)) {
  const spec = getTheme(name);
  const first = await renderPng(source('flowchart.md'), spec);
  const second = await renderPng(source('flowchart.md'), spec);
  if (!first.png || !second.png) {
    record(`lint/deterministic-${name}`, false, 'no PNG');
    continue;
  }
  const diff = diffPng(first.png, second.png);
  record(`lint/deterministic-${name}`,
    !diff.sizeMismatch && diff.ratio <= 0.0005,
    `${diff.width}x${diff.height} diff=${diff.diffPixels} ratio=${diff.ratio.toFixed(5)}`);
}

{
  const first = fs.readFileSync(path.join(KEEP, 'style-excalidraw-flowchart.png'));
  const { png } = await renderPng(source('flowchart.md'), getTheme('excalidraw'));
  if (!png) throw new Error('no PNG for determinism check');
  fs.writeFileSync(path.join(KEEP, 'style-excalidraw-flowchart-repeat.png'), png);
  const diff = diffPng(first, png);
  record('lint/rough-deterministic',
    !diff.sizeMismatch && diff.ratio <= 0.0005,
    `${diff.width}x${diff.height} diff=${diff.diffPixels} ratio=${diff.ratio.toFixed(5)}`);
}

{
  // WCAG tiers: body text 4.5:1 (7:1 is AAA), secondary text 4.5:1, and any
  // colour that carries a mark 3:1.
  const lows: string[] = [];
  let minMuted = 100;
  let minMutedName = '';
  let minFg = 100;
  let minFgName = '';
  for (const name of Object.keys(PRESETS)) {
    const t = getTheme(name);
    const fg = contrastRatio(t.vars.fg, t.vars.bg);
    if (fg < minFg) { minFg = fg; minFgName = name; }
    if (fg < 7) lows.push(`${name} fg ${fg.toFixed(2)} < 7 (AAA)`);
    for (const [key, value, min] of [
      ['muted', t.vars.muted, 4.5],
      ['accent', t.vars.accent, 3.0],
      ['critical', t.vars.critical, 3.0],
    ] as const) {
      const c = contrastRatio(value, t.vars.bg);
      if (key === 'muted' && c < minMuted) {
        minMuted = c;
        minMutedName = name;
      }
      if (c < min) lows.push(`${name} ${key} ${c.toFixed(2)} < ${min}`);
    }
  }
  record('lint/theme-contrast', lows.length === 0,
    lows.join('; ') || `min fg ${minFg.toFixed(2)} (${minFgName}, AAA); min muted ${minMuted.toFixed(2)} (${minMutedName}, AA)`);
}

{
  // Every shape family needs an outline that separates from the page *and* from
  // its own fill, or a light fill swallows the outline that codes the family.
  const bad: string[] = [];
  let worst = 99;
  let worstAt = '';
  for (const name of Object.keys(PRESETS)) {
    const t = getTheme(name);
    for (const family of ['process', 'decision', 'state', 'store'] as const) {
      const { fill, stroke } = t.shapes[family];
      const onBg = contrastRatio(stroke, t.vars.bg);
      const onFill = contrastRatio(stroke, fill);
      const min = Math.min(onBg, onFill);
      if (min < worst) { worst = min; worstAt = `${name}/${family}`; }
      if (min < 3) bad.push(`${name}/${family} bg=${onBg.toFixed(2)} fill=${onFill.toFixed(2)}`);
    }
  }
  record('lint/theme-shape-marks', bad.length === 0,
    bad.join('; ') || `min outline contrast ${worst.toFixed(2)} (${worstAt})`);
}

{
  // "Never colour alone": families that share one outline colour are separated
  // by shape (checked below), and the ones that differ by colour have to stay
  // distinguishable for protan / deutan / tritan viewers.
  const bad: string[] = [];
  let worst = 9;
  let worstAt = '';
  for (const name of Object.keys(PRESETS)) {
    const t = getTheme(name);
    const families = ['process', 'decision', 'state', 'store'] as const;
    for (const kind of CVD_KINDS) {
      for (let i = 0; i < families.length; i++) {
        for (let j = i + 1; j < families.length; j++) {
          const a = t.shapes[families[i]].stroke;
          const b = t.shapes[families[j]].stroke;
          if (a === b) continue;
          const d = perceptualDelta(simulateCvd(a, kind), simulateCvd(b, kind));
          if (d < worst) { worst = d; worstAt = `${name} ${kind} ${families[i]}/${families[j]}`; }
          if (d < 0.02) bad.push(`${name} ${kind} ${families[i]}/${families[j]} dE ${d.toFixed(3)}`);
        }
      }
    }
  }
  record('lint/theme-cvd', bad.length === 0,
    bad.join('; ') || `min simulated dE ${worst.toFixed(3)} (${worstAt})`);
}

{
  // A connector carries meaning, so it clears the same 3:1 bar as any other
  // non-text mark against the page. A hairline that only whispers the link
  // between two boxes is the usual failure of a light palette.
  const bad: string[] = [];
  let worst = 99;
  let worstAt = '';
  for (const name of Object.keys(PRESETS)) {
    const t = getTheme(name);
    const c = contrastRatio(t.vars.line, t.vars.bg);
    if (c < worst) { worst = c; worstAt = name; }
    if (c < 3) bad.push(`${name} line ${c.toFixed(2)}`);
  }
  record('lint/theme-connectors', bad.length === 0,
    bad.join('; ') || `min connector contrast ${worst.toFixed(2)} (${worstAt})`);
}

{
  // The 8-colour chart series is the other place colour alone carries meaning:
  // any two slices can end up side by side, so every pair has to survive the
  // same simulation as the shape families.
  const bad: string[] = [];
  let worst = 9;
  let worstAt = '';
  for (const name of Object.keys(PRESETS)) {
    const s = getTheme(name).vars.series;
    for (const kind of CVD_KINDS) {
      for (let i = 0; i < s.length; i++) {
        for (let j = i + 1; j < s.length; j++) {
          const d = perceptualDelta(simulateCvd(s[i], kind), simulateCvd(s[j], kind));
          if (d < worst) { worst = d; worstAt = `${name} ${kind} ${i}/${j}`; }
          if (d < 0.02) bad.push(`${name} ${kind} ${i}/${j} dE ${d.toFixed(3)}`);
        }
      }
    }
  }
  record('lint/theme-series-cvd', bad.length === 0,
    bad.join('; ') || `min simulated dE ${worst.toFixed(3)} (${worstAt})`);
}

{
  // Pie labels are painted in the page colour (Pele punches them out of the
  // slice), so a slice has to carry that colour at the non-text mark bar or the
  // value on it disappears. Body-text contrast would need every slice dark,
  // which no chart palette survives.
  const bad: string[] = [];
  let worst = 99;
  let worstAt = '';
  for (const name of Object.keys(PRESETS)) {
    const t = getTheme(name);
    t.vars.series.forEach((c, i) => {
      const v = contrastRatio(c, t.vars.bg);
      if (v < worst) { worst = v; worstAt = `${name} #${i}`; }
      if (v < 3) bad.push(`${name} #${i} ${v.toFixed(2)}`);
    });
  }
  record('lint/theme-series-contrast', bad.length === 0,
    bad.join('; ') || `min series/page contrast ${worst.toFixed(2)} (${worstAt})`);
}

{
  // Themes that rotate the series colours across flowchart nodes (Zed's own
  // `node_counter % 8` rule) paint each node with the accent plus its 15% tint,
  // so every accent has to hold up as an outline against that tint as well as
  // against the page.
  const bad: string[] = [];
  let worst = 99;
  let worstAt = '';
  let themes = 0;
  for (const name of Object.keys(PRESETS)) {
    const t = getTheme(name);
    if (!t.style?.nodeRotation) continue;
    themes++;
    for (const [i, accent] of t.vars.series.entries()) {
      const tint = blendOver(accent, t.vars.bg, 0.15);
      const onTint = contrastRatio(accent, tint);
      if (onTint < worst) { worst = onTint; worstAt = `${name} #${i}`; }
      if (onTint < 3) bad.push(`${name} #${i} outline/tint ${onTint.toFixed(2)}`);
    }
  }
  record('lint/theme-node-rotation', bad.length === 0,
    bad.join('; ') || `${themes} theme(s), min outline/tint contrast ${worst.toFixed(2)} (${worstAt})`);
}

{
  // Type consistency: a theme may only name families that ship with the package.
  // A system family placed ahead of a bundled one would render that theme
  // differently on a machine that happens to have it installed, which is the
  // whole point of bundling the display faces.
  const GENERIC = new Set([
    'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui',
    'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded',
    '-apple-system', 'blinkmacsystemfont', 'emoji', 'math', 'fangsong',
  ]);
  const isSystem = (f: string): boolean =>
    GENERIC.has(f) || /emoji/i.test(f) || /^[A-Za-z ]*(system|ui)/i.test(f);
  const stackTokens = (css: string): string[] => {
    const out: string[] = [];
    for (const m of css.matchAll(/font-family\s*:\s*([^;}]+)/g)) {
      out.push(m[1]);
    }
    return out;
  };
  const familiesOf = (stack: string): string[] =>
    stack.split(',').map((t) => t.trim().replace(/^['"]|['"]$/g, '').toLowerCase()).filter(Boolean);

  const named = new Set<string>([BASE_FAMILY.toLowerCase(), MONO_FAMILY.toLowerCase()]);
  const bad: string[] = [];
  for (const name of Object.keys(PRESETS)) {
    const t = getTheme(name);
    // the base sans and the mono are injected for every run, so a theme may
    // name them without declaring them
    const declared = new Set([
      BASE_FAMILY.toLowerCase(), MONO_FAMILY.toLowerCase(),
      ...(t.fonts ?? []).map((f) => f.toLowerCase()),
    ]);
    for (const f of declared) {
      if (!isBundledFamily(f)) bad.push(`${name} declares unbundled ${f}`);
      named.add(f);
    }
    const config = (PRESETS[name].config.themeVariables ?? {}) as { fontFamily?: string };
    const stacks = [
      t.fontFamily ?? '', t.vars.font, t.blockCss ?? '', t.css,
      config.fontFamily ?? '',
    ].flatMap((v) => (v ? stackTokens(String(v)) : []));
    for (const stack of stacks) {
      const fams = familiesOf(stack);
      const lastBundled = fams.reduce((acc, f, i) => (isBundledFamily(f) ? i : acc), -1);
      fams.forEach((f, i) => {
        if (isSystem(f)) return;
        if (!isBundledFamily(f)) {
          if (i < lastBundled) bad.push(`${name}: ${f} precedes a bundled family`);
          return;
        }
        named.add(f);
        if (!declared.has(f)) bad.push(`${name}: names ${f} but does not declare it in fonts[]`);
      });
    }
  }
  // A face nobody names is dead weight in every render.
  for (const font of BUNDLED_FONTS) {
    const f = font.family.toLowerCase();
    if (!named.has(f) && !DOC_FAMILIES.some((d) => d.toLowerCase() === f)) {
      bad.push(`${font.family} is bundled but no theme names it`);
    }
  }
  record('lint/theme-fonts', bad.length === 0,
    bad.join('; ') || `${BUNDLED_FONTS.length} bundled families, all named by a theme or the document path`);
}

{
  // The redundant channel for a monochrome palette: the four families must be
  // drawn as four different SVG element kinds, not four colours of one shape.
  const { svg } = await renderer.render({
    code: [
      'flowchart TD',
      '  A[流程] --> B{判定}',
      '  B --> C([状态])',
      '  B --> D[(存储)]',
      '',
    ].join('\n'),
    background: themeSpec.background, needPng: false, scale: 1, width: 900,
    theme: themeSpec, mermaidConfig: tech as Record<string, unknown>,
    fontSize: 15, padding: 0, svgThemeable: true, titlePos: 'top', titleText: '',
    remap: PRESETS[DEFAULT_THEME].remap,
  });
  // The shape class is the redundant channel: four families, four forms.
  const forms = [...svg.matchAll(/<g class="pele-node (pele-shape-[a-z-]+)"/g)].map((m) => m[1]);
  record('lint/shape-form-redundant', forms.length >= 4 && new Set(forms).size >= 4,
    `node forms: ${forms.join(',') || 'none'} (${new Set(forms).size} distinct)`);
}

await renderer.close();

// ---------------------------------------------------------------------------
// 2. CLI-level behavior
// ---------------------------------------------------------------------------

function runCli(args: string[], opts?: { stdin?: string }): { code: number; stdout: string; stderr: string } {
  const bun = process.versions.bun !== undefined;
  const argv = bun
    ? ['run', CLI, ...args]
    : ['--experimental-transform-types', '--no-warnings', CLI, ...args];
  const r = spawnSync(process.execPath, argv, {
    cwd: ROOT,
    input: opts?.stdin,
    encoding: 'utf8',
    timeout: 180_000,
  });
  return { code: r.status ?? -1, stdout: r.stdout || '', stderr: r.stderr || '' };
}

function cliArgv(args: string[]): string[] {
  return process.versions.bun !== undefined
    ? ['run', CLI, ...args]
    : ['--experimental-transform-types', '--no-warnings', CLI, ...args];
}

function pdfMeta(buf: Buffer): { pages: number; boxes: number[][]; images: number } {
  const latin = buf.toString('latin1');
  const boxes = [...latin.matchAll(/\/MediaBox\s*\[([^\]]+)\]/g)]
    .map((m) => m[1].trim().split(/\s+/).map(Number));
  return {
    pages: (latin.match(/\/Type\s*\/Page\b/g) || []).length,
    boxes,
    images: (latin.match(/\/Subtype\s*\/Image\b/g) || []).length,
  };
}

{
  const help = runCli(['-h']);
  record('cli/help-preset-index', help.code === 0 && help.stdout.includes('--preset') && help.stdout.includes('column') && help.stdout.includes('--index') && help.stdout.includes('--brand') && help.stdout.includes('--subtitle') && help.stdout.includes('--png-colors') && help.stdout.includes('--png-quality') && help.stdout.includes('--meta') && help.stdout.includes('--no-meta'), `exit=${help.code}`);
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-png-'));
  const flow = path.join('tests', 'diagrams', 'flowchart.md');
  const off = runCli([flow, '--index', '1', '-f', 'png', '--png-colors', 'off', '--quiet', '--json', '-o', path.join(outDir, 'off')]);
  const fast = runCli([flow, '--index', '1', '-f', 'png', '--png-colors', 'auto', '--png-quality', 'fast', '--quiet', '--json', '-o', path.join(outDir, 'fast')]);
  const best = runCli([flow, '--index', '1', '-f', 'png', '--png-colors', 'auto', '--png-quality', 'best', '--quiet', '--json', '-o', path.join(outDir, 'best')]);
  const oj = JSON.parse(off.stdout || '{}') as { files?: string[] };
  const fj = JSON.parse(fast.stdout || '{}') as { files?: string[] };
  const bj = JSON.parse(best.stdout || '{}') as { files?: string[] };
  const offFile = oj.files?.[0];
  const fastFile = fj.files?.[0];
  const bestFile = bj.files?.[0];
  const offPng = offFile ? fs.readFileSync(offFile) : null;
  const fastPng = fastFile ? fs.readFileSync(fastFile) : null;
  const bestPng = bestFile ? fs.readFileSync(bestFile) : null;
  record(
    'cli/png-colors',
    off.code === 0 && fast.code === 0 && best.code === 0 &&
      (offPng?.[25] === 2 || offPng?.[25] === 6) && fastPng?.[25] === 3 && bestPng?.[25] === 3 &&
      !!offPng && !!fastPng && !!bestPng && fastPng.length < offPng.length &&
      bestPng.length <= fastPng.length,
    `exit=${off.code}/${fast.code}/${best.code} ct=${offPng?.[25]}/${fastPng?.[25]}/${bestPng?.[25]} bytes=${offPng?.length}/${fastPng?.length}/${bestPng?.length}`,
  );
  const bad = runCli([flow, '--png-colors', 'nope']);
  record(
    'cli/png-colors-bad',
    bad.code === 2 && /--png-colors must be auto, near, off, or an integer 2\.\.256/.test(bad.stderr),
    `exit=${bad.code} stderr=${bad.stderr.trim().slice(0, 80)}`,
  );
  const badQuality = runCli([flow, '--png-quality', 'quick']);
  record(
    'cli/png-quality-bad',
    badQuality.code === 2 && /--png-quality must be fast, balanced, or best/.test(badQuality.stderr),
    `exit=${badQuality.code} stderr=${badQuality.stderr.trim().slice(0, 80)}`,
  );
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-meta-'));
  const flow = path.join('tests', 'diagrams', 'flowchart.md');
  const tagged = runCli([
    flow, '--index', '1', '-f', 'both', '--title', '架构总览', '--author', '张三',
    '--copyright', '© 2026 Acme', '--meta', 'created=2026-01-02T03:04:05Z',
    '--meta', 'project=demo', '--quiet', '--json', '-o', path.join(outDir, 'tagged'),
  ]);
  const plain = runCli([
    flow, '--index', '1', '-f', 'both', '--no-meta', '--quiet', '--json', '-o', path.join(outDir, 'plain'),
  ]);
  const tj = JSON.parse(tagged.stdout || '{}') as { files?: string[] };
  const pj = JSON.parse(plain.stdout || '{}') as { files?: string[] };
  const tPng = tj.files?.find((f) => f.endsWith('.png'));
  const tSvg = tj.files?.find((f) => f.endsWith('.svg'));
  const pPng = pj.files?.find((f) => f.endsWith('.png'));
  const pSvg = pj.files?.find((f) => f.endsWith('.svg'));
  const meta = tPng ? readPngMetadata(fs.readFileSync(tPng)) : {};
  const svg = tSvg ? fs.readFileSync(tSvg, 'utf8') : '';
  const plainMeta = pPng ? readPngMetadata(fs.readFileSync(pPng)) : {};
  const plainSvg = pSvg ? fs.readFileSync(pSvg, 'utf8') : '';
  record(
    'cli/meta-image',
    tagged.code === 0 && plain.code === 0 &&
      meta.Title === '架构总览' && meta.Author === '张三' && meta.Copyright === '© 2026 Acme' &&
      meta['Creation Time'] === '2026-01-02T03:04:05Z' &&
      /^mmdx \d+\.\d+\.\d+/.test(meta.Software ?? '') && meta.Theme === 'tech' &&
      meta.Source === flow && meta.project === 'demo' &&
      svg.includes('<dc:title>架构总览</dc:title>') && svg.includes('<dc:creator>张三</dc:creator>') &&
      svg.includes('<mmdx:meta mmdx:key="project">demo</mmdx:meta>') &&
      Object.keys(plainMeta).length === 0 && !plainSvg.includes('<metadata'),
    `tagged=${Object.keys(meta).length} plain=${Object.keys(plainMeta).length} svg=${svg.includes('<metadata')}`,
  );
  const bad = runCli([flow, '--meta', 'nokey']);
  record(
    'cli/meta-bad',
    bad.code === 2 && /--meta expects key=value/.test(bad.stderr),
    `exit=${bad.code} stderr=${bad.stderr.trim().slice(0, 80)}`,
  );
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const r = runCli([path.join('tests', 'edge', 'empty.md'), '-o', outDir, '-f', 'png']);
  record('cli/empty-md-exit1', r.code === 1, `exit=${r.code} stderr="${r.stderr.trim().slice(0, 50)}"`);
  const r2 = runCli([path.join('tests', 'edge', 'broken.md'), '-o', path.join(outDir, 'b'), '-f', 'png', '--json']);
  const j = JSON.parse(r2.stdout) as { rendered: number; failed: number };
  record('cli/broken-isolated', r2.code === 1 && j.rendered === 1 && j.failed === 1, `exit=${r2.code} ok=${j.rendered} fail=${j.failed}`);
  const r3 = runCli([path.join('tests', 'diagrams', 'flowchart.md'), '--index', '9']);
  record('cli/index-oob-exit2', r3.code === 2, `exit=${r3.code}`);
  const r4 = runCli(['-', '-f', 'svg', '-o', path.join(outDir, 's')], { stdin: 'graph LR; A-->B\n' });
  record('cli/stdin', r4.code === 0 && fs.existsSync(path.join(outDir, 's', 'diagram.svg')), `exit=${r4.code}`);
  const r5 = runCli([path.join('tests', 'edge', 'table.md'), '-o', path.join(outDir, 't'), '--quiet']);
  record('cli/table-png', r5.code === 0 && fs.existsSync(path.join(outDir, 't', 'table.png')), `exit=${r5.code}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const r = runCli(
    [...diagramFiles.map((f) => path.join('tests', 'diagrams', f)), path.join('tests', 'edge', 'table.md'), path.join('tests', 'edge', 'list.md'), path.join('tests', 'edge', 'card.md'), '-o', outDir, '-f', 'png', '--quiet', '--jobs', '4'],
  );
  const pngs = fs.readdirSync(outDir).filter((f) => f.endsWith('.png')).length;
  record('cli/batch-20-files-4-jobs', r.code === 0 && pngs === diagramFiles.length + 3, `exit=${r.code} pngs=${pngs}/${diagramFiles.length + 3}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const slide = runCli([path.join('tests', 'diagrams', 'flowchart.md'), '--preset', 'slide', '--json', '--quiet', '-o', path.join(outDir, 'slide')]);
  const sj = JSON.parse(slide.stdout) as { format: string; files: string[] };
  const sw = sj.files[0] ? PNG.sync.read(fs.readFileSync(sj.files[0])).width : 0;
  record('cli/preset-slide', slide.code === 0 && sj.format === 'png' && sw === 3200, `exit=${slide.code} format=${sj.format} w=${sw}`);

  const a4 = runCli([path.join('tests', 'edge', 'table.md'), '--preset', 'a4', '--json', '--quiet', '-o', path.join(outDir, 'a4')]);
  const aj = JSON.parse(a4.stdout) as { format: string; files: string[] };
  const aw = aj.files[0] ? PNG.sync.read(fs.readFileSync(aj.files[0])).width : 0;
  record('cli/preset-a4', a4.code === 0 && aj.format === 'png' && aw === 1800, `exit=${a4.code} w=${aw}`);

  const sq = runCli([path.join('tests', 'edge', 'card.md'), '--preset', 'square', '--json', '--quiet', '-o', path.join(outDir, 'sq')]);
  const qj = JSON.parse(sq.stdout) as { format: string; files: string[] };
  const qw = qj.files[0] ? PNG.sync.read(fs.readFileSync(qj.files[0])).width : 0;
  record('cli/preset-square', sq.code === 0 && qj.format === 'png' && qw === 2160, `exit=${sq.code} w=${qw}`);

  const ov = runCli([path.join('tests', 'diagrams', 'flowchart.md'), '--preset', 'slide', '--width', '800', '--json', '--quiet', '-o', path.join(outDir, 'ov')]);
  const oj = JSON.parse(ov.stdout) as { files: string[] };
  const ow = oj.files[0] ? PNG.sync.read(fs.readFileSync(oj.files[0])).width : 0;
  record('cli/preset-width-override', ov.code === 0 && ow === 1600, `exit=${ov.code} w=${ow}`);

  const col = runCli([path.join('tests', 'diagrams', 'flowchart.md'), '--preset', 'column', '--json', '--quiet', '-o', path.join(outDir, 'col')]);
  const cj = JSON.parse(col.stdout) as { format: string; preset?: string; files: string[]; warnings: Array<{ code: string }> };
  const cw = cj.files[0] ? PNG.sync.read(fs.readFileSync(cj.files[0])).width : 0;
  record('cli/preset-column', col.code === 0 && cj.format === 'png' && cj.preset === 'column' && cw === 1600, `exit=${col.code} format=${cj.format} w=${cw}`);
  record('cli/preset-column-lr-warn', cj.warnings.some((w) => w.code === 'column-landscape'), cj.warnings.map((w) => w.code).join(',') || 'none');
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const shot = path.join('tests', 'edge', 'shot.html');
  const r = runCli([shot, '-o', path.join(outDir, 'shot.png'), '--json', '--quiet']);
  const j = JSON.parse(r.stdout) as { rendered: number; failed: number; files: string[] };
  const a = j.files[0] ? analyze(j.files[0]) : null;
  record(
    'cli/html-shot-fullpage',
    r.code === 0 && j.rendered === 1 && !!a && a.w === 960 && a.h >= 260 && a.h <= 440 && a.ink > 0.005,
    `exit=${r.code} w=${a?.w} h=${a?.h} ink=${a ? a.ink.toFixed(3) : '-'}`,
  );
  const r2 = runCli([shot, '-o', path.join(outDir, 'svg'), '-f', 'svg']);
  const pngOnly = fs.existsSync(path.join(outDir, 'svg', 'shot.png'));
  const noSvg = !fs.existsSync(path.join(outDir, 'svg', 'shot.svg'));
  record(
    'cli/html-svg-png-only',
    r2.code === 0 && pngOnly && noSvg && /renders to PNG only/.test(r2.stderr),
    `exit=${r2.code} png=${pngOnly} svgAbsent=${noSvg} note=${/renders to PNG only/.test(r2.stderr)}`,
  );

  // figure lint runs on the authored document and surfaces through --json
  const doc = path.join(outDir, 'lint-fixture.html');
  fs.writeFileSync(doc, '<!doctype html><meta charset="utf-8"><body style="margin:0">' +
    '<figure><svg viewBox="0 0 120 40" aria-label="无题图"><rect x="2" y="2" width="116" height="36" fill="#eee"/>' +
    '<text x="10" y="24" font-size="14">标签</text></svg></figure></body>');
  const r3 = runCli([doc, '-o', path.join(outDir, 'lint.png'), '--json', '--quiet']);
  const j3 = JSON.parse(r3.stdout || '{}') as { warnings?: Array<{ code: string }> };
  const codes = (j3.warnings ?? []).map((w) => w.code);
  record('cli/html-figure-lint', r3.code === 0 && codes.includes('figure-uncaptioned'), codes.join(',') || 'no warnings');
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const r = runCli([
    path.join('tests', 'diagrams', 'flowchart.md'), '-f', 'png', '--quiet', '--json',
    '--title', 'Q1 销售构成', '--unit', '万元', '--source', '财务月报 2026-03',
    '-o', path.join(outDir, 'cap'),
  ]);
  const j = JSON.parse(r.stdout) as { caption?: { title?: string }; files: string[] };
  record('cli/caption-mermaid', r.code === 0 && j.caption?.title === 'Q1 销售构成' && j.files.length === 1, `exit=${r.code} title=${j.caption?.title}`);
  const t = runCli([
    path.join('tests', 'edge', 'caption-table.md'), '-f', 'png', '--quiet', '--json',
    '--title', '表格题', '-o', path.join(outDir, 'ct'),
  ]);
  const tj = JSON.parse(t.stdout) as { files: string[] };
  record('cli/caption-table', t.code === 0 && tj.files.length === 1, `exit=${t.code}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// PDF export + preview workspace
// ---------------------------------------------------------------------------

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-pdf-'));
  const doc = path.join(outDir, 'report.html');
  fs.writeFileSync(doc, '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>报告</title>' +
    '<style>@page{size:A4;margin:14mm}body{margin:0;font-family:sans-serif;color:#1f2328}' +
    'h1{font-size:28px}p{line-height:1.7}</style></head><body>' +
    '<h1>季度回顾</h1><p id="lead">本季度收入同比增长 18%。</p>' +
    '<div style="height:1500px">分页占位</div><p>第二页结束标记</p></body></html>');

  const pdfPath = path.join(outDir, 'out.pdf');
  const r = runCli([doc, '-f', 'pdf', '-o', pdfPath, '--json', '--quiet']);
  const j = JSON.parse(r.stdout || '{}') as { format?: string; files?: string[]; rendered?: number };
  const meta = fs.existsSync(pdfPath) ? pdfMeta(fs.readFileSync(pdfPath)) : null;
  record('cli/html-pdf',
    r.code === 0 && j.format === 'pdf' && j.rendered === 1 && j.files?.[0] === pdfPath &&
    !!meta && meta.pages >= 2 &&
    meta.boxes.length >= 2 && meta.boxes.every((b) => Math.abs(b[2] - 595) < 2 && Math.abs(b[3] - 842) < 2),
    `exit=${r.code} pages=${meta?.pages} box=${meta?.boxes[0]?.join('x')} format=${j.format}`);

  const slideDoc = path.join(outDir, 'slide.html');
  fs.writeFileSync(slideDoc, '<!doctype html><html><head><meta charset="utf-8"><title>Slide</title></head><body>' +
    '<h1>16:9 deck</h1><div style="height:900px"></div><p>slide end</p></body></html>');
  const slidePdf = path.join(outDir, 'slide.pdf');
  const rs = runCli([slideDoc, '--preset', 'slide', '-f', 'pdf', '-o', slidePdf, '--json', '--quiet']);
  const slideMeta = fs.existsSync(slidePdf) ? pdfMeta(fs.readFileSync(slidePdf)) : null;
  record('cli/html-pdf-slide',
    rs.code === 0 && !!slideMeta && slideMeta.boxes.length > 0 &&
    slideMeta.boxes.every((b) => Math.abs(b[2] - 1200) < 2 && Math.abs(b[3] - 675) < 2),
    `exit=${rs.code} box=${slideMeta?.boxes[0]?.join('x')}`);

  const bothDir = path.join(outDir, 'both');
  const rb = runCli([doc, '-f', 'both', '-o', bothDir, '--json', '--quiet']);
  const bj = JSON.parse(rb.stdout || '{}') as { files?: string[] };
  const bothFiles = fs.existsSync(bothDir) ? fs.readdirSync(bothDir).sort() : [];
  record('cli/html-both-png-pdf',
    rb.code === 0 && bothFiles.join(',') === 'report.pdf,report.png' &&
    (bj.files || []).length === 2 && !!bj.files?.every((f) => fs.existsSync(f)),
    `exit=${rb.code} files=${bothFiles.join(',')}`);

  const badFmt = runCli([path.join('tests', 'diagrams', 'flowchart.md'), '-f', 'pdf', '--quiet']);
  record('cli/pdf-md-rejected',
    badFmt.code === 2 && /applies to \.html documents only/.test(badFmt.stderr),
    `exit=${badFmt.code} msg=${badFmt.stderr.trim().slice(0, 60)}`);

  // Relative stylesheet + image must resolve from the source directory in PDF.
  const relDir = path.join(outDir, 'rel');
  fs.mkdirSync(relDir, { recursive: true });
  fs.writeFileSync(path.join(relDir, 'style.css'), 'body{margin:0;padding:24px}img{display:block}');
  fs.writeFileSync(path.join(relDir, 'pixel.png'),
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHgQCAZ3X2sAAAAAASUVORK5CYII=', 'base64'));
  const relDoc = path.join(relDir, 'doc.html');
  fs.writeFileSync(relDoc, '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="style.css"></head>' +
    '<body><h1>Relative</h1><img src="pixel.png" width="48" height="48" alt="p"><div style="height:1400px"></div><p>end</p></body></html>');
  const relPdf = path.join(relDir, 'doc.pdf');
  const rr = runCli([relDoc, '-f', 'pdf', '-o', relPdf, '--quiet']);
  const relMeta = fs.existsSync(relPdf) ? pdfMeta(fs.readFileSync(relPdf)) : null;
  record('cli/html-pdf-relative-assets',
    rr.code === 0 && !!relMeta && relMeta.pages >= 2 && relMeta.images >= 1,
    `exit=${rr.code} pages=${relMeta?.pages} images=${relMeta?.images}`);

  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const badArgs = runCli(['preview', path.join('tests', 'diagrams', 'flowchart.md')]);
  record('preview/rejects-non-html', badArgs.code === 2 && /\.html/.test(badArgs.stderr), `exit=${badArgs.code}`);
  const help = runCli(['preview', '-h']);
  record('preview/help',
    help.code === 0 && help.stdout.includes('mmdx preview') && help.stdout.includes('导出 PDF') && help.stdout.includes('--no-open'),
    `exit=${help.code}`);

  const hostJs = fs.readFileSync(path.join(ROOT, 'src', 'preview-host.js'), 'utf8');
  const bridgeJs = fs.readFileSync(path.join(ROOT, 'src', 'preview-bridge.js'), 'utf8');
  let syntaxOk = true;
  let syntaxErr = '';
  try {
    new Function(hostJs);
    new Function(bridgeJs);
  } catch (e) {
    syntaxOk = false;
    syntaxErr = (e as Error).message;
  }
  record('preview/client-syntax',
    syntaxOk && hostJs.includes('mmdx: 1') && bridgeJs.includes('postMessage') &&
    bridgeJs.includes('mmdx-highlights') && bridgeJs.includes('contenteditable'),
    syntaxOk ? `host=${hostJs.length}B bridge=${bridgeJs.length}B` : syntaxErr);
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-preview-'));
  const src = path.join(outDir, 'report.html');
  fs.writeFileSync(src, '<!doctype html><html><head><meta charset="utf-8"><title>预览文档</title>' +
    '<link rel="stylesheet" href="style.css"></head><body><h1>预览文档</h1>' +
    '<p id="summary">原始文字</p><div style="height:1400px"></div><p>第二页</p></body></html>');
  fs.writeFileSync(path.join(outDir, 'style.css'), 'body{margin:0;padding:20px;font-family:sans-serif}');
  fs.writeFileSync(path.join(outDir, 'pixel.png'),
    Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAYAAADED76LAAAAFElEQVR4nGP8z8Dwn4GBgYGJAQoAHgQCAZ3X2sAAAAAASUVORK5CYII=', 'base64'));

  const child = spawn(process.execPath, cliArgv(['preview', src, '--no-open', '--port', '0', '--quiet']), {
    cwd: ROOT,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  const previewUrl = await new Promise<string | null>((resolve) => {
    const timer = setTimeout(() => resolve(null), 20_000);
    child.stdout.on('data', (d) => {
      stdout += String(d);
      const m = /mmdx preview: (http:\/\/127\.0\.0\.1:\d+\/\?t=[a-f0-9]+)/.exec(stdout);
      if (m) { clearTimeout(timer); resolve(m[1]); }
    });
    child.stderr.on('data', (d) => { stderr += String(d); });
    child.on('exit', () => { clearTimeout(timer); resolve(null); });
  });
  const exited = new Promise<void>((resolve) => child.on('exit', () => resolve()));
  try {
    record('preview/spawn-url', !!previewUrl, previewUrl ? 'url ok' : `stderr=${stderr.trim().slice(0, 120)}`);
    if (previewUrl) {
      const u = new URL(previewUrl);
      const token = u.searchParams.get('t') || '';
      const origin = u.origin;

      const shell = await fetch(previewUrl);
      const shellText = await shell.text();
      record('preview/host-shell',
        shell.status === 200 && shellText.includes('mmdx preview') && shellText.includes('/doc/' + token + '/report.html') &&
        shellText.includes('__MMDX__') && shellText.includes('sandbox="allow-scripts'),
        `status=${shell.status} bytes=${shellText.length}`);

      const forbidden = await fetch(origin + '/');
      const docWrong = await fetch(origin + '/doc/deadbeef/report.html');
      const apiWrong = await fetch(origin + '/api/state?t=deadbeef');
      const doc = await fetch(origin + '/doc/' + token + '/report.html');
      const docText = await doc.text();
      record('preview/doc-injection-and-auth',
        forbidden.status === 403 && docWrong.status === 404 && apiWrong.status === 403 &&
        doc.status === 200 && docText.includes('data-mmdx-bridge') && docText.includes('data-mmdx-injected') &&
        docText.includes('/bridge.js?t=' + token) && docText.includes('<base href="/doc/' + token + '/"'),
        `forbid=${forbidden.status} docWrong=${docWrong.status} apiWrong=${apiWrong.status} doc=${doc.status}`);

      const initial = await (await fetch(origin + '/api/state?t=' + token)).json() as { annotations?: unknown[]; edits?: unknown[] };
      record('preview/state-initial', Array.isArray(initial.annotations) && initial.annotations.length === 0 && Array.isArray(initial.edits), 'ok');

      const feedbackBody = {
        annotations: [
          { id: 'a1', number: 1, kind: 'text', selector: '#summary', quote: { exact: '原始文字', prefix: '', suffix: '' }, comment: '补充同比口径', status: 'open', createdAt: new Date().toISOString() },
          { id: 'a2', number: 2, kind: 'element', selector: 'h1', tag: 'h1', snippet: '预览文档', comment: '已解决的意见', status: 'resolved', createdAt: new Date().toISOString() },
        ],
        edits: [
          { id: 'e1', selector: '#summary', beforeText: '原始文字', afterText: '修改后的文字', createdAt: new Date().toISOString() },
        ],
      };
      const fbRes = await fetch(origin + '/api/feedback?t=' + token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(feedbackBody) });
      const md = await fbRes.text();
      const reviewPath = path.join(outDir, '.mmdx', 'report.html.review.json');
      const reviewDisk = fs.existsSync(reviewPath) ? JSON.parse(fs.readFileSync(reviewPath, 'utf8')) as { annotations: unknown[]; edits: unknown[] } : null;
      record('preview/feedback-markdown',
        fbRes.status === 200 && md.includes('# HTML 预览反馈') && md.includes('补充同比口径') &&
        md.includes('> 原始文字') && !md.includes('已解决的意见') && md.includes('修改后的文字') &&
        !!reviewDisk && reviewDisk.annotations.length === 2 && reviewDisk.edits.length === 1,
        `status=${fbRes.status} bytes=${md.length} disk=${!!reviewDisk}`);

      const saveBody = {
        html: '<!doctype html><html><head><base data-mmdx-injected="1" href="/doc/x/"><link rel="stylesheet" href="style.css"></head>' +
          '<body><h1>保存文档</h1><p>新文字</p><script src="/bridge.js?t=x" data-mmdx-bridge="1"></script></body></html>',
        annotations: feedbackBody.annotations.slice(0, 1),
        edits: feedbackBody.edits,
      };
      const saveRes = await fetch(origin + '/api/save-html?t=' + token, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(saveBody) });
      const savedJson = await saveRes.json() as { ok?: boolean; file?: string };
      const savedDisk = fs.readFileSync(src, 'utf8');
      record('preview/save-html',
        saveRes.status === 200 && savedJson.ok === true && savedJson.file === src &&
        savedDisk.includes('新文字') && !savedDisk.includes('data-mmdx-bridge') &&
        !savedDisk.includes('data-mmdx-injected') && !savedDisk.includes('bridge.js'),
        `status=${saveRes.status} bridge=${savedDisk.includes('data-mmdx-bridge')}`);

      const exportHtml = '<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="style.css"></head>' +
        '<body><h1>导出文档</h1><p>编辑后的文字</p><img src="pixel.png" width="48" height="48" alt="p">' +
        '<div style="height:1400px"></div><p>第二页</p></body></html>';
      const expRes = await fetch(origin + '/api/export-pdf?t=' + token, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: exportHtml, annotations: [], edits: [] }),
        signal: AbortSignal.timeout(60_000),
      });
      const expJson = await expRes.json() as { ok?: boolean; file?: string; url?: string; error?: string };
      const expFile = expJson.file || '';
      const expMeta = expFile && fs.existsSync(expFile) ? pdfMeta(fs.readFileSync(expFile)) : null;
      const pdfLink = expJson.url ? await fetch(origin + expJson.url) : null;
      record('preview/export-pdf',
        expRes.status === 200 && expJson.ok === true && !!expMeta && expMeta.pages >= 2 && expMeta.images >= 1 &&
        pdfLink?.status === 200 && (pdfLink.headers.get('content-type') || '').includes('pdf'),
        `status=${expRes.status} pages=${expMeta?.pages} images=${expMeta?.images} err=${expJson.error || ''}`);
    }
  } catch (e) {
    record('preview/integration-error', false, (e as Error).message);
  } finally {
    try { child.kill('SIGTERM'); } catch { /* ignore */ }
    await Promise.race([exited, new Promise<void>((r) => setTimeout(r, 4000))]);
    try { if (child.exitCode === null) child.kill('SIGKILL'); } catch { /* ignore */ }
    try { fs.rmSync(outDir, { recursive: true, force: true }); } catch { /* best effort */ }
  }
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-card-'));
  const card = path.join('tests', 'edge', 'card-info.md');
  const r = runCli([
    'card', '--in', card, '-t', 'excalidraw', '--tone', 'neutral', '--png-quality', 'best',
    '--width', '600', '--author', '王五', '--copyright', '© 2026 Acme',
    '--meta', 'created=2026-01-02T03:04:05Z', '-o', path.join(outDir, 'card.png'), '--json',
  ]);
  const j = JSON.parse(r.stdout || '{}') as {
    command?: string; cards?: number; files?: string[]; tone?: string;
    pages?: Array<{ width: number; height: number }>;
  };
  const w = j.files?.[0] ? PNG.sync.read(fs.readFileSync(j.files[0])).width : 0;
  const h = j.files?.[0] ? PNG.sync.read(fs.readFileSync(j.files[0])).height : 0;
  const cardType = j.files?.[0] ? fs.readFileSync(j.files[0])[25] : -1;
  record('cli/card-render',
    r.code === 0 && j.command === 'card' && j.tone === 'neutral' &&
    j.cards === 1 && w === 1200 && h > 400 && h <= 2400 && cardType === 3,
    `exit=${r.code} cards=${j.cards} w=${w} h=${h} ct=${cardType}`);
  const cardMeta = j.files?.[0] ? readPngMetadata(fs.readFileSync(j.files[0])) : {};
  record('cli/card-meta',
    cardMeta.Title === '发布复盘' && cardMeta.Author === '王五' &&
    cardMeta.Copyright === '© 2026 Acme' && cardMeta.Theme === 'excalidraw' &&
    cardMeta.Tone === 'neutral' && cardMeta['Creation Time'] === '2026-01-02T03:04:05Z',
    `title=${cardMeta.Title} author=${cardMeta.Author} theme=${cardMeta.Theme}`);

  const paper = runCli([
    'card', '--in', card, '--tone', 'paper', '-o', path.join(outDir, 'paper.png'), '--json',
  ]);
  const product = runCli([
    'card', '--in', card, '--tone', 'product', '-o', path.join(outDir, 'product.png'), '--json',
  ]);
  const pj = JSON.parse(paper.stdout || '{}') as { files?: string[] };
  const qj = JSON.parse(product.stdout || '{}') as { files?: string[] };
  const pd = pj.files?.[0] && qj.files?.[0]
    ? diffPng(fs.readFileSync(pj.files[0]), fs.readFileSync(qj.files[0]))
    : null;
  record('cli/card-tone-diff',
    paper.code === 0 && product.code === 0 && !!pd && (pd.sizeMismatch || pd.ratio > 0.005),
    `exit=${paper.code}/${product.code} ratio=${pd?.ratio.toFixed(4)} sizeMismatch=${pd?.sizeMismatch}`);

  const narrow = runCli([
    'card', '--in', card, '--width', '480', '-o', path.join(outDir, 'narrow.png'), '--json',
  ]);
  const nj = JSON.parse(narrow.stdout || '{}') as { files?: string[] };
  const nw = nj.files?.[0] ? PNG.sync.read(fs.readFileSync(nj.files[0])).width : 0;
  record('cli/card-width', narrow.code === 0 && nw === 960, `exit=${narrow.code} w=${nw}`);

  const long = path.join(outDir, 'long.md');
  fs.writeFileSync(long, `---\ntitle: 长文拆分\n---\n` + Array.from({ length: 14 }, (_, i) =>
    `## 小节 ${i + 1}\n\n这是一段用于撑高信息卡的内容，包含足够的文字来触发分页逻辑。`.repeat(2),
  ).join('\n\n'));
  const split = runCli([
    'card', '--in', long, '--max-height', '600', '-o', path.join(outDir, 'split.png'), '--json',
  ]);
  const sj = JSON.parse(split.stdout || '{}') as { cards?: number; files?: string[] };
  record('cli/card-split',
    split.code === 0 && (sj.cards ?? 0) >= 2 && (sj.files?.length ?? 0) === sj.cards,
    `exit=${split.code} cards=${sj.cards}`);

  const badTone = runCli(['card', '--in', card, '--tone', 'nope']);
  record('cli/card-tone-bad', badTone.code === 2 && /paper\|neutral\|product/.test(badTone.stderr),
    `exit=${badTone.code}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const r = runCli([path.join('tests', 'edge', 'pie-over.md'), '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'w')]);
  const j = JSON.parse(r.stdout) as { warnings: Array<{ code: string }>; failed: number };
  record('cli/chart-warn', r.code === 0 && j.failed === 0 && j.warnings.some((w) => w.code === 'pie-sectors'), `exit=${r.code} warn=${j.warnings.map((w) => w.code).join(',')}`);
  const s = runCli([path.join('tests', 'edge', 'pie-over.md'), '-f', 'png', '--json', '--quiet', '--strict-chart', '-o', path.join(outDir, 's')]);
  const sj = JSON.parse(s.stdout) as { failed: number };
  record('cli/strict-chart', s.code === 1 && sj.failed === 1, `exit=${s.code} failed=${sj.failed}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const r = runCli([path.join('tests', 'edge', 'chart-over.md'), '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'c')]);
  const j = JSON.parse(r.stdout) as { rendered: number; failed: number };
  record('cli/chart-over-isolated', r.code === 1 && j.rendered === 1 && j.failed === 1, `exit=${r.code} ok=${j.rendered} fail=${j.failed}`);
  const k = runCli([path.join('tests', 'edge', 'office-over.md'), '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'k')]);
  const kj = JSON.parse(k.stdout) as { rendered: number; failed: number };
  record('cli/kpi-over-isolated', k.code === 1 && kj.rendered === 1 && kj.failed === 1, `exit=${k.code} ok=${kj.rendered} fail=${kj.failed}`);
  const b = runCli([path.join('tests', 'edge', 'task-bad.md'), '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'tb')]);
  const bj = JSON.parse(b.stdout) as { errors: Array<{ error: string }> };
  record('cli/task-bad-status', b.code === 1 && /未开始/.test(bj.errors[0]?.error || ''), (bj.errors[0]?.error || '').slice(0, 80));
  const bar = runCli([path.join('tests', 'edge', 'chart-bar.md'), '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'bar')]);
  record('cli/chart-bar', bar.code === 0, `exit=${bar.code}`);
  const g = runCli([path.join('tests', 'edge', 'gauge-over.md'), '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'go')]);
  const gj = JSON.parse(g.stdout) as { rendered: number; failed: number };
  record('cli/gauge-over-isolated', g.code === 1 && gj.rendered === 1 && gj.failed === 1, `exit=${g.code} ok=${gj.rendered} fail=${gj.failed}`);
  const hm = runCli([path.join('tests', 'edge', 'heatmap-over.md'), '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'ho')]);
  const hmj = JSON.parse(hm.stdout) as { rendered: number; failed: number };
  record('cli/heatmap-over-isolated', hm.code === 1 && hmj.rendered === 1 && hmj.failed === 1, `exit=${hm.code} ok=${hmj.rendered} fail=${hmj.failed}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const bad = runCli([path.join('tests', 'edge', 'card.md'), '--brand', 'not-a-color', '-f', 'png', '-o', outDir]);
  record('cli/brand-bad-exit2', bad.code === 2, `exit=${bad.code}`);
  const r = runCli([path.join('tests', 'edge', 'card.md'), '--brand', '#E4572E', '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'br')]);
  const j = JSON.parse(r.stdout) as { brand?: string; files: string[] };
  let found = false;
  if (j.files[0] && fs.existsSync(j.files[0])) {
    const png = PNG.sync.read(fs.readFileSync(j.files[0]));
    for (let i = 0; i < png.data.length; i += 4) {
      if (Math.abs(png.data[i] - 0xE4) < 12 && Math.abs(png.data[i + 1] - 0x57) < 12 && Math.abs(png.data[i + 2] - 0x2E) < 12) {
        found = true;
        break;
      }
    }
  }
  record('cli/brand-card-accent', r.code === 0 && j.brand === '#E4572E' && found, `exit=${r.code} brand=${j.brand} pixel=${found}`);
  const pale = runCli([path.join('tests', 'edge', 'card.md'), '--brand', '#EEEEEE', '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'pale')]);
  const pj = JSON.parse(pale.stdout) as { warnings: Array<{ code: string }> };
  record('cli/brand-contrast-warn', pale.code === 0 && pj.warnings.some((w) => w.code === 'brand-contrast'), `exit=${pale.code}`);
  fs.rmSync(outDir, { recursive: true, force: true });
}

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-t-'));
  const r = runCli([
    path.join('tests', 'diagrams', 'flowchart.md'),
    path.join('tests', 'edge', 'table.md'),
    '-f', 'png', '--json', '--quiet', '--profile', '--jobs', '1',
    '-o', path.join(outDir, 'pf'),
  ]);
  const j = JSON.parse(r.stdout || '{}') as { profile?: Record<string, { count: number }> };
  const initN = j.profile?.['init-pele']?.count ?? 0;
  record(
    'cli/profile-hotspots',
    r.code === 0 && (j.profile?.['pele-render']?.count ?? 0) >= 1 && initN > 0 && initN <= 3,
    `exit=${r.code} init-pele=${initN} stages=${Object.keys(j.profile || {}).join(',')}`,
  );
  fs.rmSync(outDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// v2 engine / theme contract
// ---------------------------------------------------------------------------

{
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mmdx-v2-'));
  const flow = path.join('tests', 'diagrams', 'flowchart.md');

  const flatRun = runCli([flow, '-f', 'svg', '--json', '--quiet', '-o', path.join(outDir, 'flat')]);
  const flat = fs.readFileSync(path.join(outDir, 'flat', 'flowchart.svg'), 'utf8');
  record('cli/svg-flat', flatRun.code === 0 && !/fill="var\(/.test(flat) && /fill:#d7e4f4/i.test(flat),
    `exit=${flatRun.code} attrVar=${/fill="var\(/.test(flat)} processFill=${/fill:#d7e4f4/i.test(flat)}`);

  const themeRun = runCli([flow, '-f', 'svg', '--svg-themeable', '--json', '--quiet', '-o', path.join(outDir, 'th')]);
  const th = fs.readFileSync(path.join(outDir, 'th', 'flowchart.svg'), 'utf8');
  record('cli/svg-themeable', themeRun.code === 0 && th.includes('<style') && th.includes('--pele-bg'),
    `exit=${themeRun.code} style=${th.includes('<style')} vars=${th.includes('--pele-bg')}`);

  const v2 = path.join(outDir, 'v2.js');
  fs.writeFileSync(v2, `(theme) => { theme.vars.accent = '#B91C1C'; theme.shapes.process.fill = '#FEE2E2'; return theme; }`);
  const v2Run = runCli([flow, '--theme-js', v2, '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'v2')]);
  record('cli/theme-js-v2', v2Run.code === 0, `exit=${v2Run.code}`);

  const v1 = path.join(outDir, 'v1.js');
  fs.writeFileSync(v1, `(config) => { config.themeVariables.primaryColor = '#FF0000'; return config; }`);
  const v1Run = runCli([flow, '--theme-js', v1, '-f', 'png', '--quiet', '-o', path.join(outDir, 'v1')]);
  record('cli/theme-js-v1-error', v1Run.code === 2 && /ThemeSpec/.test(v1Run.stderr), `exit=${v1Run.code}`);

  const cfg = path.join(outDir, 'cfg.json');
  fs.writeFileSync(cfg, JSON.stringify({ fontSize: 18, themeVariables: { primaryColor: '#FF0000' } }));
  const cfgRun = runCli([flow, '--config', cfg, '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'cfg')]);
  const cj = JSON.parse(cfgRun.stdout || '{}') as { warnings?: Array<{ code: string }> };
  record('cli/config-warning', cfgRun.code === 0 && !!cj.warnings?.some((w) => w.code === 'config-ignored'),
    `exit=${cfgRun.code} warnings=${(cj.warnings || []).map((w) => w.code).join(',')}`);

  const solidRun = runCli([flow, '-t', 'excalidraw', '-f', 'svg', '--json', '--quiet', '-o', path.join(outDir, 'ex-solid')]);
  const hachureRun = runCli([flow, '-t', 'excalidraw', '--style-fill', 'hachure', '-f', 'svg', '--json', '--quiet', '-o', path.join(outDir, 'ex-hachure')]);
  const solidPath = path.join(outDir, 'ex-solid', 'flowchart.svg');
  const hachurePath = path.join(outDir, 'ex-hachure', 'flowchart.svg');
  const solidSize = fs.existsSync(solidPath) ? fs.statSync(solidPath).size : 0;
  const hachureSize = fs.existsSync(hachurePath) ? fs.statSync(hachurePath).size : 0;
  record('cli/style-fill-hachure', solidRun.code === 0 && hachureRun.code === 0 && hachureSize > solidSize,
    `solid=${solidSize} hachure=${hachureSize}`);

  const badFill = runCli([flow, '-t', 'excalidraw', '--style-fill', 'nope', '--quiet']);
  record('cli/style-fill-bad', badFill.code === 2 && /solid\|hachure/.test(badFill.stderr), `exit=${badFill.code}`);

  const iosRun = runCli([flow, '-t', 'ios', '-f', 'svg', '--json', '--quiet', '-o', path.join(outDir, 'ios')]);
  const iosSvg = fs.readFileSync(path.join(outDir, 'ios', 'flowchart.svg'), 'utf8');
  const ij = JSON.parse(iosRun.stdout || '{}') as { background?: string };
  // Flat by design: no wallpaper tint, no filter depth, flat white surfaces.
  record('cli/theme-ios',
    iosRun.code === 0 && ij.background === '#F2F2F7' &&
    !/mmdx-backdrop/.test(iosSvg) && !/feGaussianBlur/.test(iosSvg) && !/filter:drop-shadow/.test(iosSvg) &&
    /fill:#fff(?![0-9a-f])/i.test(iosSvg) && /#007AFF/i.test(iosSvg),
    `exit=${iosRun.code} bg=${ij.background} backdrop=${/mmdx-backdrop/.test(iosSvg)} ` +
    `blur=${/feGaussianBlur/.test(iosSvg)} shadow=${/filter:drop-shadow/.test(iosSvg)} ` +
    `white=${/fill:#fff/i.test(iosSvg)} blue=${/#007AFF/i.test(iosSvg)} len=${iosSvg.length}`);

  const acnhRun = runCli([flow, '-t', 'acnh', '-f', 'svg', '--json', '--quiet', '-o', path.join(outDir, 'acnh')]);
  const acnhSvg = fs.readFileSync(path.join(outDir, 'acnh', 'flowchart.svg'), 'utf8');
  const aj = JSON.parse(acnhRun.stdout || '{}') as { background?: string };
  const dots = acnhSvg.indexOf(`${'<pattern'}`);
  record('cli/theme-acnh',
    acnhRun.code === 0 && aj.background === '#FFF8E7' &&
    dots > 0 && dots < acnhSvg.indexOf('pele-edges') &&
    /#F0DFC2/i.test(acnhSvg) && /filter:drop-shadow\([^)]*0 5px 0/.test(acnhSvg) &&
    /font-weight:700/.test(acnhSvg),
    `exit=${acnhRun.code} bg=${aj.background} pattern=${dots}`);

  const epaperRun = runCli([flow, '-t', 'epaper', '-f', 'svg', '--json', '--quiet', '-o', path.join(outDir, 'epaper')]);
  const epaperSvg = fs.readFileSync(path.join(outDir, 'epaper', 'flowchart.svg'), 'utf8');
  const ej = JSON.parse(epaperRun.stdout || '{}') as { background?: string };
  // Monochrome is the point of the style: no hex in the sheet may carry a
  // saturated hue (the paper itself is a warm off-white).
  // Pele's own `var(--pele-x, #fallback)` defaults are not theme paint.
  const epaperPaint = epaperSvg.replace(/var\(--pele-[^,)]*,[^)]*\)/g, '');
  const hued = [...epaperPaint.matchAll(/#([0-9a-f]{6})\b/gi)]
    .map((m) => m[1])
    .filter((hex) => {
      const r = parseInt(hex.slice(0, 2), 16);
      const g = parseInt(hex.slice(2, 4), 16);
      const b = parseInt(hex.slice(4, 6), 16);
      return Math.max(r, g, b) - Math.min(r, g, b) > 24;
    });
  record('cli/theme-epaper',
    epaperRun.code === 0 && ej.background === '#F5F1EB' &&
    /feTurbulence/.test(epaperSvg) && /stroke:#1a1a1a/i.test(epaperSvg) &&
    /fill:#fff\b/i.test(epaperSvg) && hued.length === 0,
    `exit=${epaperRun.code} bg=${ej.background} grain=${/feTurbulence/.test(epaperSvg)} hued=${hued.slice(0, 3).join(',') || 'none'}`);

  // iOS marks content with inset white cards, hairlines and a drill-in
  // chevron, so the shared accent stripe has to be switched off for this theme.
  const iosBlockHtml = blockPage('<div class="card"><div class="card-title">x</div></div>',
    { blockCss: getTheme('ios').blockCss });
  const noBar = /\.card::before\s*\{\s*display:\s*none/.test(iosBlockHtml);
  const chevron = /\.card::after\s*\{[^}]*content:\s*"›"/.test(iosBlockHtml);
  record('cli/theme-ios-block',
    noBar && chevron && /rgba\(60,60,67,0\.29\)/.test(iosBlockHtml),
    `noBar=${noBar} chevron=${chevron} sep=${/rgba\(60,60,67,0\.29\)/.test(iosBlockHtml)}`);

  const badTone = runCli([flow, '--tone', 'nope', '--quiet']);
  record('cli/tone-bad', badTone.code === 2 && /paper\|neutral\|product/.test(badTone.stderr), `exit=${badTone.code}`);

  const paperRun = runCli([flow, '--tone', 'paper', '-f', 'svg', '--svg-themeable', '--json', '--quiet', '-o', path.join(outDir, 'paper')]);
  const paperSvg = fs.readFileSync(path.join(outDir, 'paper', 'flowchart.svg'), 'utf8');
  const pj = JSON.parse(paperRun.stdout || '{}') as { tone?: string; background?: string };
  record('cli/tone-paper-svg',
    paperRun.code === 0 && pj.tone === 'paper' && pj.background === '#FAFAF8' &&
    paperSvg.includes('--pele-bg:#FAFAF8') && /fill:#E7ECF3/i.test(paperSvg) &&
    /<pattern/.test(paperSvg) && /rgba\(31,32,36/.test(paperSvg),
    `exit=${paperRun.code} tone=${pj.tone} bg=${pj.background} ruling=${/<pattern/.test(paperSvg)}`);

  const wrongFill = runCli([flow, '-t', 'tech', '--style-fill', 'hachure', '-f', 'png', '--json', '--quiet', '-o', path.join(outDir, 'wrong-fill')]);
  const wj = JSON.parse(wrongFill.stdout || '{}') as { warnings?: Array<{ code: string; message: string }> };
  record('cli/style-fill-warning', wrongFill.code === 0 && !!wj.warnings?.some((w) => /only applies to the excalidraw/.test(w.message)),
    `exit=${wrongFill.code} warnings=${(wj.warnings || []).length}`);

  fs.rmSync(outDir, { recursive: true, force: true });
}

// ---------------------------------------------------------------------------
// report
// ---------------------------------------------------------------------------

const failed = results.filter((r) => !r.ok);
for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.name.padEnd(36)} ${r.detail}`);
}
console.log(`\n${results.length - failed.length}/${results.length} passed. artifacts for visual review: tests/artifacts/`);
process.exit(failed.length ? 1 : 0);
