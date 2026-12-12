// Inlined into dist/index.html by postbuild.mjs, after `const M = { ...manifest }`.
//
// Loads the app's scripts and styles from the game server or from jsDelivr (a CDN serving the
// repo's `cdn` branch), whichever answers a small probe first on this network, and remembers the
// choice for a while. Every file carries an integrity hash, so a changed file is refused, and a
// source that fails or stalls hands over to the other one. Without a CDN base (local builds, or
// CI could not publish) everything comes from the game server.
(() => {
  const SERVER = '/';
  const CDN = M.cdn.includes('.invalid/') ? '' : M.cdn;
  const KEY = 'rento.assetSource';
  const REMEMBER_MS = 12 * 60 * 60 * 1000;
  const PROBE_TIMEOUT_MS = 4000;
  const BOOT_TIMEOUT_MS = 20000;

  const other = (base) => (base === CDN ? SERVER : CDN);
  const label = (base) => (base === CDN ? 'cdn' : 'server');
  const tried = new Set();
  const cssLoaded = new Set();

  function recall() {
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) || 'null');
      if (saved && saved.build === M.build && Date.now() - saved.at < REMEMBER_MS) return saved.source === 'cdn' ? CDN : SERVER;
    } catch (e) {}
    return null;
  }

  function remember(base) {
    try {
      localStorage.setItem(KEY, JSON.stringify({ build: M.build, source: label(base), at: Date.now() }));
    } catch (e) {}
  }

  function probe(base) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), PROBE_TIMEOUT_MS);
    return fetch(base + M.probe, { cache: 'no-store', credentials: 'omit', signal: ctrl.signal })
      .then((res) => {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.arrayBuffer();
      })
      .then(() => base)
      .finally(() => clearTimeout(timer));
  }

  function pick() {
    if (!CDN) return Promise.resolve(SERVER);
    const saved = recall();
    if (saved !== null) return Promise.resolve(saved);
    return Promise.any([probe(SERVER), probe(CDN)])
      .catch(() => SERVER)
      .then((base) => {
        remember(base);
        return base;
      });
  }

  function add(tag, attrs) {
    const node = document.createElement(tag);
    for (const name in attrs) if (attrs[name] != null) node.setAttribute(name, attrs[name]);
    document.head.appendChild(node);
    return node;
  }

  function loadCss(path, base, canRetry) {
    const link = add('link', { rel: 'stylesheet', href: base + path, crossorigin: 'anonymous', integrity: M.integrity[path] });
    link.onload = () => cssLoaded.add(path);
    link.onerror = () => {
      link.remove();
      if (canRetry && other(base)) loadCss(path, other(base), false);
    };
  }

  function loadApp(base) {
    tried.add(base);
    for (const path of M.preload) {
      add('link', { rel: 'modulepreload', href: base + path, crossorigin: 'anonymous', integrity: M.integrity[path] });
    }
    const script = add('script', { type: 'module', src: base + M.entry, crossorigin: 'anonymous', integrity: M.integrity[M.entry] });
    script.onerror = () => handOver(base, 'failed');
    setTimeout(() => {
      if (!window.__rentoBooted) handOver(base, 'too slow');
    }, BOOT_TIMEOUT_MS);
  }

  function handOver(base, why) {
    if (window.__rentoBooted) return;
    const next = other(base);
    if (next && !tried.has(next)) {
      console.warn('[rento] ' + label(base) + ' files ' + why + ', loading from ' + label(next));
      remember(next);
      for (const path of M.css) if (!cssLoaded.has(path)) loadCss(path, next, false);
      loadApp(next);
    } else if (why === 'failed') {
      const root = document.getElementById('root');
      if (root) root.textContent = '页面加载失败，请检查网络后刷新。';
    }
  }

  pick().then((base) => {
    for (const path of M.css) loadCss(path, base, true);
    loadApp(base);
  });
})();
