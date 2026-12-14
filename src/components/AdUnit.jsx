import { useEffect, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useAuth } from '@/lib/AuthContext';
import { usePublicConfig } from '@/lib/public-config';
import { ADSENSE_SCRIPT_ORIGIN, adsAllowedForUser, adsAllowedOnPath, adsenseScriptUrl } from '../../shared/ads.js';

const FORMATS = {
  in_article: { style: { display: 'block', textAlign: 'center' }, 'data-ad-format': 'fluid', 'data-ad-layout': 'in-article' },
  article_end: { style: { display: 'block' }, 'data-ad-format': 'auto', 'data-full-width-responsive': 'true' },
  index: { style: { display: 'block' }, 'data-ad-format': 'auto', 'data-full-width-responsive': 'true' },
};

function loadAdSense(client) {
  if (document.querySelector(`script[src^="${ADSENSE_SCRIPT_ORIGIN}/pagead/js/adsbygoogle.js"]`)) return;
  const script = document.createElement('script');
  script.async = true;
  script.src = adsenseScriptUrl(client);
  script.crossOrigin = 'anonymous';
  document.head.appendChild(script);
}

function AdSlot({ client, slot, placement }) {
  const ref = useRef(null);
  useEffect(() => {
    const element = ref.current;
    // One request per unit per page view: never push twice for the same <ins>.
    if (!element || element.dataset.rootminsterPushed) return;
    element.dataset.rootminsterPushed = 'true';
    loadAdSense(client);
    try {
      (window.adsbygoogle = window.adsbygoogle || []).push({});
    } catch {
      // A blocked or failed ad leaves an empty labelled box; nothing to recover.
    }
  }, [client, slot]);
  return <ins ref={ref} className="adsbygoogle" data-ad-client={client} data-ad-slot={slot} {...FORMATS[placement]} />;
}

// Renders one AdSense unit when ads are switched on, the page may carry ads,
// the placement has a real slot ID and the visitor is not signed-in staff.
export default function AdUnit({ placement, className = 'my-8' }) {
  const { pathname } = useLocation();
  const { config } = usePublicConfig();
  const { user, isLoadingAuth } = useAuth();
  const ads = config.ads;
  const slot = ads?.enabled ? ads.slots?.[placement] : '';
  if (!slot || isLoadingAuth || !adsAllowedOnPath(pathname) || !adsAllowedForUser(user)) return null;
  return (
    <aside aria-label="Advertisement" className={`${className} overflow-hidden`}>
      <p className="mb-1 text-center text-[10px] font-medium uppercase tracking-wider text-muted-foreground">Advertisement</p>
      {/* Keyed by path so each client-side page view mounts a fresh unit. */}
      <AdSlot key={pathname} client={ads.client} slot={slot} placement={placement} />
    </aside>
  );
}
