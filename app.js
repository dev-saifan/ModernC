import * as pdfjsLib from "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs";

pdfjsLib.GlobalWorkerOptions.workerSrc =
  "https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs";

const PDF_URL = "modernC.pdf";

const viewer = document.getElementById("viewer");
const statusEl = document.getElementById("status");
const sidebar = document.getElementById("sidebar");
const backdrop = document.getElementById("backdrop");
const toggleSidebarBtn = document.getElementById("toggleSidebar");
const closeSidebarBtn = document.getElementById("closeSidebar");
const outlineList = document.getElementById("outlineList");

const prevBtn = document.getElementById("prevPage");
const nextBtn = document.getElementById("nextPage");
const pageInput = document.getElementById("pageInput");
const pageCountEl = document.getElementById("pageCount");
const zoomInBtn = document.getElementById("zoomIn");
const zoomOutBtn = document.getElementById("zoomOut");
const fitWidthBtn = document.getElementById("fitWidth");
const zoomLabel = document.getElementById("zoomLabel");

let pdfDoc = null;
let currentPage = 1;
let zoomMode = "fit"; // "fit" | "manual"
let manualScale = 1.25;
let pageMeta = [];
let outlineButtons = [];
let renderToken = 0;

function isMobileDrawer() {
  return window.matchMedia("(max-width: 768px)").matches;
}

function setSidebarOpen(open) {
  sidebar.classList.toggle("closed", !open);
  toggleSidebarBtn.setAttribute("aria-expanded", String(open));
  backdrop.hidden = !(open && isMobileDrawer());
}

// Start closed on phones, open on desktop
setSidebarOpen(!isMobileDrawer());

toggleSidebarBtn.addEventListener("click", () => {
  setSidebarOpen(sidebar.classList.contains("closed"));
});
closeSidebarBtn.addEventListener("click", () => setSidebarOpen(false));
backdrop.addEventListener("click", () => setSidebarOpen(false));

function getTargetScale(baseViewport) {
  if (zoomMode === "fit") {
    const availableWidth = Math.max(240, viewer.clientWidth - 24);
    return availableWidth / baseViewport.width;
  }
  return manualScale;
}

function updateZoomLabel(sampleScale) {
  zoomLabel.textContent = zoomMode === "fit"
    ? "Fit"
    : `${Math.round(sampleScale * 100)}%`;
}

function highlightOutline(pageNum) {
  let activeBtn = null;
  for (const item of outlineButtons) {
    const isMatch = item.page <= pageNum;
    if (isMatch) activeBtn = item;
    item.btn.classList.remove("active");
  }
  if (activeBtn) {
    activeBtn.btn.classList.add("active");
  }
}

function updateControls() {
  const ready = Boolean(pdfDoc);
  prevBtn.disabled = !ready || currentPage <= 1;
  nextBtn.disabled = !ready || currentPage >= pdfDoc.numPages;
  pageInput.disabled = !ready;
  zoomInBtn.disabled = !ready;
  zoomOutBtn.disabled = !ready;
  fitWidthBtn.disabled = !ready;
  if (ready) {
    pageInput.value = String(currentPage);
    highlightOutline(currentPage);
  }
}

async function renderPage(entry, token) {
  const scale = getTargetScale(entry.baseViewport);
  const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
  const renderKey = `${scale.toFixed(3)}@${dpr}`;

  entry.shell.style.width = `${Math.floor(entry.baseViewport.width * scale)}px`;
  entry.shell.style.height = `${Math.floor(entry.baseViewport.height * scale)}px`;

  if (entry.renderedKey === renderKey || entry.rendering) return;
  entry.rendering = true;

  try {
    const page = await pdfDoc.getPage(entry.num);
    if (token !== renderToken) return;

    const viewport = page.getViewport({ scale });
    const canvas = entry.canvas;
    const ctx = canvas.getContext("2d", { alpha: false });

    canvas.width = Math.floor(viewport.width * dpr);
    canvas.height = Math.floor(viewport.height * dpr);

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    await page.render({ canvasContext: ctx, viewport }).promise;

    if (token === renderToken) {
      entry.renderedKey = renderKey;
    }
  } finally {
    entry.rendering = false;
  }
}

function renderVisiblePages() {
  if (!pdfDoc) return;
  const token = renderToken;
  const vRect = viewer.getBoundingClientRect();
  const buffer = vRect.height * 0.9;

  let closestPage = currentPage;
  let closestDist = Infinity;

  for (const entry of pageMeta) {
    const r = entry.shell.getBoundingClientRect();
    const dist = Math.abs(r.top - vRect.top);
    if (dist < closestDist) {
      closestDist = dist;
      closestPage = entry.num;
    }

    const nearViewport = r.bottom >= vRect.top - buffer && r.top <= vRect.bottom + buffer;
    if (nearViewport) {
      renderPage(entry, token);
    }
  }

  if (closestPage !== currentPage) {
    currentPage = closestPage;
    updateControls();
  }
}

function relayoutAll() {
  if (!pageMeta.length) return;
  const sampleScale = getTargetScale(pageMeta[0].baseViewport);
  manualScale = sampleScale;
  updateZoomLabel(sampleScale);

  for (const entry of pageMeta) {
    const scale = getTargetScale(entry.baseViewport);
    entry.shell.style.width = `${Math.floor(entry.baseViewport.width * scale)}px`;
    entry.shell.style.height = `${Math.floor(entry.baseViewport.height * scale)}px`;
  }
  renderToken++;
  renderVisiblePages();
}

function goToPage(num) {
  if (!pdfDoc) return;
  const clamped = Math.max(1, Math.min(pdfDoc.numPages, num));
  currentPage = clamped;
  updateControls();
  const target = pageMeta[clamped - 1];
  if (target) {
    target.shell.scrollIntoView({ behavior: "auto", block: "start" });
    renderVisiblePages();
  }
}

async function resolveDestPage(dest) {
  if (!dest) return null;
  const explicitDest = typeof dest === "string"
    ? await pdfDoc.getDestination(dest)
    : dest;
  if (!Array.isArray(explicitDest) || !explicitDest.length) return null;

  const ref = explicitDest[0];
  if (typeof ref === "number") return ref + 1;
  if (ref && typeof ref === "object") {
    const pageIndex = await pdfDoc.getPageIndex(ref);
    return pageIndex + 1;
  }
  return null;
}

async function buildOutlineNodes(items, container) {
  for (const node of items) {
    const group = document.createElement("div");
    group.className = "outline-group";

    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = "outline-item";
    btn.textContent = node.title || "Untitled";

    const pageNum = await resolveDestPage(node.dest);
    if (pageNum) {
      outlineButtons.push({ page: pageNum, btn });
      btn.addEventListener("click", () => {
        goToPage(pageNum);
        if (isMobileDrawer()) setSidebarOpen(false);
      });
    } else {
      btn.disabled = true;
    }

    group.appendChild(btn);

    if (Array.isArray(node.items) && node.items.length > 0) {
      const children = document.createElement("div");
      children.className = "outline-children";
      await buildOutlineNodes(node.items, children);
      group.appendChild(children);
    }

    container.appendChild(group);
  }
}

async function loadOutline() {
  try {
    const outline = await pdfDoc.getOutline();
    outlineList.innerHTML = "";
    outlineButtons = [];

    if (!outline || outline.length === 0) {
      outlineList.innerHTML = `<p class="sidebar-note">No embedded chapter outline found in this PDF.</p>`;
      return;
    }

    await buildOutlineNodes(outline, outlineList);
    highlightOutline(currentPage);
  } catch {
    outlineList.innerHTML = `<p class="sidebar-note">Could not load outline.</p>`;
  }
}

prevBtn.addEventListener("click", () => goToPage(currentPage - 1));
nextBtn.addEventListener("click", () => goToPage(currentPage + 1));

pageInput.addEventListener("change", () => {
  const val = parseInt(pageInput.value, 10);
  if (!Number.isNaN(val)) goToPage(val);
});

zoomInBtn.addEventListener("click", () => {
  zoomMode = "manual";
  manualScale = Math.min(3.0, (pageMeta[0] ? getTargetScale(pageMeta[0].baseViewport) : manualScale) + 0.25);
  relayoutAll();
});

zoomOutBtn.addEventListener("click", () => {
  zoomMode = "manual";
  manualScale = Math.max(0.5, (pageMeta[0] ? getTargetScale(pageMeta[0].baseViewport) : manualScale) - 0.25);
  relayoutAll();
});

fitWidthBtn.addEventListener("click", () => {
  zoomMode = "fit";
  relayoutAll();
});

let scrollRaf = 0;
viewer.addEventListener("scroll", () => {
  if (scrollRaf) return;
  scrollRaf = requestAnimationFrame(() => {
    scrollRaf = 0;
    renderVisiblePages();
  });
}, { passive: true });

let resizeTimer = 0;
window.addEventListener("resize", () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    backdrop.hidden = !(!sidebar.classList.contains("closed") && isMobileDrawer());
    if (zoomMode === "fit") relayoutAll();
  }, 120);
});

try {
  const loadingTask = pdfjsLib.getDocument(PDF_URL);
  pdfDoc = await loadingTask.promise;

  pageCountEl.textContent = String(pdfDoc.numPages);
  pageInput.max = String(pdfDoc.numPages);
  statusEl.remove();

  const fragment = document.createDocumentFragment();
  for (let num = 1; num <= pdfDoc.numPages; num++) {
    const page = await pdfDoc.getPage(num);
    const baseViewport = page.getViewport({ scale: 1 });

    const shell = document.createElement("div");
    shell.className = "page-shell";
    shell.dataset.page = String(num);

    const canvas = document.createElement("canvas");
    shell.appendChild(canvas);
    fragment.appendChild(shell);

    pageMeta.push({
      num,
      shell,
      canvas,
      baseViewport,
      renderedKey: null,
      rendering: false,
    });
  }

  viewer.appendChild(fragment);
  updateControls();
  relayoutAll();
  await loadOutline();
} catch (err) {
  outlineList.innerHTML = `<p class="sidebar-note">Outline unavailable.</p>`;
  statusEl.innerHTML = `
    Could not render <code>modernC.pdf</code> inline.<br>
    <a href="${PDF_URL}" download>Download modernC.pdf</a>
  `;
  console.error(err);
}
