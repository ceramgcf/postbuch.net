/**
 * lib/girocode.js – Überweisungsdaten aus einem GiroCode (EPC-QR, EPC069-12)
 *
 * Ein GiroCode trägt die Überweisungsdaten maschinenlesbar und mit Prüfziffer.
 * Steht auf einer Rechnung genau einer, sind seine Daten verlässlicher als das,
 * was die KI aus dem gedruckten Text liest. Bei mehreren verschiedenen Codes
 * ist unklar, welcher gemeint ist; dann bleibt es bei der KI-Lesung.
 *
 * Aufbau (eine Angabe je Zeile):
 *   1 BCD · 2 Version 001/002 · 3 Zeichensatz 1–8 · 4 SCT · 5 BIC (optional)
 *   6 Name des Empfängers · 7 IBAN · 8 Betrag „EUR12.34“ (optional)
 *   9 Purpose-Code (optional) · 10 strukturierte Referenz (RF…, optional)
 *   11 Verwendungszweck als Text (optional) · 12 Hinweis an den Zahler (optional)
 */

import { toNumeric } from './coerce.js';

// Feste Länge je Land (IBAN-Register). Für nicht aufgeführte Länder zählt nur
// die Prüfziffer.
const IBAN_LAENGE = {
  AD: 24, AT: 20, BE: 16, BG: 22, CH: 21, CY: 28, CZ: 24, DE: 22, DK: 18, EE: 20,
  ES: 24, FI: 18, FR: 27, GB: 22, GR: 27, HR: 21, HU: 28, IE: 22, IS: 26, IT: 27,
  LI: 21, LT: 20, LU: 20, LV: 21, MC: 27, MT: 31, NL: 18, NO: 15, PL: 28, PT: 25,
  RO: 24, SE: 24, SI: 19, SK: 24, SM: 27, VA: 22,
};

/** IBAN-Prüfziffer nach ISO 13616 (Modulo 97) und Länge je Land. */
export function istGueltigeIban(iban) {
  if (typeof iban !== 'string') return false;
  const s = iban.replace(/\s+/g, '').toUpperCase();
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{11,30}$/.test(s)) return false;
  const laenge = IBAN_LAENGE[s.slice(0, 2)];
  if (laenge && s.length !== laenge) return false;
  const umgestellt = s.slice(4) + s.slice(0, 4);
  let rest = 0;
  for (const z of umgestellt) {
    const wert = z >= 'A' && z <= 'Z' ? String(z.charCodeAt(0) - 55) : z;
    for (const ziffer of wert) rest = (rest * 10 + Number(ziffer)) % 97;
  }
  return rest === 1;
}

/**
 * Leert IBANs im KI-Ergebnis, die Länge oder Prüfziffer nicht bestehen. Eine
 * verlesene IBAN ist schlimmer als keine: Sie sieht richtig aus und landet in
 * der Überweisung. Es wird nicht noch einmal gelesen; ein GiroCode auf der
 * Rechnung füllt das Feld danach (uebernehmeGirocode).
 *
 * @param {object} extractedData  KI-Ergebnis, wird an Ort und Stelle geändert
 * @returns {string[]}  Blöcke, deren IBAN geleert wurde
 */
export function leereUngueltigeIbans(extractedData) {
  const geleert = [];
  for (const { block } of Object.values(ZIELE)) {
    const b = extractedData?.[block];
    if (!b || typeof b !== 'object' || b.iban == null || b.iban === '') continue;
    if (istGueltigeIban(b.iban)) continue;
    b.iban = null;
    geleert.push(block);
  }
  return geleert;
}

/**
 * Zerlegt den Inhalt eines GiroCodes.
 * @param {string} inhalt
 * @returns {{ iban: string, bic: string|null, name: string|null, betrag: number|null,
 *             verwendungszweck: string|null } | null}  null bei ungültigem Code
 */
export function parseGirocode(inhalt) {
  if (typeof inhalt !== 'string') return null;
  const z = inhalt.split(/\r?\n/).map((t) => t.trim());
  if (z[0] !== 'BCD' || !['001', '002'].includes(z[1]) || z[3] !== 'SCT') return null;

  const iban = (z[6] || '').replace(/\s+/g, '').toUpperCase();
  if (!istGueltigeIban(iban)) return null;

  let betrag = null;
  const b = /^EUR(\d{1,9}(?:\.\d{1,2})?)$/.exec(z[7] || '');
  if (b) {
    const n = Number(b[1]);
    if (n > 0) betrag = n;
  }

  // Strukturierte Referenz und Freitext schließen sich laut Standard aus.
  const verwendungszweck = z[9] || z[10] || null;

  return {
    iban,
    bic: z[4] || null,
    name: z[5] || null,
    betrag,
    verwendungszweck,
  };
}

// Rechnungstabelle → Block im KI-Ergebnis und die Felder, die der Code füllt.
// Die Handwerkerrechnung kennt keinen Kontoinhaber; ihr Unternehmensname bleibt
// bei der KI-Lesung, weil der Empfänger im Code auch ein Abrechnungsdienst sein kann.
const ZIELE = {
  arztrechnung:        { block: 'arztrechnung',       kontoinhaber: true },
  handwerkerrechnung:  { block: 'handwerkerrechnung', kontoinhaber: false },
  generische_rechnung: { block: 'generischeRechnung', kontoinhaber: true },
};

/**
 * Übernimmt die Überweisungsdaten aus dem GiroCode in das KI-Ergebnis, wenn das
 * Dokument eine Rechnung ist und genau ein gültiger GiroCode darauf steht
 * (derselbe Code mehrfach, etwa auf Rechnung und Durchschrift, zählt als einer).
 *
 * IBAN, Kontoinhaber und Verwendungszweck ersetzen die KI-Lesung. Der Betrag
 * füllt nur einen fehlenden Rechnungsbetrag: Der Code nennt den Zahlbetrag, und
 * der kann nach Abschlag oder Gutschrift vom Rechnungsbetrag abweichen.
 *
 * @param {object} extractedData  KI-Ergebnis, wird an Ort und Stelle geändert
 * @param {string|null} zielTabelle  arztrechnung | handwerkerrechnung | generische_rechnung
 * @param {Array<{typ: string, inhalt: string}>|null} qrCodes
 * @returns {string[]}  übernommene Felder (leer, wenn nichts übernommen wurde)
 */
export function uebernehmeGirocode(extractedData, zielTabelle, qrCodes) {
  const ziel = ZIELE[zielTabelle];
  if (!ziel || !extractedData || !Array.isArray(qrCodes)) return [];

  const inhalte = new Set(qrCodes.filter((q) => q?.typ === 'girocode').map((q) => q.inhalt));
  if (inhalte.size !== 1) return [];
  const code = parseGirocode([...inhalte][0]);
  if (!code) return [];

  const block = extractedData[ziel.block] ||= {};
  const uebernommen = [];
  const setze = (feld, wert) => {
    if (wert == null || wert === '') return;
    block[feld] = wert;
    uebernommen.push(feld);
  };

  setze('iban', code.iban);
  if (ziel.kontoinhaber) setze('kontoinhaber', code.name);
  setze('verwendungszweck', code.verwendungszweck);
  if (code.betrag != null && !(toNumeric(block.gesamtbetrag) > 0)) setze('gesamtbetrag', code.betrag);

  return uebernommen;
}
