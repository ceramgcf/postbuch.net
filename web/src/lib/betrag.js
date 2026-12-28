/**
 * lib/betrag.js – Zahlen aus Eingabefeldern lesen
 */

export const ZAHL_UNGUELTIG = 'Bitte eine gültige Zahl eingeben, z. B. 1.234,56.';

/**
 * Nimmt „1.234,56“, „1234,56“, „1234.56“ und „1.234“ (Tausenderpunkt) an.
 * @returns {number|null} null bei leerer, NaN bei unlesbarer Eingabe
 */
export function leseZahl(text) {
  const s = String(text ?? '').replace(/[\s€%]/g, '').replace(/^−/, '-');
  if (s === '') return null;
  if (/^[+-]?(?:\d+|[1-9]\d{0,2}(?:\.\d{3})+),\d+$/.test(s)) {
    return Number(s.replaceAll('.', '').replace(',', '.'));
  }
  if (/^[+-]?[1-9]\d{0,2}(?:\.\d{3})+$/.test(s)) return Number(s.replaceAll('.', ''));
  return /^[+-]?\d+(?:\.\d+)?$/.test(s) ? Number(s) : NaN;
}
