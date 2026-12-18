(() => {
  'use strict';
  const SCRIPT = document.currentScript;
  let TOKEN = '';
  try { TOKEN = SCRIPT ? new URL(SCRIPT.src, location.href).searchParams.get('t') || '' : ''; } catch { TOKEN = ''; }

  const UI = '[data-mmdx-ui]';
  const EDITABLE = 'h1,h2,h3,h4,h5,h6,p,li,td,th,blockquote,figcaption,dt,dd,summary,caption,label';
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'TEMPLATE']);
  const INTERACTIVE = 'a,button,input,textarea,select,option,video,audio,iframe,svg,canvas';

  let annotations = [];
  let editMode = false;
  let pickMode = false;
  let editing = null;
  let pendingSelection = null;
  let selBtn = null;
  let pickBox = null;
  let ready = false;

  function post(type, data = {}) {
    try { window.parent.postMessage({ __mmdx: 1, token: TOKEN, type, ...data }, '*'); } catch { /* detached */ }
  }
  function isUI(node) {
    return !!(node && node.nodeType === 1 && node.closest && node.closest(UI));
  }
  function isEditableEl(node) {
    return !!(node && node.nodeType === 1 && node.closest && node.closest('[contenteditable]'));
  }
  function cleanText(s) {
    return String(s || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function cssEscape(value) {
    if (window.CSS && typeof window.CSS.escape === 'function') return window.CSS.escape(value);
    return String(value).replace(/[^a-zA-Z0-9_-]/g, (c) => '\\' + c);
  }

  function selectorFor(el) {
    if (!(el instanceof Element)) return 'body';
    if (el.id) {
      const sel = '#' + cssEscape(el.id);
      try { if (document.querySelectorAll(sel).length === 1) return sel; } catch { /* fall through */ }
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.documentElement) {
      if (cur === document.body) { parts.unshift('body'); break; }
      let part = cur.tagName.toLowerCase();
      const parent = cur.parentElement;
      if (parent) {
        const sameTag = Array.from(parent.children).filter((c) => c.tagName === cur.tagName);
        if (sameTag.length > 1) part += ':nth-of-type(' + (sameTag.indexOf(cur) + 1) + ')';
      }
      parts.unshift(part);
      cur = parent;
    }
    if (!parts.length) return 'body';
    return parts.join(' > ');
  }

  function walkTextNodes(root) {
    const out = [];
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        const p = node.parentElement;
        if (!p) return NodeFilter.FILTER_REJECT;
        if (p.closest(UI)) return NodeFilter.FILTER_REJECT;
        if (SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
        return NodeFilter.FILTER_ACCEPT;
      },
    });
    let n;
    while ((n = walker.nextNode())) out.push(n);
    return out;
  }

  function quoteFromRange(range, exact, block) {
    let start = 0;
    try {
      const pre = document.createRange();
      pre.selectNodeContents(block);
      pre.setEnd(range.startContainer, range.startOffset);
      start = pre.toString().length;
    } catch { start = 0; }
    const full = block ? (block.textContent || '') : '';
    return {
      exact,
      prefix: full.slice(Math.max(0, start - 32), start),
      suffix: full.slice(start + exact.length, start + exact.length + 32),
      start,
    };
  }

  function findTextRange(root, quote) {
    if (!root || !quote || !quote.exact) return null;
    const nodes = walkTextNodes(root);
    if (!nodes.length) return null;
    const starts = [];
    const chunks = [];
    let pos = 0;
    for (const n of nodes) {
      starts.push(pos);
      const v = n.nodeValue || '';
      chunks.push(v);
      pos += v.length;
    }
    const combined = chunks.join('');
    const exact = quote.exact;
    if (!exact) return null;
    const candidates = [];
    let idx = -1;
    while ((idx = combined.indexOf(exact, idx + 1)) !== -1) candidates.push(idx);
    if (!candidates.length) return null;
    let best = candidates[0];
    let bestScore = -1;
    for (const c of candidates) {
      let score = 0;
      if (typeof quote.start === 'number' && Math.abs(c - quote.start) <= 4) score += 4;
      if (quote.prefix && combined.slice(Math.max(0, c - quote.prefix.length), c) === quote.prefix) score += 2;
      if (quote.suffix && combined.slice(c + exact.length, c + exact.length + quote.suffix.length) === quote.suffix) score += 2;
      if (score > bestScore) { bestScore = score; best = c; }
    }
    const locate = (offset) => {
      for (let i = nodes.length - 1; i >= 0; i--) {
        if (offset >= starts[i] && offset < starts[i] + (nodes[i].nodeValue || '').length) return [nodes[i], offset - starts[i]];
      }
      return null;
    };
    const s = locate(best);
    const e = locate(best + exact.length - 1);
    if (!s || !e) return null;
    try {
      const r = document.createRange();
      r.setStart(s[0], s[1]);
      r.setEnd(e[0], e[1] + 1);
      return r;
    } catch { return null; }
  }

  function docRect(rect) {
    return {
      x: rect.left + window.scrollX,
      y: rect.top + window.scrollY,
      width: rect.width,
      height: rect.height,
      right: rect.right + window.scrollX,
      bottom: rect.bottom + window.scrollY,
    };
  }

  // -------------------------------------------------------------------------
  // Annotation rendering (pins + CSS Custom Highlight API)
  // -------------------------------------------------------------------------

  function clearRendered() {
    document.querySelectorAll('[data-mmdx-ui="pin"]').forEach((n) => n.remove());
    if (window.CSS && window.CSS.highlights) {
      try { window.CSS.highlights.delete('mmdx-highlights'); } catch { /* ignore */ }
    }
  }

  function renderAnnotations() {
    clearRendered();
    if (!document.body) return;
    const open = annotations.filter((a) => a && a.status !== 'resolved');
    const ranges = [];
    for (const a of open) {
      let rect = null;
      if (a.kind === 'text' && a.quote) {
        let root = document.body;
        let range = null;
        try {
          const scoped = a.selector ? document.querySelector(a.selector) : null;
          if (scoped) {
            range = findTextRange(scoped, a.quote);
            if (!range && a.quote.start != null) root = scoped;
          }
        } catch { /* selector may be stale */ }
        if (!range) range = findTextRange(root, a.quote);
        if (!range) range = findTextRange(document.body, a.quote);
        if (range) {
          ranges.push(range);
          rect = docRect(range.getBoundingClientRect());
        }
      }
      if (!rect && a.kind === 'element') {
        try {
          const el = a.selector ? document.querySelector(a.selector) : null;
          if (el) rect = docRect(el.getBoundingClientRect());
        } catch { /* stale selector */ }
      }
      if (!rect && a.rect) rect = a.rect;
      if (!rect) continue;
      const pin = document.createElement('div');
      pin.dataset.mmdxUi = 'pin';
      pin.dataset.id = a.id;
      pin.className = 'mmdx-pin';
      pin.textContent = String(a.number);
      pin.title = a.comment || '批注';
      pin.style.left = Math.round(rect.right + 8) + 'px';
      pin.style.top = Math.round(rect.y - 4) + 'px';
      pin.addEventListener('click', (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        post('pinClick', { id: a.id });
      });
      document.body.appendChild(pin);
    }
    if (ranges.length && window.CSS && window.CSS.highlights && typeof window.Highlight === 'function') {
      try {
        window.CSS.highlights.set('mmdx-highlights', new Highlight(...ranges));
      } catch { /* older browser */ }
    }
  }

  // -------------------------------------------------------------------------
  // Editing
  // -------------------------------------------------------------------------

  function finishEditing() {
    if (!editing) return;
    const { el, selector, beforeHtml, textBefore } = editing;
    editing = null;
    try { el.removeEventListener('blur', finishEditing); } catch { /* ignore */ }
    el.removeAttribute('contenteditable');
    el.removeAttribute('spellcheck');
    el.removeAttribute('data-mmdx-added-ce');
    const afterHtml = el.innerHTML;
    const textAfter = el.textContent || '';
    if (afterHtml === beforeHtml && textAfter === textBefore) return;
    const edit = {
      id: 'e' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      selector,
      beforeHtml,
      afterHtml,
      beforeText: textBefore,
      afterText: textAfter,
      createdAt: new Date().toISOString(),
    };
    post('edit', { edit });
  }

  function startEditing(el) {
    if (editing || !el || isUI(el)) return;
    if (pickMode) return;
    const selection = window.getSelection();
    if (selection) { try { selection.removeAllRanges(); } catch { /* ignore */ } }
    editing = {
      el,
      selector: selectorFor(el),
      beforeHtml: el.innerHTML,
      textBefore: el.textContent || '',
    };
    el.setAttribute('data-mmdx-added-ce', '1');
    el.setAttribute('contenteditable', 'plaintext-only');
    if (el.contentEditable !== 'plaintext-only' && el.contentEditable !== 'true') {
      el.setAttribute('contenteditable', 'true');
    }
    el.setAttribute('spellcheck', 'false');
    el.addEventListener('blur', finishEditing);
    el.focus();
    try {
      const range = document.createRange();
      range.selectNodeContents(el);
      range.collapse(false);
      const sel = window.getSelection();
      sel.removeAllRanges();
      sel.addRange(range);
    } catch { /* ignore */ }
  }

  function editableTarget(ev) {
    const t = ev.target;
    if (!(t instanceof Element)) return null;
    if (isUI(t)) return null;
    if (t.closest(INTERACTIVE)) return null;
    const el = t.closest(EDITABLE);
    if (!el || isUI(el)) return null;
    return el;
  }

  document.addEventListener('dblclick', (ev) => {
    if (pickMode) return;
    const el = editableTarget(ev);
    if (!el) return;
    ev.preventDefault();
    startEditing(el);
  }, true);

  document.addEventListener('click', (ev) => {
    if (pickMode) {
      const t = ev.target;
      if (!(t instanceof Element) || t === document.body || t === document.documentElement || isUI(t)) return;
      ev.preventDefault();
      ev.stopPropagation();
      const el = t.closest('section,article,main,aside,nav,header,footer,figure,table,tr,td,th,blockquote,div,p,li,h1,h2,h3,h4,h5,h6') || t;
      const rect = docRect(el.getBoundingClientRect());
      post('elementPick', {
        selector: selectorFor(el),
        tag: el.tagName.toLowerCase(),
        snippet: cleanText(el.textContent).slice(0, 160),
        rect,
      });
      return;
    }
    if (editMode && !editing) {
      const el = editableTarget(ev);
      if (el) {
        ev.preventDefault();
        ev.stopPropagation();
        startEditing(el);
      }
    }
  }, true);

  document.addEventListener('keydown', (ev) => {
    if (!editing) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      editing.el.blur();
    }
  }, true);

  // -------------------------------------------------------------------------
  // Text selection -> "add comment" floating button
  // -------------------------------------------------------------------------

  function hideSelBtn() {
    if (selBtn) { selBtn.remove(); selBtn = null; }
  }

  function captureSelection() {
    if (editing || pickMode) return null;
    const sel = window.getSelection();
    if (!sel || sel.rangeCount === 0 || sel.isCollapsed) return null;
    const range = sel.getRangeAt(0);
    const text = sel.toString();
    if (!text.trim()) return null;
    const startEl = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    const endEl = range.endContainer.nodeType === 1 ? range.endContainer : range.endContainer.parentElement;
    if (isUI(startEl) || isUI(endEl)) return null;
    if (isEditableEl(startEl)) return null;
    const block = (startEl && startEl.closest(EDITABLE)) || document.body;
    const quote = quoteFromRange(range, text, block);
    const rect = docRect(range.getBoundingClientRect());
    return { selector: selectorFor(block), quote, text: text.slice(0, 4000), rect };
  }

  function showSelBtn(payload) {
    hideSelBtn();
    if (!payload || !document.body) return;
    selBtn = document.createElement('button');
    selBtn.type = 'button';
    selBtn.dataset.mmdxUi = 'selbtn';
    selBtn.className = 'mmdx-selbtn';
    selBtn.textContent = '＋ 批注';
    selBtn.style.left = Math.round(payload.rect.x) + 'px';
    selBtn.style.top = Math.round(payload.rect.bottom + 8) + 'px';
    selBtn.addEventListener('mousedown', (ev) => { ev.preventDefault(); ev.stopPropagation(); });
    selBtn.addEventListener('click', (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const p = pendingSelection;
      hideSelBtn();
      pendingSelection = null;
      const sel = window.getSelection();
      if (sel) { try { sel.removeAllRanges(); } catch { /* ignore */ } }
      if (p) post('selection', p);
    });
    document.body.appendChild(selBtn);
  }

  document.addEventListener('mouseup', () => {
    if (editing || pickMode) return;
    setTimeout(() => {
      if (editing || pickMode) return;
      const payload = captureSelection();
      pendingSelection = payload;
      if (payload) showSelBtn(payload);
      else hideSelBtn();
    }, 10);
  }, true);

  // -------------------------------------------------------------------------
  // Element picking highlight
  // -------------------------------------------------------------------------

  function removePickBox() {
    if (pickBox) { pickBox.remove(); pickBox = null; }
  }
  function ensurePickBox() {
    if (pickBox) return pickBox;
    pickBox = document.createElement('div');
    pickBox.dataset.mmdxUi = 'pickbox';
    pickBox.className = 'mmdx-pickbox';
    document.body.appendChild(pickBox);
    return pickBox;
  }
  document.addEventListener('mousemove', (ev) => {
    if (!pickMode) return;
    const t = ev.target;
    if (!(t instanceof Element) || t === document.body || t === document.documentElement || isUI(t)) {
      removePickBox();
      return;
    }
    const el = t.closest('section,article,main,aside,nav,header,footer,figure,table,tr,td,th,blockquote,div,p,li,h1,h2,h3,h4,h5,h6') || t;
    const r = docRect(el.getBoundingClientRect());
    const box = ensurePickBox();
    box.style.left = Math.round(r.x) + 'px';
    box.style.top = Math.round(r.y) + 'px';
    box.style.width = Math.round(r.width) + 'px';
    box.style.height = Math.round(r.height) + 'px';
  }, true);

  // -------------------------------------------------------------------------
  // Serialization (for Save HTML / Export PDF) — strips bridge artefacts
  // -------------------------------------------------------------------------

  function serializeClean() {
    const clone = document.documentElement.cloneNode(true);
    clone.querySelectorAll('[data-mmdx-ui],[data-mmdx-bridge],[data-mmdx-injected]').forEach((n) => n.remove());
    clone.classList.remove('mmdx-edit-on');
    clone.classList.remove('mmdx-pick-on');
    clone.querySelectorAll('[data-mmdx-added-ce]').forEach((el) => {
      el.removeAttribute('contenteditable');
      el.removeAttribute('spellcheck');
      el.removeAttribute('data-mmdx-added-ce');
    });
    return '<!doctype html>\n' + clone.outerHTML;
  }

  function applyEdits(list) {
    for (const edit of Array.isArray(list) ? list : []) {
      if (!edit || !edit.selector) continue;
      let el = null;
      try { el = document.querySelector(edit.selector); } catch { el = null; }
      if (!el) continue;
      const after = edit.afterHtml;
      const before = edit.beforeHtml;
      if (typeof after === 'string' && el.innerHTML === after) continue;
      if (typeof before === 'string' && typeof after === 'string' && el.innerHTML === before) {
        el.innerHTML = after;
      }
    }
  }

  function undoEdit(payload) {
    if (!payload || !payload.id) return;
    let el = null;
    try { el = payload.selector ? document.querySelector(payload.selector) : null; } catch { el = null; }
    if (el && typeof payload.beforeHtml === 'string') {
      el.innerHTML = payload.beforeHtml;
      post('editUndone', { id: payload.id });
    } else {
      post('editUndoFailed', { id: payload.id });
    }
  }

  // -------------------------------------------------------------------------
  // Messages from host
  // -------------------------------------------------------------------------

  window.addEventListener('message', (ev) => {
    if (ev.source !== window.parent) return;
    const m = ev.data;
    if (!m || m.__mmdx !== 1) return;
    if (m.token && TOKEN && m.token !== TOKEN) return;
    switch (m.type) {
      case 'init': {
        annotations = Array.isArray(m.annotations) ? m.annotations : [];
        if (!ready) {
          applyEdits(m.edits || []);
          ready = true;
        }
        editMode = !!m.editMode;
        document.documentElement.classList.toggle('mmdx-edit-on', editMode);
        renderAnnotations();
        break;
      }
      case 'setAnnotations': {
        annotations = Array.isArray(m.annotations) ? m.annotations : [];
        renderAnnotations();
        break;
      }
      case 'setMode': {
        editMode = !!m.edit;
        pickMode = !!m.pick;
        document.documentElement.classList.toggle('mmdx-edit-on', editMode);
        document.documentElement.classList.toggle('mmdx-pick-on', pickMode);
        if (!pickMode) removePickBox();
        if (pickMode) hideSelBtn();
        if (editing && !editMode) finishEditing();
        break;
      }
      case 'applyEdits': {
        applyEdits(m.edits || []);
        break;
      }
      case 'undoEdit': {
        undoEdit(m);
        break;
      }
      case 'serialize': {
        finishEditing();
        post('serialized', { reqId: m.reqId, html: serializeClean() });
        break;
      }
      default:
        break;
    }
  });

  function injectStyle() {
    if (document.querySelector('style[data-mmdx-ui="style"]')) return;
    const style = document.createElement('style');
    style.dataset.mmdxUi = 'style';
    style.textContent = `
      html.mmdx-edit-on p, html.mmdx-edit-on h1, html.mmdx-edit-on h2, html.mmdx-edit-on h3,
      html.mmdx-edit-on h4, html.mmdx-edit-on h5, html.mmdx-edit-on h6, html.mmdx-edit-on li,
      html.mmdx-edit-on td, html.mmdx-edit-on th, html.mmdx-edit-on blockquote,
      html.mmdx-edit-on figcaption, html.mmdx-edit-on dt, html.mmdx-edit-on dd,
      html.mmdx-edit-on summary, html.mmdx-edit-on caption, html.mmdx-edit-on label {
        cursor: text;
      }
      html.mmdx-edit-on p:hover, html.mmdx-edit-on h1:hover, html.mmdx-edit-on h2:hover,
      html.mmdx-edit-on h3:hover, html.mmdx-edit-on h4:hover, html.mmdx-edit-on h5:hover,
      html.mmdx-edit-on h6:hover, html.mmdx-edit-on li:hover, html.mmdx-edit-on td:hover,
      html.mmdx-edit-on th:hover, html.mmdx-edit-on blockquote:hover, html.mmdx-edit-on figcaption:hover {
        outline: 1px dashed rgba(26,115,232,.65) !important;
        outline-offset: 2px !important;
      }
      [data-mmdx-added-ce="1"] {
        outline: 2px solid #1a73e8 !important;
        outline-offset: 3px !important;
        background-color: rgba(255,255,255,.9) !important;
        cursor: text !important;
      }
      html.mmdx-pick-on, html.mmdx-pick-on * { cursor: crosshair !important; }
      .mmdx-pin {
        position: absolute !important;
        z-index: 2147483000 !important;
        width: 24px !important;
        height: 24px !important;
        padding: 0 !important;
        margin: 0 !important;
        box-sizing: border-box !important;
        border-radius: 50% !important;
        border: 2px solid #ffffff !important;
        background: #1a73e8 !important;
        color: #ffffff !important;
        font: 600 12px/20px system-ui, -apple-system, "Segoe UI", sans-serif !important;
        text-align: center !important;
        cursor: pointer !important;
        box-shadow: 0 2px 8px rgba(0,0,0,.28) !important;
        user-select: none !important;
        transform: translate(-50%, -50%) !important;
      }
      .mmdx-pin:hover { background: #1557b0 !important; }
      .mmdx-selbtn {
        position: absolute !important;
        z-index: 2147483001 !important;
        padding: 6px 11px !important;
        margin: 0 !important;
        border: 1px solid #d0d7de !important;
        border-radius: 8px !important;
        background: #111827 !important;
        color: #ffffff !important;
        font: 600 12px/1.3 system-ui, -apple-system, "Segoe UI", sans-serif !important;
        cursor: pointer !important;
        box-shadow: 0 4px 14px rgba(0,0,0,.25) !important;
        white-space: nowrap !important;
      }
      .mmdx-selbtn:hover { background: #1f2937 !important; }
      .mmdx-pickbox {
        position: absolute !important;
        z-index: 2147482999 !important;
        pointer-events: none !important;
        border: 2px solid #1a73e8 !important;
        background: rgba(26,115,232,.10) !important;
        border-radius: 3px !important;
        box-sizing: border-box !important;
      }
      ::highlight(mmdx-highlights) { background-color: rgba(255, 200, 0, 0.42); }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  injectStyle();

  function announceReady() {
    if (ready) return;
    post('ready', {
      title: document.title || '',
      width: document.documentElement.scrollWidth,
      height: document.documentElement.scrollHeight,
    });
  }
  if (document.readyState === 'complete') setTimeout(announceReady, 30);
  else window.addEventListener('load', () => setTimeout(announceReady, 30));
  window.addEventListener('resize', () => { setTimeout(renderAnnotations, 120); });
})();
