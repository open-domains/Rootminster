import { useEffect, useRef, useState } from 'react';
import { History, Loader2, RefreshCw, SearchCheck, Users } from 'lucide-react';
import { toast } from 'sonner';
import { rootminster } from '@/api/rootminsterClient';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
  AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent,
  AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle,
} from '@/components/ui/alert-dialog';

const call = async (body) => (await rootminster.functions.invoke('adminLegacyRegistry', body)).data;
const errorText = (error, fallback) => error?.response?.data?.error || error?.message || fallback;
const plural = (count, word) => `${count} ${word}${count === 1 ? '' : 's'}`;

// Legacy GitHub registry tools for the GitHub OAuth module: sync the frozen
// copy, dry-run every linked GitHub account against it, then migrate matches.
export default function LegacyRegistryPanel({ disabled = false }) {
  const [status, setStatus] = useState(null);
  const [busy, setBusy] = useState('');
  const [check, setCheck] = useState(null);
  const [sendEmails, setSendEmails] = useState(true);
  const [confirming, setConfirming] = useState(false);
  const [syncJob, setSyncJob] = useState(null);
  const timer = useRef(null);

  // A sync runs in the background on the server; poll until it finishes.
  const poll = async (announce) => {
    clearTimeout(timer.current);
    try {
      const data = await call({ action: 'status' });
      setStatus(data.status);
      setSyncJob(data.sync);
      if (data.sync?.running) { timer.current = setTimeout(() => poll(true), 3000); return; }
      if (!announce) return;
      if (data.sync?.error) toast.error(data.sync.error);
      else if (data.sync?.result) {
        const { entries, with_github_id: withId, github_ids_included: withIds } = data.sync.result;
        toast.success(`Synced ${entries} entries, ${withId} with a GitHub ID`);
        if (!withIds) toast.warning('No GitHub token is saved, so only owner emails were imported');
      }
    } catch (error) {
      if (announce) toast.error(errorText(error, 'Could not read the sync status'));
    }
  };

  useEffect(() => {
    poll(false);
    return () => clearTimeout(timer.current);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const run = async (kind, body, onDone) => {
    setBusy(kind);
    try {
      onDone(await call(body));
    } catch (error) {
      toast.error(errorText(error, 'Legacy registry action failed'));
    } finally { setBusy(''); }
  };

  const sync = () => run('sync', { action: 'sync' }, (data) => {
    setCheck(null);
    setSyncJob(data.sync);
    timer.current = setTimeout(() => poll(true), 2000);
  });
  const dryRun = () => run('check', { action: 'check', dry_run: true }, setCheck);
  const migrate = () => run('migrate', { action: 'check', dry_run: false, send_emails: sendEmails }, (data) => {
    setConfirming(false);
    toast.success(`Migrated ${plural(data.users_migrated, 'user')}: ${plural(data.records_imported, 'record')} imported, ${plural(data.donors_granted, 'legacy donor')} granted${data.failed ? `, ${data.failed} failed` : ''}`);
    dryRun();
  });

  const syncing = Boolean(syncJob?.running);
  const working = Boolean(busy) || syncing;
  const progress = syncJob?.progress;
  const synced = Boolean(status?.entries);
  return <div className="space-y-3 border-t border-border pt-4">
    <h3 className="flex items-center gap-2 text-sm font-semibold"><History size={14} />Legacy Registry</h3>
    <p role="status" className="text-xs leading-5 text-muted-foreground">
      {status === null ? 'Loading…' : synced
        ? `${status.entries} domains stored, ${status.with_github_id} tied to a GitHub ID, ${status.ns_entries} with NS records. Synced ${new Date(status.synced_at).toLocaleString()}.`
        : 'Not synced yet. Migrations stay off until the registry is synced.'}
    </p>
    <Button type="button" variant="outline" onClick={sync} disabled={disabled || working} className="w-full gap-2">{busy === 'sync' || syncing ? <Loader2 size={14} className="animate-spin" /> : <RefreshCw size={14} />}{syncing ? 'Syncing…' : 'Sync Registry'}</Button>
    {syncing && <p role="status" className="text-xs leading-5 text-muted-foreground">{progress ? `Reading pull requests: ${progress.read}${progress.total ? ` of ${progress.total}` : ''}.` : 'Downloading the registry.'} This takes a few minutes and keeps going if you leave the page.</p>}
    {!syncing && syncJob?.error && <p role="alert" className="text-xs leading-5 text-destructive">Last sync failed: {syncJob.error}</p>}
    <Button type="button" variant="outline" onClick={dryRun} disabled={disabled || working || !synced} className="w-full gap-2">{busy === 'check' ? <Loader2 size={14} className="animate-spin" /> : <SearchCheck size={14} />}Dry Run Bulk Check</Button>
    {check && <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-3 text-xs leading-5">
      <p>Checked {plural(check.linked_github_users, 'linked GitHub account')}. {check.users_with_registry_domains} {check.users_with_registry_domains === 1 ? 'has' : 'have'} domains in the registry.</p>
      <ul className="list-disc space-y-0.5 pl-4">
        <li><strong>{plural(check.domains_claimable, 'unlinked domain')}</strong> would be added to {plural(check.users_to_update, 'user')}</li>
        <li>{plural(check.donors_to_grant, 'user')} would become legacy donors</li>
        <li>{plural(check.domains_already_theirs, 'domain')} already on the right account</li>
        <li>{plural(check.domains_held_by_others, 'domain')} held by another account (left alone)</li>
      </ul>
      {check.matches.length > 0 && <details>
        <summary className="cursor-pointer text-muted-foreground">Show Matches</summary>
        <ul className="mt-2 max-h-56 space-y-1.5 overflow-y-auto">
          {check.matches.map((match) => <li key={match.email} className="break-words">
            <span className="font-medium">{match.github_login || match.email}</span> <span className="text-muted-foreground">({match.email})</span>: {match.claimable.join(', ') || 'no new domains'}{match.donor_due ? ', legacy donor' : ''}
          </li>)}
        </ul>
        {check.matches_truncated && <p className="mt-1 text-muted-foreground">Showing the first {check.matches.length}.</p>}
      </details>}
      {check.dry_run === false && <p className="text-muted-foreground">Last run: {plural(check.users_migrated, 'user')} migrated.</p>}
    </div>}
    {check && check.users_to_update > 0 && <>
      <div className="flex items-center gap-2"><Checkbox id="legacy-send-emails" checked={sendEmails} onCheckedChange={(value) => setSendEmails(value === true)} /><Label htmlFor="legacy-send-emails" className="text-xs font-normal">Email each user about their migrated domains</Label></div>
      <Button type="button" onClick={() => setConfirming(true)} disabled={disabled || working} className="w-full gap-2">{busy === 'migrate' ? <Loader2 size={14} className="animate-spin" /> : <Users size={14} />}Migrate {plural(check.users_to_update, 'User')}</Button>
    </>}
    <p className="text-xs leading-5 text-muted-foreground">The bulk check matches every user who linked GitHub against the registry by GitHub ID only. A dry run changes nothing.</p>
    <AlertDialog open={confirming} onOpenChange={setConfirming}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Migrate Legacy Domains</AlertDialogTitle>
          <AlertDialogDescription>This adds {plural(check?.domains_claimable || 0, 'domain')} to {plural(check?.users_to_update || 0, 'user')} and grants {plural(check?.donors_to_grant || 0, 'legacy donor')}.{sendEmails ? ' Each user gets an email.' : ' No emails are sent.'}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={working}>Cancel</AlertDialogCancel>
          <AlertDialogAction onClick={(event) => { event.preventDefault(); migrate(); }} disabled={working}>{busy === 'migrate' ? 'Migrating…' : 'Migrate'}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  </div>;
}
