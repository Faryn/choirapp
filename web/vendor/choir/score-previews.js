(function () {
  let indexPromise;
  const active = new WeakMap();
  function dispose(container) {
    const state = active.get(container);
    if (!state) return;
    state.cancelled = true;
    state.observer?.disconnect();
    active.delete(container);
  }
  async function getPreview(score) {
    if (!indexPromise) indexPromise = fetch('./score-previews/index.json', { cache: 'no-cache' })
      .then(response => response.ok ? response.json() : {})
      .catch(() => ({}));
    const index = await indexPromise;
    const item = index[score?.url];
    if (!item || item.fingerprint !== score.fingerprint || !Array.isArray(item.pages) || !item.pages.length) return null;
    if (!item.pages.every(page => /^\.\/score-previews\/[a-f0-9]{20}\/page-\d{3}\.webp$/.test(page.url) && page.width > 0 && page.height > 0)) return null;
    return item;
  }
  function render({ preview, container, viewer, isCurrent, onSlotsReady, onPageRendered, onError }) {
    dispose(container);
    const state = { cancelled: false, observer: null };
    active.set(container, state);
    const current = () => !state.cancelled && isCurrent() && active.get(container) === state;
    container.innerHTML = '';
    const slots = preview.pages.map((page, index) => {
      const slot = document.createElement('div');
      slot.className = 'score-page-slot';
      slot.dataset.page = String(index + 1);
      slot.dataset.state = 'loading';
      slot.setAttribute('aria-label', `Loading page ${index + 1}`);
      slot.style.width = '100%';
      slot.style.aspectRatio = `${page.width} / ${page.height}`;
      container.appendChild(slot);
      return slot;
    });
    let failed = false;
    function load(index) {
      if (!current() || slots[index].dataset.requested) return;
      const slot = slots[index], page = preview.pages[index];
      slot.dataset.requested = '1';
      const image = document.createElement('img');
      image.className = 'score-page';
      image.alt = `Score page ${index + 1}`;
      image.width = page.width;
      image.height = page.height;
      image.decoding = 'async';
      image.onload = () => {
        if (!current()) return;
        slot.dataset.state = 'ready';
        slot.removeAttribute('aria-label');
        state.observer?.unobserve(slot);
        onPageRendered({ pageNo: index + 1 });
      };
      image.onerror = () => {
        if (!current() || failed) return;
        failed = true;
        dispose(container);
        onError();
      };
      slot.appendChild(image);
      image.src = page.url;
    }
    onSlotsReady({ slots, pageCount: slots.length });
    load(0);
    if (typeof window.IntersectionObserver === 'function') {
      state.observer = new window.IntersectionObserver(entries => {
        for (const entry of entries) if (entry.isIntersecting) load(Number(entry.target.dataset.page) - 1);
      }, { root: viewer, rootMargin: '100% 0px', threshold: 0 });
      slots.slice(1).forEach(slot => state.observer.observe(slot));
    } else {
      slots.slice(1).forEach((_, index) => load(index + 1));
    }
  }
  window.ChoirScorePreviews = Object.freeze({ getPreview, render, dispose });
})();
