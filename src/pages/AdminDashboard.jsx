import { useState, useEffect } from 'react';
import { rootminster } from '@/api/rootminsterClient';
import { Users, Globe, GitPullRequest, AlertTriangle, RefreshCw, Server, CalendarClock } from 'lucide-react';
import { DomainExpiryBadge, formatExpiryDate } from '@/components/DomainExpiryBadge';
import StatusBadge from '@/components/StatusBadge';
import { Button } from '@/components/ui/button';
import { format, subMonths, startOfMonth } from 'date-fns';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { useTranslation } from 'react-i18next';
import { BarChart, Bar, XAxis, YAxis, Tooltip, ResponsiveContainer, CartesianGrid } from 'recharts';
import { AdminHeader, AdminPage, AdminSection, AdminStatsGrid } from '@/components/AdminPageShell';

export default function AdminDashboard() {
  const { t } = useTranslation();
  const [stats, setStats] = useState({});
  const [recentRequests, setRecentRequests] = useState([]);
  const [syncLogs, setSyncLogs] = useState([]);
  const [domains, setDomains] = useState([]);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [checkingExpiry, setCheckingExpiry] = useState(false);
  const [requestsChart, setRequestsChart] = useState([]);
  const [user, setUser] = useState(null);

  const load = async () => {
    try {
      const me = await rootminster.auth.me();
      setUser(me);
      const isAdmin = me.role === 'admin';
      const [users, records, requests, syncLogsData, domainsData] = await Promise.all([
        isAdmin ? rootminster.entities.User.list() : Promise.resolve([]),
        rootminster.entities.DnsRecord.list(),
        rootminster.entities.SubdomainRequest.list(),
        rootminster.entities.SyncLog.list('-created_date', 5),
        rootminster.entities.Domain.list()
      ]);
      setStats({
        users: isAdmin ? users.length : null,
        managed: records.filter(r => r.managed).length,
        totalRecords: records.length,
        pendingRequests: requests.filter(r => r.status === 'pending').length,
        failedSyncs: syncLogsData.filter(s => s.status === 'failed').length,
      });
      setRecentRequests(requests.filter(r => r.status === 'pending').slice(0, 5));
      setSyncLogs(syncLogsData);
      setDomains(domainsData);

      const now = new Date();
      const chartData = Array.from({ length: 6 }, (_, i) => {
        const monthStart = startOfMonth(subMonths(now, 5 - i));
        const label = format(monthStart, 'MMM yy');
        const count = requests.filter(r => {
          const d = new Date(r.created_date);
          return d >= monthStart && d < startOfMonth(subMonths(now, 4 - i));
        }).length;
        return { month: label, requests: count };
      });
      setRequestsChart(chartData);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => { load(); }, []);

  const syncAll = async () => {
    setSyncing(true);
    try {
      for (const d of domains) {
        await rootminster.functions.invoke('syncCloudflare', { zone_id: d.zone_id, zone_name: d.name });
      }
      toast.success(t('adminDashboard.syncAllSuccess'));
      load();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminDashboard.syncFailed'));
    } finally {
      setSyncing(false);
    }
  };

  const checkAllExpiry = async () => {
    setCheckingExpiry(true);
    try {
      const res = await rootminster.functions.invoke('refreshDomainExpiry', {});
      const failed = (res.data?.results || []).filter((result) => result.error);
      if (failed.length) toast.error(t('adminDashboard.expiryCheckFailed', { domains: failed.map((result) => result.domain).join(', ') }));
      else toast.success(t('adminDashboard.expiryCheckDone'));
      await load();
    } catch (err) {
      toast.error(err?.response?.data?.error || t('adminDashboard.expiryCheckError'));
    } finally {
      setCheckingExpiry(false);
    }
  };

  // Soonest first; domains that have not been checked yet go last.
  const expiryRows = [...domains].sort((a, b) => {
    const left = Date.parse(a.registrar_expires_at);
    const right = Date.parse(b.registrar_expires_at);
    if (Number.isFinite(left) && Number.isFinite(right)) return left - right;
    if (Number.isFinite(left)) return -1;
    if (Number.isFinite(right)) return 1;
    return String(a.name).localeCompare(String(b.name));
  });

  const overviewStats = [
    ...(user?.role === 'admin' ? [{ label: t('adminDashboard.labelUsers'), value: stats.users, icon: Users }] : []),
    { label: t('adminDashboard.labelDnsRecords'), value: stats.totalRecords, icon: Globe },
    { label: t('adminDashboard.labelManaged'), value: stats.managed, icon: Server },
    { label: t('adminDashboard.labelPendingRequests'), value: stats.pendingRequests, icon: GitPullRequest },
    { label: t('adminDashboard.labelFailedSyncs'), value: stats.failedSyncs, icon: AlertTriangle },
  ];

  return (
    <AdminPage>
      <AdminHeader
        eyebrow={t('adminDashboard.eyebrow')}
        title={user?.role === 'admin' ? t('adminDashboard.titleAdmin') : t('adminDashboard.titleStaff')}
        description={t('adminDashboard.subtitle')}
        meta={user?.role === 'admin' ? 'Full Access' : 'Staff Review Console'}
        actions={user?.role === 'admin' && (
          <Button onClick={syncAll} disabled={syncing} variant="outline" className="h-9 gap-2">
            <RefreshCw size={14} className={syncing ? 'animate-spin' : ''} />
            {syncing ? t('adminDashboard.syncing') : t('adminDashboard.syncAll')}
          </Button>
        )}
      />

      <AdminStatsGrid columns={overviewStats.length} stats={overviewStats} />

      <AdminSection title={t('adminDashboard.chartTitle')}>
        {loading ? (
          <div className="h-[200px] flex items-end justify-between gap-3 px-2" aria-hidden="true">
            {[40, 65, 30, 80, 50, 70].map((h, i) => (
              <div key={i} className="flex-1 flex flex-col items-center gap-2">
                <div className="w-full rounded-t bg-primary/30 animate-pulse" style={{ height: `${h}%` }} />
                <div className="h-2.5 w-10 rounded bg-muted animate-pulse" />
              </div>
            ))}
          </div>
        ) : (
            <ResponsiveContainer width="100%" height={200}>
              <BarChart data={requestsChart} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="hsl(var(--border))" vertical={false} />
                <XAxis dataKey="month" tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }} axisLine={false} tickLine={false} />
                <YAxis tick={{ fill: 'hsl(var(--muted-foreground))', fontSize: 12 }} axisLine={false} tickLine={false} allowDecimals={false} />
                <Tooltip cursor={{ fill: 'hsl(var(--primary))', fillOpacity: 0.12 }} contentStyle={{ backgroundColor: 'hsl(var(--popover))', border: '1px solid hsl(var(--border))', borderRadius: 8 }} labelStyle={{ color: 'hsl(var(--foreground))' }} itemStyle={{ color: 'hsl(var(--primary))' }} />
                <Bar dataKey="requests" fill="hsl(var(--primary))" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          )}
      </AdminSection>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-card">
          <div className="flex items-center justify-between p-4 border-b border-border">
            <h2 className="text-foreground font-semibold text-sm">{t('adminDashboard.pendingTitle')}</h2>
            <Link to="/admin-requests" className="text-primary text-xs hover:opacity-80 transition-opacity">{t('adminDashboard.viewAll')}</Link>
          </div>
          <div className="divide-y divide-border/60">
            {recentRequests.length === 0 ? (
              <p className="text-center text-muted-foreground text-sm py-8">{t('adminDashboard.noPending')}</p>
            ) : recentRequests.map(r => (
              <div key={r.id} className="flex items-center justify-between px-4 py-3">
                <div className="min-w-0">
                  <p className="text-foreground text-sm font-medium font-mono truncate">{r.subdomain}.{r.root_domain}</p>
                  <p className="text-muted-foreground text-xs truncate">{r.requester_email} · {r.record_type}</p>
                </div>
                <StatusBadge status={r.status} />
              </div>
            ))}
          </div>
        </div>

        <div className="bg-card border border-border rounded-xl overflow-hidden shadow-card">
          <div className="flex items-center justify-between p-4 border-b border-border">
            <h2 className="text-foreground font-semibold text-sm">{t('adminDashboard.syncJobsTitle')}</h2>
            <Link to="/admin-domains" className="text-primary text-xs hover:opacity-80 transition-opacity">{t('adminDashboard.manage')}</Link>
          </div>
          <div className="divide-y divide-border/60">
            {syncLogs.length === 0 ? (
              <p className="text-center text-muted-foreground text-sm py-8">{t('adminDashboard.noSync')}</p>
            ) : syncLogs.map(s => (
              <div key={s.id} className="flex items-center justify-between px-4 py-3">
                <div>
                  <p className="text-foreground text-sm">{s.zone_name}</p>
                  <p className="text-muted-foreground text-xs">{t('adminDashboard.recordsSynced', { count: s.records_synced || 0 })} · {s.created_date ? format(new Date(s.created_date), 'MMM d, HH:mm') : '—'}</p>
                </div>
                <StatusBadge status={s.status} />
              </div>
            ))}
          </div>
        </div>
      </div>

      <div className="bg-card border border-border rounded-xl overflow-hidden shadow-card">
        <div className="flex items-center justify-between gap-3 p-4 border-b border-border">
          <div className="min-w-0">
            <h2 className="flex items-center gap-2 text-foreground font-semibold text-sm">
              <CalendarClock size={14} className="text-muted-foreground" />
              {t('adminDashboard.expiryTitle')}
            </h2>
            <p className="text-muted-foreground text-xs mt-0.5">{t('adminDashboard.expirySubtitle')}</p>
          </div>
          <Button onClick={checkAllExpiry} disabled={checkingExpiry || domains.length === 0} variant="outline" size="sm" className="h-8 gap-2 shrink-0">
            <RefreshCw size={13} className={checkingExpiry ? 'animate-spin' : ''} />
            {t('adminDashboard.expiryCheckAll')}
          </Button>
        </div>
        <div className="divide-y divide-border/60">
          {expiryRows.length === 0 ? (
            <p className="text-center text-muted-foreground text-sm py-8">{t('adminDashboard.expiryNoDomains')}</p>
          ) : expiryRows.map((d) => (
            <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-3">
              <div className="min-w-0">
                <p className="text-foreground text-sm font-medium font-mono truncate">{d.name}</p>
                <p className="text-muted-foreground text-xs truncate">
                  {d.registrar_expires_at
                    ? t('adminDashboard.expiresOn', { date: formatExpiryDate(d.registrar_expires_at) })
                    : d.expiry_error ? t('adminDashboard.expiryUnknown') : t('adminDashboard.expiryNotChecked')}
                </p>
              </div>
              {d.registrar_expires_at && <DomainExpiryBadge expiresAt={d.registrar_expires_at} />}
            </div>
          ))}
        </div>
      </div>
    </AdminPage>
  );
}