/**
 * jobs/pipeline-wartezeit.js – Wie lange ein zurückgestellter Auftrag wartet.
 *
 * Eigenes Modul ohne Abhängigkeiten, damit die Regel ohne Datenbank testbar ist.
 */

export const WARTEZEITEN_MS = [60 * 1000, 10 * 60 * 1000, 60 * 60 * 1000];
export const KI_LAEDT_WARTEZEIT_MS = 60 * 1000;

/**
 * Nächste Zurückstellung eines Auftrags, dessen KI nicht antwortet.
 *
 * Richtet der Host-Agent gerade ein Modul ein (Download, Start oder Wechsel des
 * lokalen Modells), zählt der Versuch nicht: Der Download kann Stunden dauern,
 * und danach soll das Dokument innerhalb einer Minute drankommen. Mindestens 1
 * bleibt der Zähler, weil die Warteschlange daran erkennt, dass die Datei schon
 * in der Ablage liegt.
 */
export function naechsteZurueckstellung(versuchBisher, kiLaedt) {
  const bisher = versuchBisher || 0;
  if (kiLaedt) {
    return { versuch: Math.max(1, bisher), wartezeitMs: KI_LAEDT_WARTEZEIT_MS, grund: 'Lokale KI wird noch geladen' };
  }
  const versuch = bisher + 1;
  return { versuch, wartezeitMs: WARTEZEITEN_MS[Math.min(versuch, WARTEZEITEN_MS.length) - 1], grund: null };
}

/** Läuft gerade ein Modul-Auftrag des Host-Agenten? `lauf` aus leseLaufStatus(). */
export function richtetModulEin(lauf) {
  return lauf?.status === 'laeuft' && lauf.typ === 'module';
}
