import BlogLayout from '@/components/BlogLayout';
import { H2, P, UL, LI, Note, InlineCode, Table, InArticleAd, RelatedArticles } from '@/components/GuideContent';

// New entries added to the GitHub registry each month, from its git history.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const BY_YEAR = {
  2022: [null, null, null, null, null, null, null, null, null, null, null, 94],
  2023: [38, 22, 18, 12, 19, 33, 33, 30, 19, 29, 27, 23],
  2024: [56, 33, 21, 34, 36, 163, 35, 41, 33, 46, 61, 31],
  2025: [31, 27, 7, 29, 23, 26, 41, 42, 40, 53, 53, 34],
  2026: [46, 53, 31, 23, null, null, null, null, null, null, null, null],
};
const YEARS = Object.keys(BY_YEAR);
const cell = (value) => (value === null ? '–' : String(value));
const total = (year) => BY_YEAR[year].reduce((sum, value) => sum + (value || 0), 0);

export default function RegistrationsByMonth() {
  return (
    <BlogLayout
      title="Four Years of Open Domains in Numbers: Registrations by Month"
      description="How many new subdomain entries the Open Domains registry took each month from December 2022 to April 2026, what drove the busy months, and where the platform stands today."
      date="15 December 2026"
      category="Open Domains"
      tags={['open-domains', 'data', 'history']}
      readTime={6}
    >
      <P>
        Open Domains took its first subdomain on 1 December 2022. For its first three and a half years, the whole service was a public GitHub repository: you asked for a subdomain by opening a pull request that added a small JSON file, and once it was merged, a script published the DNS records. Because every change went through git, the repository's history is a complete, public record of how the service grew. This post goes through it month by month.
      </P>

      <H2>New Registry Entries per Month</H2>
      <P>
        Each number is the count of new entries added to the registry that month. An entry is one hostname, such as <InlineCode>myproject.is-cool.dev</InlineCode>. A few entries are verification hostnames (the ones starting with an underscore) rather than sites, and the counts include entries that were later removed.
      </P>
      <Table
        headers={['Month', ...YEARS]}
        numeric={YEARS.map((_, index) => index + 1)}
        rows={[
          ...MONTHS.map((month, index) => [month, ...YEARS.map((year) => cell(BY_YEAR[year][index]))]),
          [<strong key="total">Total</strong>, ...YEARS.map((year) => <strong key={year}>{total(year)}</strong>)],
        ]}
        caption="New entries added to the Open Domains GitHub registry per month, December 2022 to April 2026, counted from the repository's git history."
      />
      <P>
        That's <strong>1,546 entries in total</strong>. A typical month brought in 20 to 50 new entries, with a slow first half of 2023 and a busier stretch from mid-2025.
      </P>

      <H2>What Drove the Busy Months</H2>
      <UL>
        <LI><strong>December 2022 (94).</strong> The launch month, on <InlineCode>is-not-a.dev</InlineCode>, <InlineCode>localplayer.dev</InlineCode> and <InlineCode>is-local.org</InlineCode>. <InlineCode>is-cool.dev</InlineCode> followed in January 2023 and went on to become the most popular root domain.</LI>
        <LI><strong>June 2024 (163).</strong> The busiest month in the registry's history. We launched <InlineCode>is-a-fullstack.dev</InlineCode> on 6 June 2024, and 119 of that month's entries were on the new root domain. A fresh root domain means every short, obvious name is free again, and that clearly mattered to people.</LI>
        <LI><strong>November 2024 (61).</strong> The second-busiest month of 2024. The same month, we started asking for a donation before approving new NS records, the record type most open to abuse. Existing NS records weren't affected.</LI>
        <LI><strong>October and November 2025 (53 each).</strong> The busiest months of 2025, in a stretch where every month from July to November had 40 or more.</LI>
      </UL>
      <P>
        Not every launch worked. We added <InlineCode>open-comm.org</InlineCode> in October 2025, but it only ever had 14 entries, and we shut it down on 22 July 2026 due to low usage.
      </P>

      <InArticleAd />

      <H2>Year by Year</H2>
      <Table
        headers={['Year', 'New Entries', 'Average per Month']}
        numeric={[1, 2]}
        rows={[
          ['2022 (December only)', '94', '94'],
          ['2023', '303', '25'],
          ['2024', '590', '49'],
          ['2025', '406', '34'],
          ['2026 (January to April)', '153', '38'],
        ]}
      />
      <P>
        2024 was the registry's biggest year, but more than a quarter of it came from the single <InlineCode>is-a-fullstack.dev</InlineCode> launch month. Without June, 2024 averages 39 a month, very close to the 2025 and early 2026 pace.
      </P>

      <H2>Why the Table Stops in April 2026</H2>
      <P>
        A GitHub repository was a good way to start. Every change was public and reviewable. But it meant everyone needed a GitHub account and had to edit JSON by hand, and every DNS change, however small, waited for a maintainer to merge a pull request. The registry took its last new entry on 18 April 2026. After that, new requests went through <strong>open-domains.com</strong>, where you request a subdomain with a form, manage your own records afterwards, and low-risk requests can be approved in seconds.
      </P>
      <P>
        Existing registry subdomains kept working. Their owners can bring them across with <strong>Migrate from GitHub</strong> on the new site.
      </P>

      <H2>Where Things Stand Now</H2>
      <P>
        On 14 December 2026, the platform was serving <strong>1,468 subdomains</strong> with <strong>4,046 DNS records</strong> across eight root domains. Three of those root domains are new since the move: <InlineCode>living-the.life</InlineCode>, and, from October 2026, <InlineCode>is-a-tech.guru</InlineCode> and <InlineCode>lives-in-the.cloud</InlineCode>. In the first two weeks of December 2026 alone, <strong>260 new DNS records</strong> were created on the platform.
      </P>
      <P>
        If you want to know what all those records actually point at, we've broken that down in <a href="/blog/what-open-domains-subdomains-point-at" className="text-indigo-400 hover:underline">What Open Domains Subdomains Point At</a>.
      </P>
      <Note>
        The monthly figures come from the public git history of the GitHub registry and count new entry files. The December 2026 platform figures come from our own database. All figures are totals only and don't identify anyone.
      </Note>

      <RelatedArticles articles={[
        { href: '/blog/what-open-domains-subdomains-point-at', title: 'What Open Domains Subdomains Point At', desc: 'Record types and hosts in numbers' },
        { href: '/blog/why-subdomain-requests-get-rejected', title: 'Why Subdomain Requests Get Rejected', desc: 'The checks every request goes through' },
        { href: '/tools/subdomain-checker', title: 'Subdomain Checker', desc: 'Find a free name on every root domain' },
        { href: '/blog/what-is-a-subdomain-and-why-use-one', title: 'What Is a Subdomain?', desc: 'The basics, in plain English' },
      ]} />
    </BlogLayout>
  );
}
