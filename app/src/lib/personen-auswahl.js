/**
 * lib/personen-auswahl.js — Mehrfachauswahl von Personen als Filter
 *
 * Format im Query-String: kommagetrennte Kurznamen, optional ergänzt um
 * `_ohne` für „ohne Personenzuordnung“, z. B. `?personen=anna,ben,_ohne`.
 * Kurznamen (lib/kurzname.js) enthalten kein Komma und beginnen nie mit _ –
 * beides kann also nicht mit einem echten Kurznamen kollidieren.
 */
import { istGueltigerName, normalisiereNamen } from './kurzname.js';

export const PERSON_OHNE = '_ohne';

/**
 * @param {unknown} raw  Query-Wert
 * @returns {{namen:string[], ohne:boolean}|null}  null = kein Filter.
 *   Verglichen wird ohne Groß-/Kleinschreibung, siehe kleineNamen().
 */
export function parsePersonenAuswahl(raw) {
  if (typeof raw !== 'string' || !raw.trim()) return null;
  const namen = new Set();
  let ohne = false;
  for (const teil of raw.split(',')) {
    const t = normalisiereNamen(teil);
    if (t === PERSON_OHNE) ohne = true;
    else if (istGueltigerName(t) && !t.startsWith('_')) namen.add(t);
  }
  return { namen: [...namen], ohne };
}

/**
 * SQL-Ausdruck für `LOWER(spalte) = …`. Kleingeschrieben wird auf beiden Seiten
 * in der Datenbank, weil JavaScript einzelne Buchstaben (İ) anders behandelt.
 */
export function kleineNamen(paramNr) {
  return `ANY(ARRAY(SELECT LOWER(n) FROM unnest($${paramNr}::text[]) AS n))`;
}

/**
 * SQL-Bedingung „Spalte gehört zur Auswahl“. Hängt höchstens einen Parameter
 * an `params` an. Eine Auswahl ohne gültigen Eintrag trifft nichts.
 *
 * @param {string} spalte  z. B. 'p.familienmitglied'
 * @param {{namen:string[], ohne:boolean}|null} auswahl
 * @param {Array} params
 * @returns {string|null}  null = nicht filtern
 */
export function personenBedingung(spalte, auswahl, params) {
  if (!auswahl) return null;
  const teile = [];
  if (auswahl.ohne) teile.push(`NULLIF(${spalte}, '') IS NULL`);
  if (auswahl.namen.length) {
    params.push(auswahl.namen);
    teile.push(`LOWER(${spalte}) = ${kleineNamen(params.length)}`);
  }
  return teile.length ? `(${teile.join(' OR ')})` : 'FALSE';
}

/**
 * Akten haben keine eigene Person: Eine Akte gehört zu einer Person, sobald sie
 * ein Dokument dieser Person enthält, und gilt als „ohne Zuordnung“, wenn keins
 * ihrer Dokumente einer Person zugeordnet ist.
 *
 * @param {string} akteidSpalte  z. B. 'a.akteid'
 */
export function aktenPersonenBedingung(akteidSpalte, auswahl, params) {
  if (!auswahl) return null;
  const dokumente = (bedingung) => `SELECT 1 FROM postbuch.akte_dokument pa_ad
      JOIN postbuch.postbuch pa_p ON pa_p.postid = pa_ad.postid
     WHERE pa_ad.akteid = ${akteidSpalte} AND ${bedingung}`;
  const teile = [];
  if (auswahl.ohne) teile.push(`NOT EXISTS (${dokumente(`NULLIF(pa_p.familienmitglied, '') IS NOT NULL`)})`);
  if (auswahl.namen.length) {
    params.push(auswahl.namen);
    teile.push(`EXISTS (${dokumente(`LOWER(pa_p.familienmitglied) = ${kleineNamen(params.length)}`)})`);
  }
  return teile.length ? `(${teile.join(' OR ')})` : 'FALSE';
}
