// محرك القراءة: توزيع الصفحات، الرسم المسبق، التقليب، التكبير، القلم
import { Curl } from './curl.js';

export const THEMES = {
  white: { paper: [1, 1, 1], css: '#fff' },
  sepia: { paper: [.965, .92, .82], css: '#f6ebd1' },
  night: { paper: [.09, .10, .11], css: '#17191c', dark: true },
};
const clamp = (v, a, b) => Math.min(b, Math.max(a, v));
const ease = t => t < .5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2;
const MAX_PX = 12e6;

export class Reader {
  constructor(el, cb) {
    this.el = el; this.cb = cb;
    this.stage = el.querySelector('.stage');
    this.layers = [...el.querySelectorAll('.layer')].map(l => ({ el: l, right: null, left: null }));
    this.live = el.querySelector('.live');
    this.glc = el.querySelector('.curl');
    this.curl = new Curl(this.glc);
    this.opt = { theme: 'white', motion: 'curl', layout: 'auto', invert: true };
    this.tool = { mode: null, color: '#d6283b', width: 2 };
    this.reset();
    this.bind();
    new ResizeObserver(() => this.layout()).observe(el);
  }
  reset() {
    this.gen = (this.gen || 0) + 1;
    this.task?.cancel(); this.task = null;
    cancelAnimationFrame(this.raf); this.flip = null;
    this.cache = new Map(); this.sizes = new Map(); this.strokes = new Map();
    this.hits = null; this.undoStack = []; this.z = { s: 1, x: 0, y: 0 };
    this.doc = null; this.cur = 0;
    this.layers.forEach(l => l.el.replaceChildren());
    this.stage.style.transform = '';
  }
  async open(doc, { page = 1, cover = false, strokes = new Map() }) {
    this.reset();
    this.doc = doc; this.n = doc.numPages; this.cover = cover; this.strokes = strokes;
    await this.size(page);
    this.defSize = this.sizes.get(page);
    this.layout(page);
  }
  close() { this.reset(); }

  // ---------- التوزيع ----------
  get page() { return this.pagesOf(this.cur).find(Boolean) || 1; }
  get visible() { return this.pagesOf(this.cur).filter(Boolean); }
  get count() { return this.double ? Math.ceil((this.n + this.off) / 2) : this.n; }
  get off() { return this.cover ? 1 : 0; }
  spreadOf(p) { return this.double ? Math.floor((p - 1 + this.off) / 2) : p - 1; }
  pagesOf(i) { // [يمين، يسار]
    if (i < 0 || i >= this.count) return [];
    if (!this.double) return [null, i + 1];
    const r = 2 * i + 1 - this.off, ok = p => p >= 1 && p <= this.n ? p : null;
    return [ok(r), ok(r + 1)];
  }
  async size(p) {
    if (this.sizes.has(p)) return this.sizes.get(p);
    const doc = this.doc, v = (await doc.getPage(p)).getViewport({ scale: 1 });
    const s = { w: v.width, h: v.height };
    if (doc === this.doc) this.sizes.set(p, s);
    return s;
  }
  layout(page = this.doc && this.page) {
    if (!this.doc || !this.defSize) return;
    this.W = this.el.clientWidth; this.H = this.el.clientHeight;
    if (!this.W || !this.H) return;
    this.dpr = Math.min(window.devicePixelRatio || 1, 3);
    const L = this.opt.layout;
    this.double = L === 'double' || (L === 'auto' && this.W / this.H > .72 && this.defSize.w / this.defSize.h < 1.15);
    this.endFlip(true);
    this.live.width = this.W * this.dpr; this.live.height = this.H * this.dpr;
    this.curl.resize(this.W, this.H, this.dpr);
    this.setZoom(1, 0, 0);
    this.go(page);
  }
  // موضع الصفحة على الشاشة، ملتصقة بكعب الكتاب في المنتصف
  rect(p, side) {
    const s = this.sizes.get(p) || this.defSize;
    const bw = this.double ? this.W / 2 : this.W;
    const k = Math.min(bw / s.w, this.H / s.h), w = s.w * k, h = s.h * k;
    const x = !this.double ? (this.W - w) / 2 : side === 'right' ? this.W / 2 : this.W / 2 - w;
    return { x, y: (this.H - h) / 2, w, h };
  }

  // ---------- الرسم ----------
  entry(p) {
    let e = this.cache.get(p);
    if (!e) {
      const c = document.createElement('canvas');
      const s = this.sizes.get(p) || this.defSize;
      c.width = 300; c.height = Math.round(300 * s.h / s.w);
      const g = c.getContext('2d', { alpha: false });
      g.fillStyle = THEMES[this.opt.theme].css; g.fillRect(0, 0, c.width, c.height);
      e = { p, view: c, base: null, key: '', ver: 1 };
      this.cache.set(p, e);
    }
    return e;
  }
  key(p) {
    const r = this.rect(p, 'left');
    let k = this.dpr * (this.visible.includes(p) ? this.z.s : 1);
    k = Math.min(k, Math.sqrt(MAX_PX / (r.w * r.h)), 4096 / Math.max(r.w, r.h));
    return { px: Math.round(r.w * k), key: Math.round(r.w * k) + this.opt.theme };
  }
  // يرسم الظاهر أولًا ثم الصفحات المجاورة
  async pump() {
    if (this.pumping) {
      this.again = true;
      // نلغي رسم صفحة بعيدة إذا كانت الصفحة الظاهرة تنتظر
      if (this.task && !this.visible.includes(this.taskPage) && this.visible.some(p => !this.cache.get(p)?.base)) this.task.cancel();
      return;
    }
    this.pumping = true;
    const gen = this.gen;
    try {
      do {
        this.again = false;
        const c = this.cur, dir = this.lastDir || 1;
        const want = [c, c + dir, c - dir, c + 2 * dir].flatMap(i => this.pagesOf(i)).filter(Boolean);
        for (const p of [...this.cache.keys()]) if (!want.includes(p) && !this.flip) { this.cache.delete(p); }
        for (const p of want) {
          if (gen !== this.gen || this.again) break;
          const hadSize = this.sizes.has(p);
          await this.size(p);
          if (gen !== this.gen) break;
          if (!hadSize && this.visible.includes(p)) this.refresh();
          const e = this.entry(p), k = this.key(p);
          if (e.key !== k.key) await this.render(e, k, gen);
        }
      } while (this.again && gen === this.gen);
    } catch (e) { if (e?.name !== 'RenderingCancelledException') { console.error(e); this.cb.error?.(e); } }
    this.pumping = false;
    if (this.again || gen !== this.gen) { if (this.doc) this.pump(); return; }
    this.prewarm();
  }
  async render(e, k, gen) {
    const page = await this.doc.getPage(e.p);
    if (gen !== this.gen) return;
    const vp0 = page.getViewport({ scale: 1 }), vp = page.getViewport({ scale: k.px / vp0.width });
    const c = document.createElement('canvas');
    c.width = k.px; c.height = Math.round(vp.height);
    const theme = this.opt.theme;
    this.taskPage = e.p;
    this.task = page.render({ canvas: c, viewport: vp });
    try { await this.task.promise; } finally { this.task = null; }
    if (gen !== this.gen || theme !== this.opt.theme) return;
    e.base = applyTheme(c, theme); e.key = k.key;
    page.cleanup();
    this.compose(e);
  }
  // دمج الصفحة مع التظليل ونتائج البحث
  compose(e) {
    if (!e.base) return;
    const st = this.strokes.get(e.p), hit = this.hits?.p === e.p && this.hits.rects;
    const old = e.view;
    if (st?.length || hit) {
      const { width: w, height: h } = e.base, c = document.createElement('canvas');
      c.width = w; c.height = h;
      const g = c.getContext('2d', { alpha: false });
      g.drawImage(e.base, 0, 0);
      const dark = THEMES[this.opt.theme].dark;
      if (hit) {
        g.globalCompositeOperation = dark ? 'screen' : 'multiply';
        g.fillStyle = dark ? '#7a5200' : '#ffc94d';
        for (const r of hit) g.fillRect(r.x * w - 2, r.y * h, r.w * w + 4, r.h * h);
      }
      for (const s of st || []) drawStroke(g, s, w, h, dark);
      e.view = c;
    } else e.view = e.base;
    e.ver++;
    if (old !== e.view && old.parentNode) { 
      e.view.style.cssText = old.style.cssText; e.view.className = old.className; Object.assign(e.view.dataset, old.dataset);
      for (const l of this.layers) for (const s of ['right', 'left']) if (l[s] === old) l[s] = e.view;
      old.replaceWith(e.view);
    }
  }
  put(layer, side, p) {
    const el = layer.el, o = layer[side];
    const v = p && this.entry(p).view;
    if (o && o !== v && o.parentNode === el) o.remove();
    layer[side] = null;
    if (!p) return;
    const r = this.rect(p, side);
    v.style.cssText = `left:${r.x}px;top:${r.y}px;width:${r.w}px;height:${r.h}px`;
    v.className = 'pg'; v.dataset.p = p; v.dataset.side = side;
    el.append(v); layer[side] = v;
  }
  fill(layer, [right, left]) {
    layer.el.replaceChildren(); layer.right = layer.left = null;
    this.put(layer, 'right', right); this.put(layer, 'left', left);
  }
  refresh() { if (!this.flip) { this.fill(this.layers[0], this.pagesOf(this.cur)); this.layers[0].el.classList.toggle('dbl', !!this.double); } }
  prewarm() {
    if (this.opt.motion !== 'curl' || !this.curl.ok || this.flip) return;
    const run = () => {
      if (this.flip || !this.doc) return;
      const e = this.sheet(this.cur, this.cur + 1), f = this.sheet(this.cur - 1, this.cur);
      for (const p of [f?.back, f?.front, e?.back, e?.front]) if (p) { const x = this.entry(p); this.curl.texture(x.view, x.ver); }
    };
    window.requestIdleCallback ? requestIdleCallback(run, { timeout: 400 }) : setTimeout(run, 60);
  }

  // ---------- التنقل ----------
  go(page) {
    if (!this.doc) return;
    this.endFlip(true);
    this.cur = clamp(this.spreadOf(clamp(page, 1, this.n)), 0, this.count - 1);
    this.refresh(); this.pump(); this.cb.page?.(this);
  }
  sheet(a, b) { // الورقة الفاصلة بين فردتين متتاليتين
    const A = this.pagesOf(a), B = this.pagesOf(b);
    if (!A.length || !B.length) return null;
    if (!this.double) return { front: A[1], back: null, under: [null, B[1]] };
    // invert: الورقة اليمنى تُرفع وتنقلب إلى اليسار. وإلا فاليسرى تنقلب إلى اليمين
    return this.opt.invert ? { front: A[0], back: B[1], under: [B[0], A[1]] } : { front: A[1], back: B[0], under: [A[0], B[1]] };
  }
  step(dir) { // 1 = التالي
    if (!this.doc) return;
    this.endFlip(true);
    if (!this.startFlip(dir, this.H * .62)) return;
    this.release(true, 0);
  }
  startFlip(dir, fy) {
    const to = this.cur + dir;
    if (to < 0 || to >= this.count) return false;
    if (this.z.s !== 1) this.setZoom(1, 0, 0);
    const a = Math.min(this.cur, to), b = a + 1;
    const s = this.sheet(a, b), whole = s.front && (!this.double || s.back); // وجه ناقص (غلاف أو آخر صفحة): انزلاق
    const mode = matchMedia('(prefers-reduced-motion:reduce)').matches ? 'none'
      : this.opt.motion === 'curl' && this.curl.ok && whole ? 'curl' : 'slide';
    const f = this.flip = { dir, to, mode, prog: 0, tilt: -(fy / this.H - .5) * .6 };
    const [L0, L1] = this.layers;
    if (mode === 'curl') {
      this.fill(L0, s.under);
      f.front = this.entry(s.front); f.back = s.back && this.entry(s.back);
      f.r = this.rect(s.front, this.opt.invert ? 'right' : 'left'); f.m = this.opt.invert;
      this.drawFlip();
      this.glc.style.visibility = 'visible';
    } else { this.fill(L1, this.pagesOf(to)); L1.el.classList.toggle('dbl', !!this.double); this.drawFlip(); }
    return true;
  }
  drawFlip() {
    const f = this.flip; if (!f) return;
    if (f.mode === 'curl') {
      const t = f.dir > 0 ? f.prog : 1 - f.prog;
      this.curl.draw({ ...f.r, x: f.m ? f.r.x : f.r.x + f.r.w, mirror: f.m, t, tilt: f.tilt, single: !this.double, paper: THEMES[this.opt.theme].paper,
        front: { src: f.front.view, ver: f.front.ver }, back: f.back && { src: f.back.view, ver: f.back.ver } });
    } else if (f.mode === 'slide') {
      const s = (this.opt.invert ? -1 : 1) * f.dir, w = this.W + 16;
      this.layers[0].el.style.transform = `translate3d(${s * f.prog * w}px,0,0)`;
      this.layers[1].el.style.transform = `translate3d(${s * (f.prog - 1) * w}px,0,0)`;
    }
  }
  release(ok, v) {
    const f = this.flip; if (!f) return;
    f.ok = ok;
    if (f.mode === 'none') return this.endFlip();
    const from = f.prog, to = ok ? 1 : 0, dist = Math.abs(to - from);
    const full = f.mode === 'curl' ? 620 : 280;
    const ms = Math.max(120, full * Math.sqrt(dist) / (1 + Math.min(1.2, Math.abs(v))));
    const e = from > .02 ? t => 1 - (1 - t) ** 2.4 : ease;
    let t0;
    const tick = now => {
      if (this.flip !== f) return;
      t0 ??= now;
      const t = Math.min(1, (now - t0) / ms);
      f.prog = from + (to - from) * e(t);
      this.drawFlip();
      t < 1 ? this.raf = requestAnimationFrame(tick) : this.endFlip();
    };
    this.raf = requestAnimationFrame(tick);
  }
  endFlip(quiet) {
    const f = this.flip; if (!f) return;
    cancelAnimationFrame(this.raf);
    this.flip = null;
    if (f.ok) { this.cur = f.to; this.lastDir = f.dir; }
    this.layers.forEach(l => { l.el.style.transform = ''; });
    this.layers[1].el.replaceChildren();
    this.refresh();
    // نُبقي الورقة إطارًا إضافيًا حتى تظهر الصفحة تحتها دون وميض
    requestAnimationFrame(() => { if (!this.flip) { this.glc.style.visibility = 'hidden'; } });
    if (f.ok) this.cb.page?.(this);
    if (!quiet || f.ok) this.pump();
  }

  // ---------- التكبير ----------
  setZoom(s, x, y) {
    const mx = this.W * (s - 1), my = this.H * (s - 1);
    this.z = { s, x: clamp(x, -mx, 0), y: clamp(y, -my, 0) };
    this.stage.style.transform = s === 1 ? '' : `translate(${this.z.x}px,${this.z.y}px) scale(${s})`;
  }
  zoomAt(s, cx, cy) {
    s = clamp(s, 1, 6);
    const k = s / this.z.s;
    this.setZoom(s, cx - (cx - this.z.x) * k, cy - (cy - this.z.y) * k);
  }
  settleZoom() { if (this.z.s < 1.04) this.setZoom(1, 0, 0); clearTimeout(this.zt); this.zt = setTimeout(() => this.pump(), 120); }
  toggleZoom(x, y) {
    const from = this.z.s, to = from > 1 ? 1 : 2.2; let t0;
    const tick = n => { t0 ??= n; const t = Math.min(1, (n - t0) / 200); this.zoomAt(from + (to - from) * ease(t), x, y); t < 1 ? requestAnimationFrame(tick) : this.settleZoom(); };
    requestAnimationFrame(tick);
  }

  // ---------- اللمس ----------
  bind() {
    const el = this.el, P = this.ptr = new Map();
    let g = null, lastTap = 0, tapTimer;
    const pos = e => { const r = el.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; };
    const pinchInfo = () => { const [a, b] = [...P.values()]; return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2, d: Math.hypot(a.x - b.x, a.y - b.y) || 1 }; };
    el.addEventListener('pointerdown', e => {
      if (!this.doc || e.button) return;
      try { el.setPointerCapture(e.pointerId); } catch {}
      const p = pos(e); P.set(e.pointerId, p);
      if (P.size === 2) {
        if (g?.type === 'draw') { this.cancelStroke(); }
        if (this.flip) this.release(false, 1), this.endFlip(true);
        g = { type: 'pinch', ...pinchInfo(), s: this.z.s, moved: true };
        return;
      }
      if (P.size > 2) return;
      this.endFlip(true);
      if (this.tool.mode && (e.pointerType === 'pen' || !this.penSeen)) {
        g = { type: 'draw' }; this.beginStroke(p); return;
      }
      g = { type: 'wait', x: p.x, y: p.y, t: e.timeStamp, zx: this.z.x, zy: this.z.y, vx: 0, lx: p.x, lt: e.timeStamp };
    });
    el.addEventListener('pointermove', e => {
      if (e.pointerType === 'pen' && this.tool.mode) this.penSeen = true;
      if (!P.has(e.pointerId) || !g) return;
      const p = pos(e); P.set(e.pointerId, p);
      if (g.type === 'pinch') {
        if (P.size < 2) return;
        const n = pinchInfo(), s = clamp(this.z.s * n.d / g.d, 1, 6), k = s / this.z.s;
        this.setZoom(s, n.x - (g.x - this.z.x) * k, n.y - (g.y - this.z.y) * k);
        g.x = n.x; g.y = n.y; g.d = n.d; return;
      }
      if (g.type === 'draw') { for (const c of e.getCoalescedEvents?.() || [e]) this.moveStroke(pos(c)); if (!e.getCoalescedEvents?.().length) this.moveStroke(p); return; }
      const dx = p.x - g.x, dy = p.y - g.y;
      if (e.timeStamp > g.lt) { g.vx = .6 * g.vx + .4 * (p.x - g.lx) / (e.timeStamp - g.lt); g.lx = p.x; g.lt = e.timeStamp; }
      if (g.type === 'wait' && Math.hypot(dx, dy) > 9) {
        if (this.z.s > 1) g.type = 'pan';
        else if (Math.abs(dx) > Math.abs(dy)) {
          g.sign = Math.sign(dx); g.dir = g.sign * (this.opt.invert ? -1 : 1);
          g.type = this.startFlip(g.dir, g.y) ? 'flip' : 'dead';
          if (g.type === 'dead') this.cb.edge?.(g.dir);
        } else g.type = 'dead';
      }
      if (g.type === 'pan') this.setZoom(this.z.s, g.zx + dx, g.zy + dy);
      if (g.type === 'flip' && this.flip) {
        const f = this.flip, room = f.mode === 'slide' ? this.W : Math.max(this.W * .45, g.sign > 0 ? this.W - g.x : g.x);
        f.prog = clamp(dx * g.sign / room, 0, 1);
        f.tilt = -((p.y / this.H - .5) * .6);
        if (!g.q) { g.q = 1; const me = g; requestAnimationFrame(() => { me.q = 0; if (this.flip === f) this.drawFlip(); }); }
      }
    });
    const up = e => {
      if (!P.has(e.pointerId)) return;
      const p = P.get(e.pointerId); P.delete(e.pointerId);
      if (!g) return;
      if (g.type === 'pinch') { if (!P.size) { g = null; this.settleZoom(); } return; }
      const G = g; g = null;
      if (G.type === 'draw') return e.type === 'pointercancel' ? this.cancelStroke() : this.endStroke();
      if (G.type === 'flip' && this.flip) {
        const v = e.timeStamp - G.lt > 80 ? 0 : G.vx * G.sign;
        return this.release(e.type !== 'pointercancel' && (v > .35 || (this.flip.prog > .32 && v > -.25)), v);
      }
      if (G.type === 'wait' && e.type === 'pointerup' && e.timeStamp - G.t < 450) {
        const f = p.x / this.W;
        if (this.z.s === 1 && !this.tool.mode && (f < .2 || f > .8)) return this.step((f < .2 ? 1 : -1) * (this.opt.invert ? -1 : 1) );
        if (e.timeStamp - lastTap < 300) { clearTimeout(tapTimer); lastTap = 0; this.toggleZoom(p.x, p.y); }
        else { lastTap = e.timeStamp; tapTimer = setTimeout(() => this.cb.tap?.(), 260); }
      }
    };
    el.addEventListener('pointerup', up); el.addEventListener('pointercancel', up);
    el.addEventListener('wheel', e => {
      e.preventDefault(); if (!this.doc) return;
      if (e.ctrlKey) { const p = pos(e); this.zoomAt(this.z.s * Math.exp(-e.deltaY / 200), p.x, p.y); this.settleZoom(); }
      else if (this.z.s > 1) this.setZoom(this.z.s, this.z.x - e.deltaX, this.z.y - e.deltaY);
      else if (!this.flip && Math.abs(e.deltaY) > 8) this.step(e.deltaY > 0 ? 1 : -1);
    }, { passive: false });
    el.addEventListener('contextmenu', e => e.preventDefault());
  }

  // ---------- القلم والتظليل ----------
  hitPage(p) {
    const o = this.el.getBoundingClientRect();
    for (const s of ['right', 'left']) {
      const c = this.layers[0].el.querySelector(`[data-side=${s}]`); if (!c) continue;
      const r = c.getBoundingClientRect(), x = r.left - o.left, y = r.top - o.top;
      if (p.x >= x && p.x <= x + r.width && p.y >= y && p.y <= y + r.height) return { p: +c.dataset.p, x, y, w: r.width, h: r.height };
    }
  }
  beginStroke(p) {
    const t = this.hitPage(p); this.st = null;
    if (!t) return;
    const T = this.tool;
    this.st = { t, mode: T.mode, s: { tool: T.mode, color: T.color, w: T.mode === 'hl' ? [.018, .028, .042][T.width - 1] : [.0022, .004, .0075][T.width - 1], pts: [] } };
    if (T.mode === 'erase') this.st.before = (this.strokes.get(t.p) || []).slice();
    this.moveStroke(p);
  }
  moveStroke(p) {
    const S = this.st; if (!S) return;
    const { t } = S, x = clamp((p.x - t.x) / t.w, 0, 1), y = clamp((p.y - t.y) / t.h, 0, 1);
    if (S.mode === 'erase') return this.erase(t, x, y);
    const a = S.s.pts, n = a.length;
    if (n && Math.hypot((a[n - 2] - x) * t.w, (a[n - 1] - y) * t.h) < 1.2) return;
    a.push(+x.toFixed(5), +y.toFixed(5));
    if (!S.q) { S.q = 1; requestAnimationFrame(() => { S.q = 0; if (this.st === S) this.drawLive(); }); }
  }
  drawLive() {
    const g = this.live.getContext('2d'), { t, s } = this.st;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.live.width, this.live.height);
    g.setTransform(this.dpr, 0, 0, this.dpr, t.x * this.dpr, t.y * this.dpr);
    drawStroke(g, s, t.w, t.h, false, true);
  }
  clearLive() { const g = this.live.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, this.live.width, this.live.height); }
  erase(t, x, y) {
    const list = this.strokes.get(t.p); if (!list?.length) return;
    const near = s => {
      const lim = 11 + s.w * t.w / 2, a = s.pts;
      for (let i = 0; i < a.length; i += 2) {
        const x0 = a[i], y0 = a[i + 1], x1 = a[i + 2] ?? x0, y1 = a[i + 3] ?? y0;
        const vx = (x1 - x0) * t.w, vy = (y1 - y0) * t.h, wx = (x - x0) * t.w, wy = (y - y0) * t.h;
        const k = clamp((wx * vx + wy * vy) / (vx * vx + vy * vy || 1), 0, 1);
        if (Math.hypot(wx - vx * k, wy - vy * k) < lim) return true;
      }
    };
    const keep = list.filter(s => !near(s));
    if (keep.length !== list.length) { this.strokes.set(t.p, keep); this.compose(this.entry(t.p)); }
  }
  endStroke() {
    const S = this.st; this.st = null; if (!S) return;
    const p = S.t.p, cur = this.strokes.get(p) || [];
    if (S.mode === 'erase') {
      if (cur.length !== S.before.length) this.commit(p, S.before);
      return;
    }
    const a = S.s.pts;
    if (S.mode === 'hl' && a.length > 4) { // استقامة تلقائية عند التظليل الأفقي
      const xs = a.filter((_, i) => !(i % 2)), ys = a.filter((_, i) => i % 2);
      const w = (Math.max(...xs) - Math.min(...xs)) * S.t.w, h = (Math.max(...ys) - Math.min(...ys)) * S.t.h;
      if (h < Math.max(14, w * .18)) { const y = ys.reduce((m, v) => m + v, 0) / ys.length; S.s.pts = [Math.min(...xs), y, Math.max(...xs), y]; }
    }
    this.strokes.set(p, [...cur, S.s]);
    this.compose(this.entry(p));
    this.clearLive();
    this.commit(p, cur);
  }
  cancelStroke() {
    const S = this.st; this.st = null; this.clearLive();
    if (S?.before) { this.strokes.set(S.t.p, S.before); this.compose(this.entry(S.t.p)); }
  }
  commit(p, before) { this.undoStack.push([p, before]); if (this.undoStack.length > 60) this.undoStack.shift(); this.cb.ink?.(p, this.strokes.get(p)); this.prewarm(); }
  undo() {
    const u = this.undoStack.pop(); if (!u) return;
    this.strokes.set(u[0], u[1]); this.compose(this.entry(u[0])); this.cb.ink?.(u[0], u[1]);
    if (!this.visible.includes(u[0])) this.go(u[0]);
  }
  showHit(h) {
    const old = this.hits; this.hits = h;
    if (old && this.cache.has(old.p)) this.compose(this.cache.get(old.p));
    if (h && this.cache.has(h.p)) this.compose(this.cache.get(h.p));
  }
  set(k, v) {
    this.opt[k] = v; if (!this.doc) return;
    if (k === 'layout') this.layout(); else { this.refresh(); this.pump(); }
  }
}

function applyTheme(c, theme) {
  if (theme === 'white') return c;
  const o = document.createElement('canvas'); o.width = c.width; o.height = c.height;
  const g = o.getContext('2d', { alpha: false });
  if (theme === 'sepia') {
    g.drawImage(c, 0, 0); g.globalCompositeOperation = 'multiply'; g.fillStyle = THEMES.sepia.css; g.fillRect(0, 0, o.width, o.height);
  } else { // ليلي: عكس الإضاءة مع الحفاظ على الألوان
    if ('filter' in g) { g.filter = 'invert(1) hue-rotate(180deg)'; g.drawImage(c, 0, 0); g.filter = 'none'; }
    else { g.drawImage(c, 0, 0); g.globalCompositeOperation = 'difference'; g.fillStyle = '#fff'; g.fillRect(0, 0, o.width, o.height); }
    g.globalCompositeOperation = 'multiply'; g.fillStyle = '#d3cdc0'; g.fillRect(0, 0, o.width, o.height);
    g.globalCompositeOperation = 'screen'; g.fillStyle = THEMES.night.css; g.fillRect(0, 0, o.width, o.height);
  }
  c.width = c.height = 0;
  return o;
}
function drawStroke(g, s, w, h, dark, live) {
  const a = s.pts; if (!a.length) return;
  g.save(); g.beginPath(); g.lineJoin = 'round'; g.lineCap = s.tool === 'hl' ? 'butt' : 'round';
  g.lineWidth = s.w * w; g.strokeStyle = dark && s.color === '#1b1d21' ? '#ece8df' : s.color;
  if (s.tool === 'hl') { if (live || dark) g.globalAlpha = .4; else g.globalCompositeOperation = 'multiply'; }
  g.moveTo(a[0] * w, a[1] * h);
  if (a.length === 2) g.lineTo(a[0] * w + .1, a[1] * h);
  for (let i = 2; i < a.length - 2; i += 2) g.quadraticCurveTo(a[i] * w, a[i + 1] * h, (a[i] + a[i + 2]) / 2 * w, (a[i + 1] + a[i + 3]) / 2 * h);
  if (a.length > 2) g.lineTo(a.at(-2) * w, a.at(-1) * h);
  g.stroke(); g.restore();
}
