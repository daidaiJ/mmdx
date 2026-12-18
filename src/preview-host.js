(() => {
  'use strict';
  const cfg = window.__MMDX__ || {};
  const token = cfg.token || '';
  const frame = document.getElementById('doc');
  const initial = cfg.initialState || {};
  const state = {
    annotations: Array.isArray(initial.annotations) ? initial.annotations.slice() : [],
    edits: Array.isArray(initial.edits) ? initial.edits.slice() : [],
    draft: null,
    editMode: false,
    pickMode: false,
  };

  const $ = (id) => document.getElementById(id);
  const btnEdit = $('btn-edit');
  const btnPick = $('btn-pick');
  const btnFeedback = $('btn-feedback');
  const btnSave = $('btn-save');
  const btnPdf = $('btn-pdf');
  const pdfLink = $('pdf-link');
  const hint = $('hint');
  const composer = $('composer');
  const composerQuote = $('composer-quote');
  const composerText = $('composer-text');
  const composerAdd = $('composer-add');
  const composerCancel = $('composer-cancel');
  const annList = $('ann-list');
  const annCount = $('ann-count');
  const editList = $('edit-list');
  const editCount = $('edit-count');
  const toastEl = $('toast');

  let serializeSeq = 0;
  const waiters = new Map();
  let toastTimer = null;
  let persistTimer = null;

  function toast(message, kind) {
    toastEl.textContent = message;
    toastEl.className = 'toast show' + (kind === 'error' ? ' error' : '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { toastEl.className = 'toast'; }, 3200);
  }

  function send(type, data) {
    if (!frame || !frame.contentWindow) return;
    frame.contentWindow.postMessage(Object.assign({ __mmdx: 1, token: token, type: type }, data || {}), '*');
  }

  function nextNumber() {
    let max = 0;
    for (const a of state.annotations) {
      if (typeof a.number === 'number' && a.number > max) max = a.number;
    }
    return max + 1;
  }

  function truncate(s, n) {
    const t = String(s || '').replace(/\s+/g, ' ').trim();
    return t.length > n ? t.slice(0, n - 1) + '…' : t;
  }

  function makeEl(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    return el;
  }

  function sendAnnotations() {
    send('setAnnotations', { annotations: state.annotations });
  }

  function persist(immediate) {
    clearTimeout(persistTimer);
    const run = () => {
      fetch('/api/state?t=' + encodeURIComponent(token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ annotations: state.annotations, edits: state.edits }),
      }).catch(() => { /* best-effort autosave */ });
    };
    if (immediate) run();
    else persistTimer = setTimeout(run, 300);
  }

  function renderAnnotations() {
    annList.textContent = '';
    const openCount = state.annotations.filter((a) => a.status !== 'resolved').length;
    annCount.textContent = state.annotations.length
      ? openCount + ' 待处理 / ' + state.annotations.length + ' 条'
      : '0';
    if (!state.annotations.length) {
      annList.appendChild(makeEl('div', 'empty', '划选文字后点「＋ 批注」，或开启「元素批注」点选页面元素。'));
      return;
    }
    const sorted = state.annotations.slice().sort((a, b) => (a.number || 0) - (b.number || 0));
    for (const a of sorted) {
      const card = makeEl('div', 'ann' + (a.status === 'resolved' ? ' resolved' : ''));
      card.dataset.annId = a.id;
      const head = makeEl('div', 'ann-head');
      head.appendChild(makeEl('span', 'pin-num', String(a.number)));
      head.appendChild(makeEl('span', 'ann-kind', a.kind === 'element' ? '元素批注' : '文字批注'));
      head.appendChild(makeEl('span', 'spacer'));
      const resolveBtn = makeEl('button', 'icon-btn', a.status === 'resolved' ? '重新打开' : '标记解决');
      resolveBtn.type = 'button';
      resolveBtn.addEventListener('click', () => {
        a.status = a.status === 'resolved' ? 'open' : 'resolved';
        sendAnnotations();
        persist();
        renderAnnotations();
      });
      head.appendChild(resolveBtn);
      const delBtn = makeEl('button', 'icon-btn danger', '×');
      delBtn.type = 'button';
      delBtn.title = '删除批注';
      delBtn.addEventListener('click', () => {
        state.annotations = state.annotations.filter((x) => x.id !== a.id);
        sendAnnotations();
        persist();
        renderAnnotations();
      });
      head.appendChild(delBtn);
      card.appendChild(head);

      const quoteText = a.kind === 'element' ? (a.snippet ? '元素：' + a.snippet : '元素：' + a.selector)
        : (a.quote && a.quote.exact ? '“' + truncate(a.quote.exact, 240) + '”' : '（原文未定位）');
      card.appendChild(makeEl('blockquote', 'ann-quote', quoteText));
      card.appendChild(makeEl('p', 'ann-comment', a.comment || ''));
      card.appendChild(makeEl('div', 'ann-selector', a.selector || ''));
      annList.appendChild(card);
    }
  }

  function renderEdits() {
    editList.textContent = '';
    editCount.textContent = state.edits.length ? String(state.edits.length) : '0';
    if (!state.edits.length) {
      editList.appendChild(makeEl('div', 'empty', '开启「编辑文字」后单击段落即可改字，双击任意段落也能直接编辑。'));
      return;
    }
    state.edits.forEach((edit, idx) => {
      const card = makeEl('div', 'edit');
      const change = makeEl('div', 'change');
      change.appendChild(makeEl('span', 'before', truncate(edit.beforeText || edit.before || '', 80) || '（空）'));
      change.appendChild(makeEl('span', 'arrow', '→'));
      change.appendChild(makeEl('span', 'after', truncate(edit.afterText || edit.after || '', 80) || '（空）'));
      card.appendChild(change);
      card.appendChild(makeEl('div', 'ann-selector', edit.selector || ''));
      if (idx === state.edits.length - 1) {
        const actions = makeEl('div', 'edit-actions');
        const undo = makeEl('button', 'icon-btn', '撤销此修改');
        undo.type = 'button';
        undo.addEventListener('click', () => {
          send('undoEdit', { id: edit.id, selector: edit.selector, beforeHtml: edit.beforeHtml });
        });
        actions.appendChild(undo);
        card.appendChild(actions);
      }
      editList.appendChild(card);
    });
  }

  function updateHint() {
    let text;
    if (state.pickMode) text = '元素批注：点击页面上任意元素，为该区域添加评论。';
    else if (state.editMode) text = '文字编辑：单击段落即可修改文字，Esc 或点击空白处结束；每次修改都会记录到右侧。';
    else text = '阅读预览：划选文字后点「＋ 批注」；双击段落或开启「编辑文字」可改字。';
    hint.textContent = '';
    const strong = document.createElement('strong');
    strong.textContent = text.split('：')[0] + '：';
    hint.appendChild(strong);
    hint.appendChild(document.createTextNode(text.split('：').slice(1).join('：')));
  }

  function syncModes() {
    btnEdit.setAttribute('aria-pressed', state.editMode ? 'true' : 'false');
    btnPick.setAttribute('aria-pressed', state.pickMode ? 'true' : 'false');
    send('setMode', { edit: state.editMode, pick: state.pickMode });
    updateHint();
  }

  function openComposer(draft) {
    state.draft = draft;
    composer.hidden = false;
    if (draft.kind === 'element') {
      composerQuote.textContent = '元素（' + draft.tag + '）：' + (draft.snippet || draft.selector);
    } else {
      composerQuote.textContent = '“' + truncate(draft.quote && draft.quote.exact, 200) + '”';
    }
    composerText.value = '';
    composerText.focus();
  }

  function closeComposer() {
    state.draft = null;
    composer.hidden = true;
    composerText.value = '';
  }

  function addAnnotation() {
    const comment = composerText.value.trim();
    if (!comment) {
      composerText.focus();
      toast('先写评论内容');
      return;
    }
    const draft = state.draft;
    if (!draft) return;
    const base = {
      id: 'a' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      number: nextNumber(),
      kind: draft.kind,
      selector: draft.selector,
      comment: comment,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    if (draft.kind === 'element') {
      base.tag = draft.tag;
      base.snippet = draft.snippet;
      base.rect = draft.rect;
    } else {
      base.quote = draft.quote;
      base.text = draft.text;
      base.rect = draft.rect;
    }
    state.annotations.push(base);
    sendAnnotations();
    persist();
    renderAnnotations();
    closeComposer();
    toast('已添加批注 #' + base.number);
  }

  function getCleanHtml() {
    return new Promise((resolve, reject) => {
      const reqId = String(++serializeSeq);
      waiters.set(reqId, { resolve: resolve, reject: reject });
      send('serialize', { reqId: reqId });
      setTimeout(() => {
        if (waiters.has(reqId)) {
          waiters.delete(reqId);
          reject(new Error('页面尚未就绪（序列化超时）'));
        }
      }, 5000);
    });
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (e) {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.left = '-9999px';
      document.body.appendChild(ta);
      ta.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      ta.remove();
      return ok;
    }
  }

  async function doFeedback() {
    persist(true);
    try {
      const res = await fetch('/api/feedback?t=' + encodeURIComponent(token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ annotations: state.annotations, edits: state.edits }),
      });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const text = await res.text();
      const ok = await copyText(text);
      const open = state.annotations.filter((a) => a.status !== 'resolved').length;
      toast(ok ? ('已复制反馈：' + open + ' 条批注、' + state.edits.length + ' 处修改') : '已生成反馈，但剪贴板写入失败，请检查浏览器权限', ok ? '' : 'error');
    } catch (e) {
      toast('生成反馈失败：' + (e && e.message ? e.message : e), 'error');
    }
  }

  async function doSaveHtml() {
    btnSave.disabled = true;
    try {
      const html = await getCleanHtml();
      const res = await fetch('/api/save-html?t=' + encodeURIComponent(token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: html, annotations: state.annotations, edits: state.edits }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      toast('已保存 HTML：' + data.file);
    } catch (e) {
      toast('保存失败：' + (e && e.message ? e.message : e), 'error');
    } finally {
      btnSave.disabled = false;
    }
  }

  async function doExportPdf() {
    btnPdf.disabled = true;
    const oldLabel = btnPdf.textContent;
    btnPdf.textContent = '导出中…';
    try {
      const html = await getCleanHtml();
      const res = await fetch('/api/export-pdf?t=' + encodeURIComponent(token), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: html, annotations: state.annotations, edits: state.edits }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) throw new Error(data.error || ('HTTP ' + res.status));
      if (data.url) {
        pdfLink.href = data.url;
        pdfLink.hidden = false;
        pdfLink.textContent = '打开 ' + (data.name || 'PDF');
      }
      toast('已导出 PDF：' + data.file);
    } catch (e) {
      toast('导出 PDF 失败：' + (e && e.message ? e.message : e), 'error');
    } finally {
      btnPdf.textContent = oldLabel;
      btnPdf.disabled = false;
    }
  }

  window.addEventListener('message', (ev) => {
    if (!frame || ev.source !== frame.contentWindow) return;
    const m = ev.data;
    if (!m || m.__mmdx !== 1) return;
    if (m.token && m.token !== token) return;
    switch (m.type) {
      case 'ready': {
        send('init', { annotations: state.annotations, edits: state.edits, editMode: state.editMode });
        break;
      }
      case 'selection': {
        openComposer({
          kind: 'text', selector: m.selector, quote: m.quote, text: m.text, rect: m.rect,
        });
        break;
      }
      case 'elementPick': {
        state.pickMode = false;
        syncModes();
        openComposer({
          kind: 'element', selector: m.selector, tag: m.tag, snippet: m.snippet, rect: m.rect,
        });
        break;
      }
      case 'edit': {
        if (m.edit) {
          state.edits.push(m.edit);
          persist();
          renderEdits();
          toast('已记录文字修改（保存 HTML 或导出 PDF 时生效）');
        }
        break;
      }
      case 'editUndone': {
        state.edits = state.edits.filter((e) => e.id !== m.id);
        persist();
        renderEdits();
        toast('已撤销该修改');
        break;
      }
      case 'editUndoFailed': {
        toast('撤销失败：页面元素已变化', 'error');
        break;
      }
      case 'pinClick': {
        const card = annList.querySelector('[data-ann-id="' + String(m.id).replace(/"/g, '') + '"]');
        if (card) {
          card.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
          card.classList.add('focus');
          setTimeout(() => card.classList.remove('focus'), 1200);
        }
        break;
      }
      case 'serialized': {
        const w = waiters.get(m.reqId);
        if (w) {
          waiters.delete(m.reqId);
          w.resolve(m.html);
        }
        break;
      }
      default:
        break;
    }
  });

  btnEdit.addEventListener('click', () => {
    state.editMode = !state.editMode;
    if (state.editMode) state.pickMode = false;
    syncModes();
  });
  btnPick.addEventListener('click', () => {
    state.pickMode = !state.pickMode;
    if (state.pickMode) state.editMode = false;
    syncModes();
  });
  btnFeedback.addEventListener('click', doFeedback);
  btnSave.addEventListener('click', doSaveHtml);
  btnPdf.addEventListener('click', doExportPdf);
  composerAdd.addEventListener('click', addAnnotation);
  composerCancel.addEventListener('click', closeComposer);
  composerText.addEventListener('keydown', (ev) => {
    if ((ev.ctrlKey || ev.metaKey) && ev.key === 'Enter') {
      ev.preventDefault();
      addAnnotation();
    }
  });
  window.addEventListener('keydown', (ev) => {
    if (ev.key === 'Escape' && !composer.hidden) {
      closeComposer();
      return;
    }
    if ((ev.ctrlKey || ev.metaKey) && ev.key.toLowerCase() === 's') {
      ev.preventDefault();
      doSaveHtml();
    }
  });
  frame.addEventListener('load', () => {
    setTimeout(() => {
      send('init', { annotations: state.annotations, edits: state.edits, editMode: state.editMode });
    }, 80);
  });
  window.addEventListener('beforeunload', () => {
    clearTimeout(persistTimer);
    try {
      navigator.sendBeacon(
        '/api/state?t=' + encodeURIComponent(token),
        new Blob([JSON.stringify({ annotations: state.annotations, edits: state.edits })], { type: 'application/json' }),
      );
    } catch (e) { /* ignore */ }
  });

  if (cfg.file) document.getElementById('doc-file').textContent = cfg.file;
  if (cfg.preset) document.getElementById('paper-tag').textContent = '导出纸张 · ' + cfg.preset.toUpperCase();
  renderAnnotations();
  renderEdits();
  updateHint();
  syncModes();
})();
