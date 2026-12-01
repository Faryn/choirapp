const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');

const code = fs.readFileSync('web/vendor/choir/pdf-viewer.js', 'utf8');

function createElement(tagName) {
  return {
    tagName,
    className: '',
    textContent: '',
    children: [],
    style: {},
    dataset: {},
    width: 0,
    height: 0,
    innerHTML: '',
    setAttribute(name, value) { this[name] = value; },
    removeAttribute(name) { delete this[name]; },
    appendChild(child) {
      this.children.push(child);
      return child;
    },
    getContext() {
      return {};
    },
  };
}

function loadViewer(fakePdfDocument) {
  const window = { devicePixelRatio: 2 };
  const document = { createElement };
  const context = {
    window,
    document,
    console,
    Object,
    Math,
  };
  window.window = window;
  vm.createContext(context);
  vm.runInContext(code, context);
  context.window.ChoirPdfViewer.configure({
    pdfJsLoader: async () => ({
      GlobalWorkerOptions: {},
      getDocument: (params) => {
        context.lastGetDocumentParams = params;
        return { promise: Promise.resolve(fakePdfDocument) };
      },
    }),
  });
  return { viewer: context.window.ChoirPdfViewer, context };
}

function fakePdfDocument(pageCount = 2) {
  const calls = [];
  return {
    calls,
    numPages: pageCount,
    async getPage(pageNo) {
      calls.push(pageNo);
      return {
        getViewport({ scale }) {
          return { width: 100 * scale, height: 200 * scale };
        },
        render() {
          return { promise: Promise.resolve() };
        },
      };
    },
  };
}

(async () => {
  {
    const pdfDocument = fakePdfDocument(1);
    const { viewer } = loadViewer(pdfDocument);
    const container = createElement('div');
    const result = await viewer.renderPage({
      pdfDocument,
      pageNo: 99,
      container,
      viewer: { clientWidth: 432 },
      minWidth: 300,
      padding: 32,
    });
    assert.equal(result.pageNo, 1);
    assert.equal(result.width, 400);
    assert.equal(container.children.length, 1);
    assert.equal(container.children[0].className, 'score-page');
    assert.equal(container.children[0].style.width, '400px');
    assert.deepEqual(pdfDocument.calls, [1]);
  }

  {
    const pdfDocument = fakePdfDocument(2);
    const { viewer, context } = loadViewer(pdfDocument);
    const container = createElement('div');
    const rendered = [];
    const result = await viewer.renderAllPages({
      url: '/score.pdf',
      dataLoader: async (url) => {
        assert.equal(url, '/score.pdf');
        return new Uint8Array([1, 2, 3]);
      },
      container,
      viewer: { clientWidth: 500 },
      isCurrent: () => true,
      onPageRendered: ({ pageNo }) => rendered.push(pageNo),
    });
    assert.equal(result.pageCount, 2);
    assert.deepEqual(rendered, [1, 2]);
    assert.deepEqual(pdfDocument.calls, [1, 2]);
    assert.deepEqual(Array.from(context.lastGetDocumentParams.data), [1, 2, 3]);
  }

  {
    const pdfDocument = fakePdfDocument(1);
    const { viewer } = loadViewer(pdfDocument);
    const container = createElement('div');
    const result = await viewer.renderAllPages({
      url: '/stale.pdf',
      container,
      viewer: { clientWidth: 500 },
      isCurrent: () => false,
    });
    assert.equal(result, null);
    assert.deepEqual(pdfDocument.calls, []);
  }

  {
    const pdfDocument = fakePdfDocument(12);
    let destroyed = 0;
    pdfDocument.destroy = async () => { destroyed++; };
    const { viewer, context } = loadViewer(pdfDocument);
    let observer;
    context.window.IntersectionObserver = class {
      constructor(callback, options) { this.callback = callback; this.options = options; this.observed = []; observer = this; }
      observe(target) { this.observed.push(target); }
      unobserve(target) { this.observed = this.observed.filter(item => item !== target); }
      disconnect() { this.disconnected = true; }
    };
    const container = createElement('div');
    const rendered = [];
    const result = await viewer.renderVisiblePages({ url: '/long.pdf', container, viewer: { clientWidth: 500 }, onPageRendered: ({ pageNo }) => rendered.push(pageNo) });
    assert.equal(result.pageCount, 12);
    assert.deepEqual(rendered, [1]);
    assert.deepEqual(pdfDocument.calls, [1, 1]);
    assert.equal(observer.options.rootMargin, '100% 0px');
    assert.equal(container.children[2].dataset.state, 'loading');
    const page3 = observer.observed.find(slot => slot.dataset.page === '3');
    observer.callback([{ isIntersecting: true, target: page3 }]);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(rendered, [1, 3]);
    assert.equal(page3.dataset.state, 'ready');
    assert.deepEqual(pdfDocument.calls, [1, 1, 3]);
    viewer.dispose(container);
    assert.equal(observer.disconnected, true);
    assert.equal(destroyed, 1);
    observer.callback([{ isIntersecting: true, target: page3 }]);
    await new Promise(resolve => setTimeout(resolve, 0));
    assert.deepEqual(rendered, [1, 3]);
  }

  {
    const pdfDocument = fakePdfDocument(3);
    const { viewer } = loadViewer(pdfDocument);
    const container = createElement('div');
    let release;
    const pending = viewer.renderVisiblePages({ url: '/slow.pdf', dataLoader: () => new Promise(resolve => { release = resolve; }), container, viewer: { clientWidth: 500 } });
    viewer.dispose(container);
    release(new Uint8Array([1]));
    assert.equal(await pending, null);
    assert.deepEqual(pdfDocument.calls, []);
  }

  console.log('pdf-viewer tests ok');
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
