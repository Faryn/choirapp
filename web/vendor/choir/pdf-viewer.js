(function () {
  const PDFJS_VERSION = '6.5.438';
  let pdfjsPromise = null;
  let pdfJsLoader = null;
  const activeRenders = new WeakMap();

  function configure(options = {}) {
    pdfJsLoader = options.pdfJsLoader || pdfJsLoader;
    if (options.pdfJsLoader) pdfjsPromise = null;
  }

  async function loadPdfJs() {
    if (!pdfjsPromise) {
      const loader = pdfJsLoader || (() => import(`../pdfjs/pdf.min.mjs?v=${PDFJS_VERSION}`).then((pdfjs) => {
        pdfjs.GlobalWorkerOptions.workerSrc = `./vendor/pdfjs/pdf.worker.min.mjs?v=${PDFJS_VERSION}`;
        return pdfjs;
      }));
      pdfjsPromise = loader();
    }
    return pdfjsPromise;
  }

  function showMessage(container, message, className = 'message') {
    container.innerHTML = '';
    const div = document.createElement('div');
    div.className = className;
    div.textContent = message;
    container.appendChild(div);
  }

  async function loadDocument(source) {
    const pdfjs = await loadPdfJs();
    const params = source.data ? { data: source.data } : { url: source.url };
    return pdfjs.getDocument(params).promise;
  }

  function availableWidth(viewer, { minWidth = 280, padding = 20 } = {}) {
    return Math.max(minWidth, viewer.clientWidth - padding);
  }

  async function renderPage({
    pdfDocument,
    pageNo,
    container,
    viewer,
    minWidth = 280,
    padding = 20,
    canvasClass = 'score-page',
    clear = true,
    isCurrent = () => true,
  }) {
    const safePageNo = Math.max(1, Math.min(pageNo, pdfDocument.numPages));
    const page = await pdfDocument.getPage(safePageNo);
    if (!isCurrent()) return null;

    const width = availableWidth(viewer, { minWidth, padding });
    const viewport = page.getViewport({ scale: 1 });
    const cssScale = width / viewport.width;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const renderViewport = page.getViewport({ scale: cssScale * dpr });

    const canvas = document.createElement('canvas');
    canvas.className = canvasClass;
    canvas.width = Math.floor(renderViewport.width);
    canvas.height = Math.floor(renderViewport.height);
    canvas.style.width = `${Math.floor(viewport.width * cssScale)}px`;
    canvas.style.height = `${Math.floor(viewport.height * cssScale)}px`;
    if (clear) container.innerHTML = '';
    container.appendChild(canvas);

    await page.render({ canvasContext: canvas.getContext('2d'), viewport: renderViewport }).promise;
    return isCurrent()
      ? { canvas, pageNo: safePageNo, pageCount: pdfDocument.numPages, width }
      : null;
  }

  async function renderAllPages({
    url,
    dataLoader,
    container,
    viewer,
    minWidth = 280,
    padding = 20,
    messageClass = 'message',
    loadingMessage = 'Loading score...',
    errorMessage = 'Could not render the score here.',
    isCurrent = () => true,
    onPageRendered = () => {},
    onComplete = () => {},
    onError = () => {},
  }) {
    showMessage(container, loadingMessage, messageClass);
    try {
      const data = dataLoader ? await dataLoader(url) : null;
      if (!isCurrent()) return null;

      const pdfDocument = await loadDocument(data ? { data } : { url });
      if (!isCurrent()) return null;

      container.innerHTML = '';
      let lastResult = null;
      for (let pageNo = 1; pageNo <= pdfDocument.numPages; pageNo += 1) {
        if (!isCurrent()) return null;
        lastResult = await renderPage({
          pdfDocument,
          pageNo,
          container,
          viewer,
          minWidth,
          padding,
          clear: false,
          isCurrent,
        });
        if (!lastResult) return null;
        onPageRendered(lastResult);
      }
      onComplete({ pdfDocument, pageCount: pdfDocument.numPages, width: lastResult?.width || availableWidth(viewer, { minWidth, padding }) });
      return { pdfDocument, pageCount: pdfDocument.numPages, width: lastResult?.width || 0 };
    } catch (err) {
      console.warn('PDF.js score render failed', err);
      if (isCurrent()) {
        showMessage(container, errorMessage, messageClass);
        onError(err);
      }
      return null;
    }
  }

  function dispose(container) {
    const state = activeRenders.get(container);
    if (!state) return;
    state.cancelled = true;
    state.observer?.disconnect();
    if (state.pdfDocument?.destroy) void Promise.resolve(state.pdfDocument.destroy()).catch(() => {});
    activeRenders.delete(container);
  }

  async function renderVisiblePages({ url, dataLoader, container, viewer, minWidth = 280, padding = 20,
    messageClass = 'message', loadingMessage = 'Loading score...',
    errorMessage = 'Could not render the score here.', isCurrent = () => true,
    onPageRendered = () => {}, onComplete = () => {}, onError = () => {}, onSlotsReady = () => {},
  }) {
    dispose(container);
    const state = { cancelled: false, observer: null, pdfDocument: null };
    activeRenders.set(container, state);
    const current = () => !state.cancelled && isCurrent() && activeRenders.get(container) === state;
    showMessage(container, loadingMessage, messageClass);
    try {
      const data = dataLoader ? await dataLoader(url) : null;
      if (!current()) return null;
      const pdfDocument = await loadDocument(data ? { data } : { url });
      state.pdfDocument = pdfDocument;
      if (!current()) { if (pdfDocument.destroy) await pdfDocument.destroy(); return null; }
      const firstPage = await pdfDocument.getPage(1);
      if (!current()) return null;
      const viewport = firstPage.getViewport({ scale: 1 });
      const width = availableWidth(viewer, { minWidth, padding });
      const aspect = viewport.width / viewport.height;
      container.innerHTML = '';
      const slots = [];
      for (let pageNo = 1; pageNo <= pdfDocument.numPages; pageNo += 1) {
        const slot = document.createElement('div');
        slot.className = 'score-page-slot';
        slot.dataset.page = String(pageNo);
        slot.dataset.state = 'loading';
        slot.setAttribute('aria-label', `Loading page ${pageNo}`);
        slot.style.width = `${width}px`;
        slot.style.aspectRatio = `${aspect}`;
        container.appendChild(slot);
        slots.push(slot);
      }
      onSlotsReady({ slots, pageCount: pdfDocument.numPages, width });
      const rendering = new Set();
      const rendered = new Set();
      async function renderSlot(pageNo) {
        if (!current() || rendered.has(pageNo) || rendering.has(pageNo)) return;
        rendering.add(pageNo);
        try {
          const slot = slots[pageNo - 1];
          const result = await renderPage({ pdfDocument, pageNo, container: slot, viewer, minWidth, padding, isCurrent: current });
          if (!result || !current()) return;
          slot.style.aspectRatio = `${result.canvas.width / result.canvas.height}`;
          slot.dataset.state = 'ready';
          slot.removeAttribute('aria-label');
          rendered.add(pageNo);
          state.observer?.unobserve(slot);
          onPageRendered(result);
        } catch (error) {
          if (pageNo === 1) throw error;
          if (current()) { const slot = slots[pageNo - 1]; slot.dataset.state = 'error'; slot.removeAttribute('aria-label'); console.warn('PDF.js page render failed', error); showMessage(slot, errorMessage, messageClass); onError(error); }
        } finally { rendering.delete(pageNo); }
      }
      // Render the first page before observing later pages: this guarantees the
      // initial view gets priority without decoding the rest of the document.
      await renderSlot(1);
      if (!current()) return null;
      if (typeof window.IntersectionObserver === 'function') {
        state.observer = new window.IntersectionObserver(entries => {
          for (const entry of entries) if (entry.isIntersecting) void renderSlot(Number(entry.target.dataset.page));
        }, { root: viewer, rootMargin: '100% 0px', threshold: 0 });
        slots.slice(1).forEach(slot => state.observer.observe(slot));
      } else {
        // Browsers without IntersectionObserver still retain a usable score.
        for (let pageNo = 2; pageNo <= slots.length; pageNo += 1) await renderSlot(pageNo);
      }
      const result = { pdfDocument, pageCount: pdfDocument.numPages, width };
      onComplete(result);
      return result;
    } catch (error) {
      if (current()) { console.warn('PDF.js score render failed', error); showMessage(container, errorMessage, messageClass); onError(error); }
      return null;
    }
  }

  window.ChoirPdfViewer = Object.freeze({
    configure,
    loadDocument,
    renderAllPages,
    renderVisiblePages,
    dispose,
    renderPage,
    showMessage,
  });
})();
