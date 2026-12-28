/**
 * Zustand und Schalter der Docker-Dienste – gemeinsam für den Reiter „Stack“
 * und die Karte „Lokale KI“ im Reiter „KI“ (admin-only)
 *
 * Aufteilung: Unter „KI“ wird ein Modell gewählt und genutzt, unter „Stack“ ein
 * Dienst verwaltet. Beide lesen dieselben Abfragen und schalten über denselben
 * Hostauftrag `module` = `<dienst>:<aktion>`; `useDienste()` liefert dafür
 * Daten, Sperre, Meldung und die Rückfrage-Dialoge.
 */

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Progress } from '@/components/ui/progress';
import { Testergebnis } from '@/components/ui/testergebnis';
import { gb, ModellAuswahl, ModellWechselDialog } from '@/components/settings/LokalesModell';

export function ramText(mib) {
  if (!Number.isFinite(mib) || mib <= 0) return null;
  return mib >= 1024
    ? `${(mib / 1024).toLocaleString('de-DE', { maximumFractionDigits: 1 })} GB`
    : `${mib} MB`;
}

export function zustandAnzeige(d, bekannt) {
  if (!bekannt) return { text: 'Unbekannt', klasse: 'bg-muted text-muted-foreground' };
  if (!d.installiert) return { text: 'Nicht installiert', klasse: 'bg-muted text-muted-foreground' };
  // Eingeschaltet, aber das Modell fehlt noch: Der Dienst kann nicht antworten,
  // auch wenn sein Container schon steht.
  if (d.id === 'lokalki' && d.profilAktiv && d.lokalki && d.lokalki.vollstaendig === false) {
    return { text: 'Modell wird geladen', klasse: 'bg-amber-500/15 text-amber-700 dark:text-amber-400' };
  }
  if (d.zustand === 'running') {
    if (d.health === 'unhealthy') return { text: 'Gestört', klasse: 'bg-red-500/15 text-red-600 dark:text-red-400' };
    if (d.health === 'starting') return { text: 'Startet', klasse: 'bg-amber-500/15 text-amber-700 dark:text-amber-400' };
    return { text: 'Läuft', klasse: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400' };
  }
  if (d.profilAktiv) return { text: 'Läuft nicht', klasse: 'bg-red-500/15 text-red-600 dark:text-red-400' };
  return { text: 'Angehalten', klasse: 'bg-muted text-muted-foreground' };
}

export function laeuftOderAn(d) {
  return d.zustand === 'running' || d.profilAktiv === true;
}

export function useDienste() {
  const qc = useQueryClient();
  const [frage, setFrage] = useState(null); // { dienst, aktion, klassen? }
  const [wechsel, setWechsel] = useState(null); // Eintrag aus lokalkiModelle
  const [auftrag, setAuftrag] = useState(null); // { nonce, id, aktion }

  const updates = useQuery({
    queryKey: ['updates'],
    queryFn: () => api.updates.get(),
    retry: false,
    refetchInterval: (q) => (q.state.data?.anforderung || q.state.data?.lauf?.status === 'laeuft' ? 3000 : false),
  });
  const beschaeftigtAgent = !!updates.data?.anforderung || updates.data?.lauf?.status === 'laeuft';
  const stack = useQuery({
    queryKey: ['updates-stack'],
    queryFn: () => api.updates.stack(),
    retry: false,
    refetchInterval: beschaeftigtAgent ? 3000 : 30000,
  });

  const schalten = useMutation({
    mutationFn: ({ dienst, aktion, bestaetigt }) =>
      api.updates.hostconfig('module', `${dienst.id}:${aktion}`, undefined, { bestaetigt }),
    onSuccess: (res, { dienst, aktion }) => {
      setAuftrag({ nonce: res.nonce, id: dienst.id, aktion });
      qc.invalidateQueries({ queryKey: ['updates'] });
    },
    onError: (err, vars) => {
      if (err.status === 409 && err.payload?.bestaetigungNoetig) {
        setFrage({ ...vars, klassen: err.payload.klassen || [] });
      }
    },
  });

  // Nach Ende eines Laufs den Stack sofort neu lesen, nicht erst beim nächsten Intervall.
  const laufStatus = updates.data?.lauf?.status;
  useEffect(() => {
    if (laufStatus && laufStatus !== 'laeuft') qc.invalidateQueries({ queryKey: ['updates-stack'] });
  }, [laufStatus, qc]);

  const daten = stack.data;
  const agent = daten?.agent;
  const steuerbar = !!agent?.stackFaehig;
  const gesperrt = schalten.isPending || beschaeftigtAgent;
  const lauf = auftrag && updates.data?.lauf?.nonce === auftrag.nonce ? updates.data.lauf : null;
  const dienst = (id) => daten?.dienste.find((d) => d.id === id) ?? null;

  let meldung = null;
  if (schalten.error && !(schalten.error.status === 409 && schalten.error.payload?.bestaetigungNoetig)) {
    meldung = <Testergebnis status="fehler">{schalten.error.message}</Testergebnis>;
  } else if (gesperrt) {
    // Aus dem Agentenstatus, nicht aus dem lokalen Auftrag: Auch nach einem
    // Neuladen mitten im Modell-Download bleibt der Fortschritt sichtbar.
    const laufend = updates.data?.lauf?.status === 'laeuft' ? updates.data.lauf : null;
    meldung = <AuftragsFortschritt lauf={laufend} />;
  } else if (lauf && lauf.status !== 'erfolgreich') {
    meldung = <Testergebnis status="fehler">{lauf.meldung || 'Der Host-Agent konnte den Auftrag nicht ausführen.'}</Testergebnis>;
  } else if (lauf?.status === 'erfolgreich') {
    meldung = <Testergebnis status="erfolg">Erledigt.</Testergebnis>;
  }

  const dialoge = (
    <>
      <AktionsDialog
        key={frage ? `${frage.dienst.id}:${frage.aktion}` : 'zu'}
        frage={frage}
        modelle={daten?.lokalkiModelle || []}
        eignung={daten?.lokalkiEignung}
        platteFreiBytes={daten?.platteFreiBytes}
        klassenAufLokalerKi={daten?.klassenAufLokalerKi}
        onAbbrechen={() => setFrage(null)}
        onBestaetigen={(bestaetigt, wahl) => {
          const f = frage;
          setFrage(null);
          schalten.reset();
          schalten.mutate({ dienst: f.dienst, aktion: wahl || f.aktion, bestaetigt });
        }}
      />
      <ModellWechselDialog
        neu={wechsel}
        jetzt={daten?.lokalkiModelle?.find((m) => m.aktiv)}
        laeuft={schalten.isPending}
        onAbbrechen={() => setWechsel(null)}
        onBestaetigen={() => {
          const m = wechsel;
          setWechsel(null);
          schalten.reset();
          schalten.mutate({ dienst: dienst('lokalki'), aktion: m.wahl });
        }}
      />
    </>
  );

  return {
    laedt: stack.isLoading,
    fehler: stack.error,
    daten,
    agent,
    steuerbar,
    gesperrt,
    meldung,
    dienst,
    dialoge,
    fragen: (d, aktion) => setFrage({ dienst: d, aktion }),
    modellWechseln: setWechsel,
  };
}

function AuftragsFortschritt({ lauf }) {
  const gesamt = lauf?.gesamtBytes;
  const bytes = lauf?.fortschrittBytes;
  const mitWert = Number.isFinite(gesamt) && gesamt > 0 && Number.isFinite(bytes);
  return (
    <div className="space-y-2 rounded-lg border border-border/60 bg-muted/30 p-3">
      <p className="text-sm">{lauf?.meldung || 'Der Auftrag liegt beim Host-Agenten. Er holt ihn innerhalb einer Minute ab.'}</p>
      <Progress value={mitWert ? (bytes / gesamt) * 100 : 0} indeterminate={!mitWert} />
      {mitWert && <p className="text-xs text-muted-foreground">{gb(bytes) || '0 GB'} von {gb(gesamt)}</p>}
      <p className="text-xs text-muted-foreground">
        Diese Seite darf geschlossen werden; der Host-Agent arbeitet weiter. Bis der Auftrag fertig ist,
        sind die Schalter gesperrt.
      </p>
    </div>
  );
}

/** Unter 8 GB nutzbarem Grafikspeicher. */
export function LangsamWarnung({ className = '' }) {
  return (
    <p role="alert" className={`rounded-lg border border-red-300 bg-red-50 p-2.5 text-xs font-medium text-red-700 dark:border-red-800 dark:bg-red-950/30 dark:text-red-300 ${className}`}>
      Ohne mindestens 8 GB nutzbaren Grafikspeicher läuft die lokale KI extrem langsam: Ein Dokument kann
      viele Minuten dauern. Schneller und meist günstiger ist eine Cloud-KI per API-Schlüssel unter „KI-Provider“.
    </p>
  );
}

function AktionsDialog({ frage, modelle, eignung, platteFreiBytes, klassenAufLokalerKi, onAbbrechen, onBestaetigen }) {
  // Vorauswahl: das zuletzt genutzte Modell, sonst das empfohlene, das hier möglich ist.
  const [wahl, setWahl] = useState(() => (
    modelle.find((m) => m.aktiv && !m.sperrgrund) || modelle.find((m) => !m.sperrgrund))?.wahl ?? null);
  if (!frage) return <Dialog open={false} />;
  const { dienst: d, aktion, klassen } = frage;
  const istLk = d.id === 'lokalki';
  const lk = d.lokalki;
  const mitWahl = istLk && aktion === 'an' && !klassen && modelle.length > 1;
  const modell = mitWahl ? modelle.find((m) => m.wahl === wahl) : null;

  let titel;
  let text;
  let knopf;
  let gefaehrlich = false;
  if (klassen) {
    titel = 'Lokale KI ist noch gewählt';
    text = `Diese Aufgaben nutzen noch die lokale KI: ${klassen.join(', ')}. Danach schlagen sie fehl, bis unter „KI“ ein anderer Anbieter gewählt ist.`;
    knopf = aktion === 'entfernen' ? 'Trotzdem entfernen' : 'Trotzdem ausschalten';
    gefaehrlich = true;
  } else if (aktion === 'an') {
    titel = d.installiert ? `${d.label} einschalten?` : `${d.label} einrichten und einschalten?`;
    if (istLk) {
      const fehlt = modell ? modell.fehltBytes : lk?.vollstaendig ? 0 : Math.max(0, (lk?.bedarf?.bytes || 0) - (lk?.vorhandenBytes || 0));
      const knapp = fehlt > 0 && Number.isFinite(platteFreiBytes) && platteFreiBytes < fehlt + 5 * 1024 ** 3;
      text = (fehlt > 0
        ? `Der Host-Agent lädt das Modell (${gb(fehlt) || 'mehrere GB'}) und startet den Dienst. Je nach Leitung kann das über eine Stunde dauern; ein abgebrochener Download wird beim nächsten Einschalten fortgesetzt.`
        : 'Der Host-Agent startet den Dienst; das Modell ist bereits vorhanden.')
        + (!modell && gb(d.ramMiB * 1024 ** 2) ? ` Der Rechner braucht dafür mindestens ${gb(d.ramMiB * 1024 ** 2)} Arbeitsspeicher.` : '')
        + (knapp ? ` Achtung: Frei sind nur ${gb(platteFreiBytes)}.` : '')
        + (klassenAufLokalerKi?.length ? '' : ' Danach ordnest du sie unter KI → Modell-Konfiguration den Aufgaben zu.');
    } else {
      text = `Der Host-Agent ${d.installiert ? 'startet' : 'richtet'} den Dienst ${d.installiert ? '' : 'ein und startet ihn'}`.trim()
        + '.' + (ramText(d.ramMiB) ? ` Im Betrieb braucht er bis zu ${ramText(d.ramMiB)} Arbeitsspeicher.` : '');
    }
    knopf = d.installiert ? 'Einschalten' : 'Einrichten';
  } else if (aktion === 'aus') {
    titel = `${d.label} ausschalten?`;
    text = 'Der Dienst wird angehalten und gibt seinen Arbeitsspeicher frei. Image'
      + (istLk ? ' und Modell bleiben' : ' bleibt')
      + ' erhalten; eingeschaltet ist er jederzeit wieder, ohne erneuten Download.';
    if (istLk && klassenAufLokalerKi?.length) text += ` Noch gewählt für: ${klassenAufLokalerKi.join(', ')}.`;
    knopf = 'Ausschalten';
  } else {
    titel = `${d.label} entfernen?`;
    text = 'Der Dienst wird angehalten und sein Image gelöscht'
      + (istLk ? `; die Modelldateien${gb(lk?.vorhandenBytes) ? ` (${gb(lk.vorhandenBytes)})` : ''} ebenso` : '')
      + '. Erneutes Einschalten lädt alles neu herunter.';
    if (istLk && klassenAufLokalerKi?.length) text += ` Noch gewählt für: ${klassenAufLokalerKi.join(', ')}.`;
    knopf = 'Entfernen';
    gefaehrlich = true;
  }

  return (
    <Dialog open onOpenChange={(o) => { if (!o) onAbbrechen(); }}>
      <DialogTitle>{titel}</DialogTitle>
      {mitWahl && <div className="mt-3"><ModellAuswahl modelle={modelle} wert={wahl} onChange={setWahl} /></div>}
      <DialogDescription className="mt-3">{text}</DialogDescription>
      {istLk && aktion === 'an' && eignung?.langsam && <LangsamWarnung className="mt-3" />}
      <DialogFooter>
        <Button variant="outline" onClick={onAbbrechen}>Abbrechen</Button>
        <Button variant={gefaehrlich ? 'destructive' : 'default'} onClick={() => onBestaetigen(!!klassen || (istLk && aktion !== 'an' && klassenAufLokalerKi?.length > 0), modell?.wahl)}>{knopf}</Button>
      </DialogFooter>
    </Dialog>
  );
}
