import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { ArrowRight, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import { rootminster } from '@/api/rootminsterClient';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import Github from '@/components/GithubIcon';
import GithubMigrateModal from '@/components/GithubMigrateModal';
import { GITHUB_MIGRATE_AFTER_LINK_KEY, shouldShowGithubMigratePrompt } from '@/lib/github-migrate-prompt';

function readFlag() {
  try { return window.sessionStorage.getItem(GITHUB_MIGRATE_AFTER_LINK_KEY) === '1'; } catch { return false; }
}

function setFlag(on) {
  try {
    if (on) window.sessionStorage.setItem(GITHUB_MIGRATE_AFTER_LINK_KEY, '1');
    else window.sessionStorage.removeItem(GITHUB_MIGRATE_AFTER_LINK_KEY);
  } catch { /* storage unavailable */ }
}

// Popup for signed-in users without a linked GitHub account, pointing them at
// migrating their domains from the old GitHub registry. After they link GitHub
// from here, the migration dialog opens when they land back in Settings.
export default function GithubMigratePrompt({ user, ready, onUserChange }) {
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState('');
  const [migrateOpen, setMigrateOpen] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    if (!readFlag()) return;
    if (params.get('linked') === 'github') {
      setFlag(false);
      setMigrateOpen(true);
    } else if (params.get('link_error')) {
      setFlag(false);
    }
  }, [location.search]);

  useEffect(() => {
    if (!ready || !user || user.impersonation?.active) return undefined;
    if (user.github_migrate_prompt_dismissed_at) return undefined;
    let cancelled = false;
    rootminster.identities.list()
      .then((identities) => { if (!cancelled) setOpen(shouldShowGithubMigratePrompt({ user, identities })); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [ready, user]);

  const remember = async (action) => {
    setBusy(action);
    try {
      const fields = await rootminster.auth.githubMigratePrompt(action);
      setOpen(false);
      onUserChange?.(fields);
    } catch (error) {
      toast.error(error.message || 'Could not save your choice');
      setOpen(false);
    } finally {
      setBusy('');
    }
  };

  const linkGithub = async () => {
    setBusy('link');
    setFlag(true);
    try {
      await rootminster.identities.startLink('github');
    } catch (error) {
      setFlag(false);
      toast.error(error.message || 'Could not start linking GitHub');
      setBusy('');
    }
  };

  const migrateByEmail = () => {
    setMigrateOpen(true);
    remember('snooze');
  };

  return (
    <>
      <Dialog open={open} onOpenChange={(next) => { if (!next && !busy) remember('snooze'); }}>
        <DialogContent className="max-w-md">
          <DialogHeader className="pr-8 text-left">
            <DialogTitle className="flex items-center gap-2">
              <Github size={18} className="text-muted-foreground" />
              Bring Over Your Old Domains
            </DialogTitle>
            <DialogDescription>
              Did you register a domain through the old{' '}
              <a href="https://github.com/open-domains/register" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">open-domains/register</a>{' '}
              GitHub repository? Those domains need to be moved to this system so you can keep managing them.
            </DialogDescription>
          </DialogHeader>

          <ol className="space-y-2 rounded-lg border border-border bg-muted/40 px-4 py-3 text-sm text-foreground">
            <li className="flex gap-2"><span className="font-semibold text-primary">1.</span> Link the GitHub account you used to open your pull requests.</li>
            <li className="flex gap-2"><span className="font-semibold text-primary">2.</span> Run the migration and your domains are claimed to this account automatically.</li>
          </ol>
          <p className="text-xs text-muted-foreground">
            Domains are matched by your GitHub account, so linking it finds the most. If you only used this email address in the old registry, you can migrate without linking.
          </p>

          <div className="flex flex-col gap-2">
            <Button onClick={linkGithub} disabled={Boolean(busy)} className="gap-2">
              {busy === 'link' ? <Loader2 size={14} className="animate-spin" /> : <Github size={14} />}
              Link GitHub and Migrate
            </Button>
            <Button onClick={migrateByEmail} disabled={Boolean(busy)} variant="outline" className="gap-2">
              Migrate by Email Only <ArrowRight size={14} />
            </Button>
            <div className="flex flex-col-reverse gap-2 pt-1 sm:flex-row sm:justify-between">
              <Button onClick={() => remember('dismiss')} disabled={Boolean(busy)} variant="ghost" size="sm" className="text-muted-foreground">
                {busy === 'dismiss' && <Loader2 size={13} className="mr-1.5 animate-spin" />}
                I Have No Old Domains
              </Button>
              <Button onClick={() => remember('snooze')} disabled={Boolean(busy)} variant="ghost" size="sm" className="text-muted-foreground">
                {busy === 'snooze' && <Loader2 size={13} className="mr-1.5 animate-spin" />}
                Remind Me Later
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      <GithubMigrateModal
        open={migrateOpen}
        onClose={() => setMigrateOpen(false)}
        onSuccess={() => { if (!user?.github_migrate_prompt_dismissed_at) remember('dismiss'); }}
      />
    </>
  );
}
