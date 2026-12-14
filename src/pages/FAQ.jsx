import { PublicFooter, PublicNav } from '@/components/PublicPageLayout';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ChevronDown, ChevronUp } from 'lucide-react';
import { DiscordSupportCallout } from '@/components/DiscordSupport';



const faqs = [
  { q: 'How do I get support?', a: 'Support is provided in our Discord server. Join it to ask questions about requests, DNS records or your account, and to get help from the team and the community. Use the Discord Support link at the top or bottom of any page.' },
  { q: 'Is Open Domains really free?', a: 'Yes. Open Domains is completely free to use. We do not charge for subdomain registration, DNS management, or reviews. The service is funded by donations and by ads on our guides and blog, and is provided as a public good for developers and students. We never place ads on your subdomain or your website.' },
  { q: 'Who can use Open Domains?', a: 'Anyone can use Open Domains for legitimate, non-commercial projects. We welcome developers, students, researchers, hobbyists, and open-source maintainers. Subdomains are intended for genuine projects — not spam, phishing, or any activity that violates our Terms of Service.' },
  { q: 'How long does approval take?', a: 'Most requests are reviewed within 1–2 business days. Complex or unusual requests may take slightly longer. Our team reviews every request manually to ensure quality and safety.' },
  { q: 'Why was my request rejected?', a: 'Requests may be rejected for several reasons: the subdomain name was inappropriate or reserved, the DNS target appeared suspicious or did not resolve correctly, the project description was missing or insufficient, or the request violated our usage policies. You will always receive a rejection reason.' },
  { q: 'Can I update my subdomain after it\'s approved?', a: 'Yes. You can submit an edit request from your dashboard at any time. Changes to your DNS record — such as updating the target IP or CNAME — require admin approval before they are applied to the live Cloudflare record.' },
  { q: 'What record types are supported?', a: 'We support A, AAAA, CNAME, MX, and TXT records. If you have a specific requirement not covered by these types, you can mention it in your request and we\'ll evaluate it on a case-by-case basis.' },
  { q: 'Can I point my subdomain to a local IP?', a: 'No. Requests pointing to private or local IP addresses (such as 192.168.x.x or 10.x.x.x) will be rejected. Subdomains must point to publicly routable addresses.' },
  { q: 'What is Cloudflare proxying?', a: 'When you enable Cloudflare proxying, traffic to your subdomain routes through Cloudflare\'s CDN before reaching your server. This provides DDoS protection, caching, and hides your real IP. You can toggle this on or off via an edit request.' },
  { q: 'How do I report abuse?', a: 'Use our Report Abuse page to flag subdomains that are being used for phishing, spam, or other harmful activities. We take abuse reports seriously and act quickly.' },
  { q: 'Can subdomains be revoked?', a: 'Yes. We reserve the right to suspend or revoke any subdomain that violates our Terms of Service, is found to be involved in abuse, or is abandoned (unused) for extended periods.' },
  { q: 'Is there a limit on how many subdomains I can request?', a: 'Currently, we allow a reasonable number of subdomains per account. Accounts requesting an unusually high number of subdomains may be reviewed or rate-limited. This is to prevent abuse and ensure fair use for everyone.' },
  { q: 'Do you have an uptime guarantee?', a: 'We use Cloudflare\'s enterprise-grade infrastructure for DNS, which has industry-leading uptime. While we do not offer a formal SLA for free accounts, we aim to maintain 99.9%+ DNS availability. Our platform itself may have scheduled maintenance windows.' },
];

function FAQItem({ q, a }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border border-slate-700/50 rounded-xl overflow-hidden">
      <button onClick={() => setOpen(!open)} aria-expanded={open}
        className="w-full flex items-center justify-between px-5 py-4 text-left hover:bg-slate-800/30 transition-colors">
        <span className="text-white font-medium text-sm pr-4">{q}</span>
        {open ? <ChevronUp size={16} className="text-slate-400 shrink-0" /> : <ChevronDown size={16} className="text-slate-400 shrink-0" />}
      </button>
      {/* Always in the page (hidden when closed) so the answers are in the pre-rendered HTML. */}
      <div hidden={!open} className="px-5 pb-4 border-t border-slate-700/50">
        <p className="text-slate-400 text-sm leading-relaxed pt-3">{a}</p>
      </div>
    </div>
  );
}

export default function FAQ() {
  return (
    <div className="bg-slate-950 min-h-screen text-white">
      <PublicNav />
      <div className="max-w-3xl mx-auto px-4 sm:px-6 py-20">
        <h1 className="text-4xl font-bold text-white mb-4">Frequently Asked Questions</h1>
        <p className="text-slate-400 text-lg mb-12">Everything you need to know about Open Domains.</p>
        <div className="space-y-3">
          {faqs.map(f => <FAQItem key={f.q} {...f} />)}
        </div>
        <DiscordSupportCallout tone="slate" className="mt-12" title="Still Have Questions?" />
        <p className="mt-4 text-center text-xs text-slate-400">For private matters you can also use the <Link to="/contact" className="text-indigo-400 hover:underline">contact form</Link>.</p>
      </div>
      <PublicFooter />
    </div>
  );
}