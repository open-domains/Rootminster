import { ExternalLink, Server } from 'lucide-react';
import { Button } from '@/components/ui/button';
import StatusBadge from '@/components/StatusBadge';

// One row for a name served by Hosting by Open Domains, in place of its A/AAAA records.
// The records' addresses never reach the browser; owners manage the site in the hosting
// dashboard, which also removes these records when the site is deleted.
export default function HostingRecordRow({ name, subdomainName, cols, hostingUrl }) {
  const isNested = name !== subdomainName;
  const manageUrl = hostingUrl ? `${hostingUrl.replace(/\/$/, '')}/sites/${encodeURIComponent(name)}` : null;
  return (
    <tr className="border-b border-border/40 bg-primary/5">
      <td className="sticky left-0 z-10 bg-card w-11 px-2 text-center" aria-hidden="true" />
      <td className="sticky left-11 z-10 min-w-[130px] max-w-[170px] bg-card pr-3 pl-1 sm:min-w-[160px] sm:max-w-[220px]">
        <span className="flex items-center gap-1.5 min-w-0">
          {isNested && <span className="text-muted-foreground/50 text-xs">↳</span>}
          <span className="font-mono text-xs text-foreground truncate" title={name}>{name}</span>
        </span>
      </td>
      {cols.type && (
        <td className="px-3">
          <span className="font-mono text-xs bg-primary/10 text-primary px-2 py-0.5 rounded">Hosting</span>
        </td>
      )}
      {cols.content && (
        <td className="px-3 min-w-[200px]">
          <span className="inline-flex items-center gap-1.5 text-xs text-foreground">
            <Server size={13} className="text-primary" aria-hidden="true" /> Managed by Hosting
          </span>
        </td>
      )}
      {cols.proxy && <td className="px-3"><span className="text-muted-foreground/50 text-xs">—</span></td>}
      {cols.ttl && <td className="px-3"><span className="text-muted-foreground text-xs">Auto</span></td>}
      {cols.status && <td className="px-3"><StatusBadge status="active" /></td>}
      <td className="px-3 text-right whitespace-nowrap">
        {manageUrl && (
          <Button asChild size="sm" variant="ghost" className="h-7 gap-1 text-xs">
            <a href={manageUrl} target="_blank" rel="noopener noreferrer" aria-label={`Manage the hosted site on ${name}`}>
              Manage Site <ExternalLink size={12} aria-hidden="true" />
            </a>
          </Button>
        )}
      </td>
    </tr>
  );
}
