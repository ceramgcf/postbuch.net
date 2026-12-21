import { useState, useCallback, useMemo, useEffect, useId } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { usePerioden, usePeriodenRechnungen, usePeriodenPins, useKuerzungen, useEntfernePkvPruefung, useUnpinDokument } from '@/hooks/usePostbuch';
import { useUndoHistory } from '@/hooks/useUndoHistory';
import { useAbrechnungLauncher } from '@/hooks/useAbrechnungLauncher';
import { useAuth } from '@/hooks/useAuth';
import { useDarstellung } from '@/hooks/useDarstellung';
import { ListenZeile, ListenGruppe, punkt } from '@/components/listen/ListenZeile';
import { api } from '@/api/client';
import { GlowHeading } from '@/components/ui/GlowHeading';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import {
  Dialog, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { PageLoader, EmptyState } from '@/components/ui/spinner';
import { formatCurrency, formatDate } from '@/lib/utils';
import {
  CalendarRange, ChevronDown, ChevronRight, Loader2,
  RotateCcw, Trash2, SkipForward, AlertTriangle, Combine, FileText,
  Users, PawPrint, Archive, ClipboardCheck, BookmarkX, Split, Pin, PinOff, Pencil, Send, CheckCheck,
} from 'lucide-react';
import { Link, useNavigate } from 'react-router';
import AbrechnungWizardCard from '@/components/AbrechnungWizardCard';
import { PERIODEN_STATUS_STYLE, periodenStatusLabel } from '@/lib/periodenStatus';

const STATUS_STYLES = PERIODEN_STATUS_STYLE;

/**
 * Baut je Periode die vollständige Ableitungskette auf, in der sie steht.
 *
 * Eine Restperiode kennt über `ursprungsperiode` nur ihre direkte Elternperiode.
 * Für die Anzeige interessiert aber der ganze zusammenhängende Ast — deshalb
 * wird von jeder Periode aus nach oben UND nach unten traversiert. Kind- und
 * Elternperiode zeigen dadurch dieselbe Kette („Periode 8 aus 5", „Periode 5
 * aus 2"), nur die eigene Zeile ist jeweils hervorgehoben.
 *
 * @returns {Map<number, Array<{periode: number, ursprungsperiode: number}>>}
 */
function buildAbleitungen(perioden) {
  const nachNummer = new Map(perioden.map((p) => [p.periode, p]));
  const kinder = new Map();
  for (const p of perioden) {
    if (!Number.isInteger(p.ursprungsperiode)) continue;
    if (!kinder.has(p.ursprungsperiode)) kinder.set(p.ursprungsperiode, []);
    kinder.get(p.ursprungsperiode).push(p.periode);
  }

  const ketten = new Map();
  for (const start of perioden) {
    const gesehen = new Set([start.periode]);
    const stapel = [start.periode];
    while (stapel.length > 0) {
      const aktuell = stapel.pop();
      const eltern = nachNummer.get(aktuell)?.ursprungsperiode;
      if (Number.isInteger(eltern) && !gesehen.has(eltern)) {
        gesehen.add(eltern);
        stapel.push(eltern);
      }
      for (const kind of kinder.get(aktuell) || []) {
        if (!gesehen.has(kind)) {
          gesehen.add(kind);
          stapel.push(kind);
        }
      }
    }
    ketten.set(start.periode, [...gesehen]
      .map((nr) => nachNummer.get(nr))
      .filter((x) => x && Number.isInteger(x.ursprungsperiode))
      .map((x) => ({ periode: x.periode, ursprungsperiode: x.ursprungsperiode }))
      .sort((a, b) => b.periode - a.periode));
  }
  return ketten;
}

// ─── Ableitungshinweis ────────────────────────────────────────────────────────
function AbleitungsHinweis({ periode, kette }) {
  if (!kette || kette.length === 0) return null;
  return (
    <div className="mt-2 flex w-fit items-start gap-1.5 rounded-md border border-violet-200 bg-violet-50 px-2.5 py-1.5 text-xs text-violet-900">
      <Split className="mt-0.5 h-3.5 w-3.5 flex-shrink-0" />
      <div className="leading-relaxed">
        <p className="font-medium">Teilabrechnung</p>
        {kette.map((k) => (
          <p
            key={k.periode}
            className={k.periode === periode || k.ursprungsperiode === periode ? 'font-medium' : 'text-violet-900/70'}
          >
            Periode {k.periode} aus {k.ursprungsperiode}
          </p>
        ))}
      </div>
    </div>
  );
}

// ─── RechnungenList ───────────────────────────────────────────────────────────
// Mobil: je Rechnung eine ListenZeile – Arzt und Betrag,
// darunter Datum, Re-Nr. und Erstattungsstand.
function RechnungZeile({ r, onClick }) {
  const gesamt = parseFloat(r.gesamtbetrag) || 0;
  const pct = gesamt > 0 ? Math.round((parseFloat(r.erstattungsbetrag_gesamt) || 0) / gesamt * 100) : null;
  return (
    <ListenZeile
      onClick={onClick}
      oben={r.name_arzt ?? '–'}
      obenRechts={<span className="text-sm font-mono">{formatCurrency(r.gesamtbetrag)}</span>}
      unten={<>
        <span className="shrink-0">{formatDate(r.briefdatum ?? r.rechnungsdatum)}</span>
        {r.re_nr && <>{punkt}<span className="truncate">Re-Nr. {r.re_nr}</span></>}
        {r.historisch && (
          <span className="inline-flex shrink-0 items-center gap-1 rounded border border-slate-300 bg-slate-100 px-1 text-[10px] font-medium text-slate-600">
            <Archive className="h-2.5 w-2.5" />Archiviert
          </span>
        )}
      </>}
      untenRechts={<>
        {pct !== null && pct > 0
          ? <span className={pct >= 100 ? 'text-green-700 font-medium' : 'text-green-600'}>{pct} %</span>
          : r.erwartete_erstattung != null && <span className="text-blue-700">erw. <span className="font-mono">{formatCurrency(r.erwartete_erstattung)}</span></span>}
        {r.bezahlt_am
          ? <span className="text-green-700">bez. {formatDate(r.bezahlt_am)}</span>
          : <span>unbezahlt</span>}
      </>}
    />
  );
}

function RechnungenList({ person, kostentraeger, periode, backPath }) {
  const { data, isLoading, error } = usePeriodenRechnungen(person, kostentraeger, periode);
  const navigate = useNavigate();
  const { istMobil } = useDarstellung();

  if (isLoading) return (
    <div className="flex items-center gap-2 py-3 text-sm text-muted-foreground">
      <Loader2 className="h-4 w-4 animate-spin" /> Lade Rechnungen…
    </div>
  );
  if (error) return <p className="py-2 text-sm text-destructive">Fehler: {error.message}</p>;

  const rows = data?.data ?? [];
  if (rows.length === 0) return (
    <p className="py-2 text-sm text-muted-foreground italic">Keine Rechnungen in dieser Periode.</p>
  );

  const navList = rows.map((r) => ({
    postid: r.postid,
    betreff: r.re_nr ?? r.name_arzt ?? '',
    art: r.art,
  }));

  const anyErwartet = rows.some((r) => r.erwartete_erstattung != null);
  const oeffne = (r) => navigate(`/postbuch/${r.postid}`, {
    state: { from: backPath, navList, navIndex: rows.findIndex((x) => x.postid === r.postid) },
  });

  if (istMobil) {
    return (
      <ListenGruppe className="mt-1">
        {rows.map((r) => <RechnungZeile key={r.postid} r={r} onClick={() => oeffne(r)} />)}
      </ListenGruppe>
    );
  }

  return (
    <div className="mt-2 rounded-md border overflow-hidden">
      <table className="w-full text-xs">
        <thead className="bg-muted/40">
          <tr>
            <th className="text-left px-2 py-1.5 font-medium text-muted-foreground">Datum</th>
            <th className="text-left px-2 py-1.5 font-medium text-muted-foreground">Arzt</th>
            <th className="text-left px-2 py-1.5 font-medium text-muted-foreground">Re-Nr.</th>
            <th className="text-right px-2 py-1.5 font-medium text-muted-foreground">Betrag</th>
            {anyErwartet && <th className="text-right px-2 py-1.5 font-medium text-muted-foreground">Erwartet</th>}
            <th className="text-right px-2 py-1.5 font-medium text-muted-foreground">Erstattet</th>
            <th className="text-left px-2 py-1.5 font-medium text-muted-foreground">Bezahlt</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, idx) => {
            const gesamt = parseFloat(r.gesamtbetrag) || 0;
            const erstattet = parseFloat(r.erstattungsbetrag_gesamt) || 0;
            const pct = gesamt > 0 ? Math.round(erstattet / gesamt * 100) : null;
            const erwartet = r.erwartete_erstattung != null ? parseFloat(r.erwartete_erstattung) : null;
            const satzLabel = r.satz_override != null
              ? `${parseFloat(r.satz_override)} % (rechnungsspez.)`
              : r.personen_satz != null
                ? `${parseFloat(r.personen_satz)} % (Standard)`
                : null;
            return (
              <tr
                key={r.postid}
                className="border-t hover:bg-muted/30 cursor-pointer transition-colors"
                onClick={() =>
                  navigate(`/postbuch/${r.postid}`, {
                    state: { from: backPath, navList, navIndex: idx },
                  })
                }
              >
                <td className="px-2 py-1.5 whitespace-nowrap">
                  <span className="flex items-center gap-1.5">
                    {formatDate(r.briefdatum ?? r.rechnungsdatum)}
                    {r.historisch && (
                      <span
                        className="inline-flex items-center gap-1 rounded border border-slate-300 bg-slate-100 px-1 py-0.5 text-[10px] font-medium text-slate-600"
                        title="Archiviert – bleibt bis zur Abrechnung in dieser Periode"
                      >
                        <Archive className="h-2.5 w-2.5" />
                        Archiviert
                      </span>
                    )}
                  </span>
                </td>
                <td className="px-2 py-1.5 truncate max-w-[140px]">{r.name_arzt ?? '–'}</td>
                <td className="px-2 py-1.5 text-muted-foreground truncate max-w-[80px]">{r.re_nr ?? '–'}</td>
                <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap">{formatCurrency(r.gesamtbetrag)}</td>
                {anyErwartet && (
                  <td className="px-2 py-1.5 text-right font-mono whitespace-nowrap" title={satzLabel ?? undefined}>
                    {erwartet != null
                      ? <span className="text-blue-700">{formatCurrency(erwartet)}</span>
                      : <span className="text-muted-foreground/40">–</span>}
                  </td>
                )}
                <td className="px-2 py-1.5 text-right whitespace-nowrap">
                  {pct !== null
                    ? <span className={pct >= 100 ? 'text-green-700 font-medium' : pct > 0 ? 'text-green-600' : 'text-muted-foreground/50'}>{pct} %</span>
                    : <span className="text-muted-foreground/50">–</span>}
                </td>
                <td className="px-2 py-1.5 whitespace-nowrap">
                  {r.bezahlt_am
                    ? <span className="text-green-700">{formatDate(r.bezahlt_am)}</span>
                    : <span className="text-muted-foreground/50">–</span>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

// Periodenaktion: eingeklappt nur das Symbol (Bedeutung im Tooltip),
// aufgeklappt mit sichtbarer Beschriftung – die Zeile hat dann ohnehin Platz.
function PeriodeAktion({ icon: Icon, label, title, onClick, expanded, iconClassName = '' }) {
  return (
    <button
      className={`inline-flex items-center justify-center gap-1 h-7 rounded hover:bg-muted transition-colors text-muted-foreground hover:text-foreground ${expanded ? 'px-2 text-xs' : 'w-7'}`}
      onClick={onClick}
      title={title}
      aria-label={label}
    >
      <Icon className={`h-3.5 w-3.5 ${iconClassName}`} />
      {expanded && label}
    </button>
  );
}

// ─── PeriodeActions ───────────────────────────────────────────────────────────
// Inline-Buttons in der Perioden-Überschrift, je nach Status.
function PeriodeActions({ p, expanded, person, kostentraeger, collectingCount, highestCollectingPeriode, onRequestRemove, onConfirmOmit, onConfirmMergeOmitted, onEdit }) {
  const qc = useQueryClient();
  const { pushAction } = useUndoHistory();
  const { launchWithSelection } = useAbrechnungLauncher();
  const { canWrite } = useAuth();
  // Solange eine Abrechnung offen ist, kein neues Einreichen anbieten – sie wird
  // über den Assistenten oben fortgesetzt (gleicher Query-Key, kein Extra-Request).
  const { data: sessionsData } = useQuery({
    queryKey: ['abrechnungsperiode', 'sessions'],
    queryFn: () => api.abrechnungsperiode.sessions(),
    staleTime: 60_000,
    enabled: canWrite,
  });
  const abrechnungOffen = (sessionsData?.sessions?.length ?? 0) > 0;

  const invalidate = () => qc.invalidateQueries({ queryKey: ['analyse', 'perioden'] });

  const handleRevert = async (e) => {
    e.stopPropagation();
    await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'COLLECTING', 'SUBMITTED');
    invalidate();
    pushAction(
      `Periode ${person}/${kostentraeger}/#${p.periode} auf SAMMELT zurückgestuft`,
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'SUBMITTED', 'COLLECTING');
        invalidate();
      },
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'COLLECTING', 'SUBMITTED');
        invalidate();
      },
    );
  };

  // Eingereichte Periode ohne Rechnungen (nur Anpinnungen oder Prüfvormerkungen):
  // Kein Bescheid kann sie abschließen, deshalb von Hand.
  const handleManuellAbschliessen = async (e) => {
    e.stopPropagation();
    await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'COMPLETED', 'SUBMITTED');
    invalidate();
    pushAction(
      `Periode ${person}/${kostentraeger}/#${p.periode} manuell abgeschlossen`,
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'SUBMITTED', 'COMPLETED');
        invalidate();
      },
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'COMPLETED', 'SUBMITTED');
        invalidate();
      },
    );
  };

  const handleWiederOeffnen = async (e) => {
    e.stopPropagation();
    await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'SUBMITTED', 'COMPLETED');
    invalidate();
    pushAction(
      `Periode ${person}/${kostentraeger}/#${p.periode} wieder geöffnet`,
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'COMPLETED', 'SUBMITTED');
        invalidate();
      },
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'SUBMITTED', 'COMPLETED');
        invalidate();
      },
    );
  };

  const handleOmitClick = (e) => {
    e.stopPropagation();
    onConfirmOmit?.({ person, kostentraeger, periode: p.periode });
  };

  const handleUndoOmit = async (e) => {
    e.stopPropagation();
    await api.abrechnungsperiode.undoOmit(person, kostentraeger, p.periode, null);
    invalidate();
    pushAction(
      `Periode ${person}/${kostentraeger}/#${p.periode} von AUSGELASSEN auf SAMMELT zurückgesetzt`,
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'OMITTED', 'COLLECTING');
        invalidate();
      },
      async () => {
        await api.abrechnungsperiode.setStatus(person, kostentraeger, p.periode, 'COLLECTING', 'OMITTED');
        invalidate();
      },
    );
  };

  const handleMergeOmittedClick = (e) => {
    e.stopPropagation();
    onConfirmMergeOmitted?.({
      person,
      kostentraeger,
      periode: p.periode,
      targetPeriode: highestCollectingPeriode,
    });
  };

  const handleClose = (e) => {
    e.stopPropagation();
    launchWithSelection({ person, kostentraeger, periode: p.periode });
  };

  const handleRemove = (e) => {
    e.stopPropagation();
    onRequestRemove?.();
  };

  const handleEdit = (e) => {
    e.stopPropagation();
    onEdit?.({
      id: Date.now(),
      person,
      kostentraeger,
      periode: p.periode,
      status: p.status,
      satz: p.periode_satz,
      breJahr: p.bre_jahr,
      breSchwelle: p.bre_schwelle,
      breAbschlag: p.person_bre_abschlag,
    });
  };

  // BRE-Periode einreichen: öffnet den Assistenten mit dieser Person, PKV und
  // dem Jahr der Periode angehakt (service/bre.js entscheidet beim Start neu).
  const handleBreEinreichen = (e) => {
    e.stopPropagation();
    launchWithSelection({ person, kostentraeger: 'PKV', periode: p.periode, breJahr: p.bre_jahr });
  };

  const editButton = canWrite && (
    <PeriodeAktion
      expanded={expanded}
      icon={Pencil}
      label="Bearbeiten"
      onClick={handleEdit}
      title={p.status === 'WITHHELD' ? 'Bearbeiten (Erstattungssatz, BRE-Schwelle)' : 'Bearbeiten (Erstattungssatz)'}
    />
  );

  // ZURÜCKGEHALTEN: keine der übrigen Periodenaktionen. Rückweg ist nur das
  // Einreichen über den Assistenten bzw. „BRE-unbeachtlich“ je Rechnung.
  if (p.status === 'WITHHELD') {
    return (
      <div className="flex items-center gap-0.5">
        {canWrite && !abrechnungOffen && (
          <PeriodeAktion
            expanded={expanded}
            icon={Send}
            label="Einreichen"
            onClick={handleBreEinreichen}
            iconClassName="text-primary"
            title={`BRE ${p.bre_jahr ?? ''} aufgeben und diese Rechnungen im Abrechnungsassistenten einreichen`}
          />
        )}
        {editButton}
      </div>
    );
  }

  if (p.status === 'SUBMITTED') {
    return (
      <div className="flex items-center gap-0.5">
        {canWrite && Number(p.anzahl_rechnungen) === 0 && (
          <PeriodeAktion
            expanded={expanded}
            icon={CheckCheck}
            label="Abschließen"
            onClick={handleManuellAbschliessen}
            iconClassName="text-primary"
            title="Abschließen – die Periode enthält keine Rechnungen, ein Bescheid kann sie nicht abschließen"
          />
        )}
        <PeriodeAktion expanded={expanded} icon={RotateCcw} label="Zurückstufen" onClick={handleRevert} title="Zurückstufen auf SAMMELT" />
      </div>
    );
  }

  if (p.status === 'COMPLETED' && !p.eb_postid && canWrite) {
    return <PeriodeAktion expanded={expanded} icon={RotateCcw} label="Wieder öffnen" onClick={handleWiederOeffnen} title="Manuellen Abschluss aufheben (zurück auf EINGEREICHT)" />;
  }

  if (p.status === 'COLLECTING') {
    return (
      <div className="flex items-center gap-0.5">
        {!abrechnungOffen && <PeriodeAktion expanded={expanded} icon={Send} label="Einreichen" onClick={handleClose} iconClassName="text-primary" title="Periode einreichen (Abrechnungsassistent)" />}
        {editButton}
        <PeriodeAktion expanded={expanded} icon={SkipForward} label="Auslassen" onClick={handleOmitClick} title="Auf Abrechnung verzichten (AUSGELASSEN)" />
        {collectingCount >= 2 && (
          <PeriodeAktion expanded={expanded} icon={Trash2} label="Löschen" onClick={handleRemove} title="Periode löschen…" />
        )}
      </div>
    );
  }

  if (p.status === 'OMITTED') {
    return (
      <div className="flex items-center gap-0.5">
        <PeriodeAktion expanded={expanded} icon={RotateCcw} label="Verzicht aufheben" onClick={handleUndoOmit} title="Auf SAMMELT zurücksetzen (Verzicht aufheben)" />
        {Number.isInteger(highestCollectingPeriode) && (
          <PeriodeAktion
            expanded={expanded}
            icon={Combine}
            label={`In #${highestCollectingPeriode} mergen`}
            onClick={handleMergeOmittedClick}
            title={`In SAMMELT-Periode #${highestCollectingPeriode} mergen`}
          />
        )}
      </div>
    );
  }

  return null;
}

// ─── PruefFaelleSection ─────────────────────────────────────────────────────
// Zeigt die für diese PKV-Periode vorgemerkten bzw. bereits eingereichten
// Kürzungen zur Gegenprüfung. Wiederverwendet den bereits im Dashboard/in
// der Kürzungsübersicht gepflegten Cache statt eines eigenen Endpoints.
function PruefFaelleSection({ person, periode }) {
  const { data } = useKuerzungen('alle');
  const { canWrite } = useAuth();
  const { mutate: entfernen, isPending, variables } = useEntfernePkvPruefung();

  const rows = (data?.data || []).filter((r) =>
    r.behandelte_person === person
    && r.pkv_pruefung_periode === periode
    && (r.pkv_pruefung_status === 'VORGEMERKT' || r.pkv_pruefung_status === 'EINGEREICHT')
  );

  if (rows.length === 0) return null;

  return (
    <div className="mt-2 rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-900">
      <div className="flex items-center justify-between gap-2 mb-1.5">
        <span className="font-medium flex items-center gap-1.5">
          <ClipboardCheck className="h-3.5 w-3.5" />
          Prüffälle ({rows.length})
        </span>
        <Link
          to={`/analyse/kuerzungen?gesehen=alle&person=${encodeURIComponent(person)}&periode=${periode}`}
          className="text-amber-700 hover:underline flex items-center gap-0.5"
        >
          Zur Kürzungsübersicht <ChevronRight className="h-3 w-3" />
        </Link>
      </div>
      <div className="space-y-1">
        {rows.map((k) => {
          const removing = isPending && variables?.kuerzungId === k.kuerzung_id;
          return (
            <div key={k.kuerzung_id} className="flex items-center justify-between gap-2">
              <span className="truncate">
                {formatCurrency(k.kuerzungsbetrag_effektiv ?? k.kuerzungsbetrag)}
                {k.name_arzt ? ` – ${k.name_arzt}` : ''}
              </span>
              {k.pkv_pruefung_status === 'VORGEMERKT' ? (
                canWrite && (
                  <button
                    type="button"
                    disabled={removing}
                    onClick={() => entfernen({ postid: k.eb_postid, kuerzungId: k.kuerzung_id, ebSubid: k.eb_subid, arzPostid: k.arz_postid })}
                    title="Vormerkung entfernen"
                    className="text-amber-600/60 hover:text-amber-800 transition-colors disabled:opacity-40 flex-shrink-0"
                  >
                    <BookmarkX className="h-3.5 w-3.5" />
                  </button>
                )
              ) : (
                <Badge variant="outline" className="text-emerald-700 border-emerald-200 bg-emerald-100 text-[10px] px-1.5 py-0 flex-shrink-0">
                  Eingereicht
                </Badge>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

// ─── PinsSection ────────────────────────────────────────────────────────────
// An diese Periode angepinnte Dokumente (informelle Zusatzanlagen, PKV und
// Beihilfe). Offene Anpinnungen lassen sich hier direkt wieder lösen.
function PinsSection({ person, kostentraeger, periode, backPath }) {
  const { data } = usePeriodenPins(person, kostentraeger, periode);
  const { canWrite } = useAuth();
  const { mutate: loesen, isPending, variables } = useUnpinDokument();

  const rows = data?.data || [];
  if (rows.length === 0) return null;

  return (
    <div className="mt-2 rounded-md border border-sky-200 bg-sky-50 p-2.5 text-xs text-sky-900">
      <div className="mb-1.5 flex items-center gap-1.5 font-medium">
        <Pin className="h-3.5 w-3.5" />
        Angepinnte Dokumente ({rows.length})
      </div>
      <div className="space-y-1.5">
        {rows.map((d) => {
          const removing = isPending && variables?.postid === d.postid;
          return (
            <div key={d.postid} className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <Link
                  to={`/postbuch/${d.postid}`}
                  state={{ from: backPath }}
                  className="flex items-center gap-1 hover:underline"
                >
                  <span className="font-mono">{d.postid}</span>
                  <span className="truncate">
                    {d.betreff || d.art || ''}
                    {d.briefdatum ? ` (${formatDate(d.briefdatum)})` : ''}
                  </span>
                </Link>
                <p className="text-sky-900/70">Grund: {d.grund}</p>
              </div>
              {d.status === 'VORGEMERKT' ? (
                canWrite && (
                  <button
                    type="button"
                    disabled={removing}
                    onClick={() => loesen({ postid: d.postid, person, kostentraeger })}
                    title="Anpinnung lösen"
                    className="text-sky-600/60 hover:text-sky-800 transition-colors disabled:opacity-40 flex-shrink-0"
                  >
                    <PinOff className="h-3.5 w-3.5" />
                  </button>
                )
              ) : (
                <Badge variant="outline" className="text-emerald-700 border-emerald-200 bg-emerald-100 text-[10px] px-1.5 py-0 flex-shrink-0">
                  Eingereicht
                </Badge>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

const ganzeEuro = new Intl.NumberFormat('de-DE', { maximumFractionDigits: 0 });

// ─── BreRing ──────────────────────────────────────────────────────────────────
// Fortschritt einer zurückhaltenden Periode (Beitragsrückerstattung) gegen
// ihre Schwelle. Voll = Rechnungen, deren offene Behandlungsjahre nur dieses
// Jahr sind; schraffiert = mehrjährige Rechnungen mit diesem Jahr unter ihren
// offenen Jahren (zählen nur, wenn alle ihre Jahre aufgegeben werden). Die
// Farbe richtet sich allein nach dem vollen Anteil. Daten: service/bre.js
// (breRingDaten) über GET /api/analyse/perioden.
function BreRing({ ring, mitBetraegen }) {
  const musterId = useId();
  const schwelle = Number(ring.schwelle) || 0;
  const voll = Number(ring.voll) || 0;
  const schraffiert = Number(ring.schraffiert) || 0;
  const erreicht = voll >= schwelle;
  const anteilVoll = schwelle > 0 ? Math.min(voll / schwelle, 1) : 1;
  const anteilSchraffiert = schwelle > 0 ? Math.min(schraffiert / schwelle, 1 - anteilVoll) : 0;

  const r = 9;
  const umfang = 2 * Math.PI * r;
  const farbe = ring.verwirkt ? '#94a3b8' : erreicht ? '#16a34a' : '#ea580c';
  const titel = [
    `BRE ${ring.jahr}: erwartete Erstattung ${formatCurrency(voll)} von ${formatCurrency(schwelle)} Schwelle`
      + (ring.verwirkt ? ' (für dieses Jahr ist bereits etwas eingereicht – die BRE gilt als verwirkt)' : ''),
    schraffiert > 0
      ? `Schraffiert: ${formatCurrency(schraffiert)} aus Rechnungen über mehrere Behandlungsjahre. Sie zählen nur, wenn alle ihre Jahre aufgegeben werden.`
      : null,
    'Verbindlich ist der Vorschlag im Abrechnungsassistenten.',
  ].filter(Boolean).join('\n');

  return (
    <span className="flex items-center gap-1.5" title={titel}>
      <svg width="24" height="24" viewBox="0 0 24 24" className="-rotate-90 flex-shrink-0" aria-hidden="true">
        <defs>
          <pattern id={musterId} width="3" height="3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <rect width="1.5" height="3" fill={farbe} />
          </pattern>
        </defs>
        <circle cx="12" cy="12" r={r} fill="none" stroke="currentColor" strokeOpacity="0.15" strokeWidth="4" />
        {anteilSchraffiert > 0 && (
          <circle
            cx="12" cy="12" r={r} fill="none" stroke={`url(#${musterId})`} strokeWidth="4"
            strokeDasharray={`${anteilSchraffiert * umfang} ${umfang}`}
            strokeDashoffset={-anteilVoll * umfang}
          />
        )}
        {anteilVoll > 0 && (
          <circle
            cx="12" cy="12" r={r} fill="none" stroke={farbe} strokeWidth="4"
            strokeDasharray={`${anteilVoll * umfang} ${umfang}`}
          />
        )}
      </svg>
      {mitBetraegen && (
        <span className="text-[10px] leading-tight text-muted-foreground whitespace-nowrap">
          {ganzeEuro.format(voll)} / {ganzeEuro.format(schwelle)} €
        </span>
      )}
    </span>
  );
}

// ─── PeriodeRow ───────────────────────────────────────────────────────────────
function PeriodeRow({ p, person, kostentraeger, backPath, onOpen, onClose, isHighestCollecting, collectingCount, highestCollectingPeriode, ableitung, onRequestRemove, onConfirmOmit, onConfirmMergeOmitted, onEdit }) {
  const [open, setOpen] = useState(false);
  const kette = ableitung || [];
  const restperioden = kette.filter((k) => k.ursprungsperiode === p.periode);
  const ableitungsTitel = kette.map((k) => `Periode ${k.periode} aus ${k.ursprungsperiode}`).join(' · ');

  const toggle = () => {
    const next = !open;
    setOpen(next);
    if (next) onOpen?.();
    else onClose?.();
  };

  return (
    <div className="@container border rounded-lg overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1 p-2.5 hover:bg-muted/30 transition-colors">
        <button
          className="flex items-center gap-2 min-w-0 flex-1 text-left overflow-hidden"
          onClick={toggle}
        >
          {open
            ? <ChevronDown className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />
            : <ChevronRight className="h-3.5 w-3.5 text-muted-foreground flex-shrink-0" />}
          <div className="flex flex-col min-w-0">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className="font-mono font-bold">#{p.periode}</span>
              <Badge className={`${STATUS_STYLES[p.status] || ''} text-[10px] px-1.5 py-0`} variant="outline">
                {periodenStatusLabel(p.status)}
              </Badge>
              {p.status === 'WITHHELD' && p.bre_jahr != null && (
                <Badge
                  className="text-[10px] px-1.5 py-0 text-violet-700 bg-violet-50 border-violet-200"
                  variant="outline"
                  title={`Für die Beitragsrückerstattung ${p.bre_jahr} zurückgehalten`}
                >
                  BRE {p.bre_jahr}
                </Badge>
              )}
              {Number.isInteger(p.ursprungsperiode) && (
                <Badge
                  className="text-[10px] px-1.5 py-0 text-violet-700 bg-violet-50 border-violet-200"
                  variant="outline"
                  title={ableitungsTitel}
                >
                  aus #{p.ursprungsperiode}
                </Badge>
              )}
              {p.anzahl_angepinnt > 0 && (
                <Badge
                  className="text-[10px] px-1.5 py-0 text-sky-700 bg-sky-50 border-sky-200"
                  variant="outline"
                  title="An diese Periode angepinnte Dokumente"
                >
                  {p.anzahl_angepinnt} angepinnt
                </Badge>
              )}
              {p.anzahl_pruefung > 0 && (
                <Badge
                  className="text-[10px] px-1.5 py-0 text-amber-700 bg-amber-50 border-amber-200"
                  variant="outline"
                  title="Kürzungen, die mit dieser Periode zur Prüfung eingereicht werden"
                >
                  {p.anzahl_pruefung} zur Prüfung
                </Badge>
              )}
              {restperioden.length > 0 && (
                <Badge
                  className="text-[10px] px-1.5 py-0 text-violet-700 bg-violet-50 border-violet-200"
                  variant="outline"
                  title={ableitungsTitel}
                >
                  Rest → {restperioden.map((k) => `#${k.periode}`).join(', ')}
                </Badge>
              )}
            </div>
            {p.status === 'COMPLETED' && !p.eb_postid ? (
              <span className="text-[10px] text-muted-foreground leading-tight mt-0.5 whitespace-nowrap">
                Manuell abgeschlossen
              </span>
            ) : p.referenz_datum && (
              <span className="text-[10px] text-muted-foreground leading-tight mt-0.5 whitespace-nowrap">
                {p.status === 'COMPLETED' ? 'Bescheid: ' : 'Letzte Rg.: '}
                {formatDate(p.referenz_datum)}
              </span>
            )}
          </div>
        </button>
        {/* Schmale Zeile (Nachbarspalte einer aufgeklappten Periode, mobil):
            zugeklappt nur Nummer, Status und Beträge – Aktionen und Anzahl
            gibt es nach dem Aufklappen. */}
        {/* Aufgeklappt in schmaler Karte: Aktionen in eine eigene Zeile, sonst
            drücken die beschrifteten Knöpfe Nummer und Status auf null Breite. */}
        <div className={`${open ? 'flex @max-[480px]:order-last @max-[480px]:basis-full @max-[480px]:justify-end @max-[480px]:mr-0 @max-[480px]:pt-1' : 'hidden @min-[380px]:flex'} items-center flex-shrink-0 mr-3`}>
          <PeriodeActions
            p={p}
            expanded={open}
            person={person}
            kostentraeger={kostentraeger}
            collectingCount={collectingCount}
            highestCollectingPeriode={highestCollectingPeriode}
            onRequestRemove={onRequestRemove}
            onConfirmOmit={onConfirmOmit}
            onConfirmMergeOmitted={onConfirmMergeOmitted}
            onEdit={onEdit}
          />
        </div>
        <div className="flex items-center gap-3 text-xs text-right flex-shrink-0">
          {p.status === 'WITHHELD' && p.bre_ring && <BreRing ring={p.bre_ring} mitBetraegen={open} />}
          <span className={`${open ? '' : 'hidden @min-[380px]:inline'} text-muted-foreground`}><span className="font-medium text-foreground">{p.anzahl_rechnungen}</span> Rg.</span>
          {p.hat_satz && parseFloat(p.summe_erwartet) > 0
            ? (
              <span className="flex flex-col items-end leading-tight">
                <span className="font-mono font-medium text-blue-700" title="Erwartete Erstattung">{formatCurrency(p.summe_erwartet)}</span>
                <span className="font-mono text-muted-foreground/60 text-[10px]">{formatCurrency(p.summe_rechnungen)}</span>
              </span>
            )
            : <span className="font-mono font-medium">{formatCurrency(p.summe_rechnungen)}</span>
          }
        </div>
      </div>
      {open && (
        <div className="border-t bg-muted/10 px-2.5 pb-2.5">
          {p.status === 'COMPLETED' && p.eb_postid && (
            <Link
              to={`/postbuch/${p.eb_postid}`}
              state={{ from: backPath }}
              className="mt-2 flex w-fit items-center gap-1.5 rounded-md border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-xs font-medium text-emerald-800 transition-colors hover:bg-emerald-100"
            >
              <FileText className="h-3.5 w-3.5" />
              Erstattungsbescheid
              <span className="font-mono">{p.eb_postid}</span>
              <ChevronRight className="h-3.5 w-3.5" />
            </Link>
          )}
          <AbleitungsHinweis periode={p.periode} kette={kette} />
          <RechnungenList
            person={person}
            kostentraeger={kostentraeger}
            periode={p.periode}
            backPath={backPath}
          />
          {kostentraeger === 'PKV' && (
            <PruefFaelleSection person={person} periode={p.periode} />
          )}
          <PinsSection person={person} kostentraeger={kostentraeger} periode={p.periode} backPath={backPath} />
        </div>
      )}
    </div>
  );
}

// ─── PersonSection ────────────────────────────────────────────────────────────
function PersonSection({ person, kostentraeger, perioden, backPath, onOpen, onClose, onRequestRemove, onConfirmOmit, onConfirmMergeOmitted, onEdit }) {
  const [showOldClosed, setShowOldClosed] = useState(false);

  const sorted = [...perioden].sort((a, b) => b.periode - a.periode);
  const closedStatuses = new Set(['COMPLETED', 'OMITTED']);
  const notClosed = sorted.filter((p) => !closedStatuses.has(p.status));
  const closed = sorted.filter((p) => closedStatuses.has(p.status));
  const latestClosed = closed.slice(0, 1);
  const oldClosed = closed.slice(1);

  const ableitungen = useMemo(() => buildAbleitungen(perioden), [perioden]);

  const { highestCollectingPeriode, collectingCount } = useMemo(() => {
    const colls = perioden.filter((p) => p.status === 'COLLECTING').map((p) => p.periode);
    return {
      highestCollectingPeriode: colls.length > 0 ? Math.max(...colls) : null,
      collectingCount: colls.length,
    };
  }, [perioden]);

  const renderRow = (p) => (
    <PeriodeRow
      key={p.periode}
      p={p}
      person={person}
      kostentraeger={kostentraeger}
      backPath={backPath}
      onOpen={onOpen}
      onClose={onClose}
      isHighestCollecting={p.status === 'COLLECTING' && p.periode === highestCollectingPeriode}
      collectingCount={collectingCount}
      highestCollectingPeriode={highestCollectingPeriode}
      ableitung={ableitungen.get(p.periode)}
      onRequestRemove={() => onRequestRemove?.({
        person,
        kostentraeger,
        periode: p.periode,
        isHighest: p.periode === highestCollectingPeriode,
        highestCollectingPeriode,
      })}
      onConfirmOmit={onConfirmOmit}
      onConfirmMergeOmitted={onConfirmMergeOmitted}
      onEdit={onEdit}
    />
  );

  return (
    <div>
      <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-1.5">{person}</p>
      <div className="space-y-1.5">
        {notClosed.map(renderRow)}
        {latestClosed.map(renderRow)}
        {oldClosed.length > 0 && (
          <>
            <button
              className="w-full text-xs text-muted-foreground hover:text-foreground flex items-center gap-1 py-0.5"
              onClick={() => setShowOldClosed((v) => !v)}
            >
              {showOldClosed
                ? <ChevronDown className="h-3 w-3" />
                : <ChevronRight className="h-3 w-3" />}
              {showOldClosed
                ? 'Ältere ausblenden'
                : `${oldClosed.length} ältere abgeschlossene anzeigen`}
            </button>
            {showOldClosed && oldClosed.map(renderRow)}
          </>
        )}
      </div>
    </div>
  );
}

// ─── KostentraegerColumn ──────────────────────────────────────────────────────
function KostentraegerColumn({ label, persons, byPerson, backPath, onOpen, onClose, onRequestRemove, onConfirmOmit, onConfirmMergeOmitted, onEdit }) {
  const hasSomething = persons.some((p) => (byPerson[p]?.[label]?.length ?? 0) > 0);

  return (
    <Card className="h-full">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{label}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-4">
        {hasSomething
          ? persons.map((person) => {
              const perioden = byPerson[person]?.[label] ?? [];
              if (perioden.length === 0) return null;
              return (
                <PersonSection
                  key={person}
                  person={person}
                  kostentraeger={label}
                  perioden={perioden}
                  backPath={backPath}
                  onOpen={onOpen}
                  onClose={onClose}
                  onRequestRemove={onRequestRemove}
                  onConfirmOmit={onConfirmOmit}
                  onConfirmMergeOmitted={onConfirmMergeOmitted}
                  onEdit={onEdit}
                />
              );
            })
          : <p className="text-sm text-muted-foreground italic">Keine Perioden.</p>}
      </CardContent>
    </Card>
  );
}

// ─── RemoveCollectingDialog ───────────────────────────────────────────────────
// Einheitlicher Dialog für das Entfernen einer COLLECTING-Periode.
// Bietet 3 Optionen:
//   1. Umbuchen auf höchste verbleibende COLLECTING-Periode (default)
//   2. Periode stattdessen auf OMITTED setzen (nicht löschen)
//   3. AP-Zuordnung der Rechnungen nullen + Periode löschen (gefährlich, rot, 2. Bestätigung)
function RemoveCollectingDialog({ open, request, onClose }) {
  const qc = useQueryClient();
  const { pushAction } = useUndoHistory();
  const [choice, setChoice] = useState('redirect');
  const [confirmNull, setConfirmNull] = useState(false);
  const [busy, setBusy] = useState(false);

  // Reset bei neuem Request
  useEffect(() => {
    if (open) {
      setChoice('redirect');
      setConfirmNull(false);
    }
  }, [open, request?.periode, request?.person, request?.kostentraeger]);

  if (!request) return null;
  const { person, kostentraeger, periode, isHighest, highestCollectingPeriode } = request;

  const invalidate = () => qc.invalidateQueries({ queryKey: ['analyse', 'perioden'] });

  async function executeRedirect() {
    if (isHighest) {
      // Höchste löschen → Rechnungen auf nächst-niedrigere COLLECTING
      const result = await api.abrechnungsperiode.deleteHighest(person, kostentraeger, periode);
      invalidate();
      pushAction(
        `Höchste SAMMELT-Periode #${periode} gelöscht (${person}/${kostentraeger})`,
        async () => {
          await api.abrechnungsperiode.restore(person, kostentraeger, periode, result.movedPostIds || [], undefined, result.movedKuerzungen || []);
          invalidate();
        },
        async () => {
          await api.abrechnungsperiode.deleteHighest(person, kostentraeger, periode);
          invalidate();
        },
      );
    } else {
      // Niedrigere → Merge in die höchste COLLECTING
      const result = await api.abrechnungsperiode.merge(person, kostentraeger, periode, highestCollectingPeriode);
      invalidate();
      pushAction(
        `Periode #${periode} in #${highestCollectingPeriode} gemergt (${person}/${kostentraeger})`,
        async () => {
          await api.abrechnungsperiode.restore(person, kostentraeger, periode, result.movedPostIds || [], undefined, result.movedKuerzungen || []);
          invalidate();
        },
        async () => {
          await api.abrechnungsperiode.merge(person, kostentraeger, periode, highestCollectingPeriode);
          invalidate();
        },
      );
    }
  }

  async function executeOmit() {
    const result = await api.abrechnungsperiode.omit(person, kostentraeger, periode);
    invalidate();
    pushAction(
      `Periode ${person}/${kostentraeger}/#${periode} auf AUSGELASSEN gesetzt`,
      async () => {
        await api.abrechnungsperiode.undoOmit(person, kostentraeger, periode, result?.createdPeriode ?? null);
        invalidate();
      },
      async () => {
        await api.abrechnungsperiode.omit(person, kostentraeger, periode);
        invalidate();
      },
    );
  }

  async function executeNullAP() {
    const result = await api.abrechnungsperiode.nullAP(person, kostentraeger, periode);
    invalidate();
    pushAction(
      `Periode #${periode} (${person}/${kostentraeger}) entfernt, AP genullt (${result.clearedPostIds?.length || 0} Rg.)`,
      async () => {
        await api.abrechnungsperiode.restore(person, kostentraeger, periode, result.clearedPostIds || []);
        invalidate();
      },
      async () => {
        await api.abrechnungsperiode.nullAP(person, kostentraeger, periode);
        invalidate();
      },
    );
  }

  const handleExecute = async () => {
    // Option 3 braucht zweite Bestätigung
    if (choice === 'null-ap' && !confirmNull) {
      setConfirmNull(true);
      return;
    }
    setBusy(true);
    try {
      if (choice === 'redirect') await executeRedirect();
      else if (choice === 'omit') await executeOmit();
      else if (choice === 'null-ap') await executeNullAP();
      onClose();
    } catch (err) {
      alert(`Fehler: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  const redirectTarget = isHighest
    ? `nächst-niedrigeren SAMMELT-Periode`
    : `höchsten SAMMELT-Periode (#${highestCollectingPeriode})`;

  const radioCls = (selected) => `flex items-start gap-2 p-2.5 rounded-md border cursor-pointer transition-colors ${
    selected ? 'border-primary bg-primary/5' : 'border-border hover:bg-muted/40'
  }`;

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogTitle>Periode #{periode} entfernen</DialogTitle>
      <DialogDescription>
        Person: <strong>{person}</strong>, Kostenträger: <strong>{kostentraeger}</strong>
      </DialogDescription>

      <div className="space-y-2 mt-2">
        <label className={radioCls(choice === 'redirect')}>
          <input
            type="radio"
            name="remove-choice"
            value="redirect"
            checked={choice === 'redirect'}
            onChange={() => { setChoice('redirect'); setConfirmNull(false); }}
            className="mt-0.5"
          />
          <div className="text-sm">
            <div className="font-medium">Rechnungen in die höchste SAMMELT-Periode umbuchen</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              Die Rechnungen werden der {redirectTarget} zugeordnet, Periode #{periode} wird gelöscht.
            </div>
          </div>
        </label>

        <label className={radioCls(choice === 'omit')}>
          <input
            type="radio"
            name="remove-choice"
            value="omit"
            checked={choice === 'omit'}
            onChange={() => { setChoice('omit'); setConfirmNull(false); }}
            className="mt-0.5"
          />
          <div className="text-sm">
            <div className="font-medium">Doch nicht löschen – auf AUSGELASSEN setzen</div>
            <div className="text-xs text-muted-foreground mt-0.5">
              Periode #{periode} bleibt bestehen, wird als „nicht abgerechnet" markiert. Rechnungen bleiben zugeordnet.
            </div>
          </div>
        </label>

        <label className={`${radioCls(choice === 'null-ap')} ${choice === 'null-ap' ? 'border-red-500 bg-red-50' : ''}`}>
          <input
            type="radio"
            name="remove-choice"
            value="null-ap"
            checked={choice === 'null-ap'}
            onChange={() => { setChoice('null-ap'); setConfirmNull(false); }}
            className="mt-0.5 accent-red-600"
          />
          <div className="text-sm">
            <div className="font-medium text-red-700 flex items-center gap-1.5">
              <AlertTriangle className="h-3.5 w-3.5" />
              AP-Zuordnung der Rechnungen entfernen
            </div>
            <div className="text-xs text-red-700/80 mt-0.5">
              Rechnungen werden <strong>keiner</strong> Abrechnungsperiode mehr zugeordnet, Periode #{periode} wird gelöscht.
            </div>
          </div>
        </label>
      </div>

      {choice === 'null-ap' && confirmNull && (
        <div className="mt-3 rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-800">
          <div className="font-medium flex items-center gap-1.5">
            <AlertTriangle className="h-4 w-4" />
            Bist du sicher?
          </div>
          <div className="text-xs mt-1">
            Die AP-Zuordnung wird bei allen Rechnungen der Periode auf NULL gesetzt. Nochmal „Ausführen" klicken bestätigt.
          </div>
        </div>
      )}

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>Abbrechen</Button>
        <Button
          onClick={handleExecute}
          disabled={busy}
          variant={choice === 'null-ap' ? 'destructive' : 'default'}
        >
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          {choice === 'null-ap' && !confirmNull ? 'AP nullen…' : 'Ausführen'}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ─── PeriodeBearbeitenDialog ──────────────────────────────────────────────────
// Erstattungssatz einer SAMMELT- oder ZURÜCKGEHALTEN-Periode und bei
// ZURÜCKGEHALTEN die BRE-Schwelle ändern (POST /periode/bearbeiten).
// Leerer Satz = Satz der Person gilt.
function zahlAusEingabe(text) {
  const t = String(text ?? '').trim().replace(',', '.');
  if (t === '') return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : NaN;
}

function alsEingabe(wert) {
  if (wert == null || wert === '') return '';
  return String(Number(wert)).replace('.', ',');
}

function PeriodeBearbeitenDialog({ open, request, onClose }) {
  const qc = useQueryClient();
  const { pushAction } = useUndoHistory();
  const [satzText, setSatzText] = useState(alsEingabe(request?.satz));
  const [schwelleText, setSchwelleText] = useState(alsEingabe(request?.breSchwelle));
  const [breText, setBreText] = useState('');
  const [fehler, setFehler] = useState(null);
  const [busy, setBusy] = useState(false);

  if (!request) return null;
  const { person, kostentraeger, periode, status, breJahr } = request;
  const istWithheld = status === 'WITHHELD';
  const abschlag = request.breAbschlag != null ? Number(request.breAbschlag) : 0;
  const invalidate = () => qc.invalidateQueries({ queryKey: ['analyse', 'perioden'] });

  const ausBreBerechnen = () => {
    const bre = zahlAusEingabe(breText);
    if (bre == null || Number.isNaN(bre) || bre < 0) {
      setFehler('Bitte einen BRE-Betrag ab 0 eingeben.');
      return;
    }
    setFehler(null);
    setSchwelleText(alsEingabe(Math.round(bre * (1 - abschlag / 100) * 100) / 100));
  };

  const handleSave = async () => {
    const satz = zahlAusEingabe(satzText);
    if (Number.isNaN(satz) || (satz != null && (satz < 0 || satz > 100))) {
      setFehler('Der Erstattungssatz muss zwischen 0 und 100 % liegen.');
      return;
    }
    const schwelle = istWithheld ? zahlAusEingabe(schwelleText) : undefined;
    if (istWithheld && (schwelle == null || Number.isNaN(schwelle) || schwelle < 0)) {
      setFehler('Die BRE-Schwelle muss ein Betrag ab 0 sein.');
      return;
    }
    const alterSatz = request.satz != null ? Number(request.satz) : null;
    const alteSchwelle = request.breSchwelle != null ? Number(request.breSchwelle) : null;
    const neu = {};
    const alt = {};
    if (satz !== alterSatz) { neu.satz = satz; alt.satz = alterSatz; }
    if (istWithheld && schwelle !== alteSchwelle) { neu.breSchwelle = schwelle; alt.breSchwelle = alteSchwelle; }
    if (Object.keys(neu).length === 0) { onClose(); return; }

    setBusy(true);
    setFehler(null);
    try {
      await api.abrechnungsperiode.bearbeiten(person, kostentraeger, periode, neu);
      invalidate();
      pushAction(
        `Periode ${person}/${kostentraeger}/#${periode} bearbeitet`,
        async () => {
          await api.abrechnungsperiode.bearbeiten(person, kostentraeger, periode, alt);
          invalidate();
        },
        async () => {
          await api.abrechnungsperiode.bearbeiten(person, kostentraeger, periode, neu);
          invalidate();
        },
      );
      onClose();
    } catch (err) {
      setFehler(err.message);
    } finally {
      setBusy(false);
    }
  };

  const feldCls = 'w-full rounded-md border bg-background px-2.5 py-1.5 text-sm';

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogTitle>Periode #{periode} bearbeiten</DialogTitle>
      <DialogDescription>
        Person: <strong>{person}</strong>, Kostenträger: <strong>{kostentraeger}</strong>
        {istWithheld && breJahr != null && <>, BRE <strong>{breJahr}</strong></>}
      </DialogDescription>

      <div className="mt-3 space-y-4 text-sm">
        <label className="block space-y-1">
          <span className="font-medium">Erstattungssatz (%)</span>
          <input
            className={feldCls}
            inputMode="decimal"
            value={satzText}
            onChange={(e) => setSatzText(e.target.value)}
            placeholder="leer = Satz der Person"
          />
          <span className="block text-xs text-muted-foreground">
            Gilt für die erwartete Erstattung aller Rechnungen dieser Periode, soweit eine Rechnung keinen eigenen Satz hat.
          </span>
        </label>

        {istWithheld && (
          <div className="space-y-2">
            <label className="block space-y-1">
              <span className="font-medium">BRE-Schwelle (€)</span>
              <input
                className={feldCls}
                inputMode="decimal"
                value={schwelleText}
                onChange={(e) => setSchwelleText(e.target.value)}
              />
              <span className="block text-xs text-muted-foreground">
                Ab dieser erwarteten Erstattung schlägt der Abrechnungsassistent vor, die Beitragsrückerstattung {breJahr ?? ''} aufzugeben.
              </span>
            </label>
            <div className="rounded-md border bg-muted/30 p-2.5 space-y-1.5">
              <span className="block text-xs font-medium">Aus BRE berechnen</span>
              <div className="flex items-center gap-2">
                <input
                  className={feldCls}
                  inputMode="decimal"
                  value={breText}
                  onChange={(e) => setBreText(e.target.value)}
                  placeholder="Beitragsrückerstattung (€)"
                />
                <Button type="button" variant="outline" size="sm" onClick={ausBreBerechnen}>Berechnen</Button>
              </div>
              <span className="block text-xs text-muted-foreground">
                Schwelle = BRE × (1 − {alsEingabe(abschlag)} % Sicherheitsabschlag der Person)
              </span>
            </div>
          </div>
        )}

        {fehler && <p className="text-sm text-destructive">{fehler}</p>}
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>Abbrechen</Button>
        <Button onClick={handleSave} disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Speichern
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ─── ConfirmOmitDialog ────────────────────────────────────────────────────────
// Bestätigung bevor eine COLLECTING-Periode auf OMITTED gesetzt wird.
// Erklärt, was OMITTED bedeutet ("Auf Abrechnung verzichten").
function ConfirmOmitDialog({ open, request, onClose }) {
  const qc = useQueryClient();
  const { pushAction } = useUndoHistory();
  const [busy, setBusy] = useState(false);

  if (!request) return null;
  const { person, kostentraeger, periode } = request;
  const invalidate = () => qc.invalidateQueries({ queryKey: ['analyse', 'perioden'] });

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const result = await api.abrechnungsperiode.omit(person, kostentraeger, periode);
      invalidate();
      pushAction(
        `Periode ${person}/${kostentraeger}/#${periode} auf AUSGELASSEN gesetzt`,
        async () => {
          await api.abrechnungsperiode.undoOmit(person, kostentraeger, periode, result?.createdPeriode ?? null);
          invalidate();
        },
        async () => {
          await api.abrechnungsperiode.omit(person, kostentraeger, periode);
          invalidate();
        },
      );
      onClose();
    } catch (err) {
      alert(`Fehler: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogTitle>Periode #{periode} auf „AUSGELASSEN" setzen?</DialogTitle>
      <DialogDescription>
        Person: <strong>{person}</strong>, Kostenträger: <strong>{kostentraeger}</strong>
      </DialogDescription>

      <div className="mt-3 rounded-md border bg-muted/30 p-3 text-sm space-y-2">
        <div className="font-medium">Was bedeutet AUSGELASSEN?</div>
        <p className="text-muted-foreground">
          „AUSGELASSEN" heißt: <strong>auf Abrechnung verzichten</strong>. Die Periode wird
          nicht abgerechnet (kein PDF, kein Versand an PKV/Beihilfe). Die Rechnungen
          bleiben der Periode zugeordnet, gelten aber als nicht-abrechnungsrelevant.
        </p>
        <p className="text-muted-foreground">
          Es wird automatisch eine neue SAMMELT-Periode mit der nächsthöheren
          Nummer angelegt (sofern noch keine existiert). Die Aktion ist umkehrbar
          („Rückgängig" oder das Pfeil-Icon an der AUSGELASSEN-Periode).
        </p>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>Abbrechen</Button>
        <Button onClick={handleConfirm} disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          Auf AUSGELASSEN setzen
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ─── ConfirmMergeOmittedDialog ────────────────────────────────────────────────
// Bestätigung für: OMITTED-Periode → in höchste COLLECTING mergen.
function ConfirmMergeOmittedDialog({ open, request, onClose }) {
  const qc = useQueryClient();
  const { pushAction } = useUndoHistory();
  const [busy, setBusy] = useState(false);

  if (!request) return null;
  const { person, kostentraeger, periode, targetPeriode } = request;
  const invalidate = () => qc.invalidateQueries({ queryKey: ['analyse', 'perioden'] });

  const handleConfirm = async () => {
    setBusy(true);
    try {
      const result = await api.abrechnungsperiode.merge(person, kostentraeger, periode, targetPeriode);
      invalidate();
      pushAction(
        `AUSGELASSEN-Periode #${periode} in SAMMELT-Periode #${targetPeriode} gemergt (${person}/${kostentraeger})`,
        async () => {
          await api.abrechnungsperiode.restore(person, kostentraeger, periode, result.movedPostIds || [], 'OMITTED', result.movedKuerzungen || []);
          invalidate();
        },
        async () => {
          await api.abrechnungsperiode.merge(person, kostentraeger, periode, targetPeriode);
          invalidate();
        },
      );
      onClose();
    } catch (err) {
      alert(`Fehler: ${err.message}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogTitle>AUSGELASSEN-Periode #{periode} mergen?</DialogTitle>
      <DialogDescription>
        Person: <strong>{person}</strong>, Kostenträger: <strong>{kostentraeger}</strong>
      </DialogDescription>

      <div className="mt-3 rounded-md border bg-muted/30 p-3 text-sm">
        <p className="text-muted-foreground">
          Alle Rechnungen aus Periode <strong>#{periode}</strong> werden in die
          höchste SAMMELT-Periode <strong>#{targetPeriode}</strong> umgebucht.
          Periode #{periode} wird anschließend gelöscht.
        </p>
        <p className="text-muted-foreground mt-2">
          Damit gelten die Rechnungen wieder als abrechnungsrelevant (Bestandteil
          der nächsten Abrechnung). Die Aktion ist umkehrbar („Rückgängig").
        </p>
      </div>

      <DialogFooter>
        <Button variant="outline" onClick={onClose} disabled={busy}>Abbrechen</Button>
        <Button onClick={handleConfirm} disabled={busy}>
          {busy && <Loader2 className="h-4 w-4 animate-spin" />}
          In #{targetPeriode} mergen
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

// ─── PeriodenPage ─────────────────────────────────────────────────────────────
const INAKTIVE_AUSBLENDEN_KEY = 'perioden-inaktive-ausblenden';

function leseInaktiveAusblenden() {
  try { return localStorage.getItem(INAKTIVE_AUSBLENDEN_KEY) !== '0'; } catch { return true; }
}

/**
 * Ein Bereich (Person × Kostenträger) gilt als inaktiv, wenn die Person
 * archiviert ist oder den Kostenträger nicht mehr hat. Er bleibt trotzdem
 * sichtbar, solange dort etwas offen ist: eingereicht ohne Bescheid,
 * zurückgehalten oder eine Sammelperiode mit Inhalt.
 */
function istInaktiverBereich(perioden) {
  if (perioden.length === 0) return false;
  const inaktiv = perioden.some((p) => p.person_archiviert || !p.kostentraeger_aktiv);
  if (!inaktiv) return false;
  const offen = perioden.some((p) => p.status === 'SUBMITTED' || p.status === 'WITHHELD'
    || (p.status === 'COLLECTING'
      && (Number(p.anzahl_rechnungen) > 0 || Number(p.anzahl_angepinnt) > 0 || Number(p.anzahl_pruefung) > 0)));
  return !offen;
}

export default function PeriodenPage() {
  const { data, isLoading, error } = usePerioden();
  const backPath = '/analyse/perioden';

  const [colState, setColState] = useState({ PKV: 0, Beihilfe: 0, active: null });
  const [removeRequest, setRemoveRequest] = useState(null);
  const [omitRequest, setOmitRequest] = useState(null);
  const [mergeOmittedRequest, setMergeOmittedRequest] = useState(null);
  const [editRequest, setEditRequest] = useState(null);
  const [tierTab, setTierTab] = useState(false);
  const [inaktiveAusblenden, setInaktiveAusblendenState] = useState(leseInaktiveAusblenden);
  const { istMobil } = useDarstellung();

  const setInaktiveAusblenden = useCallback((wert) => {
    setInaktiveAusblendenState(wert);
    try { localStorage.setItem(INAKTIVE_AUSBLENDEN_KEY, wert ? '1' : '0'); } catch { /* nur Komfort */ }
  }, []);

  const handleOpen = useCallback((col) => {
    setColState((prev) => ({ ...prev, [col]: prev[col] + 1, active: col }));
  }, []);

  const handleClose = useCallback((col) => {
    setColState((prev) => {
      const next = { ...prev, [col]: Math.max(0, prev[col] - 1) };
      const pkvOpen = next.PKV > 0;
      const beihilfeOpen = next.Beihilfe > 0;
      if (!pkvOpen && !beihilfeOpen) next.active = null;
      else if (!pkvOpen) next.active = 'Beihilfe';
      else if (!beihilfeOpen) next.active = 'PKV';
      return next;
    });
  }, []);

  if (isLoading) return <PageLoader />;
  if (error) return <p className="p-6 text-destructive">Fehler: {error.message}</p>;

  const rows = data?.data || [];
  const patientGroups = data?.patientGroups || [];
  if (rows.length === 0 && patientGroups.length === 0) {
    return (
      <div className="px-6 pt-4 pb-6 lg:px-8 lg:pb-8">
        <GlowHeading className="mb-2">Abrechnungsperioden PKV & Beihilfe</GlowHeading>
        <EmptyState icon={CalendarRange} title="Keine Perioden" description="Noch keine Abrechnungsperioden erfasst." />
      </div>
    );
  }

  const hatMenschPkv = patientGroups.some((r) => !r.ist_tier);
  const hatTierPkv = patientGroups.some((r) => !!r.ist_tier);
  const brauchtTabs = hatMenschPkv && hatTierPkv;
  const aktiveTierGruppe = brauchtTabs ? tierTab : (!hatMenschPkv && hatTierPkv);
  const gruppenRows = rows.filter((r) => !!r.ist_tier === aktiveTierGruppe);
  const persons = [...new Set(gruppenRows.map((r) => r.person))].sort();
  const byPerson = {};
  for (const row of gruppenRows) {
    if (!byPerson[row.person]) byPerson[row.person] = { PKV: [], Beihilfe: [] };
    if (row.kostentraeger === 'PKV') byPerson[row.person].PKV.push(row);
    else if (row.kostentraeger === 'Beihilfe') byPerson[row.person].Beihilfe.push(row);
  }
  let ausgeblendeteBereiche = 0;
  let inaktiveBereiche = 0;
  for (const person of Object.keys(byPerson)) {
    for (const kt of ['PKV', 'Beihilfe']) {
      if (!istInaktiverBereich(byPerson[person][kt])) continue;
      inaktiveBereiche += 1;
      if (inaktiveAusblenden) {
        byPerson[person][kt] = [];
        ausgeblendeteBereiche += 1;
      }
    }
  }

  const { active } = colState;
  const zeigeBeihilfe = !aktiveTierGruppe;
  // calc(X% - 8px) kompensiert den 16px gap, damit beide Spalten zusammen
  // exakt 100% breit sind (und somit bündig mit der Wizard-Card abschließen).
  // Mobil stehen PKV und Beihilfe untereinander, jeweils in voller Breite.
  const pkvWidth = !zeigeBeihilfe || istMobil ? '100%' : active === null ? 'calc(50% - 8px)' : active === 'PKV' ? 'calc(75% - 8px)' : 'calc(25% - 8px)';
  const beihilfeWidth = istMobil ? '100%' : active === null ? 'calc(50% - 8px)' : active === 'Beihilfe' ? 'calc(75% - 8px)' : 'calc(25% - 8px)';

  return (
    <div className="px-6 pt-4 pb-6 lg:px-8 lg:pb-8 space-y-4">
      <div>
        <GlowHeading>Abrechnungsperioden PKV &amp; Beihilfe</GlowHeading>
        <p className="text-muted-foreground mt-1">Übersicht der Abrechnungsperioden nach Kostenträger.</p>
      </div>

      {brauchtTabs && (
        <div className="flex flex-wrap gap-1 border-b border-border pb-2" role="tablist" aria-label="Patientengruppe">
          <button
            role="tab"
            aria-selected={!tierTab}
            onClick={() => setTierTab(false)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors
              ${!tierTab ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}
          >
            <Users className="h-3.5 w-3.5" />Menschen
          </button>
          <button
            role="tab"
            aria-selected={tierTab}
            onClick={() => setTierTab(true)}
            className={`flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-md transition-colors
              ${tierTab ? 'bg-primary/10 text-primary' : 'text-muted-foreground hover:text-foreground hover:bg-muted'}`}
          >
            <PawPrint className="h-3.5 w-3.5" />Tiere
          </button>
        </div>
      )}

      <AbrechnungWizardCard istTier={aktiveTierGruppe} />

      {inaktiveBereiche > 0 && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm">
          <label className="flex items-center gap-2 font-medium">
            <Switch
              checked={inaktiveAusblenden}
              onCheckedChange={setInaktiveAusblenden}
              label="Inaktive ausblenden"
            />
            Inaktive ausblenden
          </label>
          <span className="text-xs text-muted-foreground">
            {inaktiveAusblenden
              ? `${ausgeblendeteBereiche} ${ausgeblendeteBereiche === 1 ? 'Bereich' : 'Bereiche'} archivierter oder nicht mehr versicherter Personen ausgeblendet`
              : 'Archivierte und nicht mehr versicherte Personen werden angezeigt'}
          </span>
        </div>
      )}

      <div className={istMobil ? 'flex flex-col gap-4' : 'flex gap-4 items-start'} style={{ width: '100%' }}>
        <div style={{ width: pkvWidth, transition: 'width 0.3s ease', flexShrink: 0, minWidth: 0, overflow: 'hidden' }}>
          <KostentraegerColumn
            label="PKV"
            persons={persons}
            byPerson={byPerson}
            backPath={backPath}
            onOpen={() => handleOpen('PKV')}
            onClose={() => handleClose('PKV')}
            onRequestRemove={setRemoveRequest}
            onConfirmOmit={setOmitRequest}
            onConfirmMergeOmitted={setMergeOmittedRequest}
            onEdit={setEditRequest}
          />
        </div>

        {zeigeBeihilfe && <div style={{ width: beihilfeWidth, transition: 'width 0.3s ease', flexShrink: 0, minWidth: 0, overflow: 'hidden' }}>
          <KostentraegerColumn
            label="Beihilfe"
            persons={persons}
            byPerson={byPerson}
            backPath={backPath}
            onOpen={() => handleOpen('Beihilfe')}
            onClose={() => handleClose('Beihilfe')}
            onRequestRemove={setRemoveRequest}
            onConfirmOmit={setOmitRequest}
            onConfirmMergeOmitted={setMergeOmittedRequest}
            onEdit={setEditRequest}
          />
        </div>}
      </div>

      <RemoveCollectingDialog
        open={!!removeRequest}
        request={removeRequest}
        onClose={() => setRemoveRequest(null)}
      />
      <ConfirmOmitDialog
        open={!!omitRequest}
        request={omitRequest}
        onClose={() => setOmitRequest(null)}
      />
      <ConfirmMergeOmittedDialog
        open={!!mergeOmittedRequest}
        request={mergeOmittedRequest}
        onClose={() => setMergeOmittedRequest(null)}
      />
      <PeriodeBearbeitenDialog
        key={editRequest ? `${editRequest.person}|${editRequest.kostentraeger}|${editRequest.periode}|${editRequest.id}` : 'leer'}
        open={!!editRequest}
        request={editRequest}
        onClose={() => setEditRequest(null)}
      />
    </div>
  );
}
