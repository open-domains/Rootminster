import { useLocation } from 'react-router-dom';
import { SEO_ROUTES } from '../../shared/seo.js';

const LONG_DATE = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

// Shows when an article was first published and, only when its content has
// actually changed (SEO_ROUTES updated + changeNote), when and what changed.
export default function ArticleDates({ published, className = '' }) {
  const { pathname } = useLocation();
  const route = SEO_ROUTES[pathname.replace(/\/+$/, '') || '/'];
  const updated = route?.updated && route?.changeNote ? route.updated : null;
  if (!published && !updated) return null;
  return (
    <div className={`text-xs ${className}`}>
      {published && <span>Published {published}</span>}
      {updated && (
        <>
          {published && <span aria-hidden="true"> · </span>}
          <span>Last updated <time dateTime={updated}>{LONG_DATE.format(new Date(`${updated}T00:00:00Z`))}</time></span>
          <p className="mt-1">What changed: {route.changeNote}</p>
        </>
      )}
    </div>
  );
}
