/**
 * Modellwahl der eingebauten lokalen KI: Auswahlliste und Wechseldialog.
 *
 * Welche Modelle auf diesem Rechner laufen, wie groß sie sind und ob der Platz
 * reicht, kommt fertig vom Server (`lokalkiModelle` in GET /updates/stack bzw.
 * GET /updates/lokalki-hinweis). Geschaltet wird mit dem Hostauftrag
 * `module` = `lokalki:<wahl>`. Genutzt in der Karte
 * „Lokale KI“, im Reiter „Stack“ (Einschalten) und auf dem Dashboard.
 */
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';

/** Hier wird das lokale Sprachmodell gewählt; Sprungziel für alle Hinweise. */
export const LOKALE_KI_LINK = '/einstellungen?tab=ki#lokale-ki';

export function gb(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return null;
  const wert = bytes / 1e9;
  return `${wert.toLocaleString('de-DE', { maximumFractionDigits: wert < 10 ? 1 : 0 })} GB`;
}

/** Merkmal, Dauer und Download in einer Zeile. */
export function modellAngaben(m) {
  return [
    m.merkmal,
    m.dauer && `${m.dauer} je Dokument`,
    m.fehltBytes > 0 ? `Download ${gb(m.fehltBytes)}` : 'bereits geladen',
  ].filter(Boolean).join(' · ');
}

/** Auswahl als Optionsliste; gesperrte Modelle nennen ihren Grund. */
export function ModellAuswahl({ modelle, wert, onChange }) {
  return (
    <div role="radiogroup" aria-label="Modell der lokalen KI" className="space-y-2">
      {modelle.map((m) => {
        const gewaehlt = m.wahl === wert;
        return (
          <label
            key={m.wahl}
            className={`flex items-start gap-3 rounded-lg border p-3 ${gewaehlt ? 'border-primary bg-primary/5' : 'border-border/60'} ${m.sperrgrund ? 'cursor-not-allowed opacity-60' : 'cursor-pointer'}`}
          >
            <input
              type="radio" name="lokales-modell" className="mt-1 accent-primary"
              checked={gewaehlt} disabled={!!m.sperrgrund} onChange={() => onChange(m.wahl)}
            />
            <span className="min-w-0">
              <span className="flex flex-wrap items-center gap-2 text-sm font-medium">
                {m.anzeige}
                {m.empfohlen && <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">Empfohlen</span>}
              </span>
              <span className="block text-xs text-muted-foreground">{modellAngaben(m)}</span>
              {m.sperrgrund && <span className="block text-xs text-red-600 dark:text-red-400">{m.sperrgrund}</span>}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** Rückfrage vor dem Wechsel. */
export function ModellWechselDialog({ jetzt, neu, laeuft, onAbbrechen, onBestaetigen }) {
  if (!neu) return null;
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onAbbrechen(); }}>
      <DialogTitle>Zu {neu.anzeige} wechseln?</DialogTitle>
      <DialogDescription className="mt-3">
        {neu.fehltBytes > 0
          ? `Der Host-Agent lädt ${neu.anzeige} (${gb(neu.fehltBytes)}). Je nach Leitung kann das über eine Stunde dauern.`
          : `${neu.anzeige} ist bereits geladen.`}
        {jetzt && ` ${jetzt.anzeige} arbeitet weiter, bis das neue Modell geladen und geprüft ist.`}
      </DialogDescription>
      <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm">
        <li>Neue Dokumente liest danach {neu.anzeige}. Vorhandene Dokumente bleiben unverändert.</li>
        {neu.dauer && jetzt?.dauer && <li>Dauer je Dokument: {neu.dauer} statt {jetzt.dauer}.</li>}
        {jetzt && <li>{jetzt.anzeige} wird einen Tag nach dem Wechsel von der Festplatte gelöscht. Bis dahin geht der Weg zurück ohne neuen Download.</li>}
      </ul>
      <DialogFooter>
        <Button variant="outline" onClick={onAbbrechen}>Abbrechen</Button>
        <Button onClick={onBestaetigen} disabled={laeuft}>Wechseln</Button>
      </DialogFooter>
    </Dialog>
  );
}
