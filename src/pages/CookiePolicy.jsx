import { Link } from 'react-router-dom';
import { PublicFooter, PublicNav } from '@/components/PublicPageLayout';
import { Button } from '@/components/ui/button';
import { openCookieSettings } from '@/lib/cookie-consent';

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold text-foreground">{title}</h2>
      <div className="space-y-3 text-sm leading-7 text-muted-foreground">{children}</div>
    </section>
  );
}

const cookies = [
  ['rootminster_session', 'Essential', 'Keeps you securely signed in.', 'Normally 30 days; deployments can configure a shorter period'],
  ['rootminster_cookie_consent', 'Essential', 'Remembers your cookie choices.', '6 months'],
  ['sidebar_state', 'Essential Preference', 'Remembers whether the navigation sidebar is open.', '7 days'],
  ['_ga', 'Analytics', 'Helps Google Analytics distinguish visits.', 'Up to 2 years'],
  ['_ga_<container-id>', 'Analytics', 'Maintains Google Analytics session state.', 'Up to 2 years'],
  ['__gads', 'Advertising (Google)', 'Set by Google AdSense on pages with ads to serve and measure ads and limit how often you see the same ad.', 'Up to 13 months'],
  ['__gpi', 'Advertising (Google)', 'Set by Google AdSense to record ad interactions and limit repeated ads.', 'Up to 13 months'],
  ['__eoi', 'Advertising (Google)', 'Set by Google AdSense for ad security and fraud prevention.', 'Up to 6 months'],
  ['IDE (doubleclick.net)', 'Advertising (Google)', 'Third-party cookie Google uses to show personalised ads and measure their performance across sites.', 'Up to 13 months in Europe, up to 2 years elsewhere'],
  ['FCCDCF, FCNEC', 'Consent (Google)', "Store your choices in Google's consent message in the EEA, the UK and Switzerland.", 'Up to 13 months'],
];

export default function CookiePolicy() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicNav />
      <main className="mx-auto max-w-4xl space-y-10 px-4 py-16 sm:px-6 sm:py-20">
        <header className="border-b border-border pb-8">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Legal</p>
          <h1 className="text-4xl font-bold tracking-tight">Cookie Policy</h1>
          <p className="mt-3 text-sm text-muted-foreground">Last updated: 14 December 2026</p>
        </header>

        <Section title="1. What This Policy Covers">
          <p>Open Domains uses cookies and similar browser storage to run the service, protect accounts, remember preferences and, only when you agree, measure how the service is used. Google also sets advertising cookies on our guides and blog, which show ads.</p>
          <p>Essential storage is required for the platform to work. Analytics is optional and its scripts are not loaded until you consent. Rejecting analytics or personalised ads does not prevent you from using core platform features. Cookie names that start with rootminster come from Rootminster, the platform software that runs Open Domains.</p>
          <Button variant="outline" onClick={openCookieSettings}>Review Cookie Settings</Button>
        </Section>

        <Section title="2. Cookies We Use">
          <div className="overflow-x-auto rounded-xl border border-border">
            <table className="w-full min-w-[680px] text-left text-sm">
              <thead className="bg-muted/50 text-foreground"><tr><th className="p-3 font-medium">Name</th><th className="p-3 font-medium">Category</th><th className="p-3 font-medium">Purpose</th><th className="p-3 font-medium">Duration</th></tr></thead>
              <tbody>{cookies.map(([name, category, purpose, duration]) => <tr key={name} className="border-t border-border"><td className="p-3 font-mono text-xs text-foreground">{name}</td><td className="p-3">{category}</td><td className="p-3">{purpose}</td><td className="p-3">{duration}</td></tr>)}</tbody>
            </table>
          </div>
          <p>The authentication cookie is HttpOnly and uses SameSite=Lax. It is marked Secure when the site is served over HTTPS. Its exact duration follows the session setting selected by the platform operator.</p>
        </Section>

        <Section title="3. Similar Browser Storage">
          <p>We use local storage for your theme and language, trusted-browser status, and—in supported sign-in flows—an access token. Trusted-browser data and access tokens are removed when revoked, cleared or logged out. Theme and language preferences remain until changed or browser data is cleared.</p>
          <p>We also use temporary session storage for two-factor verification state and safe application update recovery. Session storage is removed when the browser tab or session ends.</p>
        </Section>

        <Section title="4. Analytics and Security Services">
          <p>With analytics consent, the site loads self-hosted Umami from analytics.open-domains.com and Google Analytics. These services help us understand visits and feature usage. We do not use them to build advertising profiles.</p>
          <p>Cloudflare Turnstile may run as an essential anti-abuse check. GlitchTip may receive scrubbed technical error and performance information needed to diagnose failures and protect the service. These security and reliability tools are not used for advertising.</p>
        </Section>

        <section id="advertising" className="scroll-mt-24 space-y-3">
          <h2 className="text-xl font-semibold text-foreground">5. Advertising Cookies</h2>
          <div className="space-y-3 text-sm leading-7 text-muted-foreground">
            <p>Our guides, blog posts and their index pages show ads from Google AdSense. Other pages, including the homepage, your dashboard and account pages, show no ads, and we never place ads on our users' subdomains.</p>
            <p>Third-party vendors, including Google, use cookies to serve ads based on your prior visits to this website or other websites. Google's use of advertising cookies enables it and its partners to serve ads to you based on your visits to this site and/or other sites on the internet. See <a className="text-primary hover:underline" href="https://policies.google.com/technologies/ads" target="_blank" rel="noopener noreferrer">how Google uses cookies in advertising</a>.</p>
            <p>In the European Economic Area, the United Kingdom and Switzerland, Google's certified consent message asks for your choice before advertising cookies are used to personalise ads. Elsewhere, you can opt out of personalised ads in Google's <a className="text-primary hover:underline" href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer">Ad Settings</a>, and out of other vendors' personalised ads at <a className="text-primary hover:underline" href="https://www.aboutads.info/choices" target="_blank" rel="noopener noreferrer">aboutads.info</a> or <a className="text-primary hover:underline" href="https://www.youronlinechoices.eu" target="_blank" rel="noopener noreferrer">youronlinechoices.eu</a>.</p>
          </div>
        </section>

        <Section title="6. Change or Withdraw Your Choice">
          <p>Use the <strong className="text-foreground">Cookie Settings</strong> link in the footer at any time to accept or reject analytics or to change your ad choices. Withdrawing analytics consent disables analytics and removes the Google Analytics cookies we can access. You can also delete stored data in your browser settings.</p>
        </Section>

        <Section title="7. Changes and Contact">
          <p>We may update this policy when our storage or providers change. The latest version and date will remain on this page. For privacy questions, email <a className="text-primary hover:underline" href="mailto:andrew@open-domains.com">andrew@open-domains.com</a> or use our <Link className="text-primary hover:underline" to="/contact">contact page</Link>.</p>
          <p>See our <Link className="text-primary hover:underline" to="/privacy-policy">Privacy Policy</Link> for more information about how personal data is handled.</p>
        </Section>
      </main>
      <PublicFooter />
    </div>
  );
}
