import { groupSubdomainRequests } from '../../shared/subdomain-requests.js';
import { useState, useEffect } from 'react';
import { rootminster } from '@/api/rootminsterClient';
import StatusBadge from '@/components/StatusBadge';
import ReviewRequestModal from '@/components/ReviewRequestModal';
import SafetyBadge from '@/components/SafetyBadge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useStoredPreference } from '@/lib/stored-preference';
import { Eye, AlertTriangle, Loader2, Search, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { AdminHeader, AdminPage } from '@/components/AdminPageShell';
import HeldDnsChangesPanel from '@/components/HeldDnsChangesPanel';
import ShowcaseReviewPanel from '@/components/ShowcaseReviewPanel';
import HostingStaffPanel from '@/components/HostingStaffPanel';


const hostnameForRequest = (request) => `${request.subdomain}.${request.root_domain}`.toLowerCase();

const observerVerdictFor = (request) => {
  const status = request.observer_status || (request.observer_scanned_at ? 'clear' : 'undetermined');
  const severity = String(request.observer_severity || status).toLowerCase();
  if (status === 'flagged') return ['critical', 'high'].includes(severity) ? 'high_risk' : 'review';
  return status === 'clear' ? 'clear' : 'incomplete';
};

const observerScoreFor = (request) => Number(request.observer_score) || 0;

const STATUS_FILTERS = ['all', 'pending', 'approved', 'rejected', 'needs_info'];
const STATUS_FILTER_KEY = 'od_admin_requests_status_filter';

const RISK_FILTERS = [
  { value: 'all', label: 'All Risk Levels' },
  { value: 'high_risk', label: 'High Risk' },
  { value: 'review', label: 'Needs Review' },
  { value: 'clear', label: 'Clear' },
  { value: 'incomplete', label: 'Incomplete' },
];

function RequestCard({ request, onReview, userNames = {} }) {
  return (
    <div className="grid min-w-0 gap-3 rounded-lg border border-border bg-card p-4 transition-colors hover:bg-muted/20 md:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)_150px_130px] md:items-center">
      <div className="min-w-0 overflow-hidden">
          <p className="font-mono text-primary text-sm font-medium truncate">
            {request.subdomain}.{request.root_domain}
          </p>
          <p className="text-muted-foreground text-xs mt-0.5 truncate" title={request.requester_email}>{userNames[request.requester_email] || request.requester_email}</p>
      </div>

      <div className="min-w-0">
        <div className="flex flex-wrap gap-1">
          {request._records?.map((r, i) => (
            <span key={i} className="font-mono text-xs bg-muted text-muted-foreground px-1.5 py-0.5 rounded">{r.record_type}</span>
          ))}
        </div>
        <span className="mt-1 block text-muted-foreground text-xs shrink-0">{request.created_date ? format(new Date(request.created_date), 'MMM d, yyyy') : '—'}</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <StatusBadge status={request.status} />
        <SafetyBadge verdict={observerVerdictFor(request)} score={observerScoreFor(request)} />
      </div>

      <Button size="sm" onClick={() => onReview(request)} className="h-8 w-full text-xs gap-1.5 md:w-auto">
        <Eye size={13} /> Open Review
      </Button>
    </div>
  );
}

function DnsIssueCard({ record, userNames = {} }) {
  const { t } = useTranslation();
  return (
    <div className="flex min-w-0 flex-col gap-2 overflow-hidden rounded-lg border border-destructive/30 bg-card p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="font-mono text-primary text-sm font-medium truncate">{record.name}</p>
        <span className="font-mono text-xs bg-muted text-muted-foreground px-1.5 py-0.5 rounded shrink-0">{record.record_type}</span>
      </div>
      <p className="font-mono text-xs text-foreground truncate">{record.content}</p>
      <p className="text-destructive text-xs">{record.dns_mismatch_reason || t('adminRequests.verificationFailed')}</p>
      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span title={record.owner_email} className="truncate">{(record.owner_email && (userNames[record.owner_email] || record.owner_email)) || '—'}</span>
        <span className="shrink-0">{record.dns_last_checked ? format(new Date(record.dns_last_checked), 'MMM d, HH:mm') : '—'}</span>
      </div>
    </div>
  );
}

export default function AdminRequests() {
  const { t } = useTranslation();
  const [tab, setTab] = useState('subdomain');
  const [requests, setRequests] = useState([]);
  const [observerFindings, setObserverFindings] = useState([]);
  const [observerError, setObserverError] = useState('');
  const [dnsIssues, setDnsIssues] = useState([]);
  const [userNames, setUserNames] = useState({});
  const [statusFilter, setStatusFilter] = useStoredPreference(STATUS_FILTER_KEY, STATUS_FILTERS, 'all');
  const [riskFilter, setRiskFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState(null);
  const [loading, setLoading] = useState(true);
  const [user, setUser] = useState(null);
  const [dnsCheckRunning, setDnsCheckRunning] = useState(false);

  const load = async () => {
    setLoading(true);
    try {
      const [u, reqs, dnsRecs, observerResponse] = await Promise.all([
        rootminster.auth.me(),
        rootminster.entities.SubdomainRequest.list('-created_date', 200),
        rootminster.entities.DnsRecord.filter({ managed: true, dns_verified: false }),
        rootminster.observer.findings().catch(err => ({ findings: [], observer_error: err.message || 'Could not load Observer findings' })),
      ]);
      setUser(u);
      setRequests(reqs);
      setDnsIssues(dnsRecs);
      setObserverFindings(observerResponse.findings || []);
      setObserverError(observerResponse.observer_error || '');
      try {
        const users = await rootminster.entities.User.list();
        const map = {};
        users.forEach(usr => { if (usr.email) map[usr.email] = usr.full_name || usr.email; });
        setUserNames(map);
      } catch (_) {}
    } catch (error) {
      toast.error(error?.message || t('adminRequests.loadFailed', { defaultValue: 'Requests could not be loaded.' }));
    } finally {
      setLoading(false);
    }
  };

  const runDnsCheck = async () => {
    if (user?.role !== 'admin') return;
    setDnsCheckRunning(true);
    try {
      const res = await rootminster.functions.invoke('verifyDnsRecords', {});
      const result = res.data || {};
      toast.success(t('adminRequests.dnsCheckComplete', {
        checked: result.checked ?? 0,
        verified: result.verified ?? 0,
        failed: result.failed ?? 0,
      }));
      await load();
    } catch (e) {
      toast.error(e?.response?.data?.error || e?.message || t('adminRequests.dnsCheckFailed'));
    } finally {
      setDnsCheckRunning(false);
    }
  };

  useEffect(() => { load(); }, []);

  const observerFindingsByHostname = new Map();
  observerFindings.forEach((finding) => {
    const hostname = String(finding.hostname || '').toLowerCase();
    if (!hostname) return;
    const current = observerFindingsByHostname.get(hostname) || [];
    current.push(finding);
    observerFindingsByHostname.set(hostname, current);
  });

  const groupRequests = (reqs) => groupSubdomainRequests(reqs).map(group => {
    const findings = observerFindingsByHostname.get(hostnameForRequest(group)) || [];
    const highest = [...group._requests].sort((a, b) => observerScoreFor(b) - observerScoreFor(a))[0];
    return { ...group, ...highest, _observerFindings: findings };
  });
  const allGroups = groupRequests(requests);
  const grouped = allGroups.filter(r => statusFilter === 'all' || (statusFilter === 'pending' ? ['pending', 'user_responded'].includes(r.status) : r.status === statusFilter));
  const riskFiltered = riskFilter === 'all' ? grouped : grouped.filter((request) => {
    if (riskFilter === 'incomplete') return observerVerdictFor(request) === 'incomplete';
    return observerVerdictFor(request) === riskFilter;
  });
  const filtered = (search
    ? riskFiltered.filter(r => `${r.subdomain}.${r.root_domain} ${r.requester_email}`.toLowerCase().includes(search.toLowerCase()))
    : riskFiltered).sort((a, b) => observerScoreFor(b) - observerScoreFor(a));

  const dnsFiltered = search
    ? dnsIssues.filter(r => `${r.name} ${r.owner_email} ${r.dns_mismatch_reason}`.toLowerCase().includes(search.toLowerCase()))
    : dnsIssues;


  const pendingSubdomains = allGroups.filter(r => ['pending', 'user_responded'].includes(r.status)).length;
  const dnsIssueCount = dnsIssues.length;

  const tabs = [
    { id: 'subdomain', label: t('adminRequests.tabRequests'), count: pendingSubdomains, countColor: 'bg-amber-500/15 text-amber-400' },
    { id: 'dns', label: t('adminRequests.tabDns'), count: dnsIssueCount, countColor: 'bg-red-500/15 text-red-400', icon: <AlertTriangle size={13} /> },
  ];

  const filterLabels = {
    all: t('adminRequests.filterAll'),
    pending: t('adminRequests.filterPending'),
    approved: t('adminRequests.filterApproved'),
    rejected: t('adminRequests.filterRejected'),
    needs_info: t('adminRequests.filterNeedsInfo'),
  };

  return (
    <AdminPage className="space-y-4">
      <AdminHeader
        eyebrow={t('adminRequests.eyebrow')}
        title={t('adminRequests.title')}
        description={t('adminRequests.subtitle')}
        meta={`${pendingSubdomains} Pending · ${dnsIssueCount} DNS Issues`}
        actions={(
          <div className="flex flex-wrap gap-2">
          {user?.role === 'admin' && tab === 'dns' && (
            <Button onClick={runDnsCheck} disabled={dnsCheckRunning} variant="outline" size="sm" className="gap-1.5 h-8 text-xs">
              {dnsCheckRunning ? <Loader2 size={13} className="animate-spin" /> : <RefreshCw size={13} />}
              {dnsCheckRunning ? t('adminRequests.checkingDns') : t('adminRequests.checkAllDns')}
            </Button>
          )}
          <Button onClick={load} variant="ghost" size="icon" aria-label={t('adminRequests.refresh')} className="text-muted-foreground hover:text-foreground hover:bg-muted h-8 w-8">
            <RefreshCw size={14} />
          </Button>
        </div>
        )}
      />

      <HeldDnsChangesPanel />
      <ShowcaseReviewPanel />
      <HostingStaffPanel />

      <div className="flex gap-1 overflow-x-auto border-b border-border">
        {tabs.map(tl => (
          <button key={tl.id} onClick={() => setTab(tl.id)}
            className={`flex min-w-0 items-center justify-center gap-1.5 border-b-2 px-4 py-2.5 text-xs font-medium transition-colors whitespace-nowrap ${tab === tl.id ? 'border-primary text-foreground' : 'border-transparent text-muted-foreground hover:text-foreground'}`}>
            {tl.icon}
            <span>{tl.label}</span>
            {tl.count > 0 && <span className={`${tl.countColor} text-xs px-1.5 py-0.5 rounded-full`}>{tl.count}</span>}
          </button>
        ))}
      </div>

      <div className="flex gap-2 flex-wrap">
          <div className="relative w-full flex-1 sm:min-w-[160px]">
            <Search size={13} className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground pointer-events-none" />
            <Input placeholder={t('adminRequests.searchPlaceholder')} value={search} onChange={e => setSearch(e.target.value)} className="pl-8 h-8 text-sm" />
          </div>
          {tab === 'subdomain' && (
            <div className="flex gap-2 flex-wrap">
              <Select value={riskFilter} onValueChange={setRiskFilter}>
                <SelectTrigger aria-label="Filter by risk level" className="h-8 w-full text-xs sm:w-40"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {RISK_FILTERS.map((option) => <SelectItem key={option.value} value={option.value} className="text-xs">{option.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <div className="flex gap-1 flex-wrap" role="group" aria-label="Filter by status">
              {STATUS_FILTERS.map(s => (
                <button key={s} type="button" onClick={() => setStatusFilter(s)} aria-pressed={statusFilter === s}
                  className={`rounded-md px-2.5 py-1.5 text-xs font-medium transition-colors capitalize ${statusFilter === s ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'}`}>
                  {filterLabels[s]}
                </button>
              ))}
              </div>
            </div>
          )}
      </div>

      {observerError && !loading && (
        <div role="alert" className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-4 text-sm text-amber-700 dark:text-amber-300">
          Live Observer findings could not be refreshed: {observerError}. Showing stored request status where available.
        </div>
      )}

      {loading ? (
        <div className="flex justify-center py-16">
          <div className="w-6 h-6 border-2 border-primary border-t-transparent rounded-full animate-spin" />
        </div>
      ) : tab === 'subdomain' ? (
        filtered.length === 0 ? (
          <p className="text-center text-muted-foreground py-16">{t('adminRequests.noSubdomain')}</p>
        ) : (
          <div className="space-y-2">
            {filtered.map(r => <RequestCard key={r.id} request={r} onReview={setSelected} userNames={userNames} />)}
          </div>
        )
      ) : (
        dnsFiltered.length === 0 ? (
          <p className="text-center text-muted-foreground py-16">{t('adminRequests.noDns')}</p>
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {dnsFiltered.map(r => <DnsIssueCard key={r.id} record={r} userNames={userNames} />)}
          </div>
        )
      )}

      <ReviewRequestModal
        open={!!selected}
        request={selected}
        onClose={() => setSelected(null)}
        onSuccess={load}
      />
    </AdminPage>
  );
}
