/**
 * Fontsource lists a .woff fallback after every .woff2. Every browser we support picks woff2,
 * so the fallbacks are never downloaded, yet Vite would still emit them: about 6 MB of the
 * Chinese font subsets. Dropping them halves the deploy bundle.
 */
const dropWoffFallback = {
  postcssPlugin: 'drop-woff-fallback',
  // `Once`, not a visitor: Vite's URL rewriter is a later `Once` plugin and would emit the files
  // before any visitor ran.
  Once(root) {
    root.walkAtRules('font-face', (rule) => {
      rule.walkDecls('src', (decl) => {
        const sources = decl.value.split(/,(?![^(]*\))/);
        const kept = sources.filter((s) => !/format\(\s*['"]?woff['"]?\s*\)/.test(s));
        if (kept.length > 0 && kept.length < sources.length) decl.value = kept.join(',').trim();
      });
    });
  },
};

export default {
  plugins: [dropWoffFallback, (await import('tailwindcss')).default, (await import('autoprefixer')).default],
};
