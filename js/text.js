// البحث العربي: تجاهل التشكيل وتوحيد الهمزات والتاء المربوطة والأرقام
const MAP = { 'أ':'ا','إ':'ا','آ':'ا','ٱ':'ا','ى':'ي','ی':'ي','ئ':'ي','ؤ':'و','ة':'ه','ک':'ك' };
const DROP = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/;
function normChar(c) {
  let o = '';
  for (const x of c.normalize('NFKC').toLowerCase()) {
    if (DROP.test(x)) continue;
    const k = x.charCodeAt(0);
    if (k >= 0x660 && k <= 0x669) o += k - 0x660;
    else if (k >= 0x6F0 && k <= 0x6F9) o += k - 0x6F0;
    else o += MAP[x] ?? (/\s/.test(x) ? ' ' : x);
  }
  return o;
}
export const normalize = s => [...s].map(normChar).join('').replace(/ +/g, ' ').trim();

// كثير من ملفات PDF العربية تخزّن الحروف بترتيب بصري مفكك، لذلك نعيد بناء كل سطر من مواضع الحروف
const RTL = /[\u0590-\u08FF\uFB1D-\uFDFF\uFE70-\uFEFC]/, LTR = /[A-Za-z0-9\u0660-\u0669\u06F0-\u06F9]/;
function toLines(items) {
  const lines = [];
  for (const it of items) {
    // إهمال المسافات والحركات المنفصلة؛ المسافات تُستنتج من الفراغ بين الحروف
    if (![...it.str].some(c => normChar(c).trim() && c !== '\0') || it.width < .3) continue;
    const [a, b, , , x, y] = it.transform, h = it.height || Math.hypot(a, b) || 10;
    const o = { str: it.str.replace(/\0/g, ''), x, y, w: it.width, h, rtl: RTL.test(it.str) };
    let L = null;
    for (let i = lines.length - 1; i >= 0 && i > lines.length - 40; i--) if (Math.abs(lines[i].y - y) < Math.max(h, lines[i].h) * .35) { L = lines[i]; break; }
    if (L) L.items.push(o); else lines.push({ y, h, items: [o] });
  }
  for (const L of lines) {
    if (!L.items.some(i => i.rtl)) { L.items.sort((a, b) => a.x - b.x); continue; }
    const s = L.items.sort((a, b) => b.x - a.x);
    for (let i = 0; i < s.length; i++) { // الأرقام واللاتيني تُقرأ من اليسار
      if (s[i].rtl || !LTR.test(s[i].str)) continue;
      let j = i, k = i;
      while (++k < s.length && !s[k].rtl) if (LTR.test(s[k].str)) j = k;
      s.splice(i, j - i + 1, ...s.slice(i, j + 1).reverse()); i = j;
    }
  }
  return lines;
}

// يبني نصًا موحدًا للصفحة مع موضع كل حرف
export async function pageText(doc, n) {
  const page = await doc.getPage(n);
  const vp = page.getViewport({ scale: 1 });
  const { items } = await page.getTextContent();
  let text = '', raw = '';
  const at = [], rawAt = [], boxes = [];
  const space = () => { if (text && !text.endsWith(' ')) { text += ' '; at.push(null); rawAt.push(raw.length); } if (raw && !raw.endsWith(' ')) raw += ' '; };
  for (const L of toLines(items.filter(i => i.str))) {
    let prev = null;
    for (const it of L.items) {
      if (prev && Math.max(it.x - prev.x - prev.w, prev.x - it.x - it.w) > it.h * .13) space();
      prev = it;
      const p = vp.convertToViewportPoint(it.x, it.y - it.h * .28), q = vp.convertToViewportPoint(it.x + it.w, it.y + it.h * .92);
      const bi = boxes.push({ x: Math.min(p[0], q[0]) / vp.width, y: Math.min(p[1], q[1]) / vp.height,
        w: Math.abs(q[0] - p[0]) / vp.width, h: Math.abs(q[1] - p[1]) / vp.height, rtl: it.rtl }) - 1;
      const chars = [...it.str];
      chars.forEach((c, i) => {
        for (const x of normChar(c)) {
          if (x === ' ') { space(); continue; }
          text += x; at.push([bi, i / chars.length, (i + 1) / chars.length]); rawAt.push(raw.length);
        }
        if (/\S/.test(c)) raw += c.normalize('NFKC').trim();
      });
    }
    space();
  }
  return { text, raw, at, rawAt, boxes };
}

const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
// «لا» قد تُخزَّن «ال»، وبعض الخطوط تعكس حرفي الالتصاق (صغير ← صغري)
const loose = w => esc(w).replace(/لا/g, '(?:لا|ال)');
function pattern(w, fuzzy) {
  if (!fuzzy || w.length < 2) return loose(w);
  const v = new Set([w]);
  for (let i = 0; i < w.length - 1; i++) v.add(w.slice(0, i) + w[i + 1] + w[i] + w.slice(i + 2));
  return '(?:' + [...v].map(loose).join('|') + ')';
}
export function findIn(pt, q, fuzzy) {
  const words = normalize(q).split(' ').filter(Boolean);
  if (!words.length) return [];
  const re = new RegExp(words.map(w => pattern(w, fuzzy)).join('[\\s:.,،؛!؟()«»"-]*'), 'g');
  const out = [];
  let m;
  while ((m = re.exec(pt.text))) {
    const s = m.index, e = s + m[0].length;
    const parts = new Map();
    for (let i = s; i < e; i++) {
      const a = pt.at[i]; if (!a) continue;
      const r = parts.get(a[0]) || [1, 0];
      parts.set(a[0], [Math.min(r[0], a[1]), Math.max(r[1], a[2])]);
    }
    const rects = [...parts].map(([bi, [f0, f1]]) => {
      const b = pt.boxes[bi];
      return { x: b.x + b.w * (b.rtl ? 1 - f1 : f0), y: b.y, w: b.w * (f1 - f0), h: b.h };
    });
    const show = t => t.replace(/ا([أإآ])ل/g, 'ال$1').replace(/(^| )ال(?= )/g, '$1لا');
    const r0 = pt.rawAt[s], r1 = (pt.rawAt[e - 1] ?? r0) + 1;
    out.push({ rects, before: show(pt.raw.slice(Math.max(0, r0 - 34), r0)), hit: show(pt.raw.slice(r0, r1)), after: show(pt.raw.slice(r1, r1 + 34)) });
  }
  return out;
}
