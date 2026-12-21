// واجهة التطبيق: المكتبة، الأشرطة، الفهرس، البحث، الإعدادات
import { books, ink, saveFile, getFile, removeBook } from './db.js';
import { openPdf } from './pdf.js';
import { Reader } from './reader.js';
import { pageText, findIn, normalize } from './text.js';

const $ = id => document.getElementById(id);
const el = (tag, props = {}, ...kids) => { const n = Object.assign(document.createElement(tag), props); n.append(...kids.filter(k => k != null)); return n; };
const icon = n => { const t = document.createElement('template'); t.innerHTML = `<svg><use href="#i-${n}"/></svg>`; return t.content.firstChild; };

// ---------- الإعدادات ----------
const DEF = { theme: 'white', motion: 'curl', layout: 'auto', invert: true, pen: { mode: 'hl', hl: '#ffe14d', pen: '#d6283b', width: 2 } };
let cfg = DEF;
try { cfg = { ...DEF, ...JSON.parse(localStorage.getItem('reader-settings') || '{}') }; } catch {}
const saveCfg = () => { try { localStorage.setItem('reader-settings', JSON.stringify(cfg)); } catch {} };

let toastT;
function toast(t) { const n = $('toast'); n.textContent = t; n.classList.add('on'); clearTimeout(toastT); toastT = setTimeout(() => n.classList.remove('on'), 2600); }
function busy(text, p) {
  const b = $('busy'); b.hidden = !text; if (!text) return;
  b.firstElementChild.textContent = text; b.classList.toggle('wait', p == null);
  b.querySelector('u').style.width = p == null ? '' : p * 100 + '%';
}
function ask({ title, note = '', type, value = '', ok, attrs = {} }) {
  $('aT').textContent = title; $('aP').textContent = note; $('aP').hidden = !note; $('aOk').textContent = ok;
  const i = $('aI'); i.hidden = !type; i.type = type || 'text'; i.value = value; i.inputMode = type === 'number' ? 'numeric' : '';
  i.min = attrs.min ?? ''; i.max = attrs.max ?? '';
  const d = $('dAsk'); d.returnValue = ''; d.showModal(); if (type) { i.focus(); i.select(); }
  return new Promise(r => d.addEventListener('close', () => r(d.returnValue === 'ok' ? (type ? i.value : true) : null), { once: true }));
}
document.querySelectorAll('dialog').forEach(d => {
  d.addEventListener('click', e => { if (e.target === d || e.target.closest('[data-close]')) d.close(); });
});

// ---------- المكتبة ----------
const urls = new Set();
async function drawLibrary() {
  const list = (await books.all()).sort((a, b) => (b.opened || b.added) - (a.opened || a.added));
  urls.forEach(u => URL.revokeObjectURL(u)); urls.clear();
  $('empty').hidden = !!list.length; $('add').hidden = !list.length;
  $('shelf').replaceChildren(...list.map(b => {
    const img = el('img', { alt: '' });
    if (b.thumb) { const u = URL.createObjectURL(b.thumb); urls.add(u); img.src = u; }
    const pct = b.pages > 1 ? Math.round(((b.last || b.page) - 1) / (b.pages - 1) * 100) : 100;
    const bar = el('i'); bar.style.width = pct + '%';
    const more = el('button', { className: 'more', ariaLabel: 'خيارات ' + b.name, onclick: () => bookMenu(b) }, icon('more'));
    return el('article', { className: 'book' },
      el('button', { className: 'open', onclick: () => openBook(b.id) },
        el('div', { className: 'cov' }, img), el('div', { className: 'prog' }, bar),
        el('b', { textContent: b.name, dir: 'auto' }), el('small', { textContent: b.opened ? `صفحة ${b.page} من ${b.pages}` : `${b.pages} صفحة` })), more);
  }));
  let used = '';
  try { const u = (await navigator.storage.estimate()).usage; if (list.length) used = `المساحة المستخدمة ${(u / 1048576).toFixed(0)} م.ب، والملفات محفوظة على هاتفك فقط`; } catch {}
  $('foot').textContent = used;
}
let menuBook;
function bookMenu(b) { menuBook = b; $('bT').textContent = b.name; $('dBook').showModal(); }
$('bRename').onclick = async () => {
  $('dBook').close(); const v = await ask({ title: 'اسم الكتاب', type: 'text', value: menuBook.name, ok: 'حفظ' });
  if (v?.trim()) { await books.put({ ...menuBook, name: v.trim() }); drawLibrary(); }
};
$('bDel').onclick = async () => {
  $('dBook').close();
  if (await ask({ title: 'حذف الكتاب؟', note: 'ستُحذف نسخة التطبيق مع علاماتك ورسومك. الملف الأصلي في هاتفك لا يتأثر.', ok: 'حذف' })) { await removeBook(menuBook.id); drawLibrary(); }
};

$('add').onclick = $('add2').onclick = () => $('file').click();
$('file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; addFiles(f); };
const askPass = again => { busy(); return ask({ title: 'الملف محمي بكلمة مرور', note: again ? 'كلمة المرور غير صحيحة، حاول مرة أخرى.' : '', type: 'password', ok: 'فتح' }); };

async function addFiles(files) {
  let last;
  const all = await books.all();
  for (const f of files) {
    const same = all.find(b => b.size === f.size && b.file === f.name);
    if (same) { last = same.id; continue; }
    const id = crypto.randomUUID();
    try {
      busy('جارٍ حفظ «' + f.name + '»', 0);
      await saveFile(id, f, p => busy('جارٍ حفظ «' + f.name + '»', p));
      busy('جارٍ قراءة الكتاب');
      const doc = await openPdf(await getFile(id), askPass);
      const page = await doc.getPage(1), v = page.getViewport({ scale: 1 });
      const c = el('canvas'), vp = page.getViewport({ scale: 420 / v.width }); c.width = 420; c.height = Math.min(1200, vp.height);
      await page.render({ canvas: c, viewport: vp }).promise;
      const thumb = await new Promise(r => c.toBlob(r, 'image/jpeg', .85));
      const book = { id, file: f.name, name: f.name.replace(/\.pdf$/i, '').replace(/_/g, ' '), size: f.size, pages: doc.numPages, page: 1, added: Date.now(), marks: [], cover: false, thumb };
      doc._task.destroy();
      await books.put(book); all.push(book); last = id;
    } catch (e) {
      console.error(e); await removeBook(id).catch(() => {});
      toast(e.name === 'QuotaExceededError' ? 'لا توجد مساحة كافية في الهاتف لحفظ الكتاب.' : e.name === 'InvalidPDFException' ? `«${f.name}» ليس ملف PDF صالحًا.` : `تعذر فتح «${f.name}».`);
    }
  }
  busy();
  navigator.storage?.persist?.();
  await drawLibrary();
  if (files.length === 1 && last) openBook(last);
}

// ---------- فتح كتاب ----------
let book, doc, R, texts, wake, bookSeq = 0;
const view = $('view');
R = new Reader(view, {
  tap: () => { if (!R.tool.mode) $('reader').classList.toggle('clean'); },
  page: r => {
    const v = r.visible;
    $('num').textContent = `${v.join('–')} من ${r.n}`;
    $('seek').max = r.n; if (document.activeElement !== $('seek') || !seeking) $('seek').value = r.page;
    $('bMark').classList.toggle('on', v.some(p => book.marks.includes(p)));
    book.page = r.page; book.last = Math.max(...v); saveBook();
  },
  edge: d => toast(d > 0 ? 'هذه آخر صفحة' : 'هذه أول صفحة'),
  ink: (p, s) => ink.save(book.id, p, s).catch(() => toast('تعذر حفظ الرسم')),
  error: () => toast('تعذر عرض هذه الصفحة'),
});
Object.assign(R.opt, { theme: cfg.theme, motion: cfg.motion, layout: cfg.layout, invert: cfg.invert });
let saveT;
const flush = () => { clearTimeout(saveT); saveT = 0; if (book) books.put(book).catch(() => {}); };
function saveBook() { if (!saveT) saveT = setTimeout(flush, 500); }
addEventListener('visibilitychange', () => { document.hidden ? saveT && flush() : keepAwake(); });

async function keepAwake() { if (doc) try { wake = await navigator.wakeLock?.request('screen'); } catch {} }

async function openBook(id) {
  const seq = ++bookSeq;
  busy('جارٍ فتح الكتاب');
  try {
    const b = await books.get(id), f = await getFile(id);
    if (!f) throw new Error('missing');
    const d = await openPdf(f, askPass);
    const strokes = await ink.load(id);
    if (seq !== bookSeq) return d._task.destroy();
    book = b; doc = d; texts = new Map(); found = null; $('found').hidden = true;
    book.opened = Date.now();
    $('title').textContent = book.name; document.title = book.name;
    $('reader').dataset.theme = cfg.theme;
    $('library').hidden = true; $('reader').hidden = false; $('reader').classList.remove('clean');
    if (history.state?.r !== 1) history.pushState({ r: 1 }, '');
    await R.open(doc, { page: Math.min(book.page, doc.numPages), cover: book.cover, strokes });
    keepAwake();
    clearTimeout(openBook.t); openBook.t = setTimeout(() => { if (!R.tool.mode && !document.querySelector('dialog[open]')) $('reader').classList.add('clean'); }, 2200);
  } catch (e) { console.error(e); toast('تعذر فتح الكتاب.'); if (!$('reader').hidden) closeBook(); }
  busy();
}
function closeBook() {
  bookSeq++; stopSearch(); penMode(null); if (book) flush();
  document.querySelectorAll('dialog[open]').forEach(d => d.close());
  R.close(); doc?._task.destroy(); doc = null; book = null; wake?.release().catch(() => {}); wake = null;
  $('reader').hidden = true; $('library').hidden = false; document.title = 'قارئ PDF العربي';
  setThemeColor(); drawLibrary();
}
// زر الرجوع في أندرويد: لوحة مفتوحة ← القلم ← القارئ ← المكتبة
addEventListener('popstate', () => {
  if (!book) return;
  const d = document.querySelector('dialog[open]');
  if (d || R.tool.mode) { d ? d.close() : penMode(null); history.pushState({ r: 1 }, ''); return; }
  closeBook();
});
$('back').onclick = () => { penMode(null); history.back(); };
function setThemeColor() { document.querySelector('meta[name=theme-color]').content = '#10312d'; }

// ---------- شريط التنقل ----------
let seeking = false;
$('seek').oninput = e => { seeking = true; $('num').textContent = `${e.target.value} من ${R.n}`; };
$('seek').onchange = e => { seeking = false; R.go(+e.target.value); };
$('num').onclick = async () => {
  const v = await ask({ title: 'الانتقال إلى صفحة', type: 'number', value: R.page, ok: 'انتقال', attrs: { min: 1, max: R.n } });
  if (+v) R.go(+v);
};
$('bFull').onclick = () => document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
$('bMark').onclick = () => {
  const v = R.visible, has = v.filter(p => book.marks.includes(p));
  if (has.length) { book.marks = book.marks.filter(p => !has.includes(p)); toast('أزيلت العلامة'); }
  else { book.marks = [...book.marks, v[0]].sort((a, b) => a - b); toast(`وُضعت علامة على صفحة ${v[0]}`); }
  $('bMark').classList.toggle('on', !has.length); flush();
};
addEventListener('keydown', e => {
  if (!book || document.querySelector('dialog[open]') || e.target.matches('input')) return;
  const k = { ArrowLeft: 1, PageDown: 1, ' ': 1, ArrowRight: -1, PageUp: -1 }[e.key];
  if (k) { e.preventDefault(); R.step(k); }
});

// ---------- الفهرس والعلامات والصفحات ----------
let tab = 'toc', io;
$('bToc').onclick = () => { $('dToc').showModal(); showTab(tab); };
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => showTab(b.dataset.tab));
const jump = p => { $('dToc').close(); R.go(p); };
const row = (label, p, on) => el('button', { className: 'item' + (on ? ' on' : ''), onclick: () => p && jump(p) }, el('span', { textContent: label, dir: 'auto' }), el('em', { textContent: p || '' }));
const note = t => el('p', { className: 'note', textContent: t });
async function showTab(t) {
  tab = t; io?.disconnect();
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === t));
  const body = $('tabBody'), d = doc; body.replaceChildren();
  if (t === 'toc') {
    const rows = [];
    const walk = async (items, lv) => {
      for (const it of items || []) {
        let p = null;
        try {
          const dest = typeof it.dest === 'string' ? await d.getDestination(it.dest) : it.dest;
          if (dest) p = typeof dest[0] === 'number' ? dest[0] + 1 : await d.getPageIndex(dest[0]) + 1;
        } catch {}
        const r = row(it.title || '—', p); r.style.paddingInlineStart = 12 + lv * 18 + 'px'; r.dataset.p = p || 0; rows.push(r);
        await walk(it.items, lv + 1);
      }
    };
    const o = await d.getOutline().catch(() => null);
    if (!o?.length) { if (tab === t) body.append(note('هذا الملف لا يحتوي على فهرس. استخدم تبويب «الصفحات» للتصفح السريع، أو ضع علاماتك الخاصة.')); return; }
    await walk(o, 0); if (tab !== t || d !== doc) return;
    const cur = rows.filter(r => +r.dataset.p && +r.dataset.p <= Math.max(...R.visible)).at(-1);
    body.append(...rows); cur?.classList.add('on'); cur?.scrollIntoView({ block: 'center' });
  } else if (t === 'marks') {
    const inked = [...R.strokes].filter(([, s]) => s?.length).map(([p]) => p).sort((a, b) => a - b);
    if (!book.marks.length && !inked.length) return body.append(note('لا توجد علامات بعد. اضغط رمز العلامة أعلى الشاشة لحفظ الصفحة الحالية.'));
    body.append(...book.marks.map(p => row('علامة مرجعية', p)), ...inked.map(p => row('صفحة عليها تظليل أو رسم', p)));
  } else {
    const g = el('div', { className: 'thumbs' }); body.append(g);
    let q = Promise.resolve();
    io = new IntersectionObserver(es => es.forEach(e => {
      e.target._v = e.isIntersecting; if (!e.isIntersecting || e.target._d) return;
      q = q.then(async () => {
        const b = e.target; if (!b._v || b._d || d !== doc || !$('dToc').open) return; b._d = 1;
        const pg = await d.getPage(b._p), v = pg.getViewport({ scale: 1 }), vp = pg.getViewport({ scale: 220 / v.width });
        const c = b.firstChild; c.width = 220; c.height = vp.height; c.style.aspectRatio = '';
        await pg.render({ canvas: c, viewport: vp }).promise;
      }).catch(() => {});
    }), { root: body, rootMargin: '200px' });
    const ar = R.defSize.w + '/' + R.defSize.h, vis = R.visible;
    for (let p = 1; p <= R.n; p++) {
      const c = el('canvas'); c.style.aspectRatio = ar;
      const b = el('button', { onclick: () => jump(p), className: vis.includes(p) ? 'on' : '' }, c, String(p)); b._p = p; g.append(b); io.observe(b);
    }
    g.children[vis[0] - 1]?.scrollIntoView({ block: 'center' });
  }
}

// ---------- البحث ----------
let searchSeq = 0, found = null, results = [];
const stopSearch = () => { searchSeq++; };
$('bSearch').onclick = () => { $('dSearch').showModal(); $('q').focus(); };
$('sForm').onsubmit = e => { e.preventDefault(); $('q').blur(); search($('q').value); };
async function search(q) {
  const seq = ++searchSeq, d = doc, L = $('sList'), info = $('sInfo');
  L.replaceChildren(); results = [];
  if (normalize(q).length < 2) { info.textContent = 'اكتب حرفين على الأقل.'; return; }
  let chars = 0;
  // المرور الثاني (المرن) يعمل فقط إن لم يجد الأول شيئًا
  for (let pass = 0; pass < 2 && !results.length; pass++) for (let p = 1; p <= d.numPages; p++) {
    let t = texts.get(p);
    if (!t) { try { t = await pageText(d, p); } catch { t = { text: '', raw: '', at: [], rawAt: [], boxes: [] }; } if (seq !== searchSeq || d !== doc) return; texts.set(p, t); }
    if (!pass) chars += t.text.trim().length;
    for (const h of findIn(t, q, pass === 1)) {
      const i = results.push({ p, ...h }) - 1;
      const s = el('span', { dir: 'auto' }); s.append('…' + h.before, el('mark', { textContent: h.hit }), h.after + '…');
      if (i < 400) L.append(el('button', { className: 'item', onclick: () => { $('dSearch').close(); showHit(i); } }, s, el('em', { textContent: p })));
    }
    if (p % 8 === 0 || p === d.numPages) { info.textContent = `${results.length} نتيجة · فُحصت ${p} من ${d.numPages}`; await new Promise(r => setTimeout(r)); if (seq !== searchSeq) return; }
  }
  info.textContent = results.length ? `${results.length} نتيجة` : '';
  if (!results.length) L.append(note(chars < 20 * Math.min(5, d.numPages)
    ? 'صفحات هذا الكتاب صور (سكانر) بلا نص، لذلك لا يمكن البحث فيه.' : `لا توجد نتائج لـ«${q}». جرّب كلمة أقصر.`));
}
function showHit(i) {
  found = (i + results.length) % results.length; const h = results[found];
  R.hits = null; if (!R.visible.includes(h.p)) R.go(h.p);
  R.showHit(h); $('found').hidden = false; $('hNum').textContent = `${found + 1} من ${results.length}`;
  $('reader').classList.add('clean');
}
$('hNext').onclick = () => showHit(found + 1); $('hPrev').onclick = () => showHit(found - 1);
$('hClose').onclick = () => { $('found').hidden = true; R.showHit(null); };

// ---------- القلم ----------
const COLORS = { hl: ['#ffe14d', '#8df0a0', '#8fd6ff', '#ffb0d2'], pen: ['#d6283b', '#1f5fd1', '#12804a', '#1b1d21'] };
function penMode(m) {
  R.tool.mode = m; $('tools').hidden = !m; if (!m) return;
  $('found').hidden = true; $('reader').classList.add('clean');
  cfg.pen = { ...cfg.pen, mode: m }; const set = m === 'erase' ? null : m;
  R.tool.color = cfg.pen[set] || ''; R.tool.width = cfg.pen.width; saveCfg();
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === m));
  $('colors').replaceChildren(...(COLORS[set] || []).map((c, i) => {
    const dot = el('i'); dot.style.background = c;
    return el('button', { ariaLabel: 'لون ' + (i + 1), className: c === cfg.pen[set] ? 'on' : '', onclick: () => { cfg.pen = { ...cfg.pen, [set]: c }; penMode(m); } }, dot);
  }));
  $('width').hidden = !set; $('width').firstChild.style.height = [3, 6, 11][cfg.pen.width - 1] + 'px';
}
$('bPen').onclick = () => penMode(cfg.pen.mode === 'erase' ? 'hl' : cfg.pen.mode);
document.querySelectorAll('[data-mode]').forEach(b => b.onclick = () => penMode(b.dataset.mode));
$('width').onclick = () => { cfg.pen = { ...cfg.pen, width: cfg.pen.width % 3 + 1 }; penMode(R.tool.mode); };
$('undo').onclick = () => R.undo();
$('penDone').onclick = () => { penMode(null); $('reader').classList.remove('clean'); };

// ---------- إعدادات العرض ----------
function drawSet() {
  document.querySelectorAll('[data-set]').forEach(g => [...g.children].forEach(b => b.classList.toggle('on', b.value === String(cfg[g.dataset.set]))));
  $('swipeHint').textContent = cfg.invert ? 'اسحب نحو اليسار للصفحة التالية' : 'اسحب نحو اليمين للصفحة التالية';
  $('cover').checked = !!book?.cover;
}
$('bSet').onclick = () => { drawSet(); $('dSet').showModal(); };
document.querySelectorAll('[data-set] button').forEach(b => b.onclick = () => {
  const k = b.parentNode.dataset.set; cfg[k] = b.value === 'true' ? true : b.value === 'false' ? false : b.value;
  saveCfg(); $('reader').dataset.theme = cfg.theme; R.set(k, cfg[k]); drawSet();
});
$('cover').onchange = e => { const p = R.page; book.cover = R.cover = e.target.checked; R.go(p); flush(); };

// ---------- التثبيت والعمل دون إنترنت ----------
let prompt;
addEventListener('beforeinstallprompt', e => { e.preventDefault(); prompt = e; $('install').hidden = false; });
$('install').onclick = async () => { prompt?.prompt(); await prompt?.userChoice; $('install').hidden = true; };
addEventListener('appinstalled', () => { $('install').hidden = true; });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('./sw.js', { updateViaCache: 'none' }).catch(console.error);

if (history.state?.r) history.replaceState(null, '');
await drawLibrary();
// ملف وصل عبر زر «مشاركة» من تطبيق آخر
if (new URLSearchParams(location.search).has('shared')) {
  history.replaceState(null, '', './');
  const c = await caches.open('shared-inbox'), files = [];
  for (const k of await c.keys()) {
    const r = await c.match(k); files.push(new File([await r.blob()], decodeURIComponent(r.headers.get('x-name')), { type: 'application/pdf' })); await c.delete(k);
  }
  if (files.length) addFiles(files); else toast('لم يصل أي ملف.');
}
