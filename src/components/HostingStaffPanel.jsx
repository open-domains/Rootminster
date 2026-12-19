import { useCallback, useEffect, useState } from 'react';
import { Check, ExternalLink, Loader2, RotateCcw, Search, Server, ShieldOff, X } from 'lucide-react';
import { toast } from 'sonner';
import { rootminster } from '@/api/rootminsterClient';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import {
  Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import { formatBytes } from '@/components/dns/HostingPanel';

const errorText = (error, fallback) => error?.response?.data?.error || error?.message || fallback;
const STATUS_LABELS = { live: 'Live', pending: 'Waiting for Review', unpublished: 'Offline', taken_down: 'Taken Down' };

// Staff: held hosting uploads, every hosted site, one-click takedown. Hidden while the
// hosting module is off.
export default function HostingStaffPanel() {
  const [data, setData] = useState(null);
  const [search, setSearch] = useState('');
  const [notes, setNotes] = useState({});
  const [busy, setBusy] = useState(null);
  const [takedown, setTakedown] = useState(null);
  const [reason, setReason] = useState('');

  const load = useCallback(async (term = '') => {
    try {
      const response = await rootminster.functions.invoke('staffHosting', { action: 'list', search: term });
      setData(response.data);
    } catch {
      setData(null);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  const act = async (action, body, success) => {
    setBusy(`${action}:${body.version_id || body.site_id}`);
    try {
      const response = await rootminster.functions.invoke('staffHosting', { action, search, ...body });
      setData(response.data);
      toast.success(success);
      setTakedown(null);
      setReason('');
    } catch (error) {
      toast.error(errorText(error, 'Could not update the site'));
    } finally {
      setBusy(null);
    }
  };

  if (!data?.enabled) return null;
  const { held = [], sites = [], pool, storage, clamav } = data;

  return (
    <section className="rounded-lg border border-border bg-card p-4">
      <h2 className="flex items-center gap-2 text-sm font-semibold text-foreground"><Server size={15} aria-hidden="true" /> Hosted Sites</h2>
      <p className="mt-1 text-xs text-muted-foreground">
        {formatBytes(pool?.used_bytes)} of {formatBytes(pool?.limit_bytes)} used by {pool?.sites || 0} site{pool?.sites === 1 ? '' : 's'}.
        {' '}ClamAV: {clamav?.ok ? <span className="text-foreground">{clamav.version || 'connected'}</span> : <span className="text-destructive">not reachable{clamav?.error ? ` (${clamav.error})` : ''}, so uploads are refused</span>}.
        {' '}Storage: {storage?.ok ? `${formatBytes(storage.free_bytes)} free on disk` : <span className="text-destructive">{storage?.error || 'not available'}</span>}.
      </p>

      {held.length > 0 && (
        <>
          <h3 className="mt-4 text-xs font-semibold uppercase tracking-wide text-muted-foreground">Held for Review ({held.length})</h3>
          <p className="mt-1 text-xs text-muted-foreground">These uploads passed the malware scan but look like they could collect logins or payments. Approving makes the version live.</p>
          <ul className="mt-2 space-y-3">
            {held.map((item) => (
              <li key={item.id} className="rounded-md border border-border p-3 text-xs">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-mono text-sm text-foreground">{item.hostname} <span className="font-sans text-muted-foreground">version {item.number}</span></p>
                  <span className="text-muted-foreground">{item.uploaded_by_email} · {formatBytes(item.bytes)} · {item.file_count} file{item.file_count === 1 ? '' : 's'}</span>
                </div>
                <ul className="mt-2 list-disc pl-5 text-muted-foreground">
                  {(item.flags || []).map((flag, index) => <li key={index}>{flag.detail}{flag.path ? ` (${flag.path})` : ''}</li>)}
                </ul>
                <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                  <Input value={notes[item.id] || ''} onChange={(event) => setNotes((current) => ({ ...current, [item.id]: event.target.value }))} placeholder="Note to the owner (shown if rejected)" className="h-8 text-xs" aria-label="Note to the owner" />
                  <div className="flex gap-2">
                    <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act('reject', { version_id: item.id, note: notes[item.id] || '' }, 'Version rejected and deleted.')} className="h-8 gap-1">{busy === `reject:${item.id}` ? <Loader2 size={13} className="animate-spin" /> : <X size={13} />} Reject</Button>
                    <Button size="sm" disabled={!!busy} onClick={() => act('approve', { version_id: item.id, note: notes[item.id] || '' }, 'Version approved and live.')} className="h-8 gap-1">{busy === `approve:${item.id}` ? <Loader2 size={13} className="animate-spin" /> : <Check size={13} />} Approve</Button>
                  </div>
                </div>
              </li>
            ))}
          </ul>
        </>
      )}

      <form className="mt-4 flex gap-2" onSubmit={(event) => { event.preventDefault(); load(search); }}>
        <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search by hostname or owner email" className="h-9 text-sm" aria-label="Search hosted sites" />
        <Button type="submit" variant="outline" className="h-9 gap-1"><Search size={14} aria-hidden="true" /> Search</Button>
      </form>
      {sites.length === 0 ? <p className="mt-3 text-xs text-muted-foreground">No hosted sites{search ? ' match that search' : ' yet'}.</p> : (
        <ul className="mt-3 divide-y divide-border rounded-md border border-border">
          {sites.map((site) => (
            <li key={site.id} className="flex flex-col gap-2 p-3 text-xs sm:flex-row sm:items-center sm:justify-between">
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2">
                  <a href={site.url} target="_blank" rel="noopener noreferrer nofollow" className="inline-flex items-center gap-1 font-mono text-sm text-primary hover:underline">{site.hostname} <ExternalLink size={11} aria-hidden="true" /></a>
                  <Badge variant={site.status === 'taken_down' ? 'destructive' : site.status === 'live' ? 'default' : 'secondary'}>{STATUS_LABELS[site.status] || site.status}</Badge>
                </p>
                <p className="mt-1 text-muted-foreground">{site.owner_email} · {formatBytes(site.bytes)} · {site.versions} version{site.versions === 1 ? '' : 's'}{site.takedown_reason ? ` · ${site.takedown_reason}` : ''}</p>
              </div>
              {site.status === 'taken_down' ? (
                <Button size="sm" variant="outline" disabled={!!busy} onClick={() => act('restore', { site_id: site.id }, `${site.hostname} restored.`)} className="h-8 shrink-0 gap-1">{busy === `restore:${site.id}` ? <Loader2 size={13} className="animate-spin" /> : <RotateCcw size={13} aria-hidden="true" />} Restore</Button>
              ) : (
                <Button size="sm" variant="destructive" disabled={!!busy} onClick={() => { setTakedown(site); setReason(''); }} className="h-8 shrink-0 gap-1"><ShieldOff size={13} aria-hidden="true" /> Take Down</Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Dialog open={!!takedown} onOpenChange={(open) => { if (!open) setTakedown(null); }}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Take Down {takedown?.hostname}</DialogTitle>
            <DialogDescription>The site goes offline at once. Its files are kept as evidence and the owner can't publish again until staff restore it. The owner sees the reason.</DialogDescription>
          </DialogHeader>
          <Textarea value={reason} onChange={(event) => setReason(event.target.value)} maxLength={500} placeholder="Reason, for example: phishing page imitating a bank" aria-label="Takedown reason" />
          <DialogFooter>
            <Button variant="outline" onClick={() => setTakedown(null)} disabled={!!busy}>Cancel</Button>
            <Button variant="destructive" disabled={!!busy || !reason.trim()} onClick={() => act('takedown', { site_id: takedown.id, note: reason }, `${takedown.hostname} taken down.`)} className="gap-1">{busy === `takedown:${takedown?.id}` && <Loader2 size={13} className="animate-spin" />} Take Down</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}
