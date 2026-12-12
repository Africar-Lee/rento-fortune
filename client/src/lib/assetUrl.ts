/**
 * The app's scripts may be loaded from jsDelivr instead of the game server (see
 * client/scripts/postbuild.mjs). Browsers only start a worker from the page's own origin,
 * so point a cross-origin build file back at the same file on the game server.
 */
export function sameOriginAssetUrl(url: string, pageHref: string = window.location.href): string {
  const page = new URL(pageHref);
  const target = new URL(url, page);
  if (target.origin === page.origin) return target.href;
  const at = target.pathname.lastIndexOf('/assets/');
  return new URL(at >= 0 ? target.pathname.slice(at) : target.pathname, page.origin).href;
}
