import { useEffect, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { CheckCircle2, Clock, Loader2, Lock, Search, ShieldAlert, XCircle } from 'lucide-react';
import { PublicFooter, PublicNav } from '@/components/PublicPageLayout';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { nameProblem, normalizeName } from '@/lib/subdomain-name';

const STATUS = {
  available: { label: 'Available', icon: CheckCircle2, className: 'text-emerald-600 dark:text-emerald-400' },
  taken: { label: 'Taken', icon: XCircle, className: 'text-red-600 dark:text-red-400' },
  owned: { label: 'Taken', icon: XCircle, className: 'text-red-600 dark:text-red-400' },
  pending: { label: 'Pending Review', icon: Clock, className: 'text-amber-600 dark:text-amber-400' },
  reserved: { label: 'Reserved', icon: ShieldAlert, className: 'text-amber-600 dark:text-amber-400' },
  locked: { label: 'Closed', icon: Lock, className: 'text-muted-foreground' },
  invalid: { label: 'Not Allowed', icon: XCircle, className: 'text-muted-foreground' },
  error: { label: 'Unavailable', icon: XCircle, className: 'text-muted-foreground' },
};

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold text-foreground">{title}</h2>
      <div className="space-y-3 text-sm leading-7 text-muted-foreground">{children}</div>
    </section>
  );
}

export default function SubdomainChecker() {
  const [searchParams] = useSearchParams();
  const linkedName = searchParams.get('name') || '';
  const [name, setName] = useState(linkedName);
  const [domains, setDomains] = useState([]);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    fetch('/api/v1/domains')
      .then((response) => (response.ok ? response.json() : { data: [] }))
      .then((body) => setDomains((body.data || []).filter((domain) => domain.requests_enabled).map((domain) => domain.name)))
      .catch(() => {});
  }, []);

  const search = async (value) => {
    const clean = normalizeName(value);
    const problem = nameProblem(clean);
    setResult(null);
    setError(problem);
    if (problem) return;
    setLoading(true);
    try {
      const response = await fetch(`/api/v1/availability/search?name=${encodeURIComponent(clean)}`);
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error?.message || (response.status === 429 ? 'Too many checks. Wait a minute and try again.' : 'The check failed. Try again.'));
      setResult(body.data);
    } catch (cause) {
      setError(cause.message);
    } finally {
      setLoading(false);
    }
  };

  const check = (event) => {
    event.preventDefault();
    search(name);
  };

  // Links such as the "available to register" page on an unused hosted name arrive with
  // ?name=, so the result shows straight away.
  useEffect(() => {
    if (linkedName) search(linkedName);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [linkedName]);

  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicNav />
      <main className="mx-auto max-w-3xl space-y-12 px-4 py-16 sm:px-6 sm:py-20">
        <header>
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Free Tool</p>
          <h1 className="text-4xl font-bold tracking-tight">Subdomain Checker</h1>
          <p className="mt-4 text-base leading-7 text-muted-foreground">
            See whether a name is free on every Open Domains root domain at once. No account needed: type the name you want, such as <code translate="no" className="rounded bg-muted px-1.5 py-0.5 text-sm">my-portfolio</code>, and the checker looks it up live against current subdomains, pending requests and reserved names.
          </p>
        </header>

        <section aria-label="Check a name" className="rounded-xl border border-border bg-card p-5 sm:p-6">
          <form onSubmit={check} className="flex flex-col gap-3 sm:flex-row">
            <label htmlFor="subdomain-name" className="sr-only">Subdomain name</label>
            <Input id="subdomain-name" value={name} onChange={(event) => setName(event.target.value)} placeholder="my-project" autoComplete="off" autoCapitalize="none" spellCheck={false} maxLength={80} className="flex-1" />
            <Button type="submit" disabled={loading} className="gap-2">
              {loading ? <Loader2 size={16} className="animate-spin" /> : <Search size={16} />} Check Name
            </Button>
          </form>
          {domains.length > 0 && !result && <p className="mt-3 text-xs text-muted-foreground">Checks {domains.length} root domains: {domains.join(', ')}.</p>}
          {error && <p role="alert" className="mt-3 text-sm text-red-600 dark:text-red-400">{error}</p>}
          {result && (
            <div className="mt-5" aria-live="polite">
              <p className="mb-3 text-sm text-muted-foreground">Results for <strong className="text-foreground" translate="no">{result.name}</strong></p>
              {result.results.length === 0 && <p className="text-sm text-muted-foreground">No root domains are taking new requests right now.</p>}
              <ul className="divide-y divide-border rounded-lg border border-border">
                {result.results.map((item) => {
                  const status = STATUS[item.status] || STATUS.error;
                  const Icon = status.icon;
                  return (
                    <li key={item.domain} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
                      <div className="min-w-0">
                        <p className="truncate font-mono text-sm text-foreground" translate="no">{result.name}.{item.domain}</p>
                        {item.status !== 'available' && <p className="mt-0.5 text-xs text-muted-foreground">{item.message}</p>}
                      </div>
                      <div className="flex items-center gap-3">
                        <span className={`inline-flex items-center gap-1.5 text-sm font-medium ${status.className}`}><Icon size={15} /> {status.label}</span>
                        {item.status === 'available' && <Button asChild size="sm" variant="outline"><Link to="/dashboard">Request It</Link></Button>}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}
        </section>

        <Section title="What the Results Mean">
          <p><strong className="text-foreground">Available</strong> means nobody holds the name and nobody has asked for it. Sign in and request it; a person on our team reviews every request before any DNS goes live.</p>
          <p><strong className="text-foreground">Taken</strong> means the name already belongs to someone, even if it has no DNS records at the moment. Ownership is kept while records are being changed, so an empty name is not free to claim.</p>
          <p><strong className="text-foreground">Pending Review</strong> means someone has already requested it and is waiting for a decision. If that request is rejected or withdrawn, the name becomes available again.</p>
          <p><strong className="text-foreground">Reserved</strong> covers names kept for the service itself (such as <code translate="no">www</code> or <code translate="no">admin</code>) and names that match a protected brand. Reserved names are refused to protect visitors from look-alike sites.</p>
          <p><strong className="text-foreground">Closed</strong> means that root domain is not taking new requests right now. Try another root domain from the list.</p>
        </Section>

        <Section title="Naming Rules">
          <p>A subdomain name can use the lowercase letters a to z, the digits 0 to 9 and hyphens. It can be 1 to 63 characters long and cannot start or end with a hyphen. These are the limits DNS itself sets for one label, so a name that passes here also works in every browser and DNS resolver.</p>
          <p>Uppercase letters are converted to lowercase, because DNS names are not case-sensitive. Dots are not allowed in the name you request: <code translate="no">blog.alex</code> would be a second level and is not offered.</p>
        </Section>

        <Section title="What Happens After You Request a Name">
          <p>Requests go into a review queue. Staff check that the project is real and that the name does not impersonate anyone, then approve it, ask a question or reject it with a reason. You can follow each step from your dashboard. Once approved, you manage the DNS records yourself, and changes reach Cloudflare's network within minutes.</p>
          <p>See <Link to="/how-it-works" className="text-primary hover:underline">How It Works</Link> for the full process, and our <Link to="/guides/domain-management/subdomains-explained" className="text-primary hover:underline">Subdomains Explained</Link> guide if you are new to how subdomains work.</p>
        </Section>

        <Section title="Choosing a Good Name">
          <p>Short, specific names are easier to remember and share. Use your project or username rather than a generic word, and avoid names that could be mistaken for a company or another person's project; those are likely to be refused. If you plan several sites, request one name per project rather than numbered copies.</p>
          <p>Once you have a name, these guides cover the next step: <Link to="/guides/hosting-providers/github-pages" className="text-primary hover:underline">GitHub Pages</Link>, <Link to="/guides/hosting-providers/vercel" className="text-primary hover:underline">Vercel</Link>, <Link to="/guides/hosting-providers/netlify" className="text-primary hover:underline">Netlify</Link> and <Link to="/guides/hosting-providers/cloudflare-pages" className="text-primary hover:underline">Cloudflare Pages</Link>.</p>
        </Section>
      </main>
      <PublicFooter />
    </div>
  );
}
