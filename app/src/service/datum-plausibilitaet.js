/**
 * service/datum-plausibilitaet.js – Datumsfelder gegen das Geburtsdatum prüfen
 *
 * Auf Vordrucken mit Personenfeld (Rezept, Überweisung, Kassenbeleg) steht das
 * Geburtsdatum des Patienten oft näher am Blickfang als das eigentliche Datum.
 * Gerade kleinere Modelle übernehmen es dann als Rechnungs- oder Briefdatum. Ein
 * Dokumentdatum am oder vor dem Geburtstag der Person, um die es geht, ist sicher
 * falsch. Statt es zu speichern, nimmt die Prüfung ein plausibles
 * Bezugs-/Zahlungsdatum (bezahltAm) oder lässt das Feld leer; beides landet als
 * Reparatur im Dokument und schickt es in die Prüfung.
 *
 * Personen ohne Geburtsdatum: keine Prüfung.
 */

import pool from '../db.js';

// Fachblöcke mit Rechnungsdatum (Schema in prompts/classification-lxd.js).
const RECHNUNGS_BLOECKE = ['arztrechnung', 'handwerkerrechnung', 'generischeRechnung'];

const ISO = /^\d{4}-\d{2}-\d{2}$/;
const isoDatum = (v) => (typeof v === 'string' && ISO.test(v.slice(0, 10)) ? v.slice(0, 10) : null);

/**
 * Reine Prüfung, ändert `data` an Ort und Stelle.
 *
 * @param {object} data                   - KI-Ausgabe (nach pruefeUndRepariere)
 * @param {Map<string,string>} geburtstage - Kurzname → 'YYYY-MM-DD'
 * @returns {Array<{feld:string, regel:'GEBURTSDATUM', ergebnis:'korrigiert'|'genullt', roh:string, neu:?string}>}
 */
export function korrigiereDatenVorGeburt(data, geburtstage) {
  const reparaturen = [];
  if (!data || typeof data !== 'object' || !geburtstage?.size) return reparaturen;
  const pb = data.postbuch && typeof data.postbuch === 'object' ? data.postbuch : null;
  const block = RECHNUNGS_BLOECKE.map((k) => [k, data[k]]).find(([, v]) => v && typeof v === 'object');

  // Maßgeblich ist die behandelte Person, sonst der Adressat.
  const person = (block?.[1]?.behandeltePerson) || pb?.familienmitglied || null;
  const geburt = person ? isoDatum(geburtstage.get(person)) : null;
  if (!geburt) return reparaturen;

  const plausibel = (d) => { const x = isoDatum(d); return x && x > geburt ? x : null; };
  const ersatz = plausibel(pb?.bezahlStatus?.bezahltAm) || plausibel(block?.[1]?.bezahltAm);

  const pruefe = (obj, key, feld) => {
    const wert = isoDatum(obj?.[key]);
    if (!wert || wert > geburt) return;
    const roh = `${wert} liegt nicht nach dem Geburtsdatum der Person`;
    if (ersatz) {
      obj[key] = ersatz;
      reparaturen.push({ feld, regel: 'GEBURTSDATUM', ergebnis: 'korrigiert', roh: wert, neu: ersatz });
    } else {
      obj[key] = null;
      reparaturen.push({ feld, regel: 'GEBURTSDATUM', ergebnis: 'genullt', roh, neu: null });
    }
  };
  if (block) pruefe(block[1], 'rechnungsdatum', `${block[0]}.rechnungsdatum`);
  if (pb) pruefe(pb, 'briefdatum', 'postbuch.briefdatum');
  return reparaturen;
}

/** Wie korrigiereDatenVorGeburt, Geburtsdaten aus postbuch.mensch. */
export async function pruefeDatenGegenGeburtsdatum(data) {
  const r = await pool.query(
    'SELECT kurzname, geburtsdatum FROM postbuch.mensch WHERE geburtsdatum IS NOT NULL',
  );
  return korrigiereDatenVorGeburt(data, new Map(r.rows.map((z) => [z.kurzname, z.geburtsdatum])));
}
