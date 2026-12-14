import { useState } from 'react';
import { HeartHandshake, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { rootminster } from '@/api/rootminsterClient';
import { Button } from '@/components/ui/button';

// Gives the saved donor role to every donor (legacy donors included) who has
// linked Discord. Donors who are not in the server are counted, not failed.
export default function DiscordDonorRoleSync({ module, disabled = false }) {
  const [syncing, setSyncing] = useState(false);
  const [result, setResult] = useState(null);
  const roleSet = Boolean(module.fields.find((field) => field.key === 'donor_role_id')?.value);

  const sync = async () => {
    setSyncing(true);
    try {
      const summary = await rootminster.modules.syncDiscordDonorRoles();
      setResult(summary);
      toast.success(`Donor role given to ${summary.assigned} of ${summary.donors} linked donors`);
    } catch (error) {
      toast.error(error?.response?.data?.error || error.message || 'Could not sync donor roles');
    } finally { setSyncing(false); }
  };

  return <div className="space-y-3 border-t border-border pt-4">
    <h3 className="text-sm font-semibold">Donor Role</h3>
    <Button type="button" variant="outline" onClick={sync} disabled={disabled || syncing || !module.enabled || !roleSet} className="w-full gap-2">{syncing ? <Loader2 size={14} className="animate-spin" /> : <HeartHandshake size={14} />}Sync Donor Roles</Button>
    {result && <p role="status" className="text-xs leading-5 text-foreground">{result.donors} linked donors: {result.assigned} have the role, {result.not_in_server} not in the server{result.failed ? `, ${result.failed} failed` : ''}.</p>}
    <p className="text-xs leading-5 text-muted-foreground">{roleSet && module.enabled ? 'Gives the saved donor role to everyone who has donated or is a legacy donor and has linked Discord. Run it after donors join the server. The role is never removed.' : 'Save a donor role ID with the module enabled to sync donor roles.'}</p>
  </div>;
}
