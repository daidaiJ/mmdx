// `mmdx preview <file.html>` — local review workspace for authored HTML
// documents: live preview in an opaque-origin sandbox iframe, inline text
// editing, pull-quote / element annotations, feedback export for the next AI
// turn, source write-back and PDF export through the same Chromium pipeline.

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { Renderer, detectBrowser } from './render.ts';
import { loadAssets } from './embed.ts';
import { SIZE_PRESETS, type SizePreset } from './themes.ts';
import HOST_CSS from './preview-host.css' with { type: 'text' };
import HOST_JS from './preview-host.js' with { type: 'text' };
import BRIDGE_JS from './preview-bridge.js' with { type: 'text' };

interface QuoteSelector {
  exact: string;
  prefix?: string;
  suffix?: string;
  start?: number;
}

interface ReviewAnnotation {
  id: string;
  number: number;
  kind: 'text' | 'element';
  selector: string;
  quote?: QuoteSelector;
  text?: string;
  tag?: string;
  snippet?: string;
  rect?: { x: number; y: number; width: number; height: number };
  comment: string;
  status: 'open' | 'resolved';
  createdAt: string;
}

interface ReviewEdit {
  id: string;
  selector: string;
  beforeHtml?: string;
  afterHtml?: string;
  beforeText?: string;
  afterText?: string;
  before?: string;
  after?: string;
  createdAt: string;
}

interface ReviewState {
  version: 1;
  source: string;
  updatedAt: string;
  annotations: ReviewAnnotation[];
  edits: ReviewEdit[];
}

const previewHelp = (version: string): string => `mmdx ${version} — local HTML review workspace (preview, edit, annotate, export PDF)

Usage:
  mmdx preview <file.html> [options]

What it does:
  - serves the document at 127.0.0.1 with a sandboxed preview iframe
  - inline text editing: double-click a paragraph, or toggle 编辑文字 and click
  - annotations: select text -> "＋ 批注", or toggle 元素批注 and click an element
  - 复制反馈: structured Markdown prompt (annotations + manual edits) for the next
    AI turn; state is also saved to .mmdx/<file>.review.json next to the input
  - 保存 HTML: writes the edited DOM back to the source file (backup review JSON kept)
  - 导出 PDF: Chromium print output next to the input, using the chosen preset

Options:
  --port <n>              bind port (default: random free port on 127.0.0.1)
  --no-open               do not launch the default browser
  --preset <name>         PDF paper preset: a4 (default; column also A4) | slide | square
  --browser <path>        browser executable override for PDF export (Edge/Chrome)
  -q, --quiet             suppress stderr notes
  -h, --help              show this help
  -v, --version           show version
`;

function hostShell(cfg: Record<string, unknown>): string {
  const safe = JSON.stringify(cfg).replace(/</g, '\\u003c');
  const title = String(cfg.title || cfg.file || 'HTML preview').replace(/[<>&]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' }[c] || c));
  return `<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title} — mmdx preview</title>
<style>${HOST_CSS}</style>
</head>
<body>
<header class="topbar">
  <div class="brand">
    <strong>mmdx preview</strong>
    <span class="file" id="doc-file"></span>
    <span class="paper-tag" id="paper-tag"></span>
  </div>
  <div class="actions">
    <button class="btn toggle" id="btn-edit" aria-pressed="false" type="button">编辑文字</button>
    <button class="btn toggle" id="btn-pick" aria-pressed="false" type="button">元素批注</button>
    <button class="btn" id="btn-feedback" type="button">复制反馈</button>
    <button class="btn" id="btn-save" type="button" title="Ctrl+S">保存 HTML</button>
    <button class="btn primary" id="btn-pdf" type="button">导出 PDF</button>
    <a class="btn link" id="pdf-link" target="_blank" rel="noopener" hidden></a>
  </div>
</header>
<main class="workspace">
  <section class="stage">
    <iframe class="doc-frame" id="doc" sandbox="allow-scripts allow-forms allow-popups" src="${String(cfg.docUrl || '')}"></iframe>
  </section>
  <aside class="side">
    <div class="hint" id="hint"></div>
    <div class="composer" id="composer" hidden>
      <p class="quote" id="composer-quote"></p>
      <textarea id="composer-text" placeholder="写评论：哪里要改、改成什么…（Ctrl+Enter 提交）"></textarea>
      <div class="composer-actions">
        <button class="btn ghost" id="composer-cancel" type="button">取消</button>
        <button class="btn primary" id="composer-add" type="button">添加批注</button>
      </div>
    </div>
    <div class="side-body">
      <section class="section">
        <h3 class="section-head"><span>批注 <span class="count" id="ann-count"></span></span></h3>
        <div id="ann-list"></div>
      </section>
      <section class="section">
        <h3 class="section-head"><span>文字修改 <span class="count" id="edit-count"></span></span></h3>
        <div id="edit-list"></div>
      </section>
    </div>
  </aside>
</main>
<div class="toast" id="toast" role="status"></div>
<script>window.__MMDX__ = ${safe};</script>
<script>${HOST_JS}</script>
</body>
</html>`;
}

function escapeTextAttribute(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
}

function injectBaseTag(html: string, baseHref: string, attr: string): string {
  if (/<base\b/i.test(html)) return html;
  const tag = `<base href="${escapeTextAttribute(baseHref)}" ${attr}="1">`;
  if (/<head\b[^>]*>/i.test(html)) return html.replace(/<head\b[^>]*>/i, (m) => `${m}${tag}`);
  if (/<html\b[^>]*>/i.test(html)) return html.replace(/<html\b[^>]*>/i, (m) => `${m}<head>${tag}</head>`);
  return `<!doctype html><html><head>${tag}</head><body>${html}</body></html>`;
}

function injectPreviewBridge(html: string, token: string): string {
  const baseHref = `/doc/${encodeURIComponent(token)}/`;
  let out = injectBaseTag(html, baseHref, 'data-mmdx-injected');
  const script = `<script src="/bridge.js?t=${encodeURIComponent(token)}" data-mmdx-bridge="1"></script>`;
  if (/<\/body\s*>/i.test(out)) out = out.replace(/<\/body\s*>/i, (m) => `${script}${m}`);
  else out += script;
  return out;
}

function stripBridgeArtefacts(html: string): string {
  return html
    .replace(/<script\b[^>]*data-mmdx-bridge[^>]*>\s*<\/script>/gi, '')
    .replace(/<base\b[^>]*data-mmdx-injected[^>]*>/gi, '');
}

function extractTitle(html: string, fallback: string): string {
  const m = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html);
  const t = m ? m[1].replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim() : '';
  return t || fallback;
}

function inlineSafe(value: string): string {
  return String(value ?? '').replace(/`/g, 'ˋ');
}

function blockquote(value: string): string {
  const lines = String(value ?? '').split(/\r?\n/);
  return lines.map((l) => `> ${l}`).join('\n');
}

function collapseText(value: string): string {
  return String(value ?? '').replace(/\s+/g, ' ').trim();
}

export function buildFeedbackMarkdown(state: Pick<ReviewState, 'annotations' | 'edits'>, source: string): string {
  const open = state.annotations.filter((a) => a.status !== 'resolved');
  const resolved = state.annotations.length - open.length;
  const lines: string[] = [];
  lines.push('# HTML 预览反馈');
  lines.push('');
  lines.push(`- 来源：\`${inlineSafe(source)}\``);
  lines.push(`- 待处理批注：${open.length} 条` + (resolved ? `（另有 ${resolved} 条已解决，未列入）` : ''));
  lines.push(`- 手动文字修改：${state.edits.length} 处`);
  lines.push('');
  lines.push('## 批注');
  if (!open.length) {
    lines.push('');
    lines.push('（暂无待处理批注）');
  } else {
    for (const a of open.slice().sort((x, y) => (x.number || 0) - (y.number || 0))) {
      lines.push('');
      lines.push(`### ${a.number}. ${a.kind === 'element' ? '元素批注' : '文字批注'}`);
      lines.push('');
      if (a.kind === 'element') {
        const elem = `<${a.tag || 'element'}>` + (a.snippet ? ` ${a.snippet}` : '');
        lines.push('元素：');
        lines.push('');
        lines.push(blockquote(elem));
      } else {
        lines.push('原文：');
        lines.push('');
        lines.push(blockquote(a.quote?.exact || a.text || ''));
      }
      lines.push('');
      lines.push(`- 定位：\`${inlineSafe(a.selector)}\``);
      if (a.kind === 'text' && a.quote?.prefix) {
        lines.push(`- 上下文：\`${inlineSafe(a.quote.prefix)}\` … \`${inlineSafe(a.quote.suffix || '')}\``);
      }
      lines.push(`- 评论：${String(a.comment || '').trim()}`);
    }
  }
  lines.push('');
  lines.push('## 手动文字修改');
  if (!state.edits.length) {
    lines.push('');
    lines.push('（暂无手动修改）');
  } else {
    lines.push('');
    for (const e of state.edits) {
      const before = collapseText(e.beforeText ?? e.before ?? '');
      const after = collapseText(e.afterText ?? e.after ?? '');
      lines.push(`- 定位：\`${inlineSafe(e.selector)}\``);
      lines.push(`  - 原文：${before || '（空）'}`);
      lines.push(`  - 改为：${after || '（空）'}`);
    }
  }
  lines.push('');
  lines.push('> 说明：以上批注与手动修改来自 mmdx preview 的 HTML 预览。请只修改对应段落/元素，保留其余版式与内容；手动修改尚未写入源码时，请按此同步或告知用户确认。');
  lines.push('');
  return lines.join('\n');
}

function parsePreviewArgs(argv: string[]): {
  input: string | null;
  port: number;
  noOpen: boolean;
  browser: string | null;
  preset: SizePreset;
  quiet: boolean;
  help: boolean;
  version: boolean;
} {
  const o = {
    input: null as string | null,
    port: 0,
    noOpen: false,
    browser: null as string | null,
    preset: 'a4' as SizePreset,
    quiet: false,
    help: false,
    version: false,
  };
  const need = (v: string | undefined, name: string): string => {
    if (v === undefined) {
      console.error(`mmdx preview: missing value for ${name}`);
      process.exit(2);
    }
    return v;
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    switch (a) {
      case '-h': case '--help': o.help = true; break;
      case '-v': case '--version': o.version = true; break;
      case '--no-open': o.noOpen = true; break;
      case '-q': case '--quiet': o.quiet = true; break;
      case '--port': {
        const n = Number(need(argv[++i], a));
        if (!Number.isInteger(n) || n < 0 || n > 65535) {
          console.error(`mmdx preview: --port must be 0..65535, got "${argv[i]}"`);
          process.exit(2);
        }
        o.port = n;
        break;
      }
      case '--browser': o.browser = need(argv[++i], a); break;
      case '--preset': {
        const v = need(argv[++i], a);
        if (!(v in SIZE_PRESETS)) {
          console.error(`mmdx preview: --preset must be slide|a4|square|column, got "${v}"`);
          process.exit(2);
        }
        o.preset = v as SizePreset;
        break;
      }
      default:
        if (a.startsWith('-')) {
          console.error(`mmdx preview: unknown option ${a}`);
          process.exit(2);
        }
        if (o.input) {
          console.error('mmdx preview: only one HTML file can be previewed at a time');
          process.exit(2);
        }
        o.input = a;
    }
  }
  return o;
}

function contentTypeFor(ext: string): string {
  switch (ext.toLowerCase()) {
    case '.html': case '.htm': return 'text/html; charset=utf-8';
    case '.css': return 'text/css; charset=utf-8';
    case '.js': case '.mjs': case '.cjs': return 'text/javascript; charset=utf-8';
    case '.json': return 'application/json; charset=utf-8';
    case '.md': case '.txt': return 'text/plain; charset=utf-8';
    case '.svg': return 'image/svg+xml';
    case '.png': return 'image/png';
    case '.jpg': case '.jpeg': return 'image/jpeg';
    case '.gif': return 'image/gif';
    case '.webp': return 'image/webp';
    case '.avif': return 'image/avif';
    case '.ico': return 'image/x-icon';
    case '.woff2': return 'font/woff2';
    case '.woff': return 'font/woff';
    case '.ttf': return 'font/ttf';
    case '.otf': return 'font/otf';
    case '.pdf': return 'application/pdf';
    case '.xml': return 'application/xml';
    case '.mp4': return 'video/mp4';
    case '.webm': return 'video/webm';
    default: return 'application/octet-stream';
  }
}

function safeResolve(root: string, rel: string): string | null {
  if (!rel || rel.includes('\0')) return null;
  const rootAbs = path.resolve(root);
  const abs = path.resolve(rootAbs, rel.replace(/^\/+/, ''));
  if (abs !== rootAbs && !abs.startsWith(rootAbs + path.sep)) return null;
  return abs;
}

function loadReview(reviewPath: string, source: string): ReviewState {
  try {
    const raw = JSON.parse(fs.readFileSync(reviewPath, 'utf8')) as Partial<ReviewState>;
    return {
      version: 1,
      source,
      updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
      annotations: Array.isArray(raw.annotations) ? raw.annotations as ReviewAnnotation[] : [],
      edits: Array.isArray(raw.edits) ? raw.edits as ReviewEdit[] : [],
    };
  } catch {
    return {
      version: 1,
      source,
      updatedAt: new Date().toISOString(),
      annotations: [],
      edits: [],
    };
  }
}

function normalizeArray<T>(value: unknown): T[] | null {
  return Array.isArray(value) ? value as T[] : null;
}

function saveReview(reviewPath: string, state: ReviewState): void {
  state.updatedAt = new Date().toISOString();
  fs.mkdirSync(path.dirname(reviewPath), { recursive: true });
  const tmp = `${reviewPath}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, reviewPath);
}

function openInBrowser(url: string): void {
  try {
    if (process.platform === 'win32') {
      spawn('cmd.exe', ['/c', 'start', '', url], { detached: true, stdio: 'ignore', windowsHide: true }).unref();
    } else if (process.platform === 'darwin') {
      spawn('open', [url], { detached: true, stdio: 'ignore' }).unref();
    } else {
      spawn('xdg-open', [url], { detached: true, stdio: 'ignore' }).unref();
    }
  } catch {
    /* opening the browser is a convenience; the URL is printed */
  }
}

function jsonResponse(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export async function runPreviewCommand(argv: string[], version: string): Promise<number> {
  const opts = parsePreviewArgs(argv);
  if (opts.help) {
    process.stdout.write(previewHelp(version));
    return 0;
  }
  if (opts.version) {
    console.log(version);
    return 0;
  }
  if (!opts.input) {
    process.stderr.write(previewHelp(version));
    return 2;
  }
  if (!/\.html?$/i.test(opts.input)) {
    console.error(`mmdx preview: expected an .html/.htm file, got "${opts.input}"`);
    return 2;
  }
  const source = path.resolve(opts.input);
  if (!fs.existsSync(source)) {
    console.error(`mmdx preview: input not found: ${source}`);
    return 2;
  }
  const dir = path.dirname(source);
  const fileName = path.basename(source);
  const baseName = fileName.replace(/\.html?$/i, '');
  const reviewPath = path.join(dir, '.mmdx', `${fileName}.review.json`);
  const token = crypto.randomBytes(18).toString('hex');
  const state = loadReview(reviewPath, source);

  let rendererPromise: Promise<Renderer> | null = null;
  function getRenderer(): Promise<Renderer> {
    if (!rendererPromise) {
      rendererPromise = (async () => {
        const browserPath = opts.browser || detectBrowser();
        if (!browserPath) {
          throw new Error('no local Edge/Chrome found; pass --browser <path>');
        }
        const assets = await loadAssets();
        return Renderer.create(assets, { browserPath, scale: 2, width: SIZE_PRESETS[opts.preset]?.width ?? 1200 });
      })().catch((e) => {
        rendererPromise = null;
        throw e;
      });
    }
    return rendererPromise;
  }

  // Clean HTML awaiting a headless PDF render, keyed by a one-shot random id.
  const renderQueue = new Map<string, { html: string; file: string }>();

  let server: ReturnType<typeof Bun.serve>;
  let stopping = false;

  const requireToken = (url: URL): boolean => url.searchParams.get('t') === token;

  async function shutdown(code = 0): Promise<void> {
    if (stopping) return;
    stopping = true;
    try { server.stop(true); } catch { /* already stopped */ }
    try {
      if (rendererPromise) {
        const r = await rendererPromise;
        await r.close();
      }
    } catch { /* ignore */ }
    process.exit(code);
  }

  const handler = async (req: Request): Promise<Response> => {
    const url = new URL(req.url);
    const pathname = url.pathname;

    if (req.method === 'GET' && pathname === '/bridge.js') {
      return new Response(BRIDGE_JS, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }
    if (req.method === 'GET' && pathname === '/favicon.ico') {
      return new Response(null, { status: 204 });
    }

    if (req.method === 'GET' && pathname === '/') {
      if (!requireToken(url)) return new Response('forbidden', { status: 403 });
      let title = baseName;
      try { title = extractTitle(fs.readFileSync(source, 'utf8'), baseName); } catch { /* fall through */ }
      const origin = url.origin;
      const docUrl = `${origin}/doc/${token}/${encodeURIComponent(fileName)}`;
      const html = hostShell({
        token,
        file: fileName,
        title,
        preset: opts.preset,
        docUrl,
        initialState: state,
      });
      return new Response(html, {
        headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
      });
    }

    if (req.method === 'GET' && pathname.startsWith('/doc/')) {
      const prefix = `/doc/${token}/`;
      if (!pathname.startsWith(prefix)) return new Response('not found', { status: 404 });
      let rel = '';
      try { rel = decodeURIComponent(pathname.slice(prefix.length)); } catch { return new Response('bad path', { status: 400 }); }
      if (!rel || rel === fileName) {
        let html = '';
        try { html = fs.readFileSync(source, 'utf8'); } catch {
          return new Response('source unreadable', { status: 404 });
        }
        return new Response(injectPreviewBridge(html, token), {
          headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      const abs = safeResolve(dir, rel);
      if (!abs) return new Response('not found', { status: 404 });
      try {
        const data = fs.readFileSync(abs);
        return new Response(data, {
          headers: {
            'Content-Type': contentTypeFor(path.extname(abs)),
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          },
        });
      } catch {
        return new Response('not found', { status: 404 });
      }
    }

    if (req.method === 'GET' && pathname.startsWith('/render/')) {
      const rest = pathname.slice('/render/'.length);
      const slash = rest.indexOf('/');
      if (slash < 0) return new Response('not found', { status: 404 });
      const id = rest.slice(0, slash);
      const entry = renderQueue.get(id);
      if (!entry) return new Response('not found', { status: 404 });
      let rel = '';
      try { rel = decodeURIComponent(rest.slice(slash + 1)); } catch { return new Response('bad path', { status: 400 }); }
      if (!rel || rel === entry.file) {
        const html = injectBaseTag(entry.html, `/render/${id}/`, 'data-render-injected');
        return new Response(html, {
          headers: {
            'Content-Type': 'text/html; charset=utf-8',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          },
        });
      }
      const abs = safeResolve(dir, rel);
      if (!abs) return new Response('not found', { status: 404 });
      try {
        const data = fs.readFileSync(abs);
        return new Response(data, {
          headers: {
            'Content-Type': contentTypeFor(path.extname(abs)),
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
          },
        });
      } catch {
        return new Response('not found', { status: 404 });
      }
    }

    if (pathname.startsWith('/api/')) {
      if (!requireToken(url)) return jsonResponse({ ok: false, error: 'forbidden' }, 403);

      if (pathname === '/api/state' && req.method === 'GET') {
        return jsonResponse(state);
      }
      if (pathname === '/api/state' && req.method === 'POST') {
        let body: { annotations?: unknown; edits?: unknown } = {};
        try { body = await req.json() as typeof body; } catch { /* keep empty */ }
        const annotations = normalizeArray<ReviewAnnotation>(body.annotations);
        const edits = normalizeArray<ReviewEdit>(body.edits);
        if (annotations) state.annotations = annotations;
        if (edits) state.edits = edits;
        saveReview(reviewPath, state);
        return jsonResponse({ ok: true });
      }

      if (pathname === '/api/feedback' && req.method === 'POST') {
        let body: { annotations?: unknown; edits?: unknown } = {};
        try { body = await req.json() as typeof body; } catch { /* keep empty */ }
        const annotations = normalizeArray<ReviewAnnotation>(body.annotations);
        const edits = normalizeArray<ReviewEdit>(body.edits);
        if (annotations) state.annotations = annotations;
        if (edits) state.edits = edits;
        saveReview(reviewPath, state);
        return new Response(buildFeedbackMarkdown(state, source), {
          headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }
      if (pathname === '/api/feedback.md' && req.method === 'GET') {
        return new Response(buildFeedbackMarkdown(state, source), {
          headers: { 'Content-Type': 'text/markdown; charset=utf-8', 'Cache-Control': 'no-store' },
        });
      }

      if (pathname === '/api/save-html' && req.method === 'POST') {
        let body: { html?: unknown; annotations?: unknown; edits?: unknown } = {};
        try { body = await req.json() as typeof body; } catch { return jsonResponse({ ok: false, error: 'invalid JSON' }, 400); }
        if (typeof body.html !== 'string' || !body.html.trim()) {
          return jsonResponse({ ok: false, error: 'missing html' }, 400);
        }
        const annotations = normalizeArray<ReviewAnnotation>(body.annotations);
        const edits = normalizeArray<ReviewEdit>(body.edits);
        if (annotations) state.annotations = annotations;
        if (edits) state.edits = edits;
        const clean = stripBridgeArtefacts(body.html);
        const tmp = `${source}.${process.pid}.tmp`;
        fs.writeFileSync(tmp, clean.endsWith('\n') ? clean : clean + '\n');
        fs.renameSync(tmp, source);
        saveReview(reviewPath, state);
        return jsonResponse({ ok: true, file: source });
      }

      if (pathname === '/api/export-pdf' && req.method === 'POST') {
        let body: { html?: unknown; annotations?: unknown; edits?: unknown } = {};
        try { body = await req.json() as typeof body; } catch { return jsonResponse({ ok: false, error: 'invalid JSON' }, 400); }
        if (typeof body.html !== 'string' || !body.html.trim()) {
          return jsonResponse({ ok: false, error: 'missing html' }, 400);
        }
        const annotations = normalizeArray<ReviewAnnotation>(body.annotations);
        const edits = normalizeArray<ReviewEdit>(body.edits);
        if (annotations) state.annotations = annotations;
        if (edits) state.edits = edits;
        saveReview(reviewPath, state);
        const proc = server as unknown as { port: number };
        const servedPort = proc.port;
        const origin = `http://127.0.0.1:${servedPort}`;
        const id = crypto.randomBytes(12).toString('hex');
        const pdfName = `${baseName}.pdf`;
        renderQueue.set(id, { html: stripBridgeArtefacts(body.html), file: fileName });
        try {
          const renderer = await getRenderer();
          const renderUrl = `${origin}/render/${id}/${encodeURIComponent(fileName)}`;
          const pdf = await renderer.renderDocumentPdf('', {
            preset: opts.preset,
            url: renderUrl,
            background: null,
            label: fileName,
          });
          const out = path.join(dir, pdfName);
          fs.writeFileSync(out, pdf);
          return jsonResponse({
            ok: true,
            file: out,
            name: pdfName,
            bytes: pdf.length,
            url: `/doc/${token}/${encodeURIComponent(pdfName)}`,
          });
        } catch (e) {
          return jsonResponse({ ok: false, error: e instanceof Error ? e.message : String(e) }, 500);
        } finally {
          renderQueue.delete(id);
        }
      }

      return jsonResponse({ ok: false, error: 'not found' }, 404);
    }

    return new Response('not found', { status: 404 });
  };

  try {
    server = Bun.serve({
      hostname: '127.0.0.1',
      port: opts.port,
      fetch: handler,
    });
  } catch (e) {
    console.error(`mmdx preview: cannot bind 127.0.0.1:${opts.port}: ${e instanceof Error ? e.message : String(e)}`);
    return 1;
  }

  const servedPort = (server as unknown as { port: number }).port;
  const url = `http://127.0.0.1:${servedPort}/?t=${token}`;
  console.log(`mmdx preview: ${url}`);
  if (!opts.quiet) {
    process.stderr.write(`mmdx preview: serving ${source}\n`);
    process.stderr.write(`mmdx preview: pdf preset=${opts.preset}; state=${reviewPath}\n`);
    process.stderr.write('mmdx preview: Ctrl+C to stop\n');
  }
  if (!opts.noOpen) openInBrowser(url);

  process.on('SIGINT', () => { void shutdown(0); });
  process.on('SIGTERM', () => { void shutdown(0); });

  await new Promise<void>(() => { /* serve until signalled */ });
  return 0;
}
