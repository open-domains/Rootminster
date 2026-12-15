// People named as the authors of guides and blog posts. Each article is
// credited to DEFAULT_ARTICLE_AUTHORS unless its SEO_ROUTES entry lists
// `authors` (ids from AUTHORS). Bios appear on /about#authors.
export const AUTHORS = {
  andrew: {
    id: 'andrew',
    name: 'Andrew',
    role: 'Founder, Open Domains',
    bio: 'Andrew runs Open Domains and builds Rootminster, the software behind it. Andrew reviews subdomain requests and handles DNS, hosting and abuse questions from the community.',
  },
  james: {
    id: 'james',
    name: 'James',
    role: 'Open Domains team',
    bio: 'James is part of the Open Domains team and helps people get their subdomains set up and working.',
  },
};

export const DEFAULT_ARTICLE_AUTHORS = ['andrew', 'james'];

export const AUTHORS_PAGE_PATH = '/about#authors';

const ARTICLE_PATH = /^\/(guides\/[^/]+\/[^/]+|blog\/[^/]+)$/;

export function isArticlePath(path = '') {
  return ARTICLE_PATH.test(path);
}

export function articleAuthors(route = {}) {
  const ids = Array.isArray(route.authors) && route.authors.length ? route.authors : DEFAULT_ARTICLE_AUTHORS;
  return ids.map((id) => AUTHORS[id]).filter(Boolean);
}

export function formatAuthorNames(authors) {
  const names = authors.map((author) => author.name);
  if (names.length <= 1) return names.join('');
  return `${names.slice(0, -1).join(', ')} and ${names.at(-1)}`;
}

// schema.org Article data for a guide or blog post, or null for other pages.
export function articleStructuredData(seo, origin) {
  if (!seo || !isArticlePath(seo.path)) return null;
  const authorsUrl = new URL(AUTHORS_PAGE_PATH, origin).href;
  return {
    '@context': 'https://schema.org',
    '@type': seo.path.startsWith('/blog/') ? 'BlogPosting' : 'Article',
    headline: seo.shortTitle,
    description: seo.description,
    url: seo.canonical,
    mainEntityOfPage: seo.canonical,
    image: seo.image,
    ...(seo.updated ? { dateModified: seo.updated } : {}),
    author: articleAuthors(seo).map((author) => ({ '@type': 'Person', name: author.name, jobTitle: author.role, url: authorsUrl })),
    publisher: { '@type': 'Organization', name: seo.siteName, logo: { '@type': 'ImageObject', url: new URL('/open-domains-icon.png', origin).href } },
  };
}

// Safe to place inside <script type="application/ld+json">.
export function structuredDataScript(data) {
  if (!data) return '';
  const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/>/g, '\\u003e').replace(/&/g, '\\u0026');
  return `<script type="application/ld+json">${json}</script>`;
}
