import { format } from 'date-fns';
import { CalendarClock, LockKeyhole, Wrench, PartyPopper } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { DiscordSupportLink } from '@/components/DiscordSupport';

const KIND_META = {
  maintenance: { icon: Wrench, eyebrow: 'Scheduled Maintenance' },
  event: { icon: PartyPopper, eyebrow: 'Scheduled Event' },
  other: { icon: CalendarClock, eyebrow: 'Scheduled Closure' },
};

function formatWhen(value) {
  return format(new Date(value), "EEE d MMM yyyy, HH:mm");
}

// Shown instead of the request form while new requests are closed, either by the
// manual Lock All New Requests switch or by a scheduled closure.
export default function RequestsClosedModal({ open, onClose, gate, canBypass = false, onBypass }) {
  const closure = gate?.closure;
  const meta = closure ? KIND_META[closure.kind] || KIND_META.other : null;
  const Icon = meta?.icon || LockKeyhole;

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <div className="mb-2 flex h-11 w-11 items-center justify-center rounded-full border border-border bg-muted/50 text-foreground">
            <Icon size={20} />
          </div>
          <p className="text-[11px] font-medium uppercase tracking-[0.14em] text-muted-foreground">{meta?.eyebrow || 'Requests Paused'}</p>
          <DialogTitle className="text-xl">{closure?.title || 'New Requests Are Closed'}</DialogTitle>
          <DialogDescription className="sr-only">New domain requests can’t be submitted right now.</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="rounded-lg border border-border bg-muted/30 px-4 py-3">
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">Reason</p>
            <p className="whitespace-pre-line text-sm text-foreground">{gate?.message}</p>
          </div>
          {gate?.reopens_at && (
            <p className="text-sm text-muted-foreground">
              Requests are expected to reopen on <span className="font-medium text-foreground">{formatWhen(gate.reopens_at)}</span> (your local time).
            </p>
          )}
          <p className="text-sm text-muted-foreground">
            Your existing domains keep working, and you can still manage their DNS records.
            {' '}<DiscordSupportLink className="font-medium text-primary hover:underline">Ask on Discord</DiscordSupportLink>
          </p>
        </div>

        <div className="mt-2 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          {canBypass && (
            <Button variant="outline" onClick={onBypass}>Continue as Staff</Button>
          )}
          <Button onClick={onClose}>Got It</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
