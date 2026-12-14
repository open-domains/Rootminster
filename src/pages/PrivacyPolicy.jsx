import { Link } from 'react-router-dom';
import { PublicFooter, PublicNav } from '@/components/PublicPageLayout';

function Section({ title, children }) {
  return (
    <section className="space-y-3">
      <h2 className="text-xl font-semibold text-foreground">{title}</h2>
      <div className="space-y-3 text-sm leading-7 text-muted-foreground">{children}</div>
    </section>
  );
}

export default function PrivacyPolicy() {
  return (
    <div className="min-h-screen bg-background text-foreground">
      <PublicNav />
      <main className="mx-auto max-w-4xl space-y-10 px-4 py-16 sm:px-6 sm:py-20">
        <header className="border-b border-border pb-8">
          <p className="mb-2 text-xs font-semibold uppercase tracking-[0.2em] text-primary">Legal</p>
          <h1 className="text-4xl font-bold tracking-tight">Privacy Policy</h1>
          <p className="mt-3 text-sm text-muted-foreground">Last updated: 14 December 2026</p>
        </header>

        <Section title="1. Introduction">
          <p>Open Domains (we, us or our) runs open-domains.com and the free subdomain service on it. The service is built on Rootminster, the open-source platform software we develop to run it, so you may see the Rootminster name in cookie names, API documentation and emails. This policy explains what personal data we collect, why we use it, who we share it with and the choices available to you.</p>
          <p>Open Domains is operated from the United Kingdom and is the controller of the personal data described here. Our Terms of Service are governed by the laws of England and Wales. You can reach us at <a href="mailto:andrew@open-domains.com" className="text-primary hover:underline">andrew@open-domains.com</a>.</p>
        </Section>
        <Section title="2. Information We Collect">
          <p><strong className="text-foreground">Account data:</strong> your name, email address, authentication details, role, security settings and connected social or Discord identities.</p>
          <p><strong className="text-foreground">Requests and DNS data:</strong> requested names, records, targets, project descriptions, review messages and related activity.</p>
          <p><strong className="text-foreground">Security and technical data:</strong> IP address, device and browser information, audit events, abuse signals, error diagnostics and API activity.</p>
          <p><strong className="text-foreground">Optional analytics:</strong> when you consent, Umami and Google Analytics collect basic visit and feature-usage information. Their scripts are not loaded before analytics consent.</p>
          <p><strong className="text-foreground">Advertising data:</strong> on our guides and blog, Google collects device, browser and cookie identifiers and information about the pages you visit to show and measure ads. See section 4.</p>
          <p><strong className="text-foreground">Communications and payments:</strong> support messages, abuse reports and donation transaction references where relevant. We do not store full card details.</p>
        </Section>
        <Section title="3. How We Use Information">
          <p>We use data to provide and secure accounts, process and review domain requests, manage DNS, send status and security notifications, operate role-based tools, investigate abuse, provide support, maintain backups, diagnose errors and improve the platform.</p>
          <p>We do not sell personal data. Our guides and blog show ads served by Google, which help pay for the free service; section 4 explains how they work and how to opt out. We never place ads on your subdomain or on the websites you host.</p>
        </Section>
        <Section title="4. Advertising">
          <p>We show ads from Google AdSense on our guides, blog posts and their index pages. We do not show ads on the homepage, account or dashboard pages, sign-in pages, legal pages or tools, and we never inject ads into the subdomains or websites of our users.</p>
          <p>Third-party vendors, including Google, use cookies to serve ads based on your prior visits to this website or other websites. Google's use of advertising cookies enables it and its partners to serve ads to you based on your visits to this site and/or other sites on the internet. Learn more in <a href="https://policies.google.com/technologies/partner-sites" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">How Google uses information from sites that use its services</a>.</p>
          <p>You can opt out of personalised advertising in Google's <a href="https://adssettings.google.com" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">Ad Settings</a>. You can also opt out of other third-party vendors' use of cookies for personalised advertising at <a href="https://www.aboutads.info/choices" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">aboutads.info</a> or, in Europe, <a href="https://www.youronlinechoices.eu" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">youronlinechoices.eu</a>.</p>
          <p>If you are in the European Economic Area, the United Kingdom or Switzerland, Google's consent message (a Google-certified consent management platform using the IAB Transparency and Consent Framework) asks for your choice before advertising cookies are used to personalise ads. You can change that choice at any time from Cookie Settings. Without consent, Google may still show non-personalised or limited ads, which use cookies only for purposes such as frequency capping, fraud prevention and aggregated reporting.</p>
        </Section>
        <Section title="5. Service Providers and Sharing">
          <p>Data may be processed by Cloudflare for DNS, anti-abuse checks and configured backups; Google AdSense for ads on our guides and blog (see section 4); Stripe for optional donations; email providers for transactional messages; GitHub, Google or Discord when you choose a connected login or integration; GlitchTip for scrubbed diagnostics; and Google Analytics or our self-hosted Umami instance only when analytics consent is given.</p>
          <p>We may also disclose information when required by law or necessary to protect users and the service. DNS records are public by design and can be queried by anyone.</p>
        </Section>
        <Section title="6. Retention and Deletion">
          <p>We retain account and request data while needed to provide the service and meet security, legal and operational requirements. Retention periods can vary by data type and deployment settings. You can export your account data from Settings. You can also request account deletion from Settings: requests for accounts without active subdomains may be approved automatically, while accounts with subdomains require staff review so mistakes can be cancelled and illegal, abusive or risky subdomains can be assessed before public DNS is removed.</p>
          <p>Backups, security logs and deletion tombstones may expire on separate schedules or be retained where needed for security, abuse prevention, dispute handling or legal compliance.</p>
        </Section>
        <Section title="7. Cookies and Browser Storage">
          <p>Essential storage supports authentication, security and preferences. Optional analytics storage is used only after consent. Google sets advertising cookies on pages that show ads, as described in section 4. You can reject or withdraw analytics consent, and change your ad choices, at any time without losing access to core features.</p>
          <p>Names, purposes and durations are listed in our <Link to="/cookie-policy" className="text-primary hover:underline">Cookie Policy</Link>.</p>
        </Section>
        <Section title="8. Your Rights">
          <p>Depending on where you live, you may have rights to access, correct, delete, restrict or object to processing of your personal data, and to receive a portable copy. You may also withdraw consent for consent-based processing. We may need to verify your identity before fulfilling a request.</p>
        </Section>
        <Section title="9. Security">
          <p>We use HTTPS, access controls, role-based permissions, audit logging and account-security features to protect data. No internet service can guarantee absolute security, so use a strong unique password and enable two-factor authentication.</p>
        </Section>
        <Section title="10. Changes to This Policy">
          <p>We may update this policy as our service or its providers change. The current version and effective date will be published here.</p>
        </Section>
        <Section title="11. Contact">
          <p>For privacy questions or requests, email <a href="mailto:andrew@open-domains.com" className="text-primary hover:underline">andrew@open-domains.com</a> or use our <Link to="/contact" className="text-primary hover:underline">contact page</Link>.</p>
        </Section>
      </main>
      <PublicFooter />
    </div>
  );
}
