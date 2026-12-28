/**
 * lib/kurzname.js — Regel für Kurz- und Anmeldenamen
 *
 * Der Kurzname ist zugleich Ordnername und Textverknüpfung zu Dokumenten, der
 * Personenfilter trennt mehrere durch Komma. Erlaubt sind deshalb Buchstaben
 * (auch Umlaute, ß und Akzente), Ziffern, Punkt, Binde- und Unterstrich.
 */

const NAME_RE = /^[\p{Script=Latin}0-9_.-]{1,64}$/u;

/**
 * Einheitliche Schreibweise: Manche Geräte liefern „ü“ als u plus Trema. Ohne
 * NFC wären das zwei verschiedene Namen, die gleich aussehen.
 */
export function normalisiereNamen(wert) {
  return String(wert ?? '').normalize('NFC').trim();
}

export function istGueltigerName(name) {
  return NAME_RE.test(name);
}

/**
 * @param {string} name  bereits normalisiert
 * @param {string} feld  z. B. 'Kurzname'
 * @returns {string|null} Grund der Ablehnung oder null
 */
export function namensFehler(name, feld) {
  if (!name) return `${feld} fehlt.`;
  if (name.length > 64) return `${feld} ist zu lang (höchstens 64 Zeichen).`;
  if (/\s/.test(name)) return `${feld} darf keine Leerzeichen enthalten.`;
  if (!istGueltigerName(name)) {
    return `${feld} darf nur Buchstaben (auch Umlaute), Ziffern, Punkt, Binde- und Unterstrich enthalten.`;
  }
  return null;
}
