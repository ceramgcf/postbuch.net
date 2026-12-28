/**
 * lib/erinnerungstexte.js – Titel und Text der täglichen Erinnerungs-Pushes
 *
 * Reine Funktionen ohne DB-Zugriff. Datumswerte sind 'YYYY-MM-DD'-Strings und
 * lassen sich deshalb direkt vergleichen.
 */
import { formatDatum, formatEuro } from './datum.js';

/** @param {Array<{postid, akteid, faellig_am, aktion, post_betreff, akte_betreff}>} rows */
export function wiedervorlagenText(rows, heute) {
  if (rows.length === 1) {
    const w = rows[0];
    const betreff = w.post_betreff || w.akte_betreff || '';
    return {
      title: w.faellig_am < heute ? '⏰ Wiedervorlage überfällig' : '⏰ Wiedervorlage fällig',
      body: `${w.aktion.slice(0, 80)}${betreff ? ' · ' + betreff.slice(0, 50) : ''} (${w.postid || w.akteid})`,
    };
  }
  const ueberfaellig = rows.filter((r) => r.faellig_am < heute).length;
  return {
    title: `⏰ ${rows.length} Wiedervorlagen fällig`,
    body: ueberfaellig > 0
      ? `Davon ${ueberfaellig} überfällig – bitte erledigen oder verschieben`
      : 'Heute zu erledigen',
  };
}

/** @param {Array<{postid, betreff, offen, faelligkeit}>} rows */
export function zahlungenText(rows, heute, vorlaufTage) {
  if (rows.length === 1) {
    const r = rows[0];
    const ueberfaellig = r.faelligkeit < heute;
    return {
      title: ueberfaellig ? '💶 Zahlung überfällig' : '💶 Zahlung fällig',
      body: `${r.betreff || r.postid} · ${formatEuro(r.offen)} · fällig ${ueberfaellig ? 'seit' : 'am'} ${formatDatum(r.faelligkeit)}`,
    };
  }
  const summe = formatEuro(rows.reduce((acc, r) => acc + Number(r.offen || 0), 0));
  const ueberfaellig = rows.filter((r) => r.faelligkeit < heute).length;
  const zeitraum = vorlaufTage === 0 ? 'heute'
    : vorlaufTage === 1 ? 'bis morgen'
      : `in den nächsten ${vorlaufTage} Tagen`;
  return {
    title: `💶 ${rows.length} Rechnungen fällig`,
    body: ueberfaellig > 0
      ? `Insgesamt ${summe}, davon ${ueberfaellig} überfällig`
      : `Insgesamt ${summe} ${zeitraum}`,
  };
}
