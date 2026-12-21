// التخزين المحلي: بيانات الكتب في IndexedDB، والملفات نفسها في OPFS (لا تُحمَّل في الذاكرة)
const DB = 'arabic-pdf-reader';
let dbp;
function open() {
  return dbp ||= new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('books', { keyPath: 'id' });
      d.createObjectStore('ink');    // المفتاح: [id, page]
      d.createObjectStore('blobs');  // بديل عند غياب OPFS
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function tx(store, mode, fn) {
  const d = await open();
  return new Promise((res, rej) => {
    const t = d.transaction(store, mode);
    const rq = fn(t.objectStore(store));
    t.oncomplete = () => res(rq?.result);
    t.onerror = t.onabort = () => rej(t.error);
  });
}

export const books = {
  all: () => tx('books', 'readonly', s => s.getAll()),
  get: id => tx('books', 'readonly', s => s.get(id)),
  put: b => tx('books', 'readwrite', s => s.put(b)),
};

const range = id => IDBKeyRange.bound([id], [id, []]);
export const ink = {
  // يعيد خريطة: رقم الصفحة ← الخطوط
  async load(id) {
    const [keys, vals] = await Promise.all([
      tx('ink', 'readonly', s => s.getAllKeys(range(id))),
      tx('ink', 'readonly', s => s.getAll(range(id))),
    ]);
    return new Map(keys.map((k, i) => [k[1], vals[i]]));
  },
  save: (id, page, strokes) => tx('ink', 'readwrite', s =>
    strokes?.length ? s.put(strokes, [id, page]) : s.delete([id, page])),
};

async function dir() {
  try {
    const root = await navigator.storage.getDirectory();
    return await root.getDirectoryHandle('books', { create: true });
  } catch { return null; }
}

export async function saveFile(id, file, onProgress) {
  const d = await dir();
  if (d) {
    let w;
    try {
      const h = await d.getFileHandle(id, { create: true });
      w = await h.createWritable();
      let done = 0;
      const rd = file.stream().getReader();
      for (;;) {
        const { value, done: end } = await rd.read();
        if (end) break;
        await w.write(value);
        done += value.byteLength;
        onProgress?.(done / file.size);
      }
      await w.close();
      return;
    } catch (e) {
      try { await w?.abort(); } catch {}
      try { await d.removeEntry(id); } catch {}
      if (e.name === 'QuotaExceededError') throw e;
    }
  }
  await tx('blobs', 'readwrite', s => s.put(file, id));
}

export async function getFile(id) {
  const d = await dir();
  if (d) try { return await (await d.getFileHandle(id)).getFile(); } catch {}
  return tx('blobs', 'readonly', s => s.get(id));
}

export async function removeBook(id) {
  const d = await dir();
  if (d) try { await d.removeEntry(id); } catch {}
  await tx('blobs', 'readwrite', s => s.delete(id));
  await tx('ink', 'readwrite', s => s.delete(range(id)));
  await tx('books', 'readwrite', s => s.delete(id));
}
