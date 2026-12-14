import { Sheet, SheetContent, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useEffect, useState } from 'react';
import { Link, Outlet, useLocation } from 'react-router-dom';
import { rootminster } from '@/api/rootminsterClient';
import TosModal from '@/components/TosModal';
import GithubMigratePrompt from '@/components/GithubMigratePrompt';
import TwoFactorChallenge from '@/pages/TwoFactorChallenge';
import TwoFactorSetup from '@/components/TwoFactorSetup';
import CommandPalette from '@/components/CommandPalette';
import ThemeToggle from '@/components/ThemeToggle';
import LanguageSwitcher from '@/components/LanguageSwitcher';
import PasskeyManager from '@/components/PasskeyManager';
import SiteFooter from '@/components/SiteFooter';
import { DiscordSupportLink, DiscordSupportNote } from '@/components/DiscordSupport';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { usePublicConfig } from '@/lib/public-config';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent,
  DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator,
} from '@/components/ui/dropdown-menu';
import {
  Activity, AlertTriangle, Ban, BarChart3, Bell, BookOpen, Boxes, ChevronDown, CircleHelp, Container,
  FileBarChart, FileCode2, GitPullRequest, Globe2, Heart, LayoutDashboard, Mail,
  LifeBuoy, LogOut, Menu, Newspaper, Search, Settings, Shield, ShieldOff, Users, UserX, Wrench,
  X,
} from 'lucide-react';

const userNav = [
  { to: '/user-dashboard', icon: LayoutDashboard, label: 'Dashboard' },
  { to: '/my-subdomains', icon: Globe2, label: 'My Domains' },
  { to: '/analytics', icon: BarChart3, label: 'Analytics' },
  { to: '/my-requests', icon: GitPullRequest, label: 'Requests' },
  { to: '/tickets', icon: LifeBuoy, label: 'Support Tickets' },
  { to: '/settings', icon: Settings, label: 'Account Settings' },
];

const resourceNav = [
  { to: '/api-docs', icon: FileCode2, label: 'API Docs' },
  { to: '/guides', icon: BookOpen, label: 'Guides' },
  { to: '/blog', icon: Newspaper, label: 'Blog' },
];

const adminNav = [
  { to: '/admin-dashboard', icon: LayoutDashboard, label: 'Overview' },
  { to: '/admin-requests', icon: GitPullRequest, label: 'Requests' },
  { to: '/admin-subdomains', icon: Globe2, label: 'User Domains' },
  { to: '/admin-users', icon: Users, label: 'Users', adminOnly: true },
  { to: '/admin-reports', icon: FileBarChart, label: 'Reports', adminOnly: true },
  { to: '/admin-account-deletions', icon: UserX, label: 'Account Deletions', adminOnly: true },
  { to: '/admin-abuse-reports', icon: AlertTriangle, label: 'Abuse Reports' },
  { to: '/admin-tickets', icon: LifeBuoy, label: 'Discord Tickets' },
  { to: '/staff-observer', icon: Shield, label: 'Observer Findings' },
  { to: '/staff-blocklist', icon: ShieldOff, label: 'Blocklist' },
  { to: '/admin-audit-logs', icon: Activity, label: 'Audit Logs', adminOnly: true },
  { to: '/admin-email-logs', icon: Mail, label: 'Email Logs', adminOnly: true },
  { to: '/admin-donations', icon: Heart, label: 'Donations', adminOnly: true },
  { to: '/admin-settings', icon: Settings, label: 'Platform Settings', adminOnly: true },
  { to: '/admin-modules', icon: Boxes, label: 'Module Settings', adminOnly: true },
  { to: '/docker-engine', icon: Container, label: 'Docker Engine', adminOnly: true },
];

function NavItem({ item, active, onNavigate }) {
  const Icon = item.icon;
  return (
    <Link
      to={item.to}
      onClick={onNavigate}
      className={cn(
        'group flex h-9 items-center gap-3 rounded-md px-3 text-[13px] font-medium transition-colors',
        active
          ? 'bg-primary/10 text-primary dark:bg-primary/15'
          : 'text-muted-foreground hover:bg-muted hover:text-foreground'
      )}
    >
      <Icon size={16} strokeWidth={1.8} className="shrink-0" />
      <span className="truncate">{item.label}</span>
    </Link>
  );
}

function ProductSidebar({ user, mobile, onClose }) {
  const { config } = usePublicConfig();
  const branding = config.branding;
  const location = useLocation();
  const isAdmin = user?.role === 'admin';
  const isStaff = user?.role === 'staff';
  const isDomainProvider = user?.role === 'domain_provider';
  const privileged = isAdmin || isStaff;
  const active = (to) => location.pathname === to || (to !== '/user-dashboard' && location.pathname.startsWith(to));
  const adminItems = adminNav.filter(item => !item.adminOnly || isAdmin);

  return (
    <aside className={cn(
      'flex h-full w-[244px] shrink-0 flex-col border-r border-border bg-sidebar text-sidebar-foreground',
      mobile ? 'w-[min(86vw,280px)] shadow-2xl' : 'hidden lg:flex'
    )}>
      <div className="flex h-16 items-center gap-2.5 border-b border-sidebar-border px-5">
        <Link to="/user-dashboard" onClick={onClose} className="flex min-w-0 items-center gap-2.5">
          <img src={branding.logo_url} alt={branding.platform_name} className="h-8 w-8 rounded-md bg-white p-0.5 object-contain" />
          <span className="truncate text-sm font-semibold tracking-tight text-foreground">{branding.short_name}</span>
        </Link>
        {mobile && (
          <button onClick={onClose} className="ml-auto flex h-8 w-8 items-center justify-center rounded-md hover:bg-muted" aria-label="Close navigation"><X size={17} /></button>
        )}
      </div>

      <div className="flex-1 overflow-y-auto px-3 py-4">
        <div className="space-y-1">
          {userNav.map(item => <NavItem key={item.to} item={item} active={active(item.to)} onNavigate={onClose} />)}
        </div>

        <div className="my-4 border-t border-sidebar-border" />
        <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground/70">Resources</p>
        <div className="space-y-1">
          {resourceNav.map(item => <NavItem key={item.to} item={item} active={active(item.to)} onNavigate={onClose} />)}
        </div>

        {privileged && (
          <>
            <div className="my-4 border-t border-sidebar-border" />
            <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground/70">{isAdmin ? 'Admin' : 'Staff'}</p>
            <div className="space-y-1">
              {adminItems.map(item => <NavItem key={item.to} item={item} active={active(item.to)} onNavigate={onClose} />)}
            </div>
          </>
        )}

        {isDomainProvider && (
          <>
            <div className="my-4 border-t border-sidebar-border" />
            <p className="mb-2 px-3 text-[10px] font-semibold uppercase tracking-[.14em] text-muted-foreground/70">Domain Provider</p>
            <div className="space-y-1">
              <NavItem item={{ to: '/domain-provider-dashboard', icon: Globe2, label: 'My Donated Domains' }} active={active('/domain-provider-dashboard')} onNavigate={onClose} />
            </div>
          </>
        )}
      </div>

      <div className="border-t border-sidebar-border p-3">
        <DiscordSupportLink
          showIcon
          onClick={onClose}
          className="flex h-9 items-center gap-3 rounded-md bg-[#5865F2]/10 px-3 text-[13px] font-medium text-[#4752C4] transition-colors hover:bg-[#5865F2]/15 dark:text-[#A5ADFF] [&>svg]:h-4 [&>svg]:w-4"
        >
          <span className="truncate">Discord Support</span>
        </DiscordSupportLink>
      </div>
    </aside>
  );
}

export default function Layout() {
  const location = useLocation();
  const [user, setUser] = useState(null);
  const [authChecked, setAuthChecked] = useState(false);
  const [maintenanceMode, setMaintenanceMode] = useState(false);
  const [maintenanceMessage, setMaintenanceMessage] = useState('');
  const [bannerText, setBannerText] = useState('');
  const [bannerEnabled, setBannerEnabled] = useState(false);
  const [bannerDismissed, setBannerDismissed] = useState(false);
  const [cmdOpen, setCmdOpen] = useState(false);
  const [mobileNav, setMobileNav] = useState(false);
  const [showTos, setShowTos] = useState(false);
  const [tosIsUpdate, setTosIsUpdate] = useState(false);
  const [currentTerms, setCurrentTerms] = useState(null);
  const [twoFaVerified, setTwoFaVerified] = useState(false);
  const [twoFaPending, setTwoFaPending] = useState(false);

  const isAdmin = user?.role === 'admin';
  const isStaff = user?.role === 'staff';
  const isPrivileged = isAdmin || isStaff;
  const isDomainProvider = user?.role === 'domain_provider';
  const requestedReturnTo = new URLSearchParams(location.search).get('return_to');
  const mcpReturnTo = requestedReturnTo === '/oauth/authorize' || requestedReturnTo?.startsWith('/oauth/authorize?')
    ? requestedReturnTo
    : null;
  const finishMfa = () => {
    setTwoFaVerified(true);
    if (mcpReturnTo) window.location.assign(mcpReturnTo);
  };

  useEffect(() => {
    Promise.all([rootminster.auth.me(), rootminster.terms.current()]).then(async ([u, terms]) => {
      setUser(u);
      setCurrentTerms(terms);
      setTwoFaVerified(Boolean(u.mfa_verified));
      if (u.tos_accepted_version !== terms.version) {
        setTosIsUpdate(Boolean(u.tos_accepted_at));
        setShowTos(true);
      }
      if (u?.mfa_required && !u?.mfa_verified) {
        const trustedToken = localStorage.getItem('od_trusted_device');
        if (trustedToken) {
          setTwoFaPending(true);
          try {
            const res = await rootminster.functions.invoke('twoFactorAuth', { action: 'verify_trusted', device_token: trustedToken });
            if (res.data?.valid) {
              sessionStorage.setItem('2fa_verified', '1');
              finishMfa();
            } else localStorage.removeItem('od_trusted_device');
          } catch {
            localStorage.removeItem('od_trusted_device');
          }
          setTwoFaPending(false);
        }
      }
      setAuthChecked(true);
    }).catch(() => rootminster.auth.redirectToLogin(window.location.href));

    rootminster.entities.PlatformSettings.filter({ key: 'maintenance_mode' }).then(r => setMaintenanceMode(r?.[0]?.value === 'true'));
    rootminster.entities.PlatformSettings.filter({ key: 'maintenance_message' }).then(r => setMaintenanceMessage(r?.[0]?.value || ''));
    rootminster.entities.PlatformSettings.filter({ key: 'notification_banner_enabled' }).then(r => setBannerEnabled(r?.[0]?.value === 'true'));
    rootminster.entities.PlatformSettings.filter({ key: 'notification_banner_text' }).then(r => setBannerText(r?.[0]?.value || ''));
  }, []);

  useEffect(() => {
    const onKey = e => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setCmdOpen(v => !v);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!authChecked || twoFaPending) return <div className="fixed inset-0 flex items-center justify-center bg-background"><div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" /></div>;

  if (isPrivileged && !user?.totp_enabled && !user?.passkey_enabled) return (
    <div className="fixed inset-0 flex items-center justify-center bg-background px-6">
      <div className="w-full max-w-lg space-y-5">
        <div className="text-center">
          <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-lg border border-border bg-card"><Shield size={23} className="text-primary" /></div>
          <h1 className="text-xl font-semibold text-foreground">2FA Required</h1>
          <p className="mt-2 text-sm text-muted-foreground">Staff and admin accounts must enable an authenticator app or passkey.</p>
        </div>
        <TwoFactorSetup user={user} onUpdated={() => { setUser(u => ({ ...u, totp_enabled: true, mfa_verified: true })); finishMfa(); }} />
        <PasskeyManager onUpdated={() => { setUser(u => ({ ...u, passkey_enabled: true, mfa_verified: true })); finishMfa(); }} />
        <button onClick={() => rootminster.auth.logout()} className="w-full text-center text-sm text-muted-foreground hover:text-foreground">Sign Out</button>
      </div>
    </div>
  );

  if ((user?.totp_enabled || user?.passkey_enabled) && !twoFaVerified) return <TwoFactorChallenge hasPasskey={user?.passkey_enabled} hasTotp={user?.totp_enabled} onVerified={finishMfa} onLogout={() => { sessionStorage.removeItem('2fa_verified'); rootminster.auth.logout(); }} />;

  if (user?.status === 'disabled') return (
    <div className="fixed inset-0 flex flex-col items-center justify-center bg-background px-6 text-center">
      <Ban size={32} className="mb-5 text-destructive" /><h1 className="text-xl font-semibold">Account Disabled</h1><p className="mt-2 max-w-md text-sm text-muted-foreground">Your account has been disabled. Ask for help in our Discord server if you think this is a mistake.</p>
      <DiscordSupportNote className="mt-4" />
      <button onClick={() => rootminster.auth.logout()} className="mt-6 text-sm text-muted-foreground underline">Sign Out</button>
    </div>
  );

  if (maintenanceMode && !isAdmin) return (
    <div className="fixed inset-0 flex flex-col items-center justify-center bg-background px-6 text-center">
      <Wrench size={30} className="mb-5 text-primary" /><h1 className="text-xl font-semibold">Maintenance</h1><p className="mt-2 max-w-md text-sm text-muted-foreground">{maintenanceMessage || 'Open Domains is temporarily unavailable while maintenance is completed.'}</p>
      <DiscordSupportNote className="mt-4" />
      <button onClick={() => rootminster.auth.logout()} className="mt-6 text-sm text-muted-foreground underline">Sign Out</button>
    </div>
  );

  const initials = ((user?.full_name || user?.email || 'U')[0] || 'U').toUpperCase();
  const fullName = user?.full_name || 'User';
  const isAdminPath = location.pathname.startsWith('/admin-') || location.pathname === '/docker-engine';
  const cmdItems = [
    ...userNav,
    ...resourceNav,
    ...(isPrivileged ? adminNav.filter(i => !i.adminOnly || isAdmin) : []),
    ...(isDomainProvider ? [{ to: '/domain-provider-dashboard', icon: Globe2, label: 'My Donated Domains' }] : []),
  ];
  const stopImpersonation = async () => {
    try {
      await rootminster.impersonation.stop();
      window.location.assign('/admin-users');
    } catch {
      await rootminster.auth.logout();
    }
  };

  return (
    <Sheet open={mobileNav} onOpenChange={setMobileNav}>
    <div className="min-h-screen bg-background text-foreground">
      <a className="skip-link" href="#main-content">Skip to Main Content</a>
      <TosModal open={showTos} isUpdate={tosIsUpdate} terms={currentTerms} onAccepted={(updatedUser) => { setUser(updatedUser); setShowTos(false); }} />
      <GithubMigratePrompt user={user} ready={authChecked && !showTos} onUserChange={(fields) => setUser((current) => ({ ...current, ...fields }))} />

      <div className="flex min-h-screen">
        <ProductSidebar user={user} />

        <SheetContent side="left" aria-describedby={undefined} className="mobile-navigation w-[min(86vw,280px)] p-0 [&>button]:hidden">
          <SheetTitle className="sr-only">Main Navigation</SheetTitle>
          <ProductSidebar user={user} mobile onClose={() => setMobileNav(false)} />
        </SheetContent>

        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-40 flex h-14 items-center gap-2 border-b border-border bg-background/92 px-3 backdrop-blur-xl sm:h-16 sm:gap-3 sm:px-6 lg:px-7">
            <SheetTrigger asChild><button onClick={() => setMobileNav(true)} className="flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground lg:hidden" aria-label="Open navigation"><Menu size={18} /></button></SheetTrigger>

            <button aria-label="Search domains" onClick={() => setCmdOpen(true)} className="flex h-9 w-9 min-w-0 flex-none items-center justify-center gap-2.5 rounded-md border border-border bg-card px-0 text-sm text-muted-foreground transition-colors hover:border-primary/30 hover:bg-muted/30 min-[480px]:w-auto min-[480px]:flex-1 min-[480px]:justify-start min-[480px]:px-3 sm:max-w-md">
              <Search size={15} className="shrink-0" /><span className="hidden truncate min-[480px]:inline">Search domains...</span><kbd className="ml-auto hidden rounded border border-border bg-muted px-1.5 py-0.5 text-[10px] sm:inline">⌘K</kbd>
            </button>

            <div className="ml-auto flex items-center gap-1.5">
              <ThemeToggle compact />
              <div className="hidden xl:block"><LanguageSwitcher /></div>
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button aria-label="Notifications" className="relative flex h-9 w-9 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground">
                    <Bell size={17} />
                    {bannerEnabled && bannerText && !bannerDismissed && <span className="absolute right-2 top-2 h-1.5 w-1.5 rounded-full bg-primary" />}
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-72">
                  <DropdownMenuLabel>Notifications</DropdownMenuLabel><DropdownMenuSeparator />
                  {bannerEnabled && bannerText ? <div className="px-2 py-2 text-sm">{bannerText}</div> : <div className="px-2 py-3 text-sm text-muted-foreground">You're all caught up.</div>}
                </DropdownMenuContent>
              </DropdownMenu>

              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <button aria-label="Account menu" className="ml-0 flex items-center gap-2 rounded-md p-0.5 hover:bg-muted sm:ml-1 sm:p-1 sm:pr-2">
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-primary text-xs font-semibold text-white">{initials}</span>
                    <span className="hidden text-left sm:block"><span className="block max-w-[120px] truncate text-xs font-medium text-foreground">{fullName}</span><span className="block text-[10px] capitalize text-muted-foreground">{user?.role || 'user'}</span></span>
                    <ChevronDown size={13} className="hidden text-muted-foreground sm:block" />
                  </button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-56">
                  <DropdownMenuLabel className="truncate">{user?.email}</DropdownMenuLabel><DropdownMenuSeparator />
                  <DropdownMenuItem asChild><Link to="/settings"><Settings size={14} className="mr-2" />Settings</Link></DropdownMenuItem>
                  <DropdownMenuItem asChild><Link to="/contact"><CircleHelp size={14} className="mr-2" />Support</Link></DropdownMenuItem>
                  <DropdownMenuSeparator />
                  <DropdownMenuItem onClick={() => rootminster.auth.logout()} className="text-destructive"><LogOut size={14} className="mr-2" />Sign Out</DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            </div>
          </header>

          {user?.impersonation?.active && (
            <div className="border-b-2 border-red-700 bg-red-600 px-4 py-3 text-white shadow-lg sm:px-6 lg:px-7" role="alert">
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
                <div className="flex-1">
                  <p className="text-sm font-extrabold uppercase tracking-wide">Admin View-As Session Active</p>
                  <p className="text-xs text-red-50">You are viewing Rootminster as <strong>{user.email}</strong>. Started by {user.impersonation.actor_email}. Reason: {user.impersonation.reason}</p>
                </div>
                <Button onClick={stopImpersonation} variant="outline" className="shrink-0 border-white bg-white font-bold text-red-700 hover:bg-red-50">Stop Viewing as User</Button>
              </div>
            </div>
          )}

          {bannerEnabled && bannerText && !bannerDismissed && (
            <div className="border-b border-primary/20 bg-primary/5 px-4 py-2.5 text-xs text-foreground sm:px-6 lg:px-7">
              <div className="flex items-center gap-3"><span className="flex-1">{bannerText}</span><button onClick={() => setBannerDismissed(true)} className="text-muted-foreground hover:text-foreground">Dismiss</button></div>
            </div>
          )}

          <main
            id="main-content"
            tabIndex={-1}
            className={cn(
              'mx-auto w-full flex-1 px-3 py-4 sm:px-6 sm:py-6 lg:px-7 lg:py-7',
              isAdminPath ? 'max-w-[1640px] bg-[radial-gradient(circle_at_top_right,hsl(var(--primary)/0.07),transparent_34rem)]' : 'max-w-[1500px]'
            )}
          >
            <Outlet />
          </main>

          <SiteFooter
            showBrand={false}
            className="bg-muted/80 dark:bg-black/30"
            containerClassName={cn('px-3 sm:px-6 lg:px-7', isAdminPath ? 'max-w-[1640px]' : 'max-w-[1500px]')}
          />
        </div>
      </div>

      <CommandPalette open={cmdOpen} onClose={() => setCmdOpen(false)} items={cmdItems} />
    </div>
    </Sheet>
  );
}
