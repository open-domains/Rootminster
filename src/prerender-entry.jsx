// Server-side render entry for build-time pre-rendering (scripts/prerender.mjs).
// It renders each public content page to HTML with the same components the app
// uses, so crawlers get the full article text without running JavaScript.
import { renderToString } from 'react-dom/server';
import { StaticRouter } from 'react-router-dom';
import { ThemeProvider } from '@/lib/ThemeContext';
import { AuthProvider } from '@/lib/AuthContext';
import '@/i18n';
import { CONTENT_ROUTES } from '@/content-routes';

export const PRERENDER_PATHS = CONTENT_ROUTES.map(({ path }) => path);

export async function renderPage(path) {
  const route = CONTENT_ROUTES.find((item) => item.path === path);
  if (!route) throw new Error(`No content route for ${path}`);
  const { default: Page } = await route.load();
  return renderToString(
    <ThemeProvider>
      <AuthProvider>
        <StaticRouter location={path}>
          <Page />
        </StaticRouter>
      </AuthProvider>
    </ThemeProvider>,
  );
}
