const pdfjsLib = window.pdfjsLib;

pdfjsLib.GlobalWorkerOptions.workerSrc =
"https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/4.10.38/pdf.worker.min.mjs";

const $ = (id) => document.getElementById(id);
const fileInput = $("fileInput"), spread = $("spread");
const leftCanvas = $("leftCanvas"), rightCanvas = $("rightCanvas");
const leftSlot = $("leftSlot"), rightSlot = $("rightSlot");
const status = $("pageStatus"), empty = $("emptyState");
const prevBtn = $("prevBtn"), nextBtn = $("nextBtn");
const loading = $("loading"), errorBox = $("error");

let pdf = null, current = 1, zoom = 1, renderToken = 0, currentName = "";
let touchStartX = null, touchStartY = null, resizeTimer = null;

function isNarrow() { return window.matchMedia("(max-width: 650px)").matches; }
function pageCountLabel() {
  if (!pdf) return "لا يوجد ملف";
  const end = Math.min(current + (isNarrow() ? 0 : 1), pdf.numPages);
  return `${current}${end !== current ? "–" + end : ""} / ${pdf.numPages}`;
}
function updateControls() {
  status.textContent = pageCountLabel();
  prevBtn.disabled = !pdf || current <= 1;
  nextBtn.disabled = !pdf || current >= pdf.numPages;
  $("zoomIn").disabled = !$("zoomOut").disabled = !pdf;
}
function showError(message) {
  errorBox.textContent = message;
  errorBox.hidden = false;
  setTimeout(() => errorBox.hidden = true, 5000);
}
async function renderOne(pageNumber, canvas, slot, token) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (pageNumber > pdf.numPages) {
    canvas.width = canvas.height = 1;
    canvas.style.visibility = "hidden";
    return;
  }
  canvas.style.visibility = "visible";
  const page = await pdf.getPage(pageNumber);
  const base = page.getViewport({ scale: 1 });
  const availableW = Math.max(100, slot.clientWidth);
  const availableH = Math.max(100, slot.clientHeight);
  const fit = Math.min(availableW / base.width, availableH / base.height) * zoom;
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const viewport = page.getViewport({ scale: fit * dpr });
  if (token !== renderToken) return;
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  canvas.style.width = `${Math.floor(viewport.width / dpr)}px`;
  canvas.style.height = `${Math.floor(viewport.height / dpr)}px`;
  await page.render({ canvasContext: ctx, viewport }).promise;
}
async function renderSpread() {
  if (!pdf) return;
  const token = ++renderToken;
  loading.hidden = false;
  spread.hidden = false;
  empty.hidden = true;
  spread.classList.toggle("single", isNarrow());
  // In RTL book order: first page on the right, second page on the left.
  const leftPage = isNarrow() ? -1 : current + 1;
  const rightPage = current;
  try {
    await Promise.all([
      renderOne(leftPage, leftCanvas, leftSlot, token),
      renderOne(rightPage, rightCanvas, rightSlot, token)
    ]);
    if (token === renderToken) updateControls();
  } catch (e) {
    if (token === renderToken) showError("تعذر عرض الصفحة: " + (e?.message || e));
  } finally {
    if (token === renderToken) loading.hidden = true;
  }
}
async function openFile(file) {
  if (!file) return;
  if (file.type && file.type !== "application/pdf" && !file.name.toLowerCase().endsWith(".pdf")) {
    showError("يرجى اختيار ملف PDF.");
    return;
  }
  loading.hidden = false;
  try {
    const data = new Uint8Array(await file.arrayBuffer());
    pdf = await pdfjsLib.getDocument({ data }).promise;
    currentName = file.name;
    current = 1; zoom = 1;
    const saved = Number(localStorage.getItem("pdf-reader-page:" + currentName));
    if (saved >= 1 && saved <= pdf.numPages) current = saved;
    updateControls();
    await renderSpread();
  } catch (e) {
    pdf = null;
    showError("لم نتمكن من فتح الملف. قد يكون تالفاً أو محمياً بكلمة مرور.");
  } finally {
    loading.hidden = true;
  }
}
function goNext() {
  if (!pdf || current >= pdf.numPages) return;
  current += isNarrow() ? 1 : 2;
  saveAndRender();
}
function goPrev() {
  if (!pdf || current <= 1) return;
  current = Math.max(1, current - (isNarrow() ? 1 : 2));
  saveAndRender();
}
function saveAndRender() {
  if (currentName) localStorage.setItem("pdf-reader-page:" + currentName, String(current));
  renderSpread();
}
fileInput.addEventListener("change", e => openFile(e.target.files?.[0]));
prevBtn.addEventListener("click", goPrev);
nextBtn.addEventListener("click", goNext);
$("zoomIn").addEventListener("click", () => { zoom = Math.min(2.5, zoom + .15); renderSpread(); });
$("zoomOut").addEventListener("click", () => { zoom = Math.max(.6, zoom - .15); renderSpread(); });
$("fullscreenBtn").addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) await document.documentElement.requestFullscreen();
    else await document.exitFullscreen();
  } catch { showError("وضع ملء الشاشة غير متاح في هذا المتصفح."); }
});
$("reader").addEventListener("touchstart", e => {
  if (e.touches.length === 1) {
    touchStartX = e.touches[0].clientX;
    touchStartY = e.touches[0].clientY;
  }
}, { passive: true });
$("reader").addEventListener("touchend", e => {
  if (touchStartX === null || !pdf) return;
  const dx = e.changedTouches[0].clientX - touchStartX;
  const dy = e.changedTouches[0].clientY - touchStartY;
  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy) * 1.25) {
    // RTL: swipe left advances to the next spread.
    if (dx < 0) goNext(); else goPrev();
  }
  touchStartX = touchStartY = null;
}, { passive: true });
window.addEventListener("keydown", e => {
  if (e.key === "ArrowLeft") goNext();
  if (e.key === "ArrowRight") goPrev();
});
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => renderSpread(), 180);
});
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}
