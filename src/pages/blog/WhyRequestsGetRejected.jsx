import BlogLayout from '@/components/BlogLayout';
import { H2, H3, P, UL, LI, Note, Tip, InlineCode, InArticleAd, RelatedArticles } from '@/components/GuideContent';

export default function WhyRequestsGetRejected() {
  return (
    <BlogLayout
      title="Why Subdomain Requests Get Rejected (and How to Get Yours Approved)"
      description="Every Open Domains request goes through the same checks. Here is what each one looks for, the reasons we give most often when we say no, and how to fix a rejected request."
      date="15 December 2026"
      category="Open Domains"
      tags={['open-domains', 'requests', 'review', 'dns']}
      readTime={9}
    >
      <P>
        Most requests for a free subdomain on Open Domains are approved. The ones that aren't tend to fail for the same handful of reasons, and nearly all of them can be fixed in a couple of minutes. This post walks through what happens to a request from the moment you press submit, in the order the checks actually run, so you know what we look at and why.
      </P>
      <P>
        A request passes through three stages. First, the form checks the request itself and refuses it on the spot if something is wrong. Next, automated screening looks at your preview link and the request as a whole. Finally, if it isn't approved automatically, a person on the team reviews it.
      </P>

      <H2>Stage 1: Checks That Refuse a Request Before It Is Submitted</H2>
      <P>
        These checks run the moment you submit. If one fails, nothing is saved and you see an error straight away. None of them is a judgement about you or your project. They are rules that keep the DNS zone valid and safe for everyone sharing it.
      </P>

      <H3>The Name Isn't Valid</H3>
      <P>
        A label can be up to 63 characters and must start with a lowercase letter or digit. After that you can use letters, digits and hyphens, plus dots if you want a deeper name such as <InlineCode>api.myproject</InlineCode>. Uppercase letters, spaces and most punctuation are refused with <InlineCode>Invalid subdomain format</InlineCode>.
      </P>

      <H3>The Name Is Reserved or Imitates a Brand</H3>
      <P>
        Each root domain has a list of reserved names, mostly ones we use to run the service itself. We also keep a list of protected brands. If your name looks like one of them (say <InlineCode>paypal-login</InlineCode>), the form tells you it can't be registered. Brand imitation is the single most common pattern behind phishing on free subdomain services, so this check is strict. If you genuinely represent the brand, contact support and we can sort it out by hand.
      </P>

      <H3>The Record Points Somewhere It Can't</H3>
      <UL>
        <LI><strong>Private or local IP addresses.</strong> <InlineCode>192.168.x.x</InlineCode>, <InlineCode>10.x.x.x</InlineCode>, <InlineCode>127.0.0.1</InlineCode>, carrier-grade NAT ranges and IPv6 link-local or unique-local addresses only work on your own network, so a public DNS name can't usefully point at them. Use your public IP, or a tunnel such as Cloudflare Tunnel.</LI>
        <LI><strong>A CNAME that points to an IP address.</strong> A CNAME must name another hostname. If you have an IP, use an A record (IPv4) or AAAA record (IPv6).</LI>
        <LI><strong>A CNAME next to other records.</strong> DNS doesn't allow a CNAME to share a name with any other record. If you need A records and a TXT record at the same name, drop the CNAME.</LI>
        <LI><strong>NS mixed with anything else.</strong> NS records hand the whole name over to your own nameservers, so they can't be combined with other record types at the same name.</LI>
        <LI><strong>Very short TXT values.</strong> A TXT record needs at least six letters or digits. Real verification tokens and SPF records are always longer than that.</LI>
      </UL>

      <H3>The Target Is on a Blocklist</H3>
      <P>
        We check every target against our own blocklist and against imported threat-intelligence feeds that track known phishing and malware hosts. If your target is listed, the error names the feed that listed it. If you think the listing is wrong, take that up with the feed first. We'll accept the target once it is delisted.
      </P>

      <H3>The Root Domain Is Full or Closed</H3>
      <P>
        Each root domain has a limit on how many DNS records it can hold. When one gets close to that limit, we close it to new requests and the form suggests choosing another root domain. We have eight root domains, so there is almost always another one open.
      </P>

      <H3>NS Records Need Unlocking</H3>
      <P>
        Delegating a subdomain to your own nameservers gives you full control of everything under it. That makes NS the record type most open to abuse, so it is unlocked by a donation of £2 or more. This has been our policy since November 2024. Unlocking makes you eligible to request NS records. Each NS request is still reviewed.
      </P>

      <InArticleAd />

      <H2>Stage 2: Automated Screening</H2>
      <P>
        Once a request passes the form, two things happen in the background.
      </P>
      <UL>
        <LI><strong>We scan your preview link.</strong> Our scanner, Observer, loads the link you gave us and looks for signs of phishing, malware or a page that isn't what the request describes.</LI>
        <LI><strong>We run risk checks on the request.</strong> These look at things like the wording of the name and description, whether the preview link is a real public URL, and whether the same target is being requested by many different accounts.</LI>
      </UL>
      <P>
        If everything comes back clean and the record type is one we allow for instant approval, your subdomain goes live in seconds without waiting for a person. If anything is flagged, the request isn't rejected. It simply waits for a human. We don't publish the exact scoring rules, because the people who abuse free subdomains would use them to tune their requests.
      </P>
      <Note>
        An instant approval isn't the end of screening. Live hostnames keep being re-scanned. If a site later turns into something harmful, it is pulled back for staff review.
      </Note>

      <H2>Stage 3: Human Review, and the Reasons We Give Most Often</H2>
      <P>
        When a person reviews your request, they look at the name, the records, the preview link and what you told us the project is for. Every rejection comes with a written reason, shown on your request. These are the reasons we use most often, in the words you'll see:
      </P>

      <H3>1. "The preview link is missing or does not demonstrate an active project."</H3>
      <P>
        We ask for a preview link so we can see that there's a real project behind the request. A link to a blank page, a default "Welcome to nginx" page, a 404 or a login screen with nothing behind it doesn't tell us anything. Link to the deployed project on its current host instead, such as its <InlineCode>vercel.app</InlineCode> or <InlineCode>github.io</InlineCode> URL.
      </P>

      <H3>2. "Please provide a more detailed project description."</H3>
      <P>
        "My website" or "for testing" isn't enough. One or two sentences on what the project is and who it's for is plenty: "Portfolio site for my university coursework, built with Astro and hosted on Cloudflare Pages." Often we reply asking for more detail before we reject, so watch your request's conversation for a question from us.
      </P>

      <H3>3. "This project appears to be commercial or business-related."</H3>
      <P>
        Open Domains is for personal, educational, community, open-source and other non-commercial projects. That's in section 5 of the Terms of Service you agree to when you request a subdomain. Shops, agency sites, paid SaaS products and client work belong on a domain you own. Domains cost a few pounds a year, and our <a href="/guides/domain-management/point-domain-to-server" className="text-indigo-400 hover:underline">DNS guides</a> work just as well for them.
      </P>

      <H3>4. "This record value is blocked by our safety filters."</H3>
      <P>
        Sometimes a reviewer spots a target that should be blocked before our filters do: a known phishing kit, a shared host that is serving abuse, or a target that other rejected requests also used. Choose a different host.
      </P>

      <H3>5. Content We Don't Allow</H3>
      <P>
        Adult content, content aimed at children, anything illegal, and anything that promotes hate or violence are refused no matter how the request is worded. So are sites that impersonate a person, company or service, even as a joke.
      </P>

      <H2>What To Do if Your Request Was Rejected</H2>
      <UL>
        <LI><strong>Read the reason.</strong> It's on the request in your dashboard and in the email we send. Most reasons tell you exactly what to change.</LI>
        <LI><strong>Appeal if you can fix it in place.</strong> If the records were fine and the problem was a thin description or a preview that wasn't live yet, use <strong>Appeal</strong> on the rejected request. Explain what changed, for example "the site is now deployed at …". The request goes back into the queue with your message attached.</LI>
        <LI><strong>Submit a new request if the records were wrong.</strong> If the rejection was about the records themselves, an appeal can't change them. Submit a corrected request instead.</LI>
        <LI><strong>Ask on Discord</strong> if the reason doesn't make sense to you. Our support happens there, and we're happy to explain a decision.</LI>
      </UL>
      <Tip>
        Before you request, check the name is free on every root domain at once with our <a href="/tools/subdomain-checker" className="text-indigo-400 hover:underline">Subdomain Checker</a>. It needs no account, and it saves you from losing a request to a name that's already taken.
      </Tip>

      <H2>A Checklist for a Fast Approval</H2>
      <UL>
        <LI>A name made of lowercase letters, digits and hyphens that doesn't look like a brand.</LI>
        <LI>A public IP address or a hostname target. No private IPs, and no CNAME pointing at an IP.</LI>
        <LI>One CNAME on its own, or A/AAAA/TXT/MX records together. Never both.</LI>
        <LI>A preview link to a page that's live and shows the actual project.</LI>
        <LI>A sentence or two saying what the project is.</LI>
        <LI>A personal, educational, community or open-source project, not a business.</LI>
      </UL>
      <P>
        Get those right, and there's a good chance your subdomain is approved automatically within seconds of submitting. If not, it is reviewed by a person.
      </P>

      <RelatedArticles articles={[
        { href: '/tools/subdomain-checker', title: 'Subdomain Checker', desc: 'See if a name is free on every root domain' },
        { href: '/guides/dns-record-types/cname-record', title: 'CNAME Record Guide', desc: 'Why a CNAME must stand alone' },
        { href: '/guides/troubleshooting/incorrect-records', title: 'Fix Incorrect DNS Records', desc: 'Correct bad values and conflicts' },
        { href: '/blog/request-error-messages-explained', title: 'Every Request Error Message, Explained', desc: 'What each form error means and how to fix it' },
      ]} />
    </BlogLayout>
  );
}
