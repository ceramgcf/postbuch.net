import { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2, Share2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Dialog, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { dateinameAusAntwort } from '@/components/ui/pdf-teilen';
import { dateiAusLink, istIosApp, neueFassungDa, setzeDateiUebergabe } from '@/lib/ios-app';

/** Dateiübergabe und Fassungsprüfung der installierten iPhone-App (lib/ios-app.js). */
export default function IosApp() {
  if (!istIosApp()) return null;
  return (
    <>
      <DateiUebergabe />
      <NeueFassung />
    </>
  );
}

function DateiUebergabe() {
  const [stand, setStand] = useState(null); // { datei } | { fehler } | { laedt }
  const laufRef = useRef(0);

  const holen = useCallback(async (url, name) => {
    laufRef.current += 1;
    const lauf = laufRef.current;
    // Sofort laden: Eine blob:-Adresse gibt der Aufrufer gleich nach dem Klick frei.
    const anfrage = fetch(url, { credentials: 'include' });
    setStand({ laedt: true });
    let neu;
    try {
      const res = await anfrage;
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const datei = new File([blob], name || dateinameAusAntwort(res), { type: blob.type || 'application/octet-stream' });
      neu = navigator.canShare?.({ files: [datei] })
        ? { datei }
        : { fehler: 'Diese Datei lässt sich in der installierten App nicht sichern. Öffne postbuch.net dafür in Safari.' };
    } catch (err) {
      console.warn('Datei laden fehlgeschlagen:', err);
      neu = { fehler: 'Die Datei konnte nicht geladen werden.' };
    }
    if (lauf === laufRef.current) setStand(neu);
  }, []);

  const schliessen = () => { laufRef.current += 1; setStand(null); };

  useEffect(() => {
    const abmelden = setzeDateiUebergabe(holen);
    const klick = (e) => {
      const a = e.target?.closest?.('a[href]');
      if (!a) return;
      const datei = dateiAusLink({ href: a.href, download: a.getAttribute('download'), target: a.target }, window.location.origin);
      if (!datei) return;
      e.preventDefault();
      holen(datei.url, datei.name);
    };
    document.addEventListener('click', klick, true);
    return () => { abmelden(); document.removeEventListener('click', klick, true); };
  }, [holen]);

  // Das Teilen-Menü verlangt eine frische Berührung, deshalb der eigene Knopf.
  const teilen = async () => {
    try {
      await navigator.share({ files: [stand.datei] });
      schliessen();
    } catch (err) {
      if (err?.name !== 'AbortError') setStand({ fehler: 'Das Teilen-Menü ließ sich nicht öffnen.' });
    }
  };

  return (
    <Dialog open={!!stand} onOpenChange={(o) => { if (!o) schliessen(); }} size="sm">
      <DialogTitle>{stand?.datei ? 'Datei ist bereit' : stand?.fehler ? 'Datei nicht verfügbar' : 'Datei wird geladen'}</DialogTitle>
      <DialogDescription className="break-words">
        {stand?.datei ? stand.datei.name : stand?.fehler || 'Einen Moment …'}
      </DialogDescription>
      <DialogFooter>
        <Button variant="outline" onClick={schliessen}>{stand?.fehler ? 'Schließen' : 'Abbrechen'}</Button>
        {!stand?.fehler && (
          <Button onClick={teilen} disabled={!stand?.datei}>
            {stand?.datei ? <Share2 className="h-4 w-4" /> : <Loader2 className="h-4 w-4 animate-spin" />}
            Sichern oder teilen
          </Button>
        )}
      </DialogFooter>
    </Dialog>
  );
}

function NeueFassung() {
  const [offen, setOffen] = useState(false);
  useEffect(() => {
    const pruefen = async () => {
      if (document.visibilityState === 'visible' && await neueFassungDa()) setOffen(true);
    };
    document.addEventListener('visibilitychange', pruefen);
    return () => document.removeEventListener('visibilitychange', pruefen);
  }, []);
  return (
    <Dialog open={offen} onOpenChange={setOffen} size="sm">
      <DialogTitle>Neue Version verfügbar</DialogTitle>
      <DialogDescription>
        postbuch.net wurde aktualisiert. Beim Neuladen gehen nicht gespeicherte Eingaben verloren.
      </DialogDescription>
      <DialogFooter>
        <Button variant="outline" onClick={() => setOffen(false)}>Später</Button>
        <Button onClick={() => window.location.reload()}>Neu laden</Button>
      </DialogFooter>
    </Dialog>
  );
}
