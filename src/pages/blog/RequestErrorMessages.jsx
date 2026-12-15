import BlogLayout from '@/components/BlogLayout';
import { H2, P, Tip, Note, CodeBlock, InlineCode, Table, InArticleAd, RelatedArticles } from '@/components/GuideContent';

const code = (text) => <InlineCode>{text}</InlineCode>;

export default function RequestErrorMessages() {
  return (
    <BlogLayout
      title="Every Subdomain Request Error Message, Explained"
      description="The exact errors the Open Domains request form can show, what each one means in DNS terms, and the change that makes it go away."
      date="15 December 2026"
      category="Open Domains"
      tags={['open-domains', 'troubleshooting', 'dns', 'errors']}
      readTime={8}
    >
      <P>
        When the request form refuses a request, it shows a one-line error. Those lines are short on purpose, but they're not always obvious if you haven't spent much time with DNS. This post lists each one, word for word, grouped by what it's about, with the fix. If you've been sent here from a support conversation, use your browser's find (<InlineCode>Ctrl+F</InlineCode> or <InlineCode>⌘F</InlineCode>) to search for your error.
      </P>
      <Note>
        These are the errors the form shows before a request is saved. A request that's saved and then rejected by a reviewer comes with a written reason instead. Those are covered in <a href="/blog/why-subdomain-requests-get-rejected" className="text-indigo-400 hover:underline">Why Subdomain Requests Get Rejected</a>.
      </Note>

      <H2>Errors About the Name</H2>
      <Table
        headers={['Error', 'What It Means and How to Fix It']}
        rows={[
          [code('Invalid subdomain format'), 'The name is longer than 63 characters, starts with something other than a lowercase letter or digit, or contains uppercase letters, spaces or symbols. Use lowercase letters, digits and hyphens.'],
          [code('This subdomain name is reserved'), 'The name is kept back on this root domain, usually because we use it to run the service. Pick another name, or try the same name on a different root domain.'],
          [code('"name" looks like the protected brand "brand" and can\'t be registered.'), 'The name resembles a company or service that phishers often imitate. Choose a name that doesn\'t include the brand. If you represent the brand, contact support.'],
          [code('An open request already exists for this hostname. Continue its conversation instead of creating another request.'), 'You (or someone else) already have a request for this exact name that hasn\'t been decided yet. If it\'s yours, open it from My Requests and reply there.'],
        ]}
      />

      <H2>Errors About an A or AAAA Record</H2>
      <Table
        headers={['Error', 'What It Means and How to Fix It']}
        rows={[
          [code('A record requires a valid IPv4 address'), 'The value isn\'t four numbers separated by dots, like 203.0.113.10. If you pasted a URL or hostname, use a CNAME instead.'],
          [code('IPv4 octets must be 0–255'), 'One of the four numbers is above 255. Check for a typo.'],
          [code('AAAA requires a valid IPv6 address'), 'The value isn\'t an IPv6 address. IPv6 addresses contain colons, like 2001:db8::1. For an IPv4 address, use an A record.'],
          [code('Private, loopback, and link-local IP addresses are not permitted'), 'The address only works inside a private network (192.168.x.x, 10.x.x.x, 172.16–31.x.x, 127.x.x.x, 100.64–127.x.x and their IPv6 equivalents). Use the server\'s public IP, or expose it with a tunnel.'],
        ]}
      />

      <H2>Errors About a CNAME</H2>
      <P>
        The CNAME errors all come back to one DNS rule: a CNAME says "this name is really that other name", so it can't share its name with any other record and it must point to a hostname.
      </P>
      <Table
        headers={['Error', 'What It Means and How to Fix It']}
        rows={[
          [code('CNAME target must be a hostname, not an IP address'), 'Use an A record for an IPv4 address or an AAAA record for IPv6.'],
          [code('Invalid CNAME target'), 'The target contains a space, https://, a path or other characters that can\'t be in a hostname. Enter just the hostname, such as myproject.vercel.app.'],
          [code('CNAME cannot point to a nameserver (ns) hostname'), 'You entered a nameserver as a CNAME target. To delegate the name to your own nameservers, request NS records instead.'],
          [code('A CNAME must be the only record at a hostname. Use A/AAAA records or one CNAME, not both.'), 'Your request has a CNAME plus other records. Remove the CNAME, or remove everything else.'],
          [code('Cannot add CNAME: other records already exist for this hostname'), 'The name already has records, such as a TXT verification record. Delete them first, or use A/AAAA records instead of the CNAME.'],
          [code('Cannot add record: a CNAME already exists for this hostname'), 'The name already has a CNAME, so nothing else can be added. Replace the CNAME with A/AAAA records if you need other records too.'],
          [code('Only one CNAME record is allowed per hostname'), 'A name can only be an alias for one other name. Keep one target.'],
        ]}
      />
      <Tip>
        Many hosts ask for a TXT record at the same name as your CNAME to verify ownership. Usually that TXT record goes on a separate name that starts with an underscore, so it doesn't clash with the CNAME. The request form only accepts names that start with a letter or digit, so add it once your subdomain is approved, from the subdomain's DNS manager in your dashboard.
      </Tip>

      <InArticleAd />

      <H2>Errors About TXT, MX and NS Records</H2>
      <Table
        headers={['Error', 'What It Means and How to Fix It']}
        rows={[
          [code('TXT record must contain at least 6 letters or numbers'), 'The value is too short to be a real token or policy. Paste the full value your provider gave you.'],
          [code('TXT value too long'), 'TXT values are limited to 2,048 characters. A long DKIM key is fine. If you\'re over the limit, check you haven\'t pasted it twice.'],
          [code('MX requires a valid hostname'), 'Enter the mail server\'s hostname, optionally with its priority first ("10 mx.example.com"). With no priority, we use 10.'],
          [code('NS must be a valid FQDN'), 'Enter a full nameserver hostname, such as ns1.example.com, not an IP address.'],
          [code('NS delegation cannot coexist with other record types.'), 'NS hands the whole name to your nameservers, so other records for the name have to live there. Request NS records alone.'],
          [code('NS records require a £2+ donation to unlock. See Settings.'), 'NS delegation is unlocked by a donation of £2 or more from Settings. Once it\'s unlocked, NS requests are still reviewed.'],
        ]}
      />

      <H2>Errors About the Target Being Blocked</H2>
      <Table
        headers={['Error', 'What It Means and How to Fix It']}
        rows={[
          [code('This record value is not permitted: …'), 'The target is on our own blocklist. Any text after the colon gives the reason. Choose a different target.'],
          [code('This record value is not permitted: host is listed by feed as malicious'), 'A threat-intelligence feed we import lists the target as phishing or malware. If you believe that\'s wrong, ask the feed to delist it, then request again.'],
        ]}
      />

      <H2>Errors About the Request Itself</H2>
      <Table
        headers={['Error', 'What It Means and How to Fix It']}
        rows={[
          [code('A request must contain between 1 and 20 DNS records.'), 'Add at least one record. If you need more than 20 at one name, split them across requests, or delegate with NS.'],
          [code('Duplicate record in submission'), 'The same record appears twice in your request. Remove one copy.'],
          [code('This exact record already exists'), 'The name already has this record. Nothing needs to change.'],
          [code('A preview link is required'), 'Add a link to the project. A deployed URL on its current host is best.'],
          [code('Please complete the CAPTCHA'), 'The anti-bot check didn\'t finish. Wait for it to tick, then submit.'],
          [code('CAPTCHA verification failed. Please try again.'), 'The check expired or failed. Reload the page and submit again.'],
          [code('… is not accepting new requests right now because it is almost out of DNS record space.'), 'That root domain is nearly at its record limit. Choose another root domain.'],
          [code('New requests are disabled for this domain'), 'The root domain is closed to new names. Choose another root domain.'],
        ]}
      />

      <H2>Checking a Record Before You Submit</H2>
      <P>
        If you aren't sure what a host wants, look at what its own documentation asks for, then check the name is free with our <a href="/tools/subdomain-checker" className="text-indigo-400 hover:underline">Subdomain Checker</a>. After approval, you can confirm the record is live from any terminal:
      </P>
      <CodeBlock label="Check Your Record After Approval">
{`dig +short myproject.is-cool.dev CNAME
dig +short myproject.is-cool.dev A`}
      </CodeBlock>
      <P>
        Still stuck? Ask in our Discord with the exact error and what you entered. Leave out passwords and API keys.
      </P>

      <RelatedArticles articles={[
        { href: '/blog/why-subdomain-requests-get-rejected', title: 'Why Subdomain Requests Get Rejected', desc: 'The checks every request goes through' },
        { href: '/guides/dns-record-types/cname-record', title: 'CNAME Record Guide', desc: 'Rules and limitations of CNAMEs' },
        { href: '/guides/dns-record-types/txt-record', title: 'TXT Record Guide', desc: 'Verification, SPF and DKIM' },
        { href: '/guides/dns-record-types/ns-record', title: 'NS Record Guide', desc: 'Delegating a subdomain' },
      ]} />
    </BlogLayout>
  );
}
