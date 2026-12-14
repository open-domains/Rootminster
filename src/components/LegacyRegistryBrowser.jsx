import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, Loader2, RefreshCw, Search } from 'lucide-react';
import { rootminster } from '@/api/rootminsterClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';

const FILTERS = [
  { value: 'all', label: 'All Domains' },
  { value: 'github_id', label: 'Has GitHub ID' },
  { value: 'email_only', label: 'Email Only' },
  { value: 'ns', label: 'NS Records (Donor)' },
  { value: 'on_platform', label: 'On an Account' },
  { value: 'not_on_platform', label: 'Not on an Account' },
  { value: 'linked_unclaimed', label: 'GitHub Linked, Not Claimed' },
];
const PAGE_SIZE = 50;

function Pill({ children, tone = 'muted' }) {
  const tones = {
    muted: 'bg-muted text-muted-foreground',
    good: 'bg-emerald-500/10 text-emerald-800 dark:text-emerald-300',
    warn: 'bg-amber-500/10 text-amber-800 dark:text-amber-300',
    donor: 'bg-pink-500/10 text-pink-700 dark:text-pink-300',
  };
  return <span className={`inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-medium ${tones[tone]}`}>{children}</span>;
}

function Account({ entry }) {
  if (entry.held_by_email) {
    const theirs = entry.linked_user_id && entry.held_by_id === entry.linked_user_id;
    return <span className="flex flex-col gap-1"><span className="break-all">{entry.held_by_email}</span>{theirs ? <Pill tone="good">Claimed by GitHub Owner</Pill> : entry.linked_user_id ? <Pill tone="warn">Held by Another Account</Pill> : null}</span>;
  }
  if (entry.linked_user_email) return <span className="flex flex-col gap-1"><span className="break-all text-muted-foreground">{entry.linked_user_email}</span><Pill tone="warn">Linked, Not Claimed</Pill></span>;
  return <span className="text-muted-foreground">Not Claimed</span>;
}

function Owner({ entry, repo }) {
  return <span className="flex flex-col gap-0.5">
    {entry.github_login
      ? <span className="font-medium">{entry.github_login} <span className="text-[11px] font-normal text-muted-foreground">#{entry.github_user_id}</span></span>
      : <span className="text-muted-foreground">No GitHub ID</span>}
    <span className="break-all text-muted-foreground">{entry.owner_email || 'No email'}</span>
    {entry.owner_login && entry.owner_login.toLowerCase() !== entry.github_login?.toLowerCase() && <span className="text-[11px] text-muted-foreground">File names {entry.owner_login}</span>}
    {entry.pr_number && <a href={`https://github.com/${repo}/pull/${entry.pr_number}`} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-[11px] text-primary hover:underline">PR #{entry.pr_number}<ExternalLink size={10} aria-hidden="true" /></a>}
  </span>;
}

// Browses the stored copy of the legacy GitHub registry for the GitHub OAuth module.
export default function LegacyRegistryBrowser() {
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    setError('');
    try {
      const result = await rootminster.functions.invoke('adminLegacyRegistry', { action: 'list', q: search, filter, page, page_size: PAGE_SIZE });
      setData(result.data);
    } catch (err) {
      setError(err?.response?.data?.error || err.message || 'Could not load the legacy registry');
    } finally { setLoading(false); }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [search, filter, page]);

  const submit = (event) => { event.preventDefault(); setPage(1); setSearch(query.trim()); };
  const pages = data ? Math.max(1, Math.ceil(data.total / data.page_size)) : 1;

  return <div className="space-y-4">
    <div>
      <h2 className="font-semibold">Legacy Registry</h2>
      <p className="mt-1 text-xs text-muted-foreground">The stored copy of the old GitHub registry. Sync it from the Settings tab. The GitHub ID belongs to whoever opened the pull request that added the domain.</p>
    </div>
    <div className="flex flex-col gap-2 sm:flex-row">
      <form onSubmit={submit} className="relative flex-1">
        <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
        <Input value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search domain, email, GitHub username or ID" aria-label="Search the legacy registry" className="pl-8" />
      </form>
      <Select value={filter} onValueChange={(value) => { setFilter(value); setPage(1); }}>
        <SelectTrigger className="sm:w-60" aria-label="Filter"><SelectValue /></SelectTrigger>
        <SelectContent>{FILTERS.map((item) => <SelectItem key={item.value} value={item.value}>{item.label}</SelectItem>)}</SelectContent>
      </Select>
      <Button type="button" variant="outline" onClick={load} disabled={loading} className="gap-2">{loading ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}Refresh</Button>
    </div>
    {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    {data && <p role="status" className="text-xs text-muted-foreground">{data.total} {data.total === 1 ? 'domain' : 'domains'}</p>}
    {data && data.entries.length === 0 && !loading && <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">{data.total === 0 && !search && filter === 'all' ? 'Nothing stored yet. Sync the registry from the Settings tab.' : 'No domains match.'}</p>}
    {data && data.entries.length > 0 && <div className="overflow-x-auto rounded-lg border border-border">
      <table className="w-full min-w-[760px] text-left text-xs">
        <thead className="bg-muted/40 text-muted-foreground"><tr><th className="px-3 py-2 font-medium">Domain</th><th className="px-3 py-2 font-medium">Records</th><th className="px-3 py-2 font-medium">Old Owner</th><th className="px-3 py-2 font-medium">Account Here</th></tr></thead>
        <tbody className="divide-y divide-border">
          {data.entries.map((entry) => <tr key={entry.filename} className="align-top">
            <td className="px-3 py-2.5"><span className="flex flex-col gap-1"><span className="break-all font-medium">{entry.full_name}</span>{entry.has_ns && <span><Pill tone="donor">Legacy Donor (NS)</Pill></span>}</span></td>
            <td className="px-3 py-2.5"><ul className="space-y-0.5">{entry.records.slice(0, 4).map((record) => <li key={`${record.type}:${record.value}`} className="break-all"><span className="font-mono text-[11px] text-muted-foreground">{record.type}</span> {String(record.value)}</li>)}{entry.records.length > 4 && <li className="text-muted-foreground">+{entry.records.length - 4} more</li>}{entry.records.length === 0 && <li className="text-muted-foreground">None</li>}</ul></td>
            <td className="px-3 py-2.5"><Owner entry={entry} repo={data.repo} /></td>
            <td className="px-3 py-2.5"><Account entry={entry} /></td>
          </tr>)}
        </tbody>
      </table>
    </div>}
    {data && pages > 1 && <div className="flex items-center justify-end gap-2">
      <Button type="button" variant="outline" size="sm" onClick={() => setPage((value) => value - 1)} disabled={loading || page <= 1} aria-label="Previous page"><ChevronLeft size={14} /></Button>
      <span className="text-xs text-muted-foreground">Page {page} of {pages}</span>
      <Button type="button" variant="outline" size="sm" onClick={() => setPage((value) => value + 1)} disabled={loading || page >= pages} aria-label="Next page"><ChevronRight size={14} /></Button>
    </div>}
  </div>;
}
