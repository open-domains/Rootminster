import { useAppearance } from '@/lib/ThemeContext';
import { Toaster } from "@/components/ui/toaster"
import { QueryClientProvider } from '@tanstack/react-query'
import { queryClientInstance } from '@/lib/query-client'
import { Suspense } from 'react';
import { BrowserRouter as Router, Route, Routes, Navigate } from 'react-router-dom';
import { AuthProvider } from '@/lib/AuthContext';
import { Toaster as SonnerToaster } from 'sonner';

// Layout
import Layout from '@/components/Layout';
import ProtectedRoute from '@/components/ProtectedRoute';
import RoleProtectedRoute from '@/components/RoleProtectedRoute';
import SetupGate from '@/components/SetupGate';
import BrandRuntime from '@/components/BrandRuntime';
import AppErrorBoundary from '@/components/AppErrorBoundary';
import CookieConsentManager from '@/components/CookieConsentManager';
import SeoManager from '@/components/SeoManager';
import { lazyWithReload as lazy } from '@/lib/lazyWithReload';
import { CONTENT_ROUTES } from '@/content-routes';
import { PrerenderedFallback } from '@/lib/prerender-snapshot';

const CONTENT_PAGES = CONTENT_ROUTES.map(({ path, load }) => ({ path, Page: lazy(load) }));

const PageNotFound = lazy(() => import('./lib/PageNotFound'));

// Auth pages
const Login = lazy(() => import('@/pages/Login'));
const Register = lazy(() => import('@/pages/Register'));
const ForgotPassword = lazy(() => import('@/pages/ForgotPassword'));
const ResetPassword = lazy(() => import('@/pages/ResetPassword'));
const VerifyEmail = lazy(() => import('@/pages/VerifyEmail'));
const Setup = lazy(() => import('@/pages/Setup'));

// Public pages (no layout)
const Contact = lazy(() => import('@/pages/Contact'));
const TermsOfService = lazy(() => import('@/pages/TermsOfService'));
const ReportAbuse = lazy(() => import('@/pages/ReportAbuse'));
const AbuseReportStatus = lazy(() => import('@/pages/AbuseReportStatus'));
const Showcase = lazy(() => import('@/pages/Showcase'));
const RdapLookup = lazy(() => import('@/pages/RdapLookup'));
const Activate = lazy(() => import('@/pages/Activate'));
const ApiDocs = lazy(() => import('@/pages/ApiDocs'));

// User pages
const UserDashboard = lazy(() => import('@/pages/UserDashboard'));
const MySubdomains = lazy(() => import('@/pages/MySubdomains.jsx'));
const SubdomainDnsManager = lazy(() => import('@/pages/SubdomainDnsManager.jsx'));
const MyRequests = lazy(() => import('@/pages/MyRequests'));
const Tickets = lazy(() => import('@/pages/Tickets'));
const Settings = lazy(() => import('@/pages/Settings'));
const Analytics = lazy(() => import('@/pages/Analytics'));
const DiscordLink = lazy(() => import('@/pages/DiscordLink'));

// Admin pages
const AdminDashboard = lazy(() => import('@/pages/AdminDashboard'));
const AdminRequests = lazy(() => import('@/pages/AdminRequests'));
const AdminSubdomains = lazy(() => import('@/pages/AdminSubdomains'));
// AdminDomains removed — zone management moved to Platform Settings → Zones & Requests
const AdminUsers = lazy(() => import('@/pages/AdminUsers'));
const AdminAuditLogs = lazy(() => import('@/pages/AdminAuditLogs'));
const AdminEmailLogs = lazy(() => import('@/pages/AdminEmailLogs'));
const AdminDonations = lazy(() => import('@/pages/AdminDonations'));
const AdminSettings = lazy(() => import('@/pages/AdminSettings'));
const StaffBlocklist = lazy(() => import('@/pages/StaffBlocklist'));
const AdminAbuseReports = lazy(() => import('@/pages/AdminAbuseReports'));
const AdminModules = lazy(() => import('@/pages/AdminModules'));
const AdminAccountDeletionRequests = lazy(() => import('@/pages/AdminAccountDeletionRequests'));
const AdminReports = lazy(() => import('@/pages/AdminReports'));
const AdminObserverFindings = lazy(() => import('@/pages/AdminObserverFindings'));
const DockerEngine = lazy(() => import('@/pages/DockerEngine'));
const DomainProviderDashboard = lazy(() => import('@/pages/DomainProviderDashboard'));

const AuthenticatedApp = () => {
  return (
    <Routes>
      {/* Auth routes */}
      <Route path="/setup" element={<Setup />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Register />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password" element={<ResetPassword />} />
      <Route path="/verify-email" element={<VerifyEmail />} />
      <Route path="/discord-link" element={<DiscordLink />} />

      {/* Other public routes (no auth required, no layout) */}
      <Route path="/contact" element={<Contact />} />
      <Route path="/terms-of-service" element={<TermsOfService />} />
      <Route path="/report-abuse" element={<ReportAbuse />} />
      <Route path="/report-abuse/status/:token" element={<AbuseReportStatus />} />
      <Route path="/showcase" element={<Showcase />} />
      <Route path="/rdap" element={<RdapLookup />} />
      <Route path="/activate" element={<Activate />} />
      <Route path="/api-docs" element={<ApiDocs />} />

      {/* Homepage, guides, blog, About, FAQ and legal pages (pre-rendered) */}
      {CONTENT_PAGES.map(({ path, Page }) => <Route key={path} path={path} element={<Page />} />)}

      {/* Authenticated routes with sidebar layout */}
      <Route element={<ProtectedRoute unauthenticatedElement={<Navigate to="/login" replace />} />}>
      <Route element={<Layout />}>
        {/* User Routes */}
        <Route path="/user-dashboard" element={<UserDashboard />} />
        <Route path="/dashboard" element={<Navigate to="/user-dashboard" replace />} />
        <Route path="/my-subdomains" element={<MySubdomains />} />
        <Route path="/subdomain-dns-manager" element={<SubdomainDnsManager />} />
        <Route path="/my-requests" element={<MyRequests />} />
        <Route path="/tickets" element={<Tickets />} />
        <Route path="/analytics" element={<Analytics />} />
        <Route path="/settings" element={<Settings />} />

        {/* Staff + Admin Routes */}
        <Route element={<RoleProtectedRoute allowedRoles={['admin', 'staff']} />}>
          <Route path="/admin-dashboard" element={<AdminDashboard />} />
          <Route path="/admin-requests" element={<AdminRequests />} />
          <Route path="/admin-subdomains" element={<AdminSubdomains />} />
          <Route path="/admin-dns-records" element={<Navigate to="/admin-subdomains" replace />} />
        </Route>

        {/* Staff + Admin: Abuse Reports */}
        <Route element={<RoleProtectedRoute allowedRoles={['admin', 'staff']} />}>
          <Route path="/admin-abuse-reports" element={<AdminAbuseReports />} />
          <Route path="/admin-tickets" element={<Tickets scope="all" />} />
          <Route path="/staff-observer" element={<AdminObserverFindings />} />
          <Route path="/admin-observer" element={<Navigate to="/staff-observer" replace />} />
          <Route path="/staff-blocklist" element={<StaffBlocklist />} />
        </Route>

        {/* Admin-only Routes */}
        <Route element={<RoleProtectedRoute allowedRoles={['admin']} />}>
          <Route path="/admin-domains" element={<Navigate to="/admin-settings" replace />} />
          <Route path="/admin-users" element={<AdminUsers />} />
          <Route path="/admin-reports" element={<AdminReports />} />
          <Route path="/admin-audit-logs" element={<AdminAuditLogs />} />
          <Route path="/admin-email-logs" element={<AdminEmailLogs />} />
          <Route path="/admin-donations" element={<AdminDonations />} />
          <Route path="/admin-settings" element={<AdminSettings />} />
          <Route path="/admin-modules" element={<AdminModules />} />
          <Route path="/docker-engine" element={<DockerEngine />} />
          <Route path="/admin-account-deletions" element={<AdminAccountDeletionRequests />} />
        </Route>

        {/* Domain Provider Routes */}
        <Route element={<RoleProtectedRoute allowedRoles={['domain_provider', 'admin']} />}>
          <Route path="/domain-provider-dashboard" element={<DomainProviderDashboard />} />
        </Route>
      </Route>
      </Route>

      <Route path="*" element={<PageNotFound />} />
    </Routes>
  );
};

function App() {
  const { resolvedMode } = useAppearance();
  return (
    <AuthProvider>
      <QueryClientProvider client={queryClientInstance}>
        <Router>
          <SeoManager />
          <AppErrorBoundary>
            <BrandRuntime>
              <SetupGate>
                <Suspense fallback={<PrerenderedFallback><div className="grid min-h-screen place-items-center bg-background text-sm text-muted-foreground">Loading…</div></PrerenderedFallback>}>
                  <AuthenticatedApp />
                </Suspense>
              </SetupGate>
              <CookieConsentManager />
            </BrandRuntime>
          </AppErrorBoundary>
        </Router>
        <Toaster />
        <SonnerToaster theme={resolvedMode} position="top-right" richColors />
      </QueryClientProvider>
    </AuthProvider>
  );
}

export default App;
