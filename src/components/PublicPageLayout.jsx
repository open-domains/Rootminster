import { Link } from 'react-router-dom';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useTranslation } from 'react-i18next';
import LanguageSwitcher from '@/components/LanguageSwitcher';
import ThemeToggle from '@/components/ThemeToggle';
import { usePublicConfig } from '@/lib/public-config';
import { CookieSettingsButton } from '@/components/SiteFooter';
import { DiscordSupportLink } from '@/components/DiscordSupport';

export function PublicNav() {
  const { config } = usePublicConfig();
  const branding = config.branding;
  const [menuOpen, setMenuOpen] = useState(false);
  const { t } = useTranslation();
  return (
    <nav className="sticky top-0 z-50 border-b border-border bg-background/90 backdrop-blur-xl">
      <div className="max-w-6xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2">
        <Link to="/" className="flex items-center gap-2">
          <img src={branding.logo_url} alt={branding.platform_name} className="w-8 h-8 rounded-md object-contain bg-white p-0.5" />
          <span className="hidden min-[360px]:inline font-semibold text-foreground tracking-tight">{branding.platform_name}</span>
        </Link>
        <div className="hidden md:flex items-center gap-6 text-sm text-muted-foreground">
          <Link to="/how-it-works" className="hover:text-foreground transition-colors">{t('nav.howItWorks')}</Link>
          <Link to="/guides" className="hover:text-foreground transition-colors">{t('nav.guides')}</Link>
          <Link to="/blog" className="hover:text-foreground transition-colors">{t('nav.blog')}</Link>
          <Link to="/faq" className="hover:text-foreground transition-colors">{t('nav.faq')}</Link>
          <Link to="/about" className="hover:text-foreground transition-colors">{t('nav.about')}</Link>
          <DiscordSupportLink showIcon className="hover:text-foreground transition-colors flex items-center gap-1.5">{t('support.navLabel')}</DiscordSupportLink>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle compact />
          <LanguageSwitcher className="hidden md:flex" />
          <Link to="/dashboard" className="hidden sm:block">
            <Button variant="ghost" size="sm">{t('nav.signIn')}</Button>
          </Link>
          <Link to="/dashboard">
            <Button size="sm">{t('nav.getStarted')}</Button>
          </Link>
          <button aria-label="Toggle navigation" aria-expanded={menuOpen} onClick={() => setMenuOpen(o => !o)} className="md:hidden text-muted-foreground hover:text-foreground p-1.5 rounded-md hover:bg-muted transition-colors ml-1">
            <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              {menuOpen ? <><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></> : <><line x1="3" y1="6" x2="21" y2="6"/><line x1="3" y1="12" x2="21" y2="12"/><line x1="3" y1="18" x2="21" y2="18"/></>}
            </svg>
          </button>
        </div>
      </div>
      {menuOpen && (
        <div className="md:hidden max-h-[calc(100dvh-4rem)] overflow-y-auto overscroll-contain border-t border-border bg-background px-3 py-3 space-y-1">
          <Link to="/how-it-works" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-foreground hover:text-foreground hover:bg-muted rounded-md text-sm transition-colors">{t('nav.howItWorks')}</Link>
          <Link to="/guides" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-foreground hover:text-foreground hover:bg-muted rounded-md text-sm transition-colors">{t('nav.guides')}</Link>
          <Link to="/blog" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-foreground hover:text-foreground hover:bg-muted rounded-md text-sm transition-colors">{t('nav.blog')}</Link>
          <Link to="/faq" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-foreground hover:text-foreground hover:bg-muted rounded-md text-sm transition-colors">{t('nav.faq')}</Link>
          <Link to="/about" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-foreground hover:text-foreground hover:bg-muted rounded-md text-sm transition-colors">{t('nav.about')}</Link>
          <DiscordSupportLink showIcon onClick={() => setMenuOpen(false)} className="flex items-center gap-2 px-3 py-2 text-foreground hover:text-foreground hover:bg-muted rounded-md text-sm transition-colors">{t('support.navLabel')}</DiscordSupportLink>
          <Link to="/dashboard" onClick={() => setMenuOpen(false)} className="block px-3 py-2 text-foreground hover:text-foreground hover:bg-muted rounded-md text-sm transition-colors">{t('nav.signIn')}</Link>
          <div className="px-3 py-2"><LanguageSwitcher /></div>
        </div>
      )}
    </nav>
  );
}

export function PublicFooter() {
  const { config } = usePublicConfig();
  const branding = config.branding;
  const { t } = useTranslation();
  return (
    <footer className="mt-20 border-t border-border bg-card py-12">
      <div className="max-w-6xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-2 md:grid-cols-5 gap-x-5 gap-y-8 sm:gap-8 mb-10">
          <div className="col-span-2 md:col-span-1">
            <div className="flex items-center gap-2 mb-4">
              <img src={branding.logo_url} alt={branding.platform_name} className="w-7 h-7 rounded-md object-contain bg-white p-0.5" />
              <span className="font-semibold text-foreground text-sm">{branding.platform_name}</span>
            </div>
            <p className="text-muted-foreground text-xs leading-relaxed">{t('footer.tagline')}</p>
          </div>
          <div>
            <p className="text-foreground text-sm font-semibold mb-3">{t('footer.platform')}</p>
            <div className="space-y-2">
              <Link to="/how-it-works" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.howItWorks')}</Link>
              <Link to="/faq" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.faq')}</Link>
              <Link to="/dashboard" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.dashboard')}</Link>
            </div>
          </div>
          <div>
            <p className="text-foreground text-sm font-semibold mb-3">{t('footer.learn')}</p>
            <div className="space-y-2">
              <Link to="/guides" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.allGuides')}</Link>
              <Link to="/blog" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('nav.blog')}</Link>
              <Link to="/showcase" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.showcase')}</Link>
              <Link to="/guides/dns-basics/what-is-dns" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.whatIsDns')}</Link>
            </div>
          </div>
          <div>
            <p className="text-foreground text-sm font-semibold mb-3">{t('footer.company')}</p>
            <div className="space-y-2">
              <DiscordSupportLink className="block font-medium text-foreground hover:text-[#5865F2] text-xs transition-colors">{t('support.navLabel')}</DiscordSupportLink>
              <Link to="/about" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('nav.about')}</Link>
              <Link to="/contact" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.contact')}</Link>
              <Link to="/report-abuse" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.reportAbuse')}</Link>
            </div>
          </div>
          <div>
            <p className="text-foreground text-sm font-semibold mb-3">{t('footer.legal')}</p>
            <div className="space-y-2">
              <Link to="/privacy-policy" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.privacyPolicy')}</Link>
              <Link to="/cookie-policy" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.cookiePolicy')}</Link>
              <Link to="/terms-of-service" className="block text-muted-foreground hover:text-foreground text-xs transition-colors">{t('footer.termsOfService')}</Link>
              <CookieSettingsButton showIcon={false} className="block text-left text-muted-foreground hover:text-foreground text-xs" />
            </div>
          </div>
        </div>
        <div className="border-t border-border pt-6 flex flex-col sm:flex-row justify-between items-center gap-4">
          <p className="text-muted-foreground text-xs">{t('footer.rights')}</p>
          <p className="text-muted-foreground text-xs">{t('footer.poweredBy')}</p>
        </div>
      </div>
    </footer>
  );
}

const PUB_ID = "ca-pub-3119327652471615";

export function AdSenseBanner({ slot = "0000000000" }) {
  return (
    <div className="my-4 flex justify-center overflow-hidden">
      <ins className="adsbygoogle"
        style={{ display: 'block' }}
        data-ad-client={PUB_ID}
        data-ad-slot={slot}
        data-ad-format="auto"
        data-full-width-responsive="true" />
    </div>
  );
}

export function ArticleAdSense({ slot = "0000000001" }) {
  return (
    <div className="my-8 flex justify-center overflow-hidden">
      <ins className="adsbygoogle"
        style={{ display: 'block', textAlign: 'center' }}
        data-ad-client={PUB_ID}
        data-ad-slot={slot}
        data-ad-format="fluid"
        data-ad-layout="in-article" />
    </div>
  );
}
