
(() => {
"use strict";

const $ = id => document.getElementById(id);

const fileInput = $("fileInput");
const spread = $("spread");
const empty = $("emptyState");
const loading = $("loading");
const errorBox = $("error");
const status = $("pageStatus");

const leftCanvas = $("leftCanvas");
const rightCanvas = $("rightCanvas");
const leftSlot = $("leftSlot");
const rightSlot = $("rightSlot");

const prevBtn = $("prevBtn");
const nextBtn = $("nextBtn");

let pdf = null;
let pdfjsLib = null;
let current = 1;
let zoom = 1;
let token = 0;
let currentName = "";
let workerURL = "";

const narrow = () => matchMedia("(max-width:650px)").matches;

function message(text) {
  errorBox.textContent = text;
  errorBox.hidden = false;
}

function loadScript(url) {
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = url;
    script.onload = resolve;
    script.onerror = () => reject(new Error("فشل تحميل: " + url));
    document.head.appendChild(script);
  });
}

async function loadPDFEngine() {
  if (window.pdfjsLib) {
    pdfjsLib = window.pdfjsLib;
    workerURL =
      "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
    pdfjsLib.GlobalWorkerOptions.workerSrc = workerURL;
    return;
  }

  const sources = [
    {
      js: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.min.js",
      worker: "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js"
    },
    {
      js: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.min.js",
      worker: "https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js"
    }
  ];

  for (const source of sources) {
    try {
      await loadScript(source.js);

      if (window.pdfjsLib) {
        pdfjsLib = window.pdfjsLib;
        workerURL = source.worker;
        pdfjsLib.GlobalWorkerOptions.workerSrc = workerURL;
        return;
      }
    } catch (e) {
      console.warn(e);
    }
  }

  throw new Error(
    "تعذر تحميل محرك PDF.js. تحقق من اتصال الإنترنت أو حجب مواقع المكتبات."
  );
}

function controls() {
  if (!pdf) return;

  const end = Math.min(
    current + (narrow() ? 0 : 1),
    pdf.numPages
  );

  status.textContent =
    `${current}${end !== current ? "–" + end : ""} / ${pdf.numPages}`;

  prevBtn.disabled = current <= 1;
  nextBtn.disabled = current >= pdf.numPages;

  $("zoomIn").disabled = false;
  $("zoomOut").disabled = false;
}

async function drawPage(number, canvas, slot, renderID) {
  const ctx = canvas.getContext("2d", { alpha: false });

  if (number < 1 || number > pdf.numPages) {
    canvas.width = 1;
    canvas.height = 1;
    canvas.style.visibility = "hidden";
    return;
  }

  const page = await pdf.getPage(number);

  if (renderID !== token) return;

  canvas.style.visibility = "visible";

  const base = page.getViewport({ scale: 1 });

  const width = Math.max(100, slot.clientWidth);
  const height = Math.max(100, slot.clientHeight);

  const scale = Math.min(
    width / base.width,
    height / base.height
  ) * zoom;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);

  const viewport = page.getViewport({
    scale: scale * dpr
  });

  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);

  canvas.style.width = `${viewport.width / dpr}px`;
  canvas.style.height = `${viewport.height / dpr}px`;

  await page.render({
    canvasContext: ctx,
    viewport
  }).promise;
}

async function renderPages() {
  if (!pdf) return;

  const renderID = ++token;

  loading.hidden = false;
  spread.hidden = false;
  empty.hidden = true;

  spread.classList.toggle("single", narrow());

  try {
    await Promise.all([
      drawPage(
        narrow() ? -1 : current + 1,
        leftCanvas,
        leftSlot,
        renderID
      ),
      drawPage(
        current,
        rightCanvas,
        rightSlot,
        renderID
      )
    ]);

    if (renderID === token) controls();

  } catch (e) {
    if (renderID === token) {
      message("خطأ أثناء عرض الصفحة: " + e.message);
    }
  } finally {
    if (renderID === token) loading.hidden = true;
  }
}

async function openFile(file) {
  if (!file) return;

  errorBox.hidden = true;

  status.textContent = "تم اختيار: " + file.name;
  loading.hidden = false;

  try {
    if (!pdfjsLib) {
      status.textContent = "جارٍ تحميل محرك القراءة...";
      await loadPDFEngine();
    }

    status.textContent = "جارٍ فتح الملف...";

    const buffer = await file.arrayBuffer();

    if (!buffer.byteLength) {
      throw new Error("الملف فارغ أو لم تتم قراءته.");
    }

    const data = new Uint8Array(buffer);

    const task = pdfjsLib.getDocument({
      data: data
    });

    pdf = await task.promise;

    currentName = file.name;
    current = 1;
    zoom = 1;

    try {
      const saved = Number(
        localStorage.getItem("pdf-reader-page:" + currentName)
      );

      if (saved >= 1 && saved <= pdf.numPages) {
        current = saved;
      }
    } catch (e) {}

    await renderPages();

    status.textContent =
      `${current} / ${pdf.numPages}`;

  } catch (e) {
    console.error("PDF ERROR:", e);

    pdf = null;

    message(
      "تعذر فتح الملف: " +
      (e.message || String(e))
    );

    status.textContent = "فشل فتح الملف";

  } finally {
    loading.hidden = true;
  }
}

function nextPage() {
  if (!pdf || current >= pdf.numPages) return;

  current = Math.min(
    pdf.numPages,
    current + (narrow() ? 1 : 2)
  );

  try {
    localStorage.setItem(
      "pdf-reader-page:" + currentName,
      String(current)
    );
  } catch (e) {}

  renderPages();
}

function previousPage() {
  if (!pdf || current <= 1) return;

  current = Math.max(
    1,
    current - (narrow() ? 1 : 2)
  );

  try {
    localStorage.setItem(
      "pdf-reader-page:" + currentName,
      String(current)
    );
  } catch (e) {}

  renderPages();
}

// File selection
fileInput.addEventListener("change", event => {
  const file = event.target.files[0];

  if (file) openFile(file);

  // Allow selecting the same file again.
  fileInput.value = "";
});

prevBtn.addEventListener("click", previousPage);
nextBtn.addEventListener("click", nextPage);

$("zoomIn").addEventListener("click", () => {
  if (!pdf) return;
  zoom = Math.min(2.5, zoom + 0.15);
  renderPages();
});

$("zoomOut").addEventListener("click", () => {
  if (!pdf) return;
  zoom = Math.max(0.6, zoom - 0.15);
  renderPages();
});

$("fullscreenBtn").addEventListener("click", async () => {
  try {
    if (!document.fullscreenElement) {
      await document.documentElement.requestFullscreen();
    } else {
      await document.exitFullscreen();
    }
  } catch (e) {
    message("تعذر تشغيل وضع ملء الشاشة.");
  }
});

// Swipe navigation
let startX = null;
let startY = null;

$("reader").addEventListener("touchstart", e => {
  if (e.touches.length !== 1) return;

  startX = e.touches[0].clientX;
  startY = e.touches[0].clientY;
}, { passive: true });

$("reader").addEventListener("touchend", e => {
  if (startX === null || !pdf) return;

  const dx = e.changedTouches[0].clientX - startX;
  const dy = e.changedTouches[0].clientY - startY;

  if (Math.abs(dx) > 55 && Math.abs(dx) > Math.abs(dy)) {
    dx < 0 ? nextPage() : previousPage();
  }

  startX = startY = null;
}, { passive: true });

window.addEventListener("keydown", e => {
  if (e.key === "ArrowLeft") nextPage();
  if (e.key === "ArrowRight") previousPage();
});

let resizeTimer;

window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(renderPages, 200);
});

// Initialize
updateInitialStatus();

function updateInitialStatus() {
  status.textContent = "لا يوجد ملف";
  prevBtn.disabled = true;
  nextBtn.disabled = true;
  $("zoomIn").disabled = true;
  $("zoomOut").disabled = true;
}

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(console.error);
  });
}

})();
