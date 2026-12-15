const SITE_NAME = 'Open Domains';
const DEFAULT_ORIGIN = 'https://open-domains.com';
const DEFAULT_DESCRIPTION = 'Open Domains provides free, community-reviewed subdomains with DNS management, request tracking, abuse reporting, and API access.';
const DEFAULT_IMAGE = '/social-preview.png';

export const SEO_ROUTES = {
  '/': { title: 'Free subdomains with managed DNS', description: 'Request a free Open Domains subdomain, manage DNS records, and keep your project online with a clear review workflow.', updated: '2026-12-14' },
  '/how-it-works': { title: 'How Open Domains works', description: 'See how subdomain requests, DNS provisioning, reviews, and account tools work from submission to launch.' },
  '/faq': { title: 'Open Domains FAQ', description: 'Answers about eligibility, DNS records, reviews, ownership, abuse reports, donations, and account management.', updated: '2026-12-14' },
  '/about': { title: 'About Open Domains', description: 'Learn why Open Domains exists and how Rootminster keeps free subdomains organized, reviewed, and maintainable.', updated: '2026-12-14' },
  '/contact': { title: 'Contact Open Domains', description: 'Contact the Open Domains team for support, partnership questions, abuse concerns, and platform feedback.' },
  '/privacy-policy': { title: 'Privacy Policy', description: 'Read how Open Domains handles account data, DNS records, analytics, requests, and operational logs.', updated: '2026-12-14' },
  '/cookie-policy': { title: 'Cookie Policy', description: 'Understand which cookies Open Domains uses for sessions, preferences, security, and optional analytics.', updated: '2026-12-14' },
  '/terms-of-service': { title: 'Terms of Service', description: 'Review the rules for using Open Domains, requesting subdomains, managing DNS, and keeping projects safe.' },
  '/report-abuse': { title: 'Report abuse', description: 'Report phishing, malware, spam, impersonation, policy violations, or other abuse on an Open Domains subdomain.' },
  // Showcase and RDAP stay out of search (and ad-free) until they hold real content.
  '/showcase': { title: 'Showcase', description: 'Browse projects people have built and hosted on free Open Domains subdomains, each one reviewed by our team.', noindex: true },
  '/rdap': { title: 'RDAP lookup', description: 'Look up public registration and delegation information for domains using the Open Domains RDAP utility.', noindex: true },
  '/tools/subdomain-checker': { title: 'Subdomain checker', description: 'Check whether a free subdomain name is available on every Open Domains root domain at once, with no account needed, and see what each result means.', updated: '2026-12-14' },
  '/activate': { title: 'Activate a code', description: 'Redeem an activation code to unlock Open Domains account features securely from the official Open Domains site.', noindex: true },
  '/api-docs': { title: 'API documentation', description: 'Build against the Open Domains API for requests, DNS records, analytics, dynamic DNS, and account data.' },
  '/guides': { title: 'DNS and hosting guides', description: 'Practical guides for DNS basics, records, hosting providers, SSL, and troubleshooting common domain issues.' },
  '/guides/dns-basics/what-is-dns': { title: 'What is DNS?', description: 'A clear explanation of DNS, nameservers, records, and how browsers find your website.' },
  '/guides/dns-basics/what-is-a-nameserver': { title: 'What is a nameserver?', description: 'Learn what nameservers do and how they connect your domain to authoritative DNS records.' },
  '/guides/dns-basics/dns-propagation': { title: 'DNS propagation explained', description: 'Understand DNS caching, TTLs, resolver delays, and how long record changes usually take to appear.' },
  '/guides/dns-record-types/a-record': { title: 'A records guide', description: 'Use A records to point a hostname at an IPv4 address safely and correctly.' },
  '/guides/dns-record-types/aaaa-record': { title: 'AAAA records guide', description: 'Use AAAA records to publish IPv6 addresses for your website or service.' },
  '/guides/dns-record-types/cname-record': { title: 'CNAME records guide', description: 'Use CNAME records to alias one hostname to another without breaking DNS compatibility.' },
  '/guides/dns-record-types/mx-record': { title: 'MX records guide', description: 'Configure MX records for email delivery, priorities, and mail provider verification.' },
  '/guides/dns-record-types/txt-record': { title: 'TXT records guide', description: 'Add TXT records for ownership verification, SPF, DKIM, DMARC, and service setup.' },
  '/guides/dns-record-types/ns-record': { title: 'NS records guide', description: 'Delegate a subdomain with NS records and understand when delegation is the right choice.' },
  '/guides/dns-record-types/srv-record': { title: 'SRV records guide', description: 'Publish SRV records for services that need priority, weight, port, and target information.' },
  '/guides/domain-management/point-domain-to-server': { title: 'Point a domain to a server', description: 'Connect a domain or subdomain to a VPS or hosting server using DNS records.' },
  '/guides/domain-management/connect-to-cloudflare': { title: 'Connect a domain to Cloudflare', description: 'Use Cloudflare with Open Domains and understand proxying, records, and nameserver setup.' },
  '/guides/domain-management/subdomains-explained': { title: 'Subdomains explained', description: 'Learn how subdomains work and when to use them for apps, services, staging, and documentation.', updated: '2026-12-14', changeNote: 'Changed the example subdomain to one of our own root domains.' },
  '/guides/domain-management/wildcard-dns': { title: 'Wildcard DNS guide', description: 'Understand wildcard records, where they help, and when explicit records are safer.' },
  '/guides/hosting-providers/cloudflare-pages': { title: 'Cloudflare Pages DNS setup', description: 'Connect an Open Domains hostname to Cloudflare Pages with the right DNS records.' },
  '/guides/hosting-providers/vercel': { title: 'Vercel DNS setup', description: 'Connect your Open Domains hostname to Vercel and avoid common CNAME and apex mistakes.' },
  '/guides/hosting-providers/netlify': { title: 'Netlify DNS setup', description: 'Point your Open Domains hostname at a Netlify site and verify ownership correctly.' },
  '/guides/hosting-providers/github-pages': { title: 'GitHub Pages DNS setup', description: 'Publish a site on GitHub Pages using A, AAAA, and custom-domain records.' },
  '/guides/hosting-providers/vps-nginx': { title: 'VPS and Nginx DNS setup', description: 'Point DNS at a VPS and configure the basics for Nginx, SSL, and hostnames.' },
  '/guides/troubleshooting/dns-not-resolving': { title: 'Fix DNS not resolving', description: 'Troubleshoot missing DNS answers, wrong records, stale caches, and nameserver problems.' },
  '/guides/troubleshooting/ssl-issues': { title: 'Fix SSL issues', description: 'Diagnose certificate, HTTPS, Cloudflare proxy, and hosting-provider SSL problems.' },
  '/guides/troubleshooting/cloudflare-proxy-problems': { title: 'Cloudflare proxy troubleshooting', description: 'Fix common orange-cloud proxy issues, SSL modes, origin errors, and record conflicts.' },
  '/guides/troubleshooting/incorrect-records': { title: 'Fix incorrect DNS records', description: 'Find and correct bad DNS values, duplicate records, and incompatible CNAME setups.' },
  '/blog': { title: 'Open Domains blog', description: 'Practical articles about DNS, hosting, security, subdomains, Cloudflare, and free website publishing.' },
  '/blog/why-subdomain-requests-get-rejected': { title: 'Why subdomain requests get rejected', description: 'The checks every Open Domains request goes through, the rejection reasons we give most often, and how to get a rejected request approved.', published: '2026-12-15', authors: ['andrew'] },
  '/blog/request-error-messages-explained': { title: 'Every request error message, explained', description: 'Each error the Open Domains request form can show, what it means in DNS terms, and how to fix it.', published: '2026-12-15', authors: ['andrew'] },
  '/blog/what-open-domains-subdomains-point-at': { title: 'Record types and hosts in numbers', description: 'Aggregate figures on which DNS record types Open Domains subdomains use and which hosts they point at.', published: '2026-12-15', authors: ['andrew'] },
  '/blog/open-domains-registrations-by-month': { title: 'Open Domains registrations by month', description: 'New Open Domains registry entries per month from December 2022 to April 2026, and where the platform stands today.', published: '2026-12-15', authors: ['andrew'] },
  '/blog/how-to-set-up-a-website-for-free': { title: 'How to set up a website for free', description: 'A beginner-friendly path to launching a website with free hosting and DNS.', updated: '2026-12-14', changeNote: 'Changed the example subdomain to one of our own root domains.' },
  '/blog/best-free-hosting-providers-2026': { title: 'Best free hosting providers', description: 'Compare free hosting options for small projects, portfolios, docs, and static sites.', updated: '2026-12-14', changeNote: "Rechecked every provider's free plan limits against their own pricing pages and added sources." },
  '/blog/common-dns-mistakes-beginners-make': { title: 'Common DNS mistakes beginners make', description: 'Avoid the DNS mistakes that break websites, email, verification, and SSL.' },
  '/blog/how-to-use-cloudflare-like-a-pro': { title: 'Use Cloudflare like a pro', description: 'Practical Cloudflare tips for DNS, proxying, caching, security, and reliability.' },
  '/blog/what-is-a-subdomain-and-why-use-one': { title: 'What is a subdomain?', description: 'Learn what subdomains are and why they are useful for apps, docs, staging, and personal projects.', updated: '2026-12-14', changeNote: 'Changed the example subdomain to one of our own root domains.' },
  '/blog/free-vs-paid-hosting': { title: 'Free vs paid hosting', description: 'Understand when free hosting is enough and when paid infrastructure is worth it.' },
  '/blog/how-to-secure-your-domain': { title: 'How to secure your domain', description: 'Protect your domain and DNS with better account, email, SSL, and provider security habits.' },
  '/blog/understanding-ssl-certificates': { title: 'Understanding SSL certificates', description: 'Learn how SSL certificates work and how to avoid common HTTPS setup problems.' },
  '/blog/beginners-guide-to-web-hosting': { title: 'Beginner’s guide to web hosting', description: 'A straightforward guide to hosting types, DNS, SSL, and publishing your first site.' },
  '/blog/top-tools-for-managing-domains': { title: 'Top tools for managing domains', description: 'Useful tools for DNS lookup, propagation checks, SSL diagnostics, and domain management.' },
  '/login': { title: 'Sign in', description: 'Sign in to Open Domains to manage subdomains, DNS records, requests, analytics, and account settings.', noindex: true },
  '/register': { title: 'Create an account', description: 'Create an Open Domains account to request subdomains and manage DNS records.', noindex: true },
  '/forgot-password': { title: 'Reset access', description: 'Request a password reset link for your Open Domains account.', noindex: true },
  '/reset-password': { title: 'Choose a new password', description: 'Set a new password for your Open Domains account.', noindex: true },
  '/verify-email': { title: 'Verify email', description: 'Verify your Open Domains account email address.', noindex: true },
  '/discord-link': { title: 'Connect Discord', description: 'Connect your Open Domains account with Discord.', noindex: true },
  '/setup': { title: 'Initial setup', description: 'Complete the first administrator setup for this Rootminster installation.', noindex: true },
  '/user-dashboard': { title: 'User dashboard', description: 'View your Open Domains account summary, active subdomains, and pending requests.', noindex: true },
  '/my-subdomains': { title: 'My subdomains', description: 'Manage your assigned Open Domains subdomains and DNS records.', noindex: true },
  '/subdomain-dns-manager': { title: 'DNS manager', description: 'Edit DNS records for one of your Open Domains subdomains.', noindex: true },
  '/my-requests': { title: 'My requests', description: 'Track your Open Domains subdomain requests and review conversations.', noindex: true },
  '/analytics': { title: 'Analytics', description: 'View and configure analytics for eligible Open Domains subdomains.', noindex: true },
  '/settings': { title: 'Account settings', description: 'Manage profile details, security settings, passkeys, two-factor authentication, and API tokens.', noindex: true },
  '/admin-dashboard': { title: 'Admin dashboard', description: 'Review Rootminster operations, platform health, and administrative activity.', noindex: true },
  '/admin-requests': { title: 'Request review queue', description: 'Review, approve, reject, and discuss Open Domains subdomain requests.', noindex: true },
  '/admin-subdomains': { title: 'Admin DNS records', description: 'Inspect and manage Rootminster DNS records and ownership state.', noindex: true },
  '/admin-abuse-reports': { title: 'Abuse reports', description: 'Review submitted abuse reports and moderation follow-up.', noindex: true },
  '/admin-domains': { title: 'Root domains', description: 'Manage configured Open Domains root domains and synchronization settings.', noindex: true },
  '/admin-users': { title: 'Users', description: 'Manage Rootminster user accounts, roles, status, and support actions.', noindex: true },
  '/admin-reports': { title: 'Reports', description: 'Generate administrative PDF reports from Rootminster data.', noindex: true },
  '/admin-audit-logs': { title: 'Audit logs', description: 'Review administrative and security-sensitive activity logs.', noindex: true },
  '/admin-email-logs': { title: 'Email logs', description: 'Inspect outbound email delivery history and failures.', noindex: true },
  '/admin-donations': { title: 'Donations', description: 'Review donation activity and related domain unlocks.', noindex: true },
  '/admin-settings': { title: 'Admin settings', description: 'Configure Rootminster platform settings, modules, and integrations.', noindex: true },
  '/admin-modules': { title: 'Modules', description: 'Configure optional Rootminster integrations and encrypted module settings.', noindex: true },
  '/docker-engine': { title: 'Docker engine', description: 'Manage approved Docker projects from the Rootminster administration panel.', noindex: true },
  '/admin-account-deletions': { title: 'Account deletion requests', description: 'Review and process account deletion requests.', noindex: true },
};

function normalizePath(pathname = '/') {
  const clean = String(pathname || '/').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  return clean;
}

function pathTitle(pathname) {
  return normalizePath(pathname).split('/').filter(Boolean).map(part => part.replace(/-/g, ' ').replace(/\b\w/g, char => char.toUpperCase())).join(' · ') || 'Home';
}

export function absoluteUrl(path = '/', origin = DEFAULT_ORIGIN) {
  const base = String(origin || DEFAULT_ORIGIN).replace(/\/$/, '');
  if (/^https?:\/\//i.test(path)) return path;
  return `${base}${path.startsWith('/') ? path : `/${path}`}`;
}

// Client routes that are not in the SEO registry (redirects and pages only
// signed-in users reach). Keep in sync with src/App.jsx; a test checks it.
const EXTRA_APP_PATHS = new Set([
  '/dashboard', '/tickets', '/admin-dns-records', '/admin-tickets', '/staff-observer',
  '/admin-observer', '/staff-blocklist', '/domain-provider-dashboard',
]);
const DYNAMIC_APP_PATHS = [/^\/report-abuse\/status\/[^/]+$/];

// True when the app has a page for this path. Anything else is served with a
// 404 status so crawlers do not index arbitrary URLs as soft 404s.
export function isKnownAppPath(pathname = '/') {
  const path = normalizePath(pathname);
  return Boolean(SEO_ROUTES[path]) || EXTRA_APP_PATHS.has(path) || DYNAMIC_APP_PATHS.some((pattern) => pattern.test(path));
}

export function resolveSeo(pathname = '/', origin = DEFAULT_ORIGIN) {
  const path = normalizePath(pathname);
  const route = SEO_ROUTES[path] || {
    title: isKnownAppPath(path) ? pathTitle(path) : 'Page not found',
    description: 'Find your way around Open Domains, browse DNS guides, or return to the dashboard.',
    noindex: path !== '/',
  };
  const fullTitle = route.title.includes(SITE_NAME) ? route.title : `${route.title} | ${SITE_NAME}`;
  const canonicalPath = route.canonical || path;
  return {
    ...route,
    path,
    siteName: SITE_NAME,
    title: fullTitle,
    shortTitle: route.title,
    description: route.description || DEFAULT_DESCRIPTION,
    canonical: absoluteUrl(canonicalPath, origin),
    image: absoluteUrl(route.image || DEFAULT_IMAGE, origin),
    type: path.startsWith('/blog/') ? 'article' : 'website',
    robots: route.noindex ? 'noindex, nofollow' : 'index, follow',
  };
}

// lastmod is only given for pages with a recorded update or publish date
// (route.updated or route.published, YYYY-MM-DD). Articles show it as "Last updated" with route.changeNote; only
// set it when the content itself changes. Pages without one omit it rather than claim the build date.
export function publicSitemapEntries(origin = DEFAULT_ORIGIN) {
  return Object.entries(SEO_ROUTES)
    .filter(([, route]) => !route.noindex)
    .map(([path, route]) => {
      const lastmod = route.updated || route.published;
      return { loc: absoluteUrl(path, origin), path, ...(lastmod ? { lastmod } : {}) };
    });
}
