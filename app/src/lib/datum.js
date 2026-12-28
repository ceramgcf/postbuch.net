/**
 * lib/datum.js – Kalendertag und Anzeigeformate für Datum und Betrag
 *
 * „Heute“ ist der Kalendertag in Europe/Berlin, wie bei Cron und DB-Sitzung.
 * toISOString() liegt zwischen Mitternacht und 1 bzw. 2 Uhr noch auf dem
 * UTC-Vortag und taugt deshalb nicht dafür.
 */

const TAG_FORMAT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit', day: '2-digit',
});

/** Kalendertag in Europe/Berlin als 'YYYY-MM-DD'. */
export function heuteISO(zeitpunkt = new Date()) {
  return TAG_FORMAT.format(zeitpunkt);
}

/** Kalendertag in `tage` Tagen als 'YYYY-MM-DD'. */
export function heutePlusTageISO(tage, zeitpunkt = new Date()) {
  const d = new Date(`${heuteISO(zeitpunkt)}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + tage);
  return d.toISOString().slice(0, 10);
}

/** 'YYYY-MM-DD…' als 'TT.MM.JJJJ'; alles andere bleibt unverändert, leer wird ''. */
export function formatDatum(wert) {
  if (!wert) return '';
  const m = String(wert).match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]}` : String(wert);
}

/** Betrag in Euro als '1.234,50 €'; ohne gültige Zahl ''. */
export function formatEuro(betrag) {
  if (betrag == null || betrag === '') return '';
  const n = Number(betrag);
  if (!Number.isFinite(n)) return '';
  return `${n.toLocaleString('de-DE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} €`;
}
