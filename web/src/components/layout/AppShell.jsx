import { useState, useCallback, useRef, useEffect } from 'react';
import { Outlet, useLocation } from 'react-router';
import { Sidebar } from './Sidebar';
import { PdfPanel } from './PdfPanel';
import { MobilKopfleiste, MobilMenue, FavoritenLeiste } from './MobilRahmen';
import { MOBIL_SCROLLER_ID } from '@/lib/mobilScroller';
import { useDarstellung } from '@/hooks/useDarstellung';
import { SeiteProvider } from '@/hooks/useSeite';
import { SeitenstapelProvider } from '@/components/kamerascan/Seitenstapel';
import { useScrollWiederherstellung } from '@/hooks/useScrollWiederherstellung';
import { useBackButtonGuard } from '@/hooks/useBackButtonGuard';
import { Dialog, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { istIosApp } from '@/lib/ios-app';
import { STATUSLEISTE_ID } from '@/lib/ungespeichert';

export function AppShell() {
  const [pdfPostId, setPdfPostId] = useState(null);
  const [pdfOpen, setPdfOpen] = useState(false);
  const [pdfKey, setPdfKey] = useState(0);
  const pdfCloseableRef = useRef(false);
  const { istMobil } = useDarstellung();
  const [menueOffen, setMenueOffen] = useState(false);
  const location = useLocation();

  // PWA detection: prefer display-mode, but fall back to Android UA or forced flag.
  const urlParams = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
  const forceBackGuard = typeof window !== 'undefined' && (
    (window.localStorage && window.localStorage.getItem('pwaBackForce') === '1') ||
    (urlParams && urlParams.get('pwaBackDebug') === '1')
  );
  const isStandalone = typeof window !== 'undefined' && (
    (window.matchMedia && (
      window.matchMedia('(display-mode: standalone)').matches ||
      window.matchMedia('(display-mode: fullscreen)').matches ||
      window.matchMedia('(display-mode: minimal-ui)').matches
    )) || window.navigator?.standalone === true
  );
  const isAndroidUA = typeof navigator !== 'undefined' && /Android/i.test(navigator.userAgent || '');
  const isPwa = isStandalone || forceBackGuard || isAndroidUA;
  if (typeof window !== 'undefined') console.log('[AppShell] pwa-detection', { isStandalone, isAndroidUA, forceBackGuard, ua: navigator.userAgent });
  const { showExitDialog, confirmExit, cancelExit } = useBackButtonGuard({ enabled: isPwa, beendbar: !istIosApp() });

  // Menü schließt bei jedem Seitenwechsel
  useEffect(() => { setMenueOffen(false); }, [location.pathname]);
  const schliesseMenue = useCallback(() => setMenueOffen(false), []);

  useScrollWiederherstellung(istMobil);

  const showPdf = useCallback((postid, { closeable = false } = {}) => {
    pdfCloseableRef.current = closeable;
    setPdfPostId(postid);
    setPdfOpen(true);
  }, []);

  const closePdf = useCallback(() => {
    setPdfOpen(false);
  }, []);

  const refreshPdf = useCallback((postid) => {
    setPdfPostId(current => {
      if (current === postid) setPdfKey(k => k + 1);
      return current;
    });
  }, []);

  // Detailseiten und die Trennansicht eines Dokumentenstapels haben eine eigene untere Leiste.
  const isDetailPage = /^\/postbuch\/[^/]+/.test(location.pathname)
    || /^\/import\/eingang\/t(:|%3a)/i.test(location.pathname);


  const exitDialog = (
    <Dialog open={showExitDialog} onOpenChange={open => { if (!open) cancelExit(); }}>
      <DialogTitle>App beenden?</DialogTitle>
      <DialogDescription>
        Zum Beenden bitte erneut die Hardware‑Zurück‑Taste drücken. Oder Abbrechen wählen.
      </DialogDescription>
      <DialogFooter>
        <Button variant="outline" onClick={cancelExit}>Abbrechen</Button>
      </DialogFooter>
    </Dialog>
  );
  // Im Panel tatsächlich angezeigtes Dokument (für Hervorhebung und Auge-Umschalter der Listen).
  const angezeigtePdfId = pdfOpen ? pdfPostId : null;
  const outletContext = { showPdf, closePdf, pdfPostId, angezeigtePdfId, refreshPdf };

  // Ein einziger Baum für beide Darstellungen: <main> mit der Seite bleibt beim
  // Wechsel zwischen schmal und breit an derselben Stelle, damit die Seite
  // eingehängt bleibt und ihre Eingaben behält (etwa ein halb ausgefüllter
  // Assistent, wenn das Fenster seine Größe ändert). Mobil: Kopfleiste,
  // Scrollbereich, Favoritenleiste untereinander; es scrollt nur <main>
  // (siehe lib/mobilScroller.js), kein PdfPanel – Dokumente zeigt die
  // Detailseite selbst.
  return (
    <SeiteProvider>
      <SeitenstapelProvider>
        <div className={istMobil ? 'flex h-dvh flex-col bg-background' : 'flex h-screen overflow-hidden bg-background'}>
          {istMobil ? (
            <MobilKopfleiste onMenue={() => setMenueOffen(true)} />
          ) : (
            <>
              {/* Decorative faded background logo */}
              <div
                className="fixed inset-0 pointer-events-none select-none flex items-center justify-center overflow-hidden"
                style={{ zIndex: 0 }}
                aria-hidden="true"
              >
                <img
                  src="/logo.svg"
                  alt=""
                  className="w-full h-full object-contain"
                  style={{ opacity: 0.15, filter: 'grayscale(30%) blur(9px)' }}
                />
              </div>
              <Sidebar />
            </>
          )}
          <div className={istMobil ? 'contents' : 'flex min-w-0 flex-1 flex-col'}>
            <main
              id={istMobil ? MOBIL_SCROLLER_ID : undefined}
              className={istMobil
                ? 'mobil-inhalt relative min-h-0 flex-1 overflow-y-auto overscroll-y-contain px-safe pt-3'
                : 'flex-1 overflow-auto min-w-0'}
              style={istMobil
                ? { paddingBottom: isDetailPage ? 'calc(1rem + env(safe-area-inset-bottom, 0px))' : '1rem' }
                : { position: 'relative', zIndex: 1 }}
            >
              <Outlet context={outletContext} />
            </main>
            {/* Feste Statuszeile am Rahmen (z. B. ungespeicherte Einstellungen, lib/ungespeichert.jsx) */}
            <div
              id={STATUSLEISTE_ID}
              className={istMobil ? 'mobil-statuszeile empty:hidden' : 'empty:hidden overflow-hidden [scrollbar-gutter:stable]'}
              style={istMobil ? undefined : { position: 'relative', zIndex: 1 }}
            />
          </div>
          {istMobil ? (
            <>
              <FavoritenLeiste sichtbar={!isDetailPage && !menueOffen} />
              <MobilMenue offen={menueOffen} onSchliessen={schliesseMenue} />
            </>
          ) : (pdfOpen && pdfPostId && (
            <PdfPanel
              postid={pdfPostId}
              refreshKey={pdfKey}
              onClose={pdfCloseableRef.current ? closePdf : undefined}
            />
          ))}

          {/* Exit-Bestätigungsdialog (Hardware-Zurück-Taste im PWA-Modus) */}
          {exitDialog}
        </div>
      </SeitenstapelProvider>
    </SeiteProvider>
  );
}
