/**
 * service/document-inserter.js — Typ-spezifische DB-Inserts
 *
 * Ersetzt: Switch-Node + 6 typ-spezifische Postgres-Insert-Nodes in n8n.
 * Führt nach dem Postbuch-Insert den passenden Detailtabellen-Insert durch.
 *
 * Erstattungsbescheid: wird asynchron nach dem Pipeline-Abschluss verarbeitet
 * über service/erstattungsbescheid.js.
 */

import pool from '../db.js';
import { processErstattungsbescheid } from './erstattungsbescheid.js';
import { appLog } from '../app-log.js';
import { toDate, toNumeric, toStr } from '../lib/coerce.js';
import { effektiveGruppe, istPflichtRechnung } from '../lib/taxonomie.js';
import * as tracker from '../jobs/tracker.js';
import { ergaenzeErkannteZahlung } from './rechnung-zahlung.js';
import { zieheNachBehandelterPerson } from './ablage-sollort.js';

const laufendeErstattungsbescheide = new Map();

/** Läuft der Fachjob dieses Bescheids noch (Abgleich, Kürzungszerlegung, Ablage)? */
export function laeuftErstattungsbescheid(postid) {
  return laufendeErstattungsbescheide.has(postid);
}

// ── Arztrechnung + Einzelpositionen ──────────────────────────────────────────

/**
 * Einreichungsbereich aus dem Rechnungsblock der KI, so wie er gespeichert wird.
 * @returns {{von: number|null, bis: number|null, unplausibel?: string}}
 */
export function leseEinreichungsseiten(ar) {
  const nVon = toNumeric(ar?.einreichungSeiteVon);
  const nBis = toNumeric(ar?.einreichungSeiteBis);
  let von = Number.isInteger(nVon) ? nVon : null;
  let bis = Number.isInteger(nBis) ? nBis : null;
  if (von != null && bis == null) bis = von;
  if (bis != null && von == null) von = bis;
  if (von != null && (von < 1 || bis < von)) return { von: null, bis: null, unplausibel: `${von}-${bis}` };
  return { von, bis };
}

async function insertArztrechnung(postid, data, client) {
  const ar = data.arztrechnung || {};
  const pb = data.postbuch || {};

  // Einreichungsseiten: von der KI gesetzt und bereits durch extract-validator.js
  // (SEITE) als einzelne Ganzzahlen formatgeprüft — hier nur noch die
  // Kombination der beiden Felder plausibilisieren. Eine einzelne gesetzte
  // Seite gilt als Einzelseite (von=bis); eine unplausible Kombination
  // (bis < von) wird sicherheitshalber verworfen statt geraten.
  const seiten = leseEinreichungsseiten(ar);
  if (seiten.unplausibel) {
    appLog('WARN', 'document-inserter',
      `Einreichungsseiten ${seiten.unplausibel} für ${postid} unplausibel, verwerfe (ganzes Dokument bleibt Fallback).`,
      { entity: 'postbuch', entityId: postid });
  }

  await client.query(
    `INSERT INTO arztrechnung
       (postid, typ, re_nr, rechnungsdatum, faelligkeit, bezahlt_am,
        name_arzt, behandelte_person, leistung, gesamtbetrag,
        iban, verwendungszweck, kontoinhaber,
        einreichung_seite_von, einreichung_seite_bis)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15)`,
    [
      postid,
      data.dokumentart,
      toStr(ar.reNr),
      toDate(ar.rechnungsdatum),
      toDate(ar.zahlungstermin),                     // faelligkeit ← zahlungstermin
      toDate(pb.bezahlStatus?.bezahltAm),
      toStr(ar.nameArzt),
      toStr(ar.behandeltePerson),
      toStr(ar.leistung),
      toNumeric(ar.gesamtbetrag),
      toStr(ar.iban),
      toStr(ar.verwendungszweck),
      toStr(ar.kontoinhaber),
      seiten.von,
      seiten.bis,
    ]
  );

  // Einzelpositionen
  const positionen = ar.einzelpositionen || [];
  for (let i = 0; i < positionen.length; i++) {
    const ep = positionen[i];
    await client.query(
      `INSERT INTO arztrechnung_einzelposition
         (postid, subid, behandlungs_datum, goa_goz_gebueh_pzn,
          leistung, begruendung, faktor, betrag, zusatzangaben)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [
        postid,
        i + 1,
        toDate(ep.behandlungsDatum || ep.Datum),
        toStr(ep.ziffer || ep.gotZiffer || ep.goäZiffer || ep.goaZiffer || ep.pzn),
        toStr(ep.leistung),
        toStr(ep.begründung || ep.begruendung),
        // Medikamente/Material haben oft weder GOT/PZN noch Faktor. NULL erhält
        // diese Information; nur ein ausdrücklich vorhandener Wert wird gespeichert.
        toNumeric(ep.faktor),
        toNumeric(ep.betrag),
        toStr(ep.zusatzangaben),
      ]
    );
    const belegzeilen = Array.isArray(ep.belegzeilen) ? ep.belegzeilen : [];
    for (let j = 0; j < belegzeilen.length; j++) {
      const bz = belegzeilen[j];
      await client.query(
        `INSERT INTO arztrechnung_belegzeile
           (postid, pos_subid, zeile, beleg, nummer, leistung, menge, einzelpreis, betrag)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
        [postid, i + 1, j + 1, toStr(bz.beleg), toStr(bz.nummer), toStr(bz.leistung),
          toNumeric(bz.menge), toNumeric(bz.einzelpreis), toNumeric(bz.betrag)]
      );
    }
  }
}

// ── Handwerkerrechnung ───────────────────────────────────────────────────────

async function insertHandwerkerrechnung(postid, data, client) {
  const hw = data.handwerkerrechnung || {};
  const pb = data.postbuch || {};

  await client.query(
    `INSERT INTO handwerkerrechnung
       (postid, re_nr, rechnungsdatum, leistungsdatum, leistungsjahr, faelligkeit, bezahlt_am,
        name_unternehmen, leistung, gesamtbetrag, lohnkosten,
        iban, verwendungszweck)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
    [
      postid,
      toStr(hw.reNr),
      toDate(hw.rechnungsdatum),
      toStr(hw.leistungsdatum),
      toNumeric(hw.leistungsjahr),
      toDate(hw.zahlungstermin),                     // faelligkeit ← zahlungstermin
      toDate(pb.bezahlStatus?.bezahltAm),
      toStr(hw.nameUnternehmen),
      toStr(hw.leistung),
      toNumeric(hw.gesamtbetrag),
      toNumeric(hw.lohnkosten),
      toStr(hw.iban),
      toStr(hw.verwendungszweck),
    ]
  );
}

// ── Generische Rechnung ──────────────────────────────────────────────────────

async function insertGenerischeRechnung(postid, data, client) {
  const gr = data.generischeRechnung || {};

  await client.query(
    `INSERT INTO generische_rechnung
       (postid, re_nr, rechnungsdatum, faelligkeit, gesamtbetrag,
        absender, bezahlt_am, iban, verwendungszweck, kontoinhaber)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,
    [
      postid,
      toStr(gr.reNr),
      toDate(gr.rechnungsdatum),
      toDate(gr.faelligkeit || gr.zahlungstermin),   // faelligkeit || zahlungstermin
      toNumeric(gr.gesamtbetrag),
      toStr(gr.absender),
      toDate(gr.bezahltAm),
      toStr(gr.iban),
      toStr(gr.verwendungszweck),
      toStr(gr.kontoinhaber),
    ]
  );
}

// ── Arztbericht ──────────────────────────────────────────────────────────────

async function insertArztbericht(postid, data, client) {
  const ab = data.arztbericht || {};

  await client.query(
    `INSERT INTO arztbericht
       (postid, behandelte_person, anlass, norm_befunde, pathologische_befunde)
     VALUES ($1,$2,$3,$4,$5)`,
    [
      postid,
      toStr(ab.behandeltePerson),
      toStr(ab.anlass),
      toStr(ab.normBefunde),
      toStr(ab.pathologischeBefunde),
    ]
  );
}

// ── Hauptfunktion ────────────────────────────────────────────────────────────

/**
 * Führt den typ-spezifischen Detail-Insert durch.
 * MUSS innerhalb derselben Transaktion wie der Postbuch-Insert aufgerufen werden,
 * oder mit einem eigenen Client, der die Transaktion verwaltet.
 *
 * @param {string}   postid        - PostID (P000000)
 * @param {object}   extractedData - LLM-Ergebnis
 * @param {object}   [client]      - Optional: pg Client für Transaktionen. Falls nicht übergeben, wird pool verwendet.
 */
export async function insert(postid, extractedData, client, korrekturAnweisung = '', options = {}) {
  const c = client || pool;
  if (!extractedData.lebensbereich || !extractedData.dokumentart) {
    throw new Error(`L×D-Einordnung fehlt für ${postid}`);
  }

  const gruppe = await effektiveGruppe(extractedData.lebensbereich, extractedData.dokumentart, c);
  if (gruppe === 'arztrechnung') {
    await insertArztrechnung(postid, extractedData, c);
    return ergaenzeErkannteZahlung(c, postid);
  }
  if (gruppe === 'erstattungsbescheid') {
    if (options.deferErstattungsbescheid) {
      return { erstattungsbescheidAusstehend: true };
    }
    starteErstattungsbescheidVerarbeitung(postid, korrekturAnweisung).catch(() => {});
    return { erstattungsbescheidAusstehend: true };
  }
  if (gruppe === 'handwerker') {
    await insertHandwerkerrechnung(postid, extractedData, c);
    return ergaenzeErkannteZahlung(c, postid);
  }
  if (gruppe === 'arztbericht') return insertArztbericht(postid, extractedData, c);
  if (extractedData.istRechnung || istPflichtRechnung(extractedData.dokumentart)) {
    await insertGenerischeRechnung(postid, extractedData, c);
    // Von der KI erkannte Zahlung („bereits bezahlt am …“) mit Betrag führen.
    return ergaenzeErkannteZahlung(c, postid);
  }
}

/**
 * Startet den bewusst separaten Fachjob erst nach einem ggf. offenen DB-Commit.
 * `opts.modelTier` reicht die manuelle Modellstufe einer Wiederverarbeitung durch.
 */
export function starteErstattungsbescheidVerarbeitung(postid, korrekturAnweisung = '', opts = {}) {
    if (laufendeErstattungsbescheide.has(postid)) {
      return laufendeErstattungsbescheide.get(postid);
    }
    // Läuft bewusst nicht im Haupt-Pipeline-Job mit (der ist zu diesem Zeitpunkt
    // bereits "fertig" gemeldet) — sondern als eigener, im Job-Log sichtbarer
    // Hintergrundjob, damit ein Nutzer der auf ein frisch "fertiges" EB-Dokument
    // klickt sieht, dass der Matching-Fachblock noch aussteht statt einfach zu fehlen.
    const jobId = tracker.create('eb-matching', `Erstattungsbescheid-Abgleich ${postid}`, 0, false);
    const lauf = processErstattungsbescheid(postid, korrekturAnweisung, opts).then(async (result) => {
      // Die behandelten Personen stehen erst jetzt fest; bei Ablage nach
      // behandelter Person kann sich der Personenordner dadurch ändern. Der
      // Job gilt erst als fertig, wenn die Datei an ihrem Sollort liegt.
      tracker.setStep(jobId, 0, 'Ablageort wird angepasst');
      await zieheNachBehandelterPerson(postid);
      tracker.complete(jobId, { postid, betreff: result?.matchingSummary || null });
      return result;
    }).catch(err => {
      console.error(`[document-inserter] EB-Verarbeitung fehlgeschlagen für ${postid}: ${err.message}`);
      appLog('ERROR', 'document-inserter', `EB-Verarbeitung fehlgeschlagen für ${postid}: ${err.message}`, { entity: 'postbuch', entityId: postid });
      tracker.fail(jobId, err.message);
      throw err;
    }).finally(() => {
      laufendeErstattungsbescheide.delete(postid);
    });
    laufendeErstattungsbescheide.set(postid, lauf);
    return lauf;
}
