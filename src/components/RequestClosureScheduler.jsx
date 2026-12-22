import { useMemo, useState } from 'react';
import { format } from 'date-fns';
import { CalendarClock, Loader2, Plus, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { closureStatus, parseClosureSchedule } from '../../shared/request-gate';

const KIND_LABELS = { maintenance: 'Maintenance', event: 'Event', other: 'Other' };
const STATUS_STYLES = {
  active: 'bg-amber-500/10 text-amber-500',
  upcoming: 'bg-primary/10 text-primary',
  ended: 'bg-muted text-muted-foreground',
};
const STATUS_LABELS = { active: 'Closed Now', upcoming: 'Upcoming', ended: 'Ended' };
const EMPTY_DRAFT = { title: '', kind: 'maintenance', reason: '', starts_at: '', ends_at: '' };

function newId() {
  return globalThis.crypto?.randomUUID?.() || `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

// Schedules request closures for events or maintenance. Times are entered in the admin's
// local time and stored as UTC. Ended closures are dropped the next time the list is saved.
export default function RequestClosureScheduler({ value, onSave, saving = false }) {
  const schedule = useMemo(() => parseClosureSchedule(value), [value]);
  const [draft, setDraft] = useState(EMPTY_DRAFT);
  const [showForm, setShowForm] = useState(false);
  const now = Date.now();

  const update = (key) => (event) => setDraft((current) => ({ ...current, [key]: event.target.value }));

  const persist = async (list) => {
    const kept = list.filter((closure) => closureStatus(closure) !== 'ended');
    return onSave(JSON.stringify(kept));
  };

  const add = async () => {
    const start = Date.parse(draft.starts_at);
    const end = Date.parse(draft.ends_at);
    if (!draft.title.trim()) return toast.error('Give the closure a title.');
    if (!Number.isFinite(start) || !Number.isFinite(end)) return toast.error('Choose a start and end time.');
    if (end <= start) return toast.error('The end time must be after the start time.');
    if (end <= Date.now()) return toast.error('The end time is already in the past.');
    const ok = await persist([
      ...schedule,
      {
        id: newId(),
        title: draft.title.trim(),
        kind: draft.kind,
        reason: draft.reason.trim(),
        starts_at: new Date(start).toISOString(),
        ends_at: new Date(end).toISOString(),
      },
    ]);
    if (ok !== false) {
      setDraft(EMPTY_DRAFT);
      setShowForm(false);
    }
  };

  const remove = (id) => persist(schedule.filter((closure) => closure.id !== id));

  return (
    <div className="space-y-3 border-t border-border pt-4">
      <div className="flex items-start justify-between gap-3">
        <div>
          <p className="text-sm font-medium text-foreground">Scheduled Closures</p>
          <p className="text-xs text-muted-foreground">Close new requests automatically during events or maintenance. They reopen on their own when the window ends.</p>
        </div>
        {!showForm && (
          <Button size="sm" variant="outline" className="shrink-0 gap-1.5" onClick={() => setShowForm(true)}>
            <Plus size={13} /> Schedule Closure
          </Button>
        )}
      </div>

      {showForm && (
        <div className="space-y-3 rounded-lg border border-border bg-background/40 p-4">
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_160px]">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="closure-title">Title</Label>
              <Input id="closure-title" value={draft.title} onChange={update('title')} maxLength={120} placeholder="Database upgrade" />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs">Type</Label>
              <Select value={draft.kind} onValueChange={(kind) => setDraft((current) => ({ ...current, kind }))}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  {Object.entries(KIND_LABELS).map(([kind, label]) => <SelectItem key={kind} value={kind}>{label}</SelectItem>)}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="closure-start">Starts</Label>
              <Input id="closure-start" type="datetime-local" value={draft.starts_at} onChange={update('starts_at')} />
            </div>
            <div className="space-y-1.5">
              <Label className="text-xs" htmlFor="closure-end">Ends</Label>
              <Input id="closure-end" type="datetime-local" value={draft.ends_at} onChange={update('ends_at')} />
            </div>
          </div>
          <div className="space-y-1.5">
            <Label className="text-xs" htmlFor="closure-reason">Reason Shown to Users</Label>
            <Textarea id="closure-reason" rows={2} value={draft.reason} onChange={update('reason')} maxLength={500} placeholder="We're upgrading our servers. Requests reopen once the work is done." />
            <p className="text-[11px] text-muted-foreground">Leave empty to use the locked message above. Times use your local time zone.</p>
          </div>
          <div className="flex justify-end gap-2">
            <Button size="sm" variant="ghost" onClick={() => { setShowForm(false); setDraft(EMPTY_DRAFT); }}>Cancel</Button>
            <Button size="sm" onClick={add} disabled={saving} className="gap-1.5">
              {saving ? <Loader2 size={13} className="animate-spin" /> : <CalendarClock size={13} />} Save Closure
            </Button>
          </div>
        </div>
      )}

      {schedule.length === 0
        ? !showForm && <p className="text-xs text-muted-foreground">No closures scheduled.</p>
        : (
          <ul className="space-y-2">
            {schedule.map((closure) => {
              const status = closureStatus(closure, now);
              return (
                <li key={closure.id} className={`flex items-start justify-between gap-3 rounded-lg border border-border p-3 ${status === 'ended' ? 'opacity-60' : ''}`}>
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-sm font-medium text-foreground">{closure.title || 'Untitled Closure'}</span>
                      <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${STATUS_STYLES[status]}`}>{STATUS_LABELS[status]}</span>
                      <span className="rounded-full bg-muted px-2 py-0.5 text-[10px] font-medium text-muted-foreground">{KIND_LABELS[closure.kind]}</span>
                    </div>
                    <p className="text-xs tabular-nums text-muted-foreground">
                      {format(new Date(closure.starts_at), 'd MMM yyyy, HH:mm')} to {format(new Date(closure.ends_at), 'd MMM yyyy, HH:mm')}
                    </p>
                    {closure.reason && <p className="text-xs text-muted-foreground line-clamp-2">{closure.reason}</p>}
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => remove(closure.id)} disabled={saving} className="h-7 w-7 shrink-0 p-0 text-muted-foreground hover:text-destructive" aria-label={`Remove ${closure.title || 'closure'}`}>
                    <Trash2 size={13} />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
    </div>
  );
}
