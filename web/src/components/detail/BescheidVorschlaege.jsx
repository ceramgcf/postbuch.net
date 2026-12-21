import { useState } from 'react';
import { Link, useLocation } from 'react-router';
import { Lightbulb, Clock, X, Check, RotateCcw } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Dialog, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { formatCurrency, formatDate } from '@/lib/utils';
import {
  useUebernehmeVorschlaege, useNimmUebernahmeZurueck, useLehneVorschlaegeAb, useNimmAblehnungZurueck,
} from '@/hooks/usePostbuch';
import { useUndoHistory } from '@/hooks/useUndoHistory';

// Treffervorschläge für offene Bescheidpositionen (Server: service/bescheid-vorschlaege.js).
// Eine Rechnung aus einer Sammelperiode gilt nach der Übernahme als außerhalb
// eingereicht: Sie wandert in eine neue eingereichte Periode, die der Bescheid
// abschließt, und geht nicht mit der nächsten Abrechnung erneut hinaus.

const SESSION_HINWEIS = 'Abrechnung noch nicht bestätigt';

/** Übernahme mit Rückgängig/Wiederholen in der Verlaufsleiste. */
function useVorschlagUebernahme(ebPostid) {
  const uebernehmen = useUebernehmeVorschlaege();
  const zuruecknehmen = useNimmUebernahmeZurueck();
  const { pushAction } = useUndoHistory();

  function ausfuehren(zuordnungen, { onSuccess } = {}) {
    uebernehmen.mutate({ postid: ebPostid, zuordnungen }, {
      onSuccess: (ergebnis) => {
        let letzte = ergebnis;
        pushAction(
          zuordnungen.length === 1 ? 'Vorschlag übernommen' : `${zuordnungen.length} Vorschläge übernommen`,
          () => zuruecknehmen.mutateAsync({ postid: ebPostid, uebernahme: letzte }),
          async () => { letzte = await uebernehmen.mutateAsync({ postid: ebPostid, zuordnungen }); },
        );
        onSuccess?.(ergebnis);
      },
    });
  }
  return { ausfuehren, isPending: uebernehmen.isPending, error: uebernehmen.error, reset: uebernehmen.reset };
}

/** Ablehnen mit Rückgängig/Wiederholen; abgelehnte Paare schlägt der Server nicht mehr vor. */
function useVorschlagAblehnung(ebPostid) {
  const ablehnen = useLehneVorschlaegeAb();
  const zuruecknehmen = useNimmAblehnungZurueck();
  const { pushAction } = useUndoHistory();

  function ausfuehren(zuordnungen) {
    ablehnen.mutate({ postid: ebPostid, zuordnungen }, {
      onSuccess: () => pushAction(
        zuordnungen.length === 1 ? 'Vorschlag abgelehnt' : `${zuordnungen.length} Vorschläge abgelehnt`,
        () => zuruecknehmen.mutateAsync({ postid: ebPostid, zuordnungen }),
        () => ablehnen.mutateAsync({ postid: ebPostid, zuordnungen }),
      ),
    });
  }
  return { ausfuehren, isPending: ablehnen.isPending, error: ablehnen.error, zuruecknehmen };
}

function ortText(v) {
  return v.status === 'COLLECTING'
    ? `liegt in Sammelperiode ${v.periode}`
    : `eingereicht mit Periode ${v.periode}`;
}

/** Vorschlagszeile unter einer offenen Position: einzeln wirkt sofort, mit Rückgängig. */
export function VorschlagZeile({ ebPostid, subid, vorschlag, gesperrt }) {
  const location = useLocation();
  const uebernahme = useVorschlagUebernahme(ebPostid);
  const ablehnung = useVorschlagAblehnung(ebPostid);
  if (!vorschlag) return null;
  const paar = [{ subid, arz_postid: vorschlag.arz_postid }];
  const beschaeftigt = uebernahme.isPending || ablehnung.isPending;
  const fehler = uebernahme.error || ablehnung.error;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-amber-200 bg-amber-50 px-2 py-1 text-xs text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
      <Lightbulb className="h-3.5 w-3.5 shrink-0" />
      <span>Vorschlag:</span>
      <Link to={`/postbuch/${vorschlag.arz_postid}`} state={{ from: location.state?.from }} className="font-mono hover:underline">
        {vorschlag.arz_postid}
      </Link>
      <span>
        {[vorschlag.name_arzt, vorschlag.rechnungsdatum && formatDate(vorschlag.rechnungsdatum), formatCurrency(vorschlag.gesamtbetrag)]
          .filter(Boolean).join(' · ')}
      </span>
      <span className="text-amber-800/80 dark:text-amber-200/80">({ortText(vorschlag)})</span>
      {vorschlag.session_offen && (
        <Badge variant="outline" className="gap-1 border-amber-300 text-amber-900 dark:text-amber-200">
          <Clock className="h-3 w-3" />{SESSION_HINWEIS}
        </Badge>
      )}
      {!gesperrt && (
        <span className="ml-auto flex gap-1">
          <Button size="sm" variant="ghost" className="h-6 px-2 text-xs text-amber-900 hover:bg-amber-100 dark:text-amber-200"
            disabled={beschaeftigt}
            title="Diese Rechnung passt nicht zur Position und wird ihr nicht mehr vorgeschlagen."
            onClick={() => ablehnung.ausfuehren(paar)}>
            <X className="mr-1 h-3 w-3" />Ablehnen
          </Button>
          <Button size="sm" className="h-6 px-2 text-xs"
            disabled={beschaeftigt || vorschlag.session_offen}
            title={vorschlag.session_offen ? SESSION_HINWEIS : 'Die Rechnung wird dieser Position zugeordnet.'}
            onClick={() => uebernahme.ausfuehren(paar)}>
            <Check className="mr-1 h-3 w-3" />{uebernahme.isPending ? 'Wird übernommen…' : 'Übernehmen'}
          </Button>
        </span>
      )}
      {fehler && <span role="alert" className="w-full text-destructive">{fehler.message}</span>}
    </div>
  );
}

/** Abgelehnte Vorschläge einer offenen Position, mit „Wieder vorschlagen“. */
export function AbgelehntZeile({ ebPostid, subid, abgelehnt, gesperrt }) {
  const { zuruecknehmen } = useVorschlagAblehnung(ebPostid);
  if (!abgelehnt?.length) return null;
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
      <span>{abgelehnt.length === 1 ? 'Abgelehnter Vorschlag' : 'Abgelehnte Vorschläge'}: {abgelehnt.map((p) => <span key={p} className="font-mono">{p} </span>)}</span>
      {!gesperrt && (
        <Button size="sm" variant="ghost" className="h-6 px-2 text-xs" disabled={zuruecknehmen.isPending}
          onClick={() => zuruecknehmen.mutate({ postid: ebPostid, zuordnungen: abgelehnt.map((p) => ({ subid, arz_postid: p })) })}>
          <RotateCcw className="mr-1 h-3 w-3" />Wieder vorschlagen
        </Button>
      )}
    </div>
  );
}

const WAHL = [
  { id: 'uebernehmen', text: 'Übernehmen' },
  { id: 'ablehnen', text: 'Ablehnen' },
  { id: 'offen', text: 'Offen lassen' },
];

/** Dreifachwahl je Vorschlag im Prüfdialog (native Auswahlknöpfe: Pfeiltasten wechseln). */
function WahlSegment({ name, wert, onWahl, uebernehmenGesperrt, disabled, label }) {
  return (
    <div role="radiogroup" aria-label={label} className="inline-flex shrink-0 rounded-md border bg-background p-0.5 text-xs">
      {WAHL.map(({ id, text }) => {
        const aus = disabled || (id === 'uebernehmen' && uebernehmenGesperrt);
        return (
          <label key={id} title={id === 'uebernehmen' && uebernehmenGesperrt ? SESSION_HINWEIS : undefined}
            className={aus ? 'cursor-not-allowed' : 'cursor-pointer'}>
            <input type="radio" className="peer sr-only" name={name} value={id} checked={wert === id} disabled={aus}
              onChange={() => onWahl(id)} />
            <span className="block rounded px-2.5 py-1.5 transition-colors hover:bg-muted peer-checked:bg-primary peer-checked:text-primary-foreground peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-disabled:opacity-40 peer-disabled:hover:bg-transparent">
              {text}
            </span>
          </label>
        );
      })}
    </div>
  );
}

/**
 * Hinweis über den Positionen. Gesammelt wird immer über den Prüfdialog
 * entschieden; einzeln wirkt in der Positionszeile.
 */
export function VorschlaegeBanner({ ebPostid, einzelpositionen, vorschlaege, gesperrt }) {
  const offen = (einzelpositionen || [])
    .filter((ep) => !ep.arz_postid && !ep.ohne_rechnungsbezug_bestaetigt_am && vorschlaege?.[ep.subid])
    .map((ep) => ({ ep, v: vorschlaege[ep.subid] }));
  const [dialog, setDialog] = useState(false);
  const [wahl, setWahl] = useState({});
  const [fehler, setFehler] = useState(null);
  const [laeuft, setLaeuft] = useState(false);
  const uebernehmen = useUebernehmeVorschlaege();
  const uebernahmeZurueck = useNimmUebernahmeZurueck();
  const ablehnen = useLehneVorschlaegeAb();
  const ablehnungZurueck = useNimmAblehnungZurueck();
  const { pushAction } = useUndoHistory();

  if (offen.length === 0) return null;

  function oeffnen() {
    setFehler(null);
    setWahl(Object.fromEntries(offen.map(({ ep, v }) => [ep.subid, v.session_offen ? 'offen' : 'uebernehmen'])));
    setDialog(true);
  }
  const paare = (art) => offen
    .filter(({ ep }) => wahl[ep.subid] === art)
    .map(({ ep, v }) => ({ subid: ep.subid, arz_postid: v.arz_postid }));
  const zuUebernehmen = paare('uebernehmen');
  const zuAblehnen = paare('ablehnen');
  const ausSammel = offen.filter(({ ep, v }) => wahl[ep.subid] === 'uebernehmen' && v.status === 'COLLECTING').length;

  // Erst ablehnen, dann übernehmen: Das Ablehnen prüft, ob der Vorschlag noch
  // aktuell ist, und eine Übernahme verändert die Vorschläge der übrigen Positionen.
  const abgelehntText = (n) => (n === 1 ? '1 Vorschlag abgelehnt' : `${n} Vorschläge abgelehnt`);
  async function bestaetigen() {
    const abl = zuAblehnen;
    const ueb = zuUebernehmen;
    setLaeuft(true);
    setFehler(null);
    let abgelehnt = false;
    try {
      if (abl.length) {
        await ablehnen.mutateAsync({ postid: ebPostid, zuordnungen: abl });
        abgelehnt = true;
      }
      let letzte = ueb.length ? await uebernehmen.mutateAsync({ postid: ebPostid, zuordnungen: ueb }) : null;
      const teile = [
        ueb.length && (ueb.length === 1 ? '1 Vorschlag übernommen' : `${ueb.length} Vorschläge übernommen`),
        abl.length && (abl.length === 1 ? '1 abgelehnt' : `${abl.length} abgelehnt`),
      ].filter(Boolean);
      pushAction(
        teile.join(', '),
        async () => {
          if (letzte) await uebernahmeZurueck.mutateAsync({ postid: ebPostid, uebernahme: letzte });
          if (abl.length) await ablehnungZurueck.mutateAsync({ postid: ebPostid, zuordnungen: abl });
        },
        async () => {
          if (abl.length) await ablehnen.mutateAsync({ postid: ebPostid, zuordnungen: abl });
          if (ueb.length) letzte = await uebernehmen.mutateAsync({ postid: ebPostid, zuordnungen: ueb });
        },
      );
      setDialog(false);
    } catch (e) {
      if (abgelehnt) {
        // Teilerfolg: Die Ablehnung gilt und bleibt rückgängig machbar.
        pushAction(
          abgelehntText(abl.length),
          () => ablehnungZurueck.mutateAsync({ postid: ebPostid, zuordnungen: abl }),
          () => ablehnen.mutateAsync({ postid: ebPostid, zuordnungen: abl }),
        );
        setFehler(new Error(`${abgelehntText(abl.length)} (rückgängig über den Verlauf). Übernehmen ging nicht: ${e.message}`));
      } else {
        setFehler(e);
      }
    } finally {
      setLaeuft(false);
    }
  }

  const anzahl = zuUebernehmen.length + zuAblehnen.length;
  const knopfText = [
    zuUebernehmen.length && `${zuUebernehmen.length} übernehmen`,
    zuAblehnen.length && `${zuAblehnen.length} ablehnen`,
  ].filter(Boolean).join(', ');

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/40 dark:text-amber-200">
      <span className="flex items-center gap-2">
        <Lightbulb className="h-4 w-4 shrink-0" />
        {offen.length === 1 ? 'Für eine offene Position gibt es einen Rechnungsvorschlag.' : `Für ${offen.length} offene Positionen gibt es Rechnungsvorschläge.`}
      </span>
      {!gesperrt && (
        <Button size="sm" variant="outline" onClick={oeffnen}>
          Vorschläge prüfen ({offen.length})
        </Button>
      )}

      <Dialog open={dialog} onOpenChange={(o) => { if (!laeuft) setDialog(o); }}>
        <DialogTitle>Rechnungsvorschläge prüfen</DialogTitle>
        <DialogDescription>
          Je Vorschlag wählen: übernehmen ordnet die Rechnung der Position zu, ablehnen schlägt sie dieser Position
          nicht mehr vor, offen lassen ändert nichts. Rechnungen aus einer Sammelperiode gelten beim Übernehmen als
          außerhalb eingereicht und gehen nicht mit der nächsten Abrechnung erneut hinaus.
        </DialogDescription>
        <ul className="mt-3 divide-y text-sm">
          {offen.map(({ ep, v }) => (
            <li key={ep.subid} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <span className="min-w-0">
                Position {ep.subid} → <span className="font-mono">{v.arz_postid}</span>
                {' '}{[v.name_arzt, formatCurrency(v.gesamtbetrag)].filter(Boolean).join(' · ')}
                <span className="block text-xs text-muted-foreground">
                  {v.session_offen ? `${ortText(v)} – ${SESSION_HINWEIS}` : ortText(v)}
                </span>
              </span>
              <WahlSegment
                name={`vorschlag-${ebPostid}-${ep.subid}`}
                label={`Vorschlag für Position ${ep.subid}`}
                wert={wahl[ep.subid]}
                uebernehmenGesperrt={v.session_offen}
                disabled={laeuft}
                onWahl={(w) => setWahl((a) => ({ ...a, [ep.subid]: w }))}
              />
            </li>
          ))}
        </ul>
        {ausSammel > 0 && (
          <p className="mt-3 text-xs text-muted-foreground">
            {ausSammel === 1 ? 'Eine Rechnung kommt' : `${ausSammel} Rechnungen kommen`} aus einer Sammelperiode.
          </p>
        )}
        {fehler && <p role="alert" className="mt-3 text-sm text-destructive">{fehler.message}</p>}
        <DialogFooter>
          <Button variant="ghost" size="sm" onClick={() => setDialog(false)} disabled={laeuft}>Abbrechen</Button>
          <Button size="sm" disabled={laeuft || anzahl === 0} onClick={bestaetigen}>
            {laeuft ? 'Wird angewendet…' : anzahl === 0 ? 'Nichts gewählt' : `Anwenden (${knopfText})`}
          </Button>
        </DialogFooter>
      </Dialog>
    </div>
  );
}

/**
 * Hinweis an einer zugeordneten Position, deren Rechnung noch in einer
 * Sammelperiode liegt: Sie ginge sonst mit der nächsten Abrechnung erneut hinaus.
 */
export function SammelperiodeHinweis({ ebPostid, ep, gesperrt }) {
  const { ausfuehren, isPending, error } = useVorschlagUebernahme(ebPostid);
  if (!ep.arz_postid || ep.arz_periode_status !== 'COLLECTING') return null;
  return (
    <div className="flex w-full flex-wrap items-center gap-x-2 gap-y-1 rounded-md border border-sky-200 bg-sky-50 px-2 py-1 text-xs text-sky-900 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
      <span>
        Die Rechnung liegt noch in Sammelperiode {ep.arz_periode} und ginge mit der nächsten Abrechnung erneut hinaus.
      </span>
      {ep.arz_periode_session_offen ? (
        <Badge variant="outline" className="gap-1"><Clock className="h-3 w-3" />{SESSION_HINWEIS}</Badge>
      ) : !gesperrt && (
        <Button size="sm" variant="outline" className="h-6 px-2 text-xs" disabled={isPending}
          onClick={() => ausfuehren([{ subid: ep.subid, arz_postid: ep.arz_postid }])}>
          {isPending ? 'Wird übernommen…' : 'Als außerhalb eingereicht übernehmen'}
        </Button>
      )}
      {error && <span role="alert" className="text-destructive">{error.message}</span>}
    </div>
  );
}
