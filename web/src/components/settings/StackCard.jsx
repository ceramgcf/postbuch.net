/**
 * Reiter „Stack“ – alle Docker-Dienste dieser Instanz auf einen Blick (admin-only)
 *
 * Kerndienste laufen immer und haben keine Schalter. Optionale Dienste lassen
 * sich ein- und ausschalten und entfernen; „Einschalten“ richtet einen
 * entfernten Dienst neu ein. Die App schaltet nichts selbst: Sie schreibt den
 * Hostauftrag `module` = `<profil>:an|aus|entfernen`, der Host-Agent führt ihn
 * aus und meldet Zustand, Platz und Grafikkarte im Heartbeat (`stack`).
 *
 * Modelle werden hier nicht gewählt, das gehört in den Reiter „KI“ (Karten
 * „Lokale KI“ und „Embeddings“); die Zeilen verlinken dorthin.
 *
 * Caddy wird bewusst nicht hier geschaltet – Abschalten kann aussperren. Dafür
 * gibt es unter „Allgemein“ den Erreichbarkeits-Ablauf mit Bestätigung.
 */

import { Link } from 'react-router';
import { Boxes } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Testergebnis } from '@/components/ui/testergebnis';
import { LOKALE_KI_LINK, gb } from '@/components/settings/LokalesModell';
import { laeuftOderAn, ramText, useDienste, zustandAnzeige } from '@/components/settings/DiensteSteuerung';

export default function StackCard() {
  const { laedt, fehler, daten, agent, steuerbar, gesperrt, meldung, dialoge, fragen } = useDienste();

  if (laedt) return <p className="text-sm text-muted-foreground">Stack wird gelesen…</p>;
  if (fehler) return <Testergebnis status="fehler">{fehler.message}</Testergebnis>;

  const kern = daten.dienste.filter((d) => d.art === 'kern');
  const optional = daten.dienste.filter((d) => d.art === 'optional');

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center gap-2"><Boxes className="h-5 w-5 text-primary" /><CardTitle className="text-base">Stack</CardTitle></div>
        <CardDescription className="text-xs pt-1">
          Die Dienste dieser Instanz mit Zustand, Platz auf der Festplatte und Arbeitsspeicher unter Last.
          {gb(daten.platteFreiBytes) && ` Frei auf der Festplatte: ${gb(daten.platteFreiBytes)}.`}
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        {meldung}

        <Gruppe titel="Kern – läuft immer">
          {kern.map((d) => <DienstZeile key={d.id} dienst={d} bekannt={!!agent?.vorhanden && steuerbar} />)}
        </Gruppe>

        <Gruppe titel="Optional">
          {optional.map((d) => (
            <DienstZeile
              key={d.id}
              dienst={d}
              bekannt={!!agent?.vorhanden && steuerbar}
              eignung={daten.lokalkiEignung}
              modelle={d.id === 'lokalki' ? daten.lokalkiModelle || [] : []}
              steuerbar={steuerbar}
              gesperrt={gesperrt}
              onAktion={(aktion) => fragen(d, aktion)}
            />
          ))}
        </Gruppe>

        <AgentZeile agent={agent} />
      </CardContent>

      {dialoge}
    </Card>
  );
}

function Gruppe({ titel, children }) {
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">{titel}</p>
      <div className="space-y-2">{children}</div>
    </div>
  );
}

function DienstZeile({ dienst: d, bekannt, eignung, modelle = [], steuerbar, gesperrt, onAktion }) {
  const anzeige = zustandAnzeige(d, bekannt);
  const lk = d.id === 'lokalki' ? d.lokalki : null;
  // Zu wenig Speicher oder Platz: Einschalten gesperrt (prüfen Server und Agent auch).
  // Kann der Rechner unter mehreren Modellen wählen, genügt ein mögliches.
  const lkSperre = d.id === 'lokalki' && !(modelle.length && modelle.some((m) => !m.sperrgrund))
    ? eignung?.sperrgrund || null : null;
  const platte = [
    gb(d.imageBytes) && `Image ${gb(d.imageBytes)}`,
    lk && (lk.vorhandenBytes > 0 || d.installiert) && gb(lk.vorhandenBytes) && `Modell ${gb(lk.vorhandenBytes)}`,
  ].filter(Boolean);
  const meta = [
    platte.length ? `Festplatte: ${platte.join(' + ')}` : null,
    // Bei der lokalen KI ist der Wert der Mindest-Arbeitsspeicher des Rechners
    // für die gewählte Stufe (GB dezimal wie im Manifest).
    lk ? gb(d.ramMiB * 1024 ** 2) && `Arbeitsspeicher mindestens ${gb(d.ramMiB * 1024 ** 2)}`
      : ramText(d.ramMiB) && `Arbeitsspeicher bis etwa ${ramText(d.ramMiB)}`,
  ].filter(Boolean);

  let knoepfe = null;
  if (d.verweis === 'duckdns') {
    knoepfe = (
      <a href="/einstellungen?tab=allgemein" className="text-xs text-primary underline underline-offset-2">
        Unter „Allgemein“ → Erreichbarkeit
      </a>
    );
  } else if (steuerbar && d.aktionen.length) {
    const an = laeuftOderAn(d);
    knoepfe = (
      <>
        {lk?.modellVeraltet && an && (
          <Button size="sm" onClick={() => onAktion('an')} disabled={gesperrt || !!lkSperre} title={lkSperre || undefined}>Modell aktualisieren</Button>
        )}
        {!an && (
          <Button size="sm" onClick={() => onAktion('an')} disabled={gesperrt || !!lkSperre} title={lkSperre || undefined}>
            {d.installiert ? 'Einschalten' : 'Einrichten und einschalten'}
          </Button>
        )}
        {an && <Button size="sm" variant="outline" onClick={() => onAktion('aus')} disabled={gesperrt}>Ausschalten</Button>}
        {d.installiert && (
          <Button size="sm" variant="ghost" className="text-red-600 hover:text-red-700" onClick={() => onAktion('entfernen')} disabled={gesperrt}>
            Entfernen
          </Button>
        )}
      </>
    );
  }

  return (
    <div className="rounded-lg border border-border/60 bg-muted/30 p-3 space-y-2">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <div className="min-w-0 space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-medium">{d.label}</p>
            <span className={`rounded-md px-2 py-0.5 text-[11px] font-medium ${anzeige.klasse}`}>{anzeige.text}</span>
          </div>
          {meta.length > 0 && <p className="text-xs text-muted-foreground">{meta.join(' · ')}</p>}
        </div>
        {knoepfe && <div className="flex flex-wrap gap-2">{knoepfe}</div>}
      </div>
      {lkSperre && <p className="text-xs text-muted-foreground">Auf diesem Rechner nicht möglich: {lkSperre}</p>}
      {d.id === 'lokalki' && !lkSperre && (
        <ModellVerweis ziel={LOKALE_KI_LINK} text={modelle.length > 1 && d.installiert ? 'Modell wählen unter KI → Lokale KI' : 'Einstellen unter KI → Lokale KI'}
                       modell={lk?.vollstaendig ? lk.modellAnzeige : null} />
      )}
      {d.id === 'embedding' && <ModellVerweis ziel="/einstellungen?tab=ki#embeddings" text="Modell wählen unter KI → Embeddings" />}
    </div>
  );
}

function ModellVerweis({ ziel, text, modell }) {
  return (
    <p className="text-xs text-muted-foreground">
      {modell && `Modell: ${modell} · `}
      <Link to={ziel} className="text-primary underline underline-offset-2">{text}</Link>
    </p>
  );
}

function AgentZeile({ agent }) {
  let text;
  if (!agent?.vorhanden) {
    text = 'Kein Host-Agent erkannt. Die Dienste lassen sich hier nur ansehen, nicht schalten; ohne Agent '
      + 'gelten die Werte in COMPOSE_PROFILES der .env.';
  } else if (!agent.stackFaehig) {
    text = 'Der Host-Agent ist älter als diese Version und meldet den Stack noch nicht. Mit dem nächsten Update '
      + 'kommt die neue Fassung.';
  } else {
    const am = agent.letzterLaufAm ? new Date(agent.letzterLaufAm) : null;
    text = `Host-Agent aktiv${am ? `, zuletzt gemeldet um ${am.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' })} Uhr` : ''}. `
      + 'Unter Windows startet ihn eine geplante Aufgabe, unter Linux ein systemd-Timer.';
  }
  return (
    <div className="space-y-2">
      <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">Steuerung</p>
      <p className="text-xs text-muted-foreground">{text}</p>
    </div>
  );
}

