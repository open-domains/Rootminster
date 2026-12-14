// The server places pre-rendered HTML for content pages inside #root. React
// replaces it on mount, so until the page's code and setup checks have loaded
// we show the same HTML as the loading state instead of a spinner. This keeps
// the article on screen with no flash.

let snapshot = null;

export function captureSnapshot(rootElement) {
  if (!rootElement?.firstElementChild) return;
  snapshot = { path: window.location.pathname.replace(/\/+$/, '') || '/', html: rootElement.innerHTML };
}

export function PrerenderedFallback({ children }) {
  const path = typeof window === 'undefined' ? '' : window.location.pathname.replace(/\/+$/, '') || '/';
  if (!snapshot || snapshot.path !== path) return children;
  return <div style={{ display: 'contents' }} dangerouslySetInnerHTML={{ __html: snapshot.html }} />;
}
