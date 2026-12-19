import { useEffect, useState } from 'react';
import { ExternalLink, Loader2, Rocket, Server, Trash2, Undo2 } from 'lucide-react';
import { toast } from 'sonner';
import { rootminster } from '@/api/rootminsterClient';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

export function formatBytes(bytes) {
  const value = Number(bytes) || 0;
  if (value >= 1024 ** 3) return `${(value / 1024 ** 3).toFixed(1)} GB`;
  if (value >= 1024 ** 2) return `${(value / 1024 ** 2).toFixed(1)} MB`;
  if (value >= 1024) return `${Math.round(value / 1024)} KB`;
  return `${value} bytes`;
}

const SITE_STATUS = {
  live: { label: 'Live', variant: 'default' },
  pending: { label: 'Waiting for Review', variant: 'secondary' },
  unpublished: { label: 'Offline', variant: 'secondary' },
  taken_down: { label: 'Taken Down', variant: 'destructive' },
};

const errorText = (error, fallback) => error?.response?.data?.error || error?.message || fallback;

// Lets an owner see and manage the site hosted on this subdomain by Open Domains.
export default function HostingPanel({ hostname }) {
  const [data, setData] = useState(undefined);
  const [busy, setBusy] = useState(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    rootminster.functions.invoke('manageHosting', { action: 'get', hostname })
      .then((response) => setData(response.data))
      // Hosting is off, or this isn't the owner's subdomain: hide the panel.
      .catch(() => setData(null));
  }, [hostname]);

  const run = async (action, versionId, success) => {
    setBusy(`${action}:${versionId || ''}`);
    try {
      const response = await rootminster.functions.invoke('manageHosting', { action, hostname, version_id: versionId });
      setData(response.data);
      toast.success(success);
      setConfirmDelete(false);
    } catch (error) {
      toast.error(errorText(error, 'Could not update the site'));
    } finally {
      setBusy(null);
    }
  };

  if (!data?.enabled) return null;
  const { site, versions = [], usage, limits } = data;
  if (!site && !data.eligible) return null;
  const status = site ? SITE_STATUS[site.status] || SITE_STATUS.unpublished : null;
  const percent = usage?.limit_bytes ? Math.min(100, Math.round((usage.bytes / usage.limit_bytes) * 100)) : 0;
  const working = Boolean(busy);

  return (
    <section className="rounded-xl border border-border bg-card p-4 sm:p-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h2 className="flex flex-wrap items-center gap-2 text-base font-semibold">
            <Server size={18} aria-hidden="true" /> Hosting by Open Domains
            {status && <Badge variant={status.variant}>{status.label}</Badge>}
          </h2>
          <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
            {!site && <>Publish a static site here for free from the Design site builder. Each account gets {formatBytes(usage?.limit_bytes)} of storage, counting saved versions.</>}
            {site?.status === 'live' && <>Your site is live at <a href={site.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">{site.hostname} <ExternalLink size={12} aria-hidden="true" /></a>.</>}
            {site?.status === 'pending' && 'Your first version is waiting for a quick check by our team before it goes live.'}
            {site?.status === 'unpublished' && 'Your site is offline. Make a saved version live to bring it back.'}
            {site?.status === 'taken_down' && <>Our team took this site down{site.takedown_reason ? `: ${site.takedown_reason}` : '.'} Contact support if you think this was a mistake.</>}
          </p>
        </div>
        {!site && data.design_url && (
          <Button asChild variant="outline" className="min-h-11 shrink-0 gap-2">
            <a href={data.design_url} target="_blank" rel="noopener noreferrer"><Rocket size={15} aria-hidden="true" /> Open Design</a>
          </Button>
        )}
      </div>

      {site && (
        <>
          <div className="mt-4">
            <div className="flex justify-between text-xs text-muted-foreground">
              <span>Storage Used</span>
              <span>{formatBytes(usage.bytes)} of {formatBytes(usage.limit_bytes)}</span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuenow={percent} aria-valuemin={0} aria-valuemax={100} aria-label="Hosting storage used">
              <div className={`h-full rounded-full ${percent >= 90 ? 'bg-destructive' : 'bg-primary'}`} style={{ width: `${percent}%` }} />
            </div>
          </div>

          <h3 className="mt-5 text-sm font-semibold">Saved Versions <span className="font-normal text-muted-foreground">(up to {limits.max_versions})</span></h3>
          <ul className="mt-2 divide-y divide-border rounded-lg border border-border">
            {versions.map((version) => {
              const isLive = site.status === 'live' && version.id === site.live_version_id;
              return (
                <li key={version.id} className="flex flex-col gap-2 p-3 text-sm sm:flex-row sm:items-center sm:justify-between">
                  <div className="min-w-0">
                    <p className="flex flex-wrap items-center gap-2 font-medium">
                      Version {version.number}
                      {isLive && <Badge>Live</Badge>}
                      {version.status === 'held' && <Badge variant="secondary">Waiting for Review</Badge>}
                      {version.status === 'rejected' && <Badge variant="destructive">Not Approved</Badge>}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(version.created_at).toLocaleString()} · {version.file_count} file{version.file_count === 1 ? '' : 's'} · {formatBytes(version.bytes)}
                      {version.review_note ? ` · ${version.review_note}` : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 gap-2">
                    {!isLive && version.status === 'ready' && site.status !== 'taken_down' && (
                      <Button size="sm" variant="outline" disabled={working} onClick={() => run('activate', version.id, `Version ${version.number} is live.`)} className="min-h-9 gap-1">
                        {busy === `activate:${version.id}` ? <Loader2 size={13} className="animate-spin" /> : <Undo2 size={13} aria-hidden="true" />} Make Live
                      </Button>
                    )}
                    {!isLive && site.status !== 'taken_down' && (
                      <Button size="sm" variant="ghost" disabled={working} onClick={() => run('delete_version', version.id, `Version ${version.number} deleted.`)} className="min-h-9 gap-1 text-destructive" aria-label={`Delete version ${version.number}`}>
                        {busy === `delete_version:${version.id}` ? <Loader2 size={13} className="animate-spin" /> : <Trash2 size={13} aria-hidden="true" />} Delete
                      </Button>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>

          {site.status !== 'taken_down' && (
            <div className="mt-4 flex flex-wrap justify-end gap-2">
              {site.status === 'live' && (
                <Button variant="outline" disabled={working} onClick={() => run('unpublish', null, 'Your site is offline.')} className="min-h-11 gap-2">
                  {busy === 'unpublish:' && <Loader2 size={14} className="animate-spin" />} Take Site Offline
                </Button>
              )}
              <Button variant="ghost" disabled={working} onClick={() => setConfirmDelete(true)} className="min-h-11 gap-2 text-destructive">
                <Trash2 size={14} aria-hidden="true" /> Delete Site
              </Button>
            </div>
          )}
        </>
      )}

      <AlertDialog open={confirmDelete} onOpenChange={setConfirmDelete}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Hosted Site</AlertDialogTitle>
            <AlertDialogDescription>This deletes every saved version of the site on {hostname} and removes the hosting DNS records. Other records on the subdomain stay. This can&apos;t be undone.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={working}>Cancel</AlertDialogCancel>
            <AlertDialogAction onClick={(event) => { event.preventDefault(); run('delete_site', null, 'Your hosted site was deleted.'); }} disabled={working} className="bg-destructive text-destructive-foreground hover:bg-destructive/90">
              {busy === 'delete_site:' ? 'Deleting…' : 'Delete Site'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
