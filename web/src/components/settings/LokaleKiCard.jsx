/**
 * Karte „Lokale KI“ im Reiter „KI“: Sprachmodell auf diesem Rechner einrichten,
 * wählen und den Aufgaben zuordnen (admin-only)
 *
 * Ausschalten und Entfernen liegen im Reiter „Stack“. Solange nichts eingerichtet
 * ist, bleibt die Karte bei einem Satz und einem Knopf, damit sie niemanden
 * stört, der nur eine Cloud-KI nutzt. Embedding-Modelle gehören in die Karte
 * „Embeddings“: Dort ist die Modellwahl zugleich die Zuordnung.
 */

import { useEffect } from 'react';
import { Link } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { Cpu } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Testergebnis } from '@/components/ui/testergebnis';
import { useSprungziel } from '@/hooks/useSprungziel';
import { gb, modellAngaben } from '@/components/settings/LokalesModell';
import { LangsamWarnung, laeuftOderAn, ramText, useDienste, zustandAnzeige } from '@/components/settings/DiensteSteuerung';

const STUFEN = {
  'gpu-voll': 'Grafikkarte, vollständig',
  'gpu-12': 'Grafikkarte, fast vollständig',
  'gpu-10': 'Grafikkarte, verkleinerter Kontext',
  'gpu-teil': 'Grafikkarte und Prozessor',
  cpu: 'nur Prozessor',
};

export default function LokaleKiCard() {
  const qc = useQueryClient();
  const { laedt, fehler, daten, agent, steuerbar, gesperrt, meldung, dienst, dialoge, fragen, modellWechseln } = useDienste();
  const d = dienst('lokalki');
  const bereit = d?.zustand === 'running' && d?.lokalki?.vollstaendig !== false;

  // Läuft das Modell, gehört es in die Auswahl der Modell-Konfiguration.
  useEffect(() => {
    if (!bereit) return;
    qc.invalidateQueries({ queryKey: ['ai-health-admin'] });
    qc.invalidateQueries({ queryKey: ['ai-providers'] });
  }, [bereit, qc]);

  useSprungziel('lokale-ki', !laedt);

  let inhalt = null;
  if (laedt) inhalt = <p className="text-sm text-muted-foreground">Lade…</p>;
  else if (fehler) inhalt = <Testergebnis status="fehler">{fehler.message}</Testergebnis>;
  else if (d) {
    inhalt = (
      <>
        {meldung}
        <Zustand
          d={d} daten={daten} agent={agent} steuerbar={steuerbar} gesperrt={gesperrt}
          onAktion={(aktion) => fragen(d, aktion)} onWechsel={modellWechseln}
        />
      </>
    );
  }
  const anzeige = d && zustandAnzeige(d, steuerbar);

  return (
    <Card id="lokale-ki" className="scroll-mt-4">
      <CardHeader className="pb-3">
        <div className="flex flex-wrap items-center gap-2">
          <Cpu className="h-5 w-5 text-primary" />
          <CardTitle className="text-base">Lokale KI</CardTitle>
          {anzeige && steuerbar && d.installiert && (
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${anzeige.klasse}`}>{anzeige.text}</span>
          )}
        </div>
        <CardDescription className="text-xs pt-1">Sprachmodell auf diesem Rechner, ganz ohne Cloud.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">{inhalt}</CardContent>
      {dialoge}
    </Card>
  );
}

function Zustand({ d, daten, agent, steuerbar, gesperrt, onAktion, onWechsel }) {
  const lk = d.lokalki;
  const modelle = daten.lokalkiModelle || [];
  const eignung = daten.lokalkiEignung;
  const klassen = daten.klassenAufLokalerKi || [];

  if (!steuerbar) {
    return (
      <p className="text-xs text-muted-foreground">
        {agent?.vorhanden
          ? 'Hier noch nicht schaltbar: Der Host-Agent ist älter als diese Version. Mit dem nächsten Update kommt die neue Fassung.'
          : 'Hier nicht schaltbar: Auf diesem Rechner ist kein Host-Agent aktiv. Ihn richtet der Installer ein.'}
      </p>
    );
  }

  // Erste Einrichtung läuft: Der Fortschritt steht schon darüber.
  if (gesperrt && !(laeuftOderAn(d) && lk?.vollstaendig)) return null;

  if (!laeuftOderAn(d)) {
    // Kann der Rechner unter mehreren Modellen wählen, genügt ein mögliches.
    const sperre = modelle.some((m) => !m.sperrgrund) ? null : eignung?.sperrgrund || null;
    if (sperre) {
      return (
        <>
          <p className="text-xs text-muted-foreground">Auf diesem Rechner nicht möglich: {sperre}</p>
          <GpuHinweis gpu={daten.gpu} gesperrt />
        </>
      );
    }
    return (
      <>
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <p className="text-sm">
            {d.installiert ? 'Ausgeschaltet. Einschalten geht ohne neuen Download, solange das Modell noch da ist.' : 'Noch nicht eingerichtet.'}
            {eignung?.langsam && ' Auf diesem Rechner wäre sie extrem langsam.'}
          </p>
          <Button size="sm" variant={eignung?.langsam ? 'outline' : 'default'} className="self-start sm:self-auto" onClick={() => onAktion('an')} disabled={gesperrt}>
            {d.installiert ? 'Einschalten' : 'Einrichten'}
          </Button>
        </div>
        <GpuHinweis gpu={daten.gpu} />
      </>
    );
  }

  return (
    <>
      {lk?.vollstaendig && d.zustand === 'running' && (klassen.length ? (
        <p className="text-sm">Genutzt für: {klassen.join(', ')}.</p>
      ) : (
        <Testergebnis status="info">
          {lk.modellAnzeige || 'Das Modell'} läuft, wird aber noch für keine Aufgabe genutzt.{' '}
          <button type="button" className="text-primary underline underline-offset-2"
                  onClick={() => document.getElementById('modell-konfiguration')?.scrollIntoView({ behavior: 'smooth', block: 'start' })}>
            Aufgaben zuordnen
          </button>
        </Testergebnis>
      ))}
      <LokaleKiDetails lk={lk} gpu={daten.gpu} eignung={eignung} />
      {lk?.modellVeraltet && (
        <Button size="sm" onClick={() => onAktion('an')} disabled={gesperrt}>Modell aktualisieren</Button>
      )}
      {modelle.length > 1 && <ModellListe modelle={modelle} gesperrt={gesperrt} onWechsel={onWechsel} />}
      <p className="text-xs text-muted-foreground">
        Ausschalten und entfernen: <Link to="/einstellungen?tab=stack" className="text-primary underline underline-offset-2">Stack</Link>
      </p>
    </>
  );
}

function GpuHinweis({ gpu, gesperrt = false }) {
  if (!gpu || gpu.dockerBereit !== false) return null;
  return (
    <Testergebnis status="info">
      Die Grafikkarte ist noch nicht freigegeben. Führe den Installationsbefehl erneut aus und wähle
      „NVIDIA-Grafikkarte einrichten“.
      {gesperrt ? ' Danach wird hier neu geprüft, ob die lokale KI möglich ist.' : ' Bis dahin verwendet die lokale KI den Prozessor.'}
    </Testergebnis>
  );
}

/** Laufendes und weitere Modelle; der Wechsel fragt vorher nach. */
function ModellListe({ modelle, gesperrt, onWechsel }) {
  return (
    <div className="space-y-2 border-t border-border/60 pt-2">
      <p className="text-xs font-medium">Modell</p>
      {modelle.map((m) => (
        <div key={m.wahl} className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-2 text-sm">
              {m.anzeige}
              {m.aktiv && <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">Aktiv</span>}
              {m.empfohlen && <span className="rounded-md bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">Empfohlen</span>}
            </p>
            <p className="text-xs text-muted-foreground">{modellAngaben(m)}</p>
            {!m.aktiv && m.sperrgrund && <p className="text-xs text-red-600 dark:text-red-400">{m.sperrgrund}</p>}
          </div>
          {!m.aktiv && (
            <Button size="sm" variant="outline" className="self-start sm:self-auto" onClick={() => onWechsel(m)} disabled={gesperrt || !!m.sperrgrund}>
              Wechseln
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

function LokaleKiDetails({ lk, gpu, eignung }) {
  const bedarf = lk?.bedarf;
  const stufe = bedarf?.stufe || lk?.stufe;
  const teile = [
    lk?.vollstaendig && lk.modellAnzeige,
    ramText(eignung?.ramMiB) && `Arbeitsspeicher ${ramText(eignung.ramMiB)}`,
    gpu ? `${gpu.name || 'Grafikkarte'} (${ramText(gpu.vramMiB) || '?'})` : 'Keine Grafikkarte erkannt',
    stufe && `Betrieb: ${STUFEN[stufe] || stufe}`,
    Number.isFinite(bedarf?.kontext) && `Kontext ${bedarf.kontext.toLocaleString('de-DE')} Tokens`,
    !lk?.vollstaendig && gb(bedarf?.bytes) && `Download ${gb(bedarf.bytes)}`,
  ].filter(Boolean);
  return (
    <div className="space-y-2">
      <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
        <Cpu className="mt-0.5 h-3.5 w-3.5 shrink-0" />
        <span>{teile.join(' · ')}</span>
      </p>
      <GpuHinweis gpu={gpu} />
      {eignung?.langsam && <LangsamWarnung />}
      {!eignung?.langsam && (stufe === 'cpu' || stufe === 'gpu-teil') && (
        <Testergebnis status="info">
          {stufe === 'cpu'
            ? 'Ohne passende Grafikkarte arbeitet die KI auf dem Prozessor. Ein Dokument kann dann mehrere Minuten dauern.'
            : 'Die Grafikkarte fasst das Modell nicht ganz; ein Teil läuft auf dem Prozessor und ist entsprechend langsamer.'}
        </Testergebnis>
      )}
      {lk?.modellVeraltet && (
        <Testergebnis status="info">
          Mit dem letzten Update gibt es ein neues Modell. Der Host-Agent stellt selbst darauf um; das bisherige
          bleibt aktiv, bis das neue bereit ist, und wird einen Tag später gelöscht. Ist die Umstellung gescheitert,
          startet „Modell aktualisieren“ einen neuen Versuch.
        </Testergebnis>
      )}
    </div>
  );
}
