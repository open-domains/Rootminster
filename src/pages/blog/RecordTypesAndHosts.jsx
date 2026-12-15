import BlogLayout from '@/components/BlogLayout';
import { H2, P, UL, LI, Note, Tip, InlineCode, Table, InArticleAd, RelatedArticles } from '@/components/GuideContent';

export default function RecordTypesAndHosts() {
  return (
    <BlogLayout
      title="What Open Domains Subdomains Point At: Record Types and Hosts in Numbers"
      description="Aggregate figures from our DNS zones and our old GitHub registry: which record types people use, which hosts they point at, and what that means if you're setting one up."
      date="15 December 2026"
      category="Open Domains"
      tags={['open-domains', 'data', 'dns', 'hosting']}
      readTime={7}
    >
      <P>
        Every guide on this site starts with "it depends on your host". So we went and counted. This post uses aggregate figures from two sources: our live DNS zones as of 14 December 2026, and the old GitHub registry that ran Open Domains from December 2022 until we moved to open-domains.com in 2026. Nothing here identifies a person or a project. It's counts and percentages only.
      </P>

      <H2>The Platform Today</H2>
      <P>
        On 14 December 2026, Open Domains was serving <strong>1,468 subdomains</strong> with <strong>4,046 DNS records</strong> between them across <strong>eight root domains</strong>, so the average subdomain has between two and three records. That fits what we see in practice: a CNAME or a pair of A records for the site, plus a TXT record or two for verification or email.
      </P>
      <P>
        Here's how those records are spread across the root domains, as of each zone's most recent sync:
      </P>
      <Table
        headers={['Root Domain', 'DNS Records', 'Share']}
        numeric={[1, 2]}
        rows={[
          ['is-cool.dev', '1,597', '40%'],
          ['is-local.org', '869', '22%'],
          ['is-not-a.dev', '480', '12%'],
          ['localplayer.dev', '475', '12%'],
          ['is-a-fullstack.dev', '359', '9%'],
          ['living-the.life', '135', '3%'],
          ['lives-in-the.cloud', '47', '1%'],
          ['is-a-tech.guru', '25', '1%'],
        ]}
        caption="Records per root domain at each zone's last sync before 14 December 2026. Percentages are rounded."
      />
      <P>
        <InlineCode>is-cool.dev</InlineCode> holds two in every five records on the platform. It has been with us since January 2023 and is still the one most people pick. The three root domains we've added since leaving GitHub (<InlineCode>living-the.life</InlineCode>, <InlineCode>lives-in-the.cloud</InlineCode> and <InlineCode>is-a-tech.guru</InlineCode>) are much emptier, so short and common names are far more likely to be free there. Our <a href="/tools/subdomain-checker" className="text-indigo-400 hover:underline">Subdomain Checker</a> checks all eight at once.
      </P>

      <H2>Which Record Types People Use</H2>
      <P>
        To see what people are setting up now, we looked at the 500 most recent DNS records created on the platform, which covers 18 November to 14 December 2026:
      </P>
      <Table
        headers={['Record Type', 'Records', 'Share']}
        numeric={[1, 2]}
        rows={[
          ['CNAME', '232', '46%'],
          ['A', '134', '27%'],
          ['TXT', '81', '16%'],
          ['MX', '22', '4%'],
          ['AAAA', '17', '3%'],
          ['NS', '14', '3%'],
        ]}
        caption="The 500 most recently created DNS records, 18 November to 14 December 2026."
      />
      <P>
        For comparison, here's the same question for the old GitHub registry. These figures count registry entries that contained each type, out of the 1,249 entries in the registry when it closed. One entry can contain several types, so the shares add up to more than 100%.
      </P>
      <Table
        headers={['Record Type', 'Entries Using It', 'Share of Entries']}
        numeric={[1, 2]}
        rows={[
          ['CNAME', '537', '43%'],
          ['A', '453', '36%'],
          ['TXT', '227', '18%'],
          ['MX', '85', '7%'],
          ['NS', '72', '6%'],
          ['AAAA', '23', '2%'],
          ['SRV', '6', 'Under 1%'],
        ]}
        caption="Entries in the GitHub registry when it closed, by record type."
      />
      <P>A few things stand out across both sets:</P>
      <UL>
        <LI><strong>CNAME is the most common record type.</strong> Most people are pointing at a hosting platform that gives them a hostname, rather than running their own server.</LI>
        <LI><strong>TXT is the third most common type, ahead of MX.</strong> Most TXT records are domain verification for a host or an email sender, not email policy. If your host asks you to verify the domain, you're in good company.</LI>
        <LI><strong>AAAA is rare.</strong> Only about 3% of new records are IPv6. If your server has an IPv6 address, adding an AAAA record next to your A record costs nothing and makes your site reachable over IPv6.</LI>
        <LI><strong>NS is rare.</strong> Delegating a subdomain to your own nameservers is powerful, but most projects don't need it. It's also the only type that needs unlocking with a donation.</LI>
      </UL>

      <InArticleAd />

      <H2>Which Hosts People Point At</H2>
      <P>
        Our live database stores record values, not which company a value belongs to, so for hosts we used the old registry, where every entry is a public JSON file. We matched CNAME targets by their hostname suffix (for example <InlineCode>github.io</InlineCode> or <InlineCode>vercel.app</InlineCode>) and A records against the published IP addresses of GitHub Pages, Vercel and Netlify. Each entry is counted once per host.
      </P>
      <Table
        headers={['Where It Points', 'Entries', 'Share']}
        numeric={[1, 2]}
        rows={[
          ['An IP address we couldn\'t match to a known host', '338', '27%'],
          ['GitHub Pages', '228', '18%'],
          ['Other hostnames (CNAME)', '140', '11%'],
          ['Vercel', '118', '9%'],
          ['Its own nameservers (NS)', '72', '6%'],
          ['Cloudflare Pages', '64', '5%'],
          ['Netlify', '26', '2%'],
          ['Replit', '18', '1%'],
          ['Render', '15', '1%'],
          ['AWS, Railway, Firebase, Koyeb, Cloudflare Tunnel, GitLab Pages and others', '45', '4%'],
        ]}
        caption="GitHub registry entries by hosting target, out of 1,249. Entries with only TXT or MX records aren't counted, so shares don't add up to 100%."
      />
      <P>
        The biggest group is an A record to an IP address that doesn't belong to a well-known static host. We can't see what's behind those IPs from the registry, but they're most likely virtual private servers and self-hosted machines. That's why our <a href="/guides/hosting-providers/vps-nginx" className="text-indigo-400 hover:underline">VPS and Nginx guide</a> exists.
      </P>
      <P>
        Among named platforms, <strong>GitHub Pages is the clear favourite</strong>, with about as many entries as Vercel, Cloudflare Pages and Netlify combined. That's probably because the service itself started on GitHub, so many people found us while they were already putting a project there.
      </P>

      <H2>What This Means When You Set Up Your Own</H2>
      <UL>
        <LI><strong>On GitHub Pages, Vercel, Netlify or Cloudflare Pages:</strong> request a single CNAME to the hostname the platform gives you, then add the custom domain in the platform's settings. Our guides for <a href="/guides/hosting-providers/github-pages" className="text-indigo-400 hover:underline">GitHub Pages</a>, <a href="/guides/hosting-providers/vercel" className="text-indigo-400 hover:underline">Vercel</a>, <a href="/guides/hosting-providers/netlify" className="text-indigo-400 hover:underline">Netlify</a> and <a href="/guides/hosting-providers/cloudflare-pages" className="text-indigo-400 hover:underline">Cloudflare Pages</a> walk through each one.</LI>
        <LI><strong>On your own server:</strong> request an A record to the server's public IP, plus AAAA if it has IPv6. Never use a private address like <InlineCode>192.168.x.x</InlineCode>. It's refused, and it wouldn't work from outside your network anyway.</LI>
        <LI><strong>For verification:</strong> once your subdomain is approved, add the host's TXT record from the DNS manager in your dashboard. You don't need a separate request for it.</LI>
      </UL>
      <Note>
        Figures are aggregate counts from our own systems. The registry figures cover the GitHub-based registry only, from December 2022 until it closed in 2026, and include entries for verification records as well as sites.
      </Note>
      <Tip>
        Want to see how we got from a GitHub repository to this? Read <a href="/blog/open-domains-registrations-by-month" className="text-indigo-400 hover:underline">Four Years of Open Domains in Numbers</a> for the month-by-month history.
      </Tip>

      <RelatedArticles articles={[
        { href: '/blog/open-domains-registrations-by-month', title: 'Four Years of Open Domains in Numbers', desc: 'Registry entries by month since 2022' },
        { href: '/guides/dns-record-types/cname-record', title: 'CNAME Record Guide', desc: 'The most used record type here' },
        { href: '/guides/hosting-providers/github-pages', title: 'GitHub Pages DNS Setup', desc: 'The most popular host here' },
        { href: '/guides/dns-record-types/aaaa-record', title: 'AAAA Record Guide', desc: 'Add IPv6 to your subdomain' },
      ]} />
    </BlogLayout>
  );
}
