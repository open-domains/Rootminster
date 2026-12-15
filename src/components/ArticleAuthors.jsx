import { Link, useLocation } from 'react-router-dom';
import { SEO_ROUTES } from '../../shared/seo.js';
import { AUTHORS_PAGE_PATH, articleAuthors } from '../../shared/authors.js';

// "Written by Andrew and James", each name linking to their bio on About.
export default function ArticleAuthors({ className = '' }) {
  const { pathname } = useLocation();
  const authors = articleAuthors(SEO_ROUTES[pathname.replace(/\/+$/, '') || '/']);
  if (!authors.length) return null;
  return (
    <p className={`text-sm ${className}`}>
      Written by{' '}
      {authors.map((author, index) => (
        <span key={author.id}>
          {index > 0 && (index === authors.length - 1 ? ' and ' : ', ')}
          <Link to={AUTHORS_PAGE_PATH} className="text-slate-300 hover:text-white hover:underline">{author.name}</Link>
        </span>
      ))}
    </p>
  );
}
