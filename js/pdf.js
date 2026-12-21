// فتح ملفات PDF بالقراءة الجزئية: لا يُقرأ من الملف إلا ما تحتاجه الصفحة المعروضة
import * as lib from '../vendor/pdfjs/pdf.min.mjs';
const base = new URL('../vendor/pdfjs/', import.meta.url).href;
lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
lib.GlobalWorkerOptions.rendererSrc = base + 'pdf.renderer.min.mjs';

class FileRange extends lib.PDFDataRangeTransport {
  constructor(file) { super(file.size, null); this.file = file; }
  requestDataRange(begin, end) {
    this.file.slice(begin, end).arrayBuffer()
      .then(b => this.onDataRange(begin, new Uint8Array(b)));
  }
}

export function openPdf(file, askPassword) {
  const task = lib.getDocument({
    range: new FileRange(file),
    rangeChunkSize: 262144, disableAutoFetch: true, disableStream: true,
    cMapUrl: base + 'cmaps/', standardFontDataUrl: base + 'standard_fonts/',
    wasmUrl: base + 'wasm/', iccUrl: base + 'iccs/',
  });
  task.onPassword = async (update, reason) => {
    const p = await askPassword(reason === lib.PasswordResponses.INCORRECT_PASSWORD);
    p == null ? task.destroy() : update(p);
  };
  return task.promise.then(doc => { doc._task = task; return doc; });
}
