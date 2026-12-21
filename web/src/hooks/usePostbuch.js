import { useQuery, useInfiniteQuery, useMutation, useQueryClient, keepPreviousData } from '@tanstack/react-query';
import { useAuth } from '@/hooks/useAuth';
import { api } from '../api/client';

export function usePostbuchList(filters, { enabled = true } = {}) {
  return useQuery({
    queryKey: ['postbuch', 'list', filters],
    enabled,
    queryFn: () => api.postbuch.list(filters),
    placeholderData: keepPreviousData,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}

/**
 * Endlosliste (mobile Darstellung). Blättert per Keyset-Cursor, damit neue
 * Dokumente oben die bereits geladenen Seiten nicht verschieben. Die
 * Ähnlichkeitssortierung kennt keinen Cursor und blättert per offset.
 * Gesamtzahl steht nur in der ersten Seite.
 */
export function usePostbuchEndlos(filters, { enabled = true } = {}) {
  const { offset: _o, ...basis } = filters;
  const limit = Number(basis.limit) || 30;
  return useInfiniteQuery({
    queryKey: ['postbuch', 'endlos', basis],
    queryFn: ({ pageParam }) => api.postbuch.list({ ...basis, limit, ...pageParam }),
    initialPageParam: {},
    getNextPageParam: (seite, _alle, letzterParam) => {
      if (seite.nextCursor) return { cursor: seite.nextCursor };
      if (basis.sort === 'similarity' && seite.data.length === limit) {
        return { offset: (letzterParam.offset ?? 0) + limit };
      }
      return undefined;
    },
    enabled,
  });
}

/**
 * Prüft leise, ob vor der ersten geladenen Zeile neue Dokumente liegen
 * (nur sinnvoll bei absteigender ID-Sortierung). Liefert die neueste PostID.
 */
export function usePostbuchKopf(filters, { enabled = true } = {}) {
  const { offset: _o, ...basis } = filters;
  return useQuery({
    queryKey: ['postbuch', 'kopf', basis],
    queryFn: () => api.postbuch.list({ ...basis, limit: 1 }),
    select: (antwort) => antwort.data[0]?.postid ?? null,
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
    enabled,
  });
}

export function usePostbuchDetail(postid) {
  return useQuery({
    queryKey: ['postbuch', 'detail', postid],
    queryFn: () => api.postbuch.get(postid),
    enabled: !!postid,
    // EB-Matching läuft nach der Upload-Pipeline asynchron im Hintergrund weiter
    // (service/erstattungsbescheid.js) – solange erstattungsbescheidAusstehend
    // oder kuerzungenAusstehend gesetzt ist (Kürzungszerlegung läuft noch, beim
    // Bescheid wie bei der betroffenen Rechnung), automatisch nachladen.
    refetchInterval: (query) => (query.state.data?.erstattungsbescheidAusstehend
      || query.state.data?.kuerzungenAusstehend) ? 4000 : false,
  });
}

export function useUpdatePostbuch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, data }) => api.postbuch.update(postid, data),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['verbleib', 'ablagen'] });
    },
  });
}

export function useDeletePostbuch() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (postid) => api.postbuch.delete(postid),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}

export function useUpdateStatus() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, status }) => api.postbuch.updateStatus(postid, status),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useMarkPaid() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, date }) => api.postbuch.markPaid(postid, date),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useSetZahlungen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, zahlungen }) => api.postbuch.setZahlungen(postid, zahlungen),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

// ── Ersetzung durch Korrekturrechnung ───────────────────────────────────────

/** Vorschläge für die Bezugsrechnung; richtung 'vorgaenger' | 'nachfolger'. */
export function useErsetzungKandidaten(postid, richtung, enabled) {
  return useQuery({
    queryKey: ['postbuch', 'ersetzung-kandidaten', postid, richtung],
    queryFn: () => api.postbuch.ersetzungKandidaten(postid, richtung),
    enabled: !!postid && !!richtung && enabled,
    staleTime: 30_000,
  });
}

/** Kurzdaten einer Rechnung samt Zahlungen und Ersetzungskanten (Bestätigungsdialog). */
export function useErsetzungInfo(postid) {
  return useQuery({
    queryKey: ['postbuch', 'ersetzung', postid],
    queryFn: () => api.postbuch.ersetzung(postid),
    enabled: !!postid,
    retry: false,
  });
}

function invalidiereNachErsetzung(qc) {
  qc.invalidateQueries({ queryKey: ['postbuch'] });
  qc.invalidateQueries({ queryKey: ['analyse'] });
  qc.invalidateQueries({ queryKey: ['stats'] });
}

export function useErsetzeRechnung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, body }) => api.postbuch.ersetze(postid, body),
    onSuccess: () => invalidiereNachErsetzung(qc),
  });
}

/** postid ist die ersetzte Rechnung. */
export function useHebeErsetzungAuf() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid }) => api.postbuch.hebeErsetzungAuf(postid),
    onSuccess: () => invalidiereNachErsetzung(qc),
  });
}

export function useReprocess() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, instructions, textebeneEntfernen, modelTier }) =>
      api.actions.reprocess(postid, instructions, textebeneEntfernen, modelTier),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useChangeType() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, newL, newD, confirmReprocess }) =>
      api.actions.changeType(postid, newL, newD, confirmReprocess),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useInvalidateRechnung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, confirm }) => api.actions.rechnungInvalidieren(postid, confirm),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useUpdateNote() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, notiz }) => api.postbuch.update(postid, { notiz: notiz ?? null }),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
    },
  });
}

/**
 * @param {string[]|null} personen  Personenauswahl des Dashboards, null = alle
 * @param {boolean} enabled  false, solange die Auswahl noch nicht feststeht
 */
export function useDashboardStats(personen = null, enabled = true) {
  return useQuery({
    queryKey: ['stats', 'dashboard', personen ?? 'alle'],
    queryFn: () => api.stats.dashboard(personen),
    placeholderData: keepPreviousData,
    enabled,
    refetchInterval: 10_000,
    refetchIntervalInBackground: false,
  });
}

export function useUnbezahlt() {
  return useQuery({
    queryKey: ['analyse', 'unbezahlt'],
    queryFn: () => api.analyse.unbezahlt(),
    refetchInterval: 15_000,
    refetchIntervalInBackground: false,
  });
}

export function useKuerzungen(gesehen = 'offen') {
  return useQuery({
    queryKey: ['analyse', 'kuerzungen', gesehen],
    queryFn: () => api.analyse.kuerzungen(gesehen),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function usePerioden() {
  return useQuery({
    queryKey: ['analyse', 'perioden'],
    queryFn: () => api.analyse.perioden(),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function usePeriodenRechnungen(person, kostentraeger, periode) {
  return useQuery({
    queryKey: ['analyse', 'perioden', person, kostentraeger, periode],
    queryFn: () => api.analyse.periodenRechnungen(person, kostentraeger, periode),
    enabled: !!(person && kostentraeger && periode != null),
  });
}

export function usePeriodenPins(person, kostentraeger, periode) {
  return useQuery({
    queryKey: ['analyse', 'perioden', person, kostentraeger, periode, 'pins'],
    queryFn: () => api.analyse.periodenPins(person, kostentraeger, periode),
    enabled: !!(person && kostentraeger && periode != null),
  });
}

export function useGesundheitskosten() {
  return useQuery({
    queryKey: ['analyse', 'gesundheitskosten'],
    queryFn: () => api.analyse.gesundheitskosten(),
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useHandwerker(relevanz = 'relevant') {
  return useQuery({
    queryKey: ['analyse', 'handwerker', relevanz],
    queryFn: () => api.analyse.handwerker(relevanz),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
    refetchIntervalInBackground: false,
  });
}

export function useCollectingPerioden() {
  const { istEingeschraenkt } = useAuth();
  return useQuery({
    queryKey: ['analyse', 'perioden', 'collecting'],
    queryFn: () => api.analyse.collectingPerioden(),
    staleTime: 30_000,
    enabled: !istEingeschraenkt,
  });
}

export function useSetArztrechnungAP() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, kostentraeger, periode }) =>
      api.postbuch.setAP(postid, kostentraeger, periode),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}

export function useSetArztrechnungSatz() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, ...data }) => api.postbuch.setSatz(postid, data),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}

/** Beitragsrückerstattung: Rechnung als unbeachtlich markieren (kann die Periode wechseln). */
export function useSetArztrechnungBre() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, bre_unbeachtlich }) => api.postbuch.setBreUnbeachtlich(postid, bre_unbeachtlich),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}

export function useUpdateHandwerker() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, ...data }) => api.postbuch.updateHandwerker(postid, data),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useUpdateArztrechnung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, ...data }) => api.postbuch.updateArztrechnung(postid, data),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

// Einzelpositionen einer Arztrechnung: anlegen, ändern, löschen. Die
// Abweichung zum Rechnungsbetrag berechnet der Server beim Laden des Details,
// daher immer das Detail neu laden.
function useArztPositionMutation(mutationFn) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}

export function useAddArztPosition() {
  return useArztPositionMutation(({ postid, ...data }) => api.postbuch.addArztPosition(postid, data));
}

export function useUpdateArztPosition() {
  return useArztPositionMutation(({ postid, subid, ...data }) => api.postbuch.updateArztPosition(postid, subid, data));
}

export function useDeleteArztPosition() {
  return useArztPositionMutation(({ postid, subid }) => api.postbuch.deleteArztPosition(postid, subid));
}

// Invalidiert die von einer Erstattungs-Zuordnungsänderung betroffenen Caches:
// das EB-Detail sowie das (alte und neue) Arztrechnungs-Detail und die Auswertungen.
function invalidateZuordnung(qc, ebPostid, data) {
  qc.invalidateQueries({ queryKey: ['postbuch', 'detail', ebPostid] });
  for (const p of [data?.arz_postid, data?.prev_arz_postid]) {
    if (p) qc.invalidateQueries({ queryKey: ['postbuch', 'detail', p] });
  }
  qc.invalidateQueries({ queryKey: ['analyse'] });
  qc.invalidateQueries({ queryKey: ['stats'] });
}

export function useSetErstattungZuordnung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, subid, arzPostid, restoreKuerzungenArzSubid }) => api.postbuch.setErstattungZuordnung(postid, subid, arzPostid, restoreKuerzungenArzSubid),
    onSuccess: (data, { postid }) => invalidateZuordnung(qc, postid, data),
  });
}

function invalidateUebernahme(qc, ebPostid, zuordnungen) {
  qc.invalidateQueries({ queryKey: ['postbuch', 'detail', ebPostid] });
  for (const z of zuordnungen || []) qc.invalidateQueries({ queryKey: ['postbuch', 'detail', z.arz_postid] });
  qc.invalidateQueries({ queryKey: ['analyse'] });
  qc.invalidateQueries({ queryKey: ['stats'] });
  qc.invalidateQueries({ queryKey: ['abrechnungsperiode'] });
  qc.invalidateQueries({ queryKey: ['bescheid-vorschlaege'] });
}

/** Bescheide mit offenen Rechnungsvorschlägen (Dashboard-Karte). */
export function useBescheidVorschlaege({ enabled = true } = {}) {
  return useQuery({
    queryKey: ['bescheid-vorschlaege'],
    queryFn: () => api.postbuch.bescheidVorschlaege(),
    enabled,
    staleTime: 60 * 1000,
  });
}

function invalidateAblehnung(qc, ebPostid) {
  qc.invalidateQueries({ queryKey: ['postbuch', 'detail', ebPostid] });
  qc.invalidateQueries({ queryKey: ['bescheid-vorschlaege'] });
}

export function useLehneVorschlaegeAb() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, zuordnungen }) => api.postbuch.lehneVorschlaegeAb(postid, zuordnungen),
    onSuccess: (_data, { postid }) => invalidateAblehnung(qc, postid),
  });
}

export function useNimmAblehnungZurueck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, zuordnungen }) => api.postbuch.nimmAblehnungZurueck(postid, zuordnungen),
    onSuccess: (_data, { postid }) => invalidateAblehnung(qc, postid),
  });
}

export function useUebernehmeVorschlaege() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, zuordnungen }) => api.postbuch.uebernehmeVorschlaege(postid, zuordnungen),
    onSuccess: (_data, { postid, zuordnungen }) => invalidateUebernahme(qc, postid, zuordnungen),
  });
}

export function useNimmUebernahmeZurueck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, uebernahme }) => api.postbuch.nimmUebernahmeZurueck(postid, uebernahme),
    onSuccess: (_data, { postid, uebernahme }) => invalidateUebernahme(qc, postid, uebernahme.zuordnungen),
  });
}

export function useBescheidBearbeiten() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, position, subid, daten, neu, loeschen }) => position
      ? api.postbuch.speichereBescheidposition(postid, subid, daten, loeschen)
      : api.postbuch.speichereBescheidkopf(postid, daten, neu),
    onSuccess: async () => {
      // Ein geändertes Bescheiddatum wird auch an verknüpften Rechnungen angezeigt.
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['postbuch'] }),
        qc.invalidateQueries({ queryKey: ['analyse'] }),
        qc.invalidateQueries({ queryKey: ['stats'] }),
      ]);
    },
  });
}

export function useAddKuerzung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, subid, data }) => api.postbuch.addKuerzung(postid, subid, data),
    onSuccess: (data, { postid }) => invalidateZuordnung(qc, postid, data),
  });
}

export function useUpdateKuerzung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, kuerzungId, data }) => api.postbuch.updateKuerzung(postid, kuerzungId, data),
    onSuccess: (data, { postid }) => invalidateZuordnung(qc, postid, data),
  });
}

export function useDeleteKuerzung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, kuerzungId }) => api.postbuch.deleteKuerzung(postid, kuerzungId),
    onSuccess: (data, { postid }) => invalidateZuordnung(qc, postid, data),
  });
}

// Invalidiert nach einer Gesehen-/PKV-Prüfvormerkungs-Änderung: das EB-Detail
// (kuerzungId lebt dort), optional die verknüpfte Arztrechnung (falls dort
// mitangezeigt) sowie Kürzungsübersicht/Perioden/Dashboard.
function invalidateKuerzungStatus(qc, postid, arzPostid) {
  qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
  if (arzPostid) qc.invalidateQueries({ queryKey: ['postbuch', 'detail', arzPostid] });
  qc.invalidateQueries({ queryKey: ['analyse'] });
  qc.invalidateQueries({ queryKey: ['stats'] });
}

export function useSetKuerzungGesehen() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, kuerzungId, ebSubid, gesehen }) =>
      api.postbuch.setKuerzungGesehen(postid, kuerzungId, ebSubid, gesehen),
    onSuccess: (_data, { postid, arzPostid }) => invalidateKuerzungStatus(qc, postid, arzPostid),
  });
}

export function useVormerkenPkvPruefung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, kuerzungId, ebSubid, erlaeuterung }) =>
      api.postbuch.vormerkenPkvPruefung(postid, kuerzungId, ebSubid, erlaeuterung),
    onSuccess: (_data, { postid, arzPostid }) => invalidateKuerzungStatus(qc, postid, arzPostid),
  });
}

export function useEntfernePkvPruefung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, kuerzungId, ebSubid }) =>
      api.postbuch.entfernePkvPruefung(postid, kuerzungId, ebSubid),
    onSuccess: (_data, { postid, arzPostid }) => invalidateKuerzungStatus(qc, postid, arzPostid),
  });
}

export function useSetPkvPruefungErlaeuterung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, kuerzungId, ebSubid, erlaeuterung }) =>
      api.postbuch.setPkvPruefungErlaeuterung(postid, kuerzungId, ebSubid, erlaeuterung),
    onSuccess: (_data, { postid, arzPostid }) => invalidateKuerzungStatus(qc, postid, arzPostid),
  });
}

export function useSetOhneRechnungsbezug() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, subid, bestaetigt }) => api.postbuch.setOhneRechnungsbezug(postid, subid, bestaetigt),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}

export function useUpdateGenRechnung() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, ...data }) => api.postbuch.updateGenRechnung(postid, data),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function useUpdateArztbericht() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, ...data }) => api.postbuch.updateArztbericht(postid, data),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
    },
  });
}

export function useDeleteGenRechnungsblock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (postid) => api.postbuch.deleteGenRechnung(postid),
    onSuccess: (_data, postid) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'detail', postid] });
      qc.invalidateQueries({ queryKey: ['postbuch'] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
      qc.invalidateQueries({ queryKey: ['stats'] });
    },
  });
}

export function usePins(postid) {
  const { istEingeschraenkt } = useAuth();
  return useQuery({
    queryKey: ['postbuch', 'pins', postid],
    queryFn: () => api.postbuch.listePins(postid),
    enabled: !!postid && !istEingeschraenkt,
  });
}

export function usePinDokument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, person, kostentraeger, grund }) =>
      api.postbuch.pinDokument(postid, person, kostentraeger, grund),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'pins', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}

export function useUnpinDokument() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ postid, person, kostentraeger }) =>
      api.postbuch.unpinDokument(postid, person, kostentraeger),
    onSuccess: (_data, { postid }) => {
      qc.invalidateQueries({ queryKey: ['postbuch', 'pins', postid] });
      qc.invalidateQueries({ queryKey: ['analyse'] });
    },
  });
}
