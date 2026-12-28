/**
 * service/erstattungsbescheid.js — Erstattungsbescheid-Verarbeitung
 *
 * Ersetzt: n8n-Workflow "Handling Erstattungsbescheide" (26 Nodes → 1 Funktion).
 *
 * Ablauf:
 *   1. PDF laden (via document-retriever)
 *   2. LLM-Analyse mit buildEbParsePrompt(patients, aktiveProfile) (Modellklasse 'mittel')
 *   3. Rechnungszuordnung (Matching auf arztrechnung-Tabelle)
 *   4. DB-Insert (erstattungsbescheid + erstattungsbescheid_einzelposition)
 *   5. Kürzungen erkennen, bei Bedarf KI-Matching (Modellklasse 'schwierig')
 *   6. Abrechnungsperioden-Vervollständigung prüfen
 *   7. Discord-Nachricht
 */

import pool from '../db.js';
import { loadDynamicSettings } from '../config.js';
import { leseDokument, resolveKlassenModell, buildCostMap, calculateCost, parseJsonFromText, summeKosten } from '../lib/llm.js';
import * as discord from '../lib/discord.js';
import { retrieveDocument } from './document-retriever.js';
import { buildEbParsePrompt } from '../prompts/erstattungsbescheid.js';
import { BESCHEID_SCHEMA } from '../prompts/antwort-schemas.js';
import { zerlegeKuerzungen } from './kuerzung-zerlegung.js';
import { uiLog } from '../log.js';
import { appLog } from '../app-log.js';
import { sendPushToAllUsers } from '../lib/webpush.js';
import { toDate, toNumeric } from '../lib/coerce.js';
import { formatDatum, formatEuro } from '../lib/datum.js';
import { gleichePersonAb } from '../lib/personen-abgleich.js';
import { bewertePeriodenNachBescheid, setzeBescheidwirkungZurueck, sperreZuordnungFuerBescheid, sperrePeriodenFuerBescheid } from './periodenabschluss.js';
import { sperreBescheidzuordnung } from './perioden-sperre.js';
import { ladeAbrechnungsPatienten } from './mensch-perioden.js';

// ── Hilfsfunktionen ──────────────────────────────────────────────────────────
// toDate/toNumeric lagen hier als byte-identische Kopie aus document-inserter.js.
// Beide sind jetzt in lib/coerce.js zusammengeführt und dabei gehärtet worden
// (deutsche Zahlnotation, Infinity, echte Kalenderprüfung).

/**
 * Prüft die minimale Struktur, die der EB-Fachschritt vor seiner atomaren
 * Rücknahme braucht. Eine JSON-Antwort kann syntaktisch korrekt und trotzdem
 * so falsch geformt sein, dass der spätere Kürzungs-/Discord-Schritt erst nach
 * dem Verlust der alten Periodenwirkung scheitert.
 */
/** Text der Matching-Zusammenfassung, z. B. „2/3 Positionen zugeordnet (1 ohne Rechnung)“. */
export function matchingZusammenfassung(zugeordnet, gesamt) {
  const ohne = gesamt - zugeordnet;
  return `${zugeordnet}/${gesamt} Positionen zugeordnet` + (ohne > 0 ? ` (${ohne} ohne Rechnung)` : '');
}

export function validateEbData(ebData) {
  if (!ebData || typeof ebData !== 'object' || Array.isArray(ebData)) {
    throw new Error('Erstattungsbescheid-Antwort ist kein JSON-Objekt. Bitte Dokument erneut prüfen.');
  }
  if (!Array.isArray(ebData.einzelpositionen)) {
    throw new Error('Erstattungsbescheid enthält keine gültige Einzelpositionsliste. Bitte Dokument erneut prüfen.');
  }
  if (ebData.hinweise != null && typeof ebData.hinweise !== 'string') {
    throw new Error('Erstattungsbescheid enthält ungültige Hinweise. Bitte Dokument erneut prüfen.');
  }
  if (ebData.erkanntesProfil != null && typeof ebData.erkanntesProfil !== 'string') {
    throw new Error('Erstattungsbescheid enthält ein ungültiges erkanntes Profil. Bitte Dokument erneut prüfen.');
  }
  for (const [index, ep] of ebData.einzelpositionen.entries()) {
    if (!ep || typeof ep !== 'object' || Array.isArray(ep)) {
      throw new Error(`Erstattungsbescheid-Position ${index + 1} ist ungültig. Bitte Dokument erneut prüfen.`);
    }
    if (ep.kuerzungen != null && !Array.isArray(ep.kuerzungen)) {
      throw new Error(`Kürzungen der Bescheidposition ${index + 1} sind ungültig. Bitte Dokument erneut prüfen.`);
    }
    for (const [kuerzungIndex, kuerzung] of (ep.kuerzungen || []).entries()) {
      if (!kuerzung || typeof kuerzung !== 'object' || Array.isArray(kuerzung)) {
        throw new Error(`Kürzung ${index + 1}/${kuerzungIndex + 1} ist ungültig. Bitte Dokument erneut prüfen.`);
      }
      if (kuerzung.begruendung != null && typeof kuerzung.begruendung !== 'string') {
        throw new Error(`Begründung der Kürzung ${index + 1}/${kuerzungIndex + 1} ist ungültig. Bitte Dokument erneut prüfen.`);
      }
    }
  }
}

/**
 * Matched EB-Einzelpositionen gegen eingereichte Arztrechnungen.
 * Repliziert die n8n-Code-Node "MatchToInvoices".
 *
 * Eine Rechnung, die jünger ist als der Bescheid (`ebData.bescheiddatum`), kann
 * dort nicht abgerechnet sein und ist kein Kandidat. Fehlt eines der beiden
 * Daten, entscheidet das Datum nicht mit.
 *
 * `ausgeschlossen(positionsIndex, rechnung)` nimmt einzelne Paare aus der Wahl,
 * bevor zugeordnet wird; die Position kann dann eine andere Rechnung treffen.
 *
 * `protokollieren: false` unterdrückt die Warnungen (Vorschläge beim Lesen).
 *
 * Liefert nur die Zuordnung Position → Rechnung. Welche Abrechnungsperioden
 * daraus abgeschlossen werden, entscheidet allein `service/periodenabschluss.js`
 * anhand der gespeicherten Zuordnungen.
 */
export function matchToInvoices(ebData, submittedInvoices, postid, { protokollieren = true, ausgeschlossen = null } = {}) {
  const eps = ebData.einzelpositionen || [];
  const bescheiddatum = toDate(ebData.bescheiddatum);
  const matchResults = [];
  const usedInvoices = new Set();

  for (let i = 0; i < eps.length; i++) {
    const ep = eps[i];
    const person = ep.behandeltePerson;
    const epBezugsdatum = toDate(ep.bezugsdatum);
    // Kein `|| 0`: ein unlesbarer Betrag ist NICHT null Euro. Vorher reichte
    // toNumeric den Rohstring durch und der Vergleich unten wurde zu NaN — es kam
    // schlicht kein Treffer zustande. Mit einer 0 würde stattdessen eine
    // Null-Euro-Rechnung als Treffer gelten.
    const epBetrag = toNumeric(ep.rechnungsbetrag);

    // Kandidaten: gleiche Person, ähnlicher Betrag, noch nicht zugeordnet,
    // Rechnungsdatum nicht nach dem Bescheiddatum (beide als YYYY-MM-DD)
    const candidates = epBetrag == null ? [] : submittedInvoices.filter(inv =>
      !usedInvoices.has(inv.postid) &&
      inv.behandelte_person === person &&
      Math.abs(toNumeric(inv.gesamtbetrag) - epBetrag) < 0.01 &&
      !(bescheiddatum && toDate(inv.rechnungsdatum) > bescheiddatum) &&
      !ausgeschlossen?.(i, inv)
    );
    if (epBetrag == null && protokollieren) {
      console.warn(`[eb] ${postid}: Rechnungsbetrag der Position ${i + 1} unlesbar (${JSON.stringify(ep.rechnungsbetrag)}) — keine Zuordnung möglich`);
      appLog('WARN', 'erstattungsbescheid',
        `${postid}: Rechnungsbetrag Position ${i + 1} unlesbar — Position bleibt unzugeordnet`,
        { entity: 'postbuch', entityId: postid });
    }

    let matched = null;

    if (candidates.length === 1) {
      matched = candidates[0];
    } else if (candidates.length > 1) {
      // Bei mehreren Kandidaten zuerst versuchen, über ein belastbares
      // Bezugsdatum genau eine Rechnung als nächste auszuweisen.
      const alleKandidatenMitDatum = candidates.every((candidate) => candidate.rechnungsdatum);
      // Postid-Fallback erst, wenn das Bezugsdatum keine eindeutige Wahl
      // liefert (fehlt komplett, fehlt bei einem Kandidaten, oder mehrere
      // Kandidaten sind gleich nah dran). Bewusst nachrangig zum Datum, und
      // nur vertretbar, weil identischer Betrag + identische Person i. d. R.
      // eine baugleiche Rechnung bedeutet: welche der beiden zuerst
      // "verbraucht" wird, ist fachlich beliebig — die andere greift beim
      // nächsten Bescheid. Fallback wählt deterministisch die niedrigste
      // Postid (= älteste Erfassung) unter den verbleibenden Kandidaten.
      let fallbackGrund = null;
      if (epBezugsdatum && alleKandidatenMitDatum) {
        const epDate = new Date(epBezugsdatum);
        const scored = candidates.map((candidate) => ({
          candidate,
          distance: candidate.rechnungsdatum
            ? Math.abs(new Date(candidate.rechnungsdatum) - epDate)
            : Infinity,
        })).sort((a, b) => a.distance - b.distance);
        const bestDistance = scored[0].distance;
        const naechste = scored.filter((entry) => entry.distance === bestDistance);
        if (naechste.length === 1 && Number.isFinite(bestDistance)) {
          matched = naechste[0].candidate;
        } else {
          fallbackGrund = naechste.length > 1 ? 'gleich nahes Bezugsdatum' : 'kein eindeutiges Rechnungsdatum';
          matched = naechste.map((entry) => entry.candidate)
            .sort((a, b) => a.postid.localeCompare(b.postid))[0];
        }
      } else {
        fallbackGrund = epBezugsdatum ? 'Kandidaten ohne vollständiges Rechnungsdatum' : 'kein Bezugsdatum';
        matched = candidates.slice().sort((a, b) => a.postid.localeCompare(b.postid))[0];
      }
      if (fallbackGrund && protokollieren) {
        appLog('WARN', 'erstattungsbescheid',
          `${postid}: Position ${i + 1} per Postid-Fallback zugeordnet (gleicher Betrag, ${fallbackGrund}) — bitte stichprobenhaft prüfen`,
          { entity: 'postbuch', entityId: postid });
      }
    }

    if (matched) {
      usedInvoices.add(matched.postid);
    }

    matchResults.push({
      subid: i + 1,
      belegNr: ep.belegNr,
      behandeltePerson: person,
      kostenart: ep.kostenart,
      bezugsdatum: epBezugsdatum,
      rechnungsbetrag: toNumeric(ep.rechnungsbetrag),
      erstattungsbetrag: toNumeric(ep.erstattungsbetrag),
      kuerzungsbetrag: toNumeric(ep.kuerzungsbetrag),
      kuerzungen: ep.kuerzungen || [],
      arz_postid: matched?.postid || null,
    });
  }

  return matchResults;
}

// ── Hauptfunktion ────────────────────────────────────────────────────────────

// Modellstufen, die eine Wiederverarbeitung fest vorgeben kann (routes/actions.js).
const EB_MODELLSTUFEN = new Set(['leicht', 'mittel', 'schwierig', 'large']);

/**
 * Verarbeitet einen Erstattungsbescheid vollständig.
 *
 * @param {string} postid              - PostID des Erstattungsbescheids in postbuch
 * @param {string} [korrekturAnweisung] - Optionale Korrektur-/Hinweistexte bei Wiederverarbeitung
 * @param {object} [opts]
 * @param {string} [opts.modelTier]     - Manuelle Modellstufe der Wiederverarbeitung; gilt auch
 *                                        für das Auslesen des Bescheids ('auto'/leer = 'mittel')
 */
export async function processErstattungsbescheid(postid, korrekturAnweisung = '', { modelTier = null } = {}) {
  const settings = await loadDynamicSettings();
  let client;

  try {
    appLog('INFO', 'erstattungsbescheid', `EB-Verarbeitung gestartet: ${postid}`, { entity: 'postbuch', entityId: postid });

    // ─── 1. PDF laden + Patientengruppe festlegen ───
    const { pdf } = await retrieveDocument(postid);
    const bescheidResult = await pool.query(
      `SELECT lebensbereich = 'tier' AS ist_tier FROM postbuch WHERE postid = $1`,
      [postid],
    );
    if (!bescheidResult.rowCount) throw new Error(`Erstattungsbescheid ${postid} nicht gefunden`);
    const istTier = bescheidResult.rows[0].ist_tier;

    // ─── 2. LLM-Analyse mit dynamisch befülltem EB-Parse-Prompt ───
    // EB kann auf historische Daten Bezug nehmen → ALLE Personen (auch archivierte),
    // dazu Abgewählte mit noch eingereichter Periode (letzter Bescheid nach Kündigung).
    const ebPersonen = await ladeAbrechnungsPatienten((sql, params) => pool.query(sql, params), { istTier });
    const aktiveProfileResult = await pool.query(
      `SELECT id, name, kostentraeger, profiltext
       FROM postbuch.kostentraeger_profil
       WHERE aktiv = true
       ORDER BY id`
    );
    const aktiveProfile = aktiveProfileResult.rows;
    const ebParsePromptBase = buildEbParsePrompt(ebPersonen, aktiveProfile);
    const ebParsePrompt = korrekturAnweisung
      ? `### KORREKTUR-ANWEISUNGEN VOM BENUTZER ###\n${korrekturAnweisung}\n\n` + ebParsePromptBase
      : ebParsePromptBase;
    // Modell aus Settings: "Mittel"-Modell (wie für mittelschwere Dokumente konfiguriert).
    // Hat der Nutzer die Wiederverarbeitung mit einer festen Modellstufe angestoßen,
    // gilt diese Wahl auch hier – sonst läse ein schwächeres Modell den Bescheid aus
    // als das, das der Nutzer für das Dokument ausdrücklich bestimmt hat.
    const costMap = buildCostMap(settings);
    const ebKlasse = EB_MODELLSTUFEN.has(modelTier) ? modelTier : 'mittel';
    // Vollständige Angabe übergeben: Der Modellname allein verliert bei eigenen
    // Providern (z. B. lokale KI) die Provider-Zuordnung.
    const ebParseRef = resolveKlassenModell(ebKlasse, settings);
    const ebParseModel = ebParseRef.model;
    // leseDokument bereitet den Bescheid passend zum Provider auf (PDF, Bilder
    // oder Textebene); nicht jeder Provider nimmt ein PDF entgegen.
    const llmResult = await leseDokument([ebParseRef], pdf, ebParsePrompt, { jsonMode: true, jsonSchema: BESCHEID_SCHEMA }, settings, {
      kategorie: 'erstattungsbescheid', entity: 'postbuch', entityId: postid, correlationId: postid,
    });
    if (llmResult.abgeschnitten) {
      throw new Error('Bescheid-Auslesung am Ausgabelimit des Modells abgeschnitten');
    }
    const ebData = parseJsonFromText(llmResult.text);
    const ebTokensIn  = llmResult.tokensIn;
    const ebTokensOut = llmResult.tokensOut;
    const ebCostUsd   = calculateCost(ebParseModel, ebTokensIn, ebTokensOut, costMap);

    validateEbData(ebData);

    // Das Matching vergleicht Personen exakt über den Kurznamen — eine Schreib-
    // variante der KI ließe die Position sonst ohne Rechnung stehen.
    const ebPatienten = ebPersonen.map((p) => ({ kurzname: p.kurzname, anzeigename: p.vollname }));
    for (const [index, ep] of ebData.einzelpositionen.entries()) {
      const ergebnis = gleichePersonAb(ep.behandeltePerson, ebPatienten);
      if (ergebnis.art === 'verworfen') {
        appLog('WARN', 'erstattungsbescheid',
          `${postid}: behandelte Person "${String(ep.behandeltePerson).slice(0, 80)}" der Position ${index + 1} ist keinem Patienten eindeutig zuzuordnen`,
          { entity: 'postbuch', entityId: postid });
      }
      ep.behandeltePerson = ergebnis.kurzname;
    }

    appLog('INFO', 'erstattungsbescheid', `EB geparst: ${ebData.kostentraeger}, Erstattung=${ebData.erstattungsbetrag}€, ${(ebData.einzelpositionen || []).length} Positionen`, {
      entity: 'postbuch', entityId: postid,
    });

    // Die alte Bescheidwirkung darf erst zurückgenommen werden, wenn die
    // fachlichen Minimaldaten der neuen Analyse belastbar sind. Andernfalls
    // würde eine formal parsebare, aber unbrauchbare LLM-Antwort (z. B. ohne
    // Kostenträger oder Positionsliste) eine zuvor korrekte Periodenwirkung
    // entfernen und den Nutzer unnötig in einen Recovery-Zustand bringen.
    const kostentraeger = ebData.kostentraeger;
    if (!['PKV', 'Beihilfe'].includes(kostentraeger)) {
      throw new Error(`Erstattungsbescheid enthält keinen gültigen Kostenträger: ${String(kostentraeger)}`);
    }
    if (istTier && kostentraeger !== 'PKV') {
      throw new Error('Ein Tier-PKV-Erstattungsbescheid darf nur den Kostenträger PKV enthalten.');
    }

    // Vom LLM gemeldetes Profil nur übernehmen, wenn es tatsächlich unter den
    // aktiven Profilen war, die im Prompt standen (kein Vertrauen auf freien Text).
    const erkanntesProfilName = typeof ebData.erkanntesProfil === 'string' ? ebData.erkanntesProfil : null;
    const erkanntesProfil = erkanntesProfilName
      ? aktiveProfile.find((p) => p.name === erkanntesProfilName) || null
      : null;

    // ─── 3.–5. + 7. Zuordnung und Periodenwirkung (eine Transaktion) ───
    // Rücknahme der alten Wirkung, Laden der eingereichten Rechnungen,
    // Matching, Speichern der Positionen und Periodenbewertung bilden einen
    // atomaren Block unter der Bescheidzuordnungs-Sperre des Kostenträgers
    // (service/perioden-sperre.js). Gleichzeitig eintreffende Bescheide
    // desselben Kostenträgers laufen dadurch strikt nacheinander durch diesen
    // Block: Der zweite sieht die Abschlüsse und Restperioden des ersten und
    // kann eine bereits abgerechnete Rechnung nicht noch einmal belegen. Der
    // Block enthält bewusst keinen KI-Aufruf und hält die Sperre nur kurz.
    // Bei einer Wiederverarbeitung steht so nach der Rücknahme wieder der
    // ungeteilte Rechnungsbestand für das Matching bereit.
    const ruecknahmeGrund = korrekturAnweisung ? 'wiederverarbeitung-mit-korrektur' : 'wiederverarbeitung';
    let matchResults;
    let matchingSummary;
    let periodenBewertung;
    for (let versuch = 1; ; versuch++) {
      client = await pool.connect();
      try {
        await client.query('BEGIN');
        ({ matchResults, matchingSummary, periodenBewertung } = await ordneBescheidZu(client, {
          postid, ebData, kostentraeger, istTier, ruecknahmeGrund,
          ebParseModel, ebTokensIn, ebTokensOut, ebCostUsd, erkanntesProfil,
        }));
        await client.query('COMMIT');
        break;
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        // Eine Verklemmung mit einem Weg außerhalb der Sperrhierarchie (z. B.
        // Ersetzen einer Arztrechnung) bricht PostgreSQL atomar ab. Der Block
        // liest alles neu und darf deshalb gefahrlos wiederholt werden.
        if (!['40P01', '40001'].includes(err.code) || versuch >= 3) throw err;
        appLog('WARN', 'erstattungsbescheid',
          `${postid}: Zuordnung kollidierte mit paralleler Änderung (${err.code}), Versuch ${versuch + 1}`,
          { entity: 'postbuch', entityId: postid });
      } finally {
        client.release();
        client = null;
      }
    }

    // ─── 6. Kürzungen verarbeiten ───
    // Nach der Periodenbewertung: Die Kürzungszuordnung braucht einen
    // KI-Aufruf und berührt keine Periode, sie läuft deshalb außerhalb der
    // Sperre. Der Abschlussmarker folgt erst danach — bricht der Lauf hier ab,
    // wiederholt die Recovery den gesamten Bescheid, und dessen Rücknahme
    // macht die Bewertung idempotent.
    const allKuerzungen = matchResults.filter(ep => ep.kuerzungen && ep.kuerzungen.length > 0);

    if (allKuerzungen.length > 0) {
      await processKuerzungen(postid, allKuerzungen, settings, korrekturAnweisung);
    }

    await pool.query(
      `UPDATE postbuch._pipeline_file_journal
          SET state='eb_complete', updated_at=NOW()
        WHERE postid=$1 AND state='eb_pending'`,
      [postid],
    );

    // Offene Positionen mit Treffer in einer Sammelperiode oder einer seither
    // eingereichten Periode: Die Meldung nennt die Zahl, übernommen wird nur
    // von Hand in der Bescheidansicht.
    const { zaehleVorschlaege } = await import('./bescheid-vorschlaege.js');
    const vorschlagAnzahl = matchResults.some((m) => !m.arz_postid) ? await zaehleVorschlaege(postid) : 0;
    const vorschlagHinweis = vorschlagAnzahl > 0
      ? `${vorschlagAnzahl} ${vorschlagAnzahl === 1 ? 'Rechnungsvorschlag' : 'Rechnungsvorschläge'} zum Prüfen`
      : '';

    // ─── 8. Discord-Nachricht ───
    let discordMsg = buildDiscordMessage(postid, ebData, matchResults, periodenBewertung);
    if (vorschlagHinweis) discordMsg = `${discordMsg}\n${vorschlagHinweis}`;
    await discord.sendMessage(discordMsg, settings).catch((err) => {
      appLog('WARN', 'erstattungsbescheid',
        `Discord-Nachricht für ${postid} fehlgeschlagen: ${err.message}`,
        { entity: 'postbuch', entityId: postid });
    });

    // Push-Benachrichtigung (fire-and-forget) — Kategorie: neues Dokument
    sendPushToAllUsers({
      title: '✅ Erstattungsbescheid verarbeitet',
      body: `${postid} · ${ebData.kostentraeger || ''}: ${formatEuro(ebData.erstattungsbetrag)}`
        + (vorschlagHinweis ? ` · ${vorschlagHinweis}` : ''),
      tag: `eb-${postid}`,
      url: (settings?.app_host || '').replace(/\/$/, '') + `/postbuch/${postid}`,
      requireInteraction: false,
    }, { category: 'new_doc' }).catch((e) => console.warn('[erstattungsbescheid] Push-Fehler:', e.message));

    appLog('INFO', 'erstattungsbescheid', `EB-Verarbeitung abgeschlossen: ${postid} (${kostentraeger}, ${ebData.erstattungsbetrag}€)`, {
      entity: 'postbuch', entityId: postid,
    });

    uiLog('UPDATE', 'erstattungsbescheid', postid, `${kostentraeger}: ${matchingSummary}, Erstattung=${ebData.erstattungsbetrag}€`);

    return { kostentraeger, matchingSummary, erstattungsbetrag: ebData.erstattungsbetrag };

  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    appLog('ERROR', 'erstattungsbescheid', `EB-Verarbeitung fehlgeschlagen: ${postid}: ${err.message}`, {
      details: err.stack?.slice(0, 2000),
      entity: 'postbuch', entityId: postid,
    });
    throw err;
  } finally {
    if (client) client.release();
  }
}

/**
 * Zuordnungsblock einer EB-Verarbeitung. Läuft vollständig auf `client` in
 * der Transaktion des Aufrufers und sperrt zuerst die Bescheidzuordnung des
 * alten und des neuen Kostenträgers.
 */
async function ordneBescheidZu(client, {
  postid, ebData, kostentraeger, istTier, ruecknahmeGrund,
  ebParseModel, ebTokensIn, ebTokensOut, ebCostUsd, erkanntesProfil,
}) {
  // Neuer und bisheriger Kostenträger in einem Aufruf, damit die feste
  // Sperrreihenfolge auch bei einer Kostenträgerkorrektur gilt.
  const bisher = await client.query(
    `SELECT (SELECT kostentraeger FROM postbuch.erstattungsbescheid WHERE postid = $1) AS kostentraeger,
            ARRAY(SELECT DISTINCT kostentraeger FROM postbuch.abrechnungsperiode_buch
                   WHERE eb_postid = $1) AS perioden_kt`,
    [postid],
  );
  await sperreBescheidzuordnung(client, [
    kostentraeger,
    ...(bisher.rows[0].kostentraeger ? [bisher.rows[0].kostentraeger] : []),
    ...bisher.rows[0].perioden_kt,
  ]);
  await setzeBescheidwirkungZurueck(postid, { grund: ruecknahmeGrund, db: client });

  const invoicesResult = await client.query(
    `SELECT a.postid, a.gesamtbetrag, a.behandelte_person, a.name_arzt, a.typ,
            a.rechnungsdatum, a.re_nr,
            CASE WHEN $1 = 'PKV'
                 THEN a.abrechnungsperiode_pkv
                 ELSE a.abrechnungsperiode_beihilfe END AS abrechnungsperiode
     FROM arztrechnung a
     JOIN postbuch.mensch m ON m.kurzname = a.behandelte_person AND m.ist_tier = $2
     JOIN abrechnungsperiode_buch ab
       ON ab.person = a.behandelte_person
       AND ab.kostentraeger = $1
       AND ab.periode = CASE WHEN $1 = 'PKV'
                             THEN a.abrechnungsperiode_pkv
                             ELSE a.abrechnungsperiode_beihilfe END
     WHERE (ab.status = 'SUBMITTED'
            OR (ab.status = 'COMPLETED' AND ab.eb_postid = $3))
       AND NOT EXISTS (
         SELECT 1 FROM postbuch.erstattungsbescheid_einzelposition x
           JOIN postbuch.erstattungsbescheid xe ON xe.postid = x.postid
          WHERE x.arz_postid = a.postid AND xe.kostentraeger = $1 AND x.postid <> $3)
       AND NOT EXISTS (
         SELECT 1 FROM postbuch.dokument_beziehung b
          WHERE b.zu_postid = a.postid AND b.art = 'ersetzt')
     ORDER BY a.behandelte_person, a.gesamtbetrag`,
    [kostentraeger, istTier, postid]
  );

  // ─── 4. Matching ───
  const matchResults = matchToInvoices(ebData, invoicesResult.rows, postid);

  const matchedCount = matchResults.filter(m => m.arz_postid).length;

  const matchingSummary = matchingZusammenfassung(matchedCount, matchResults.length);

  appLog('INFO', 'erstattungsbescheid', `Matching: ${matchingSummary}`, { entity: 'postbuch', entityId: postid });

  // ─── 5. DB-Inserts ───
  // 5a. Erstattungsbescheid-Kopf
  await client.query(
    `INSERT INTO erstattungsbescheid
       (postid, kostentraeger, bescheiddatum, erstattungsbetrag, matching_summary, hinweise, ist_tier,
        ai_eb_model, ai_eb_tokens_in, ai_eb_tokens_out, ai_eb_cost_usd,
        kostentraeger_profil_id, kostentraeger_profil_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     ON CONFLICT (postid) DO UPDATE SET
       kostentraeger = EXCLUDED.kostentraeger,
       bescheiddatum = EXCLUDED.bescheiddatum,
       erstattungsbetrag = EXCLUDED.erstattungsbetrag,
       matching_summary = EXCLUDED.matching_summary,
       hinweise = EXCLUDED.hinweise,
       ist_tier = EXCLUDED.ist_tier,
       ai_eb_model = EXCLUDED.ai_eb_model,
       ai_eb_tokens_in = EXCLUDED.ai_eb_tokens_in,
       ai_eb_tokens_out = EXCLUDED.ai_eb_tokens_out,
       ai_eb_cost_usd = EXCLUDED.ai_eb_cost_usd,
       kostentraeger_profil_id = EXCLUDED.kostentraeger_profil_id,
       kostentraeger_profil_name = EXCLUDED.kostentraeger_profil_name`,
    [
      postid,
      kostentraeger,
      toDate(ebData.bescheiddatum),
      toNumeric(ebData.erstattungsbetrag),
      matchingSummary,
      ebData.hinweise || null,
      istTier,
      ebParseModel,
      ebTokensIn,
      ebTokensOut,
      ebCostUsd,
      erkanntesProfil?.id ?? null,
      erkanntesProfil?.name ?? null,
    ]
  );

  // 5b. Alte Einzelpositionen löschen (falls Reprocessing)
  await client.query(
    `DELETE FROM erstattungsbescheid_einzelposition WHERE postid = $1`,
    [postid]
  );

  // 5c. Einzelpositionen einfügen
  for (const ep of matchResults) {
    await client.query(
      `INSERT INTO erstattungsbescheid_einzelposition
         (postid, subid, arz_postid, erstattungsbetrag, rechnungsbetrag,
          kuerzungsbetrag, behandelte_person, kostenart, bezugsdatum, beleg_nr)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        postid,
        ep.subid,
        ep.arz_postid,
        toNumeric(ep.erstattungsbetrag),
        toNumeric(ep.rechnungsbetrag),
        toNumeric(ep.kuerzungsbetrag),
        ep.behandeltePerson,
        ep.kostenart,
        ep.bezugsdatum,
        ep.belegNr != null ? String(ep.belegNr) : null,
      ]
    );
  }

  // ─── 7. Abrechnungsperioden bewerten ───
  const periodenBewertung = await bewertePeriodenNachBescheid(postid, {
    grund: 'eb-verarbeitung', db: client,
  });

  return { matchResults, matchingSummary, periodenBewertung };
}

// ── Kürzungen ────────────────────────────────────────────────────────────────

async function processKuerzungen(postid, epsWithKuerzungen, settings, korrekturAnweisung = '') {
  // Sammle Kürzungen mit arz_postid für KI-Matching
  const kuerzungenForAi = [];
  const kuerzungenDirect = [];

  for (const ep of epsWithKuerzungen) {
    for (let ki = 0; ki < ep.kuerzungen.length; ki++) {
      const k = ep.kuerzungen[ki];
      // erstattungsbescheid_kuerzung.kuerzungsbetrag ist NOT NULL, ein unlesbarer
      // Betrag kann hier also nicht als NULL abgelegt werden. Dann eben 0 — aber
      // LAUT: früher scheiterte der INSERT an einem durchgereichten Rohstring und
      // fiel dadurch auf. Ohne diesen Log wäre eine verschluckte Kürzung still.
      const kBetrag = toNumeric(k.betrag);
      if (kBetrag == null && k.betrag != null && k.betrag !== '') {
        console.error(`[eb] ${postid}: Kürzungsbetrag unlesbar (${JSON.stringify(k.betrag)}) — als 0,00 abgelegt, bitte prüfen`);
        appLog('ERROR', 'erstattungsbescheid',
          `${postid}: Kürzungsbetrag unlesbar (${JSON.stringify(k.betrag).slice(0, 80)}) — als 0,00 abgelegt`,
          { entity: 'postbuch', entityId: postid });
      }
      const entry = {
        postid,
        eb_subid: ep.subid,
        kuerzung_index: ki,
        arz_postid: ep.arz_postid,
        kuerzungsbetrag: kBetrag ?? 0,
        begruendung: k.begruendung || null,
        arz_subid: null,
      };

      if (ep.arz_postid) {
        kuerzungenForAi.push(entry);
      } else {
        kuerzungenDirect.push(entry);
      }
    }
  }

  // Zerlegung der Kürzungen mit zugeordneter Arztrechnung auf deren
  // Einzelpositionen, je Rechnung ein Aufruf (service/kuerzung-zerlegung.js).
  // Eine zerlegte Kürzung wird zu mehreren Zeilen; deren Summe ist der
  // Kürzungsbetrag des Bescheids.
  const zeilenJeKuerzung = new Map();
  if (kuerzungenForAi.length > 0) {
    const arzPostids = [...new Set(kuerzungenForAi.map(k => k.arz_postid))];
    const arzEpsResult = await pool.query(
      `SELECT postid, subid, behandlungs_datum, goa_goz_gebueh_pzn,
              leistung, begruendung, faktor, betrag, zusatzangaben
       FROM arztrechnung_einzelposition
       WHERE postid = ANY($1)
       ORDER BY postid, subid`,
      [arzPostids]
    );
    const belegzeilen = await pool.query(
      `SELECT postid, pos_subid, beleg, nummer, leistung, menge, einzelpreis, betrag
         FROM arztrechnung_belegzeile WHERE postid = ANY($1) ORDER BY postid, pos_subid, zeile`,
      [arzPostids]
    );
    for (const p of arzEpsResult.rows) {
      p.belegzeilen = belegzeilen.rows.filter((z) => z.postid === p.postid && z.pos_subid === p.subid);
    }
    const arzKopf = await pool.query(
      `SELECT postid, gesamtbetrag FROM arztrechnung WHERE postid = ANY($1)`, [arzPostids]);
    const gesamt = { tokensIn: 0, tokensOut: 0, costUsd: 0 };
    const modelle = new Set();
    for (const arzPostid of arzPostids) {
      const positionen = arzEpsResult.rows.filter(r => r.postid === arzPostid);
      if (!positionen.length) continue;
      const kuerzungen = kuerzungenForAi.filter(k => k.arz_postid === arzPostid);
      try {
        const z = await zerlegeKuerzungen(
          kuerzungen,
          positionen,
          { arz_postid: arzPostid, rechnungsbetrag: arzKopf.rows.find(r => r.postid === arzPostid)?.gesamtbetrag ?? null },
          settings,
          { kategorie: 'kuerzung', entity: 'postbuch', entityId: postid, correlationId: postid },
          korrekturAnweisung,
        );
        gesamt.tokensIn += z.tokensIn; gesamt.tokensOut += z.tokensOut; gesamt.costUsd = summeKosten(gesamt.costUsd, z.costUsd);
        z.modelle.forEach(m => modelle.add(m));
        for (const [key, anteile] of z.zeilen) zeilenJeKuerzung.set(`${arzPostid}:${key}`, anteile);
        if (!z.zeilen.size) {
          appLog('WARN', 'erstattungsbescheid',
            `${postid}: Kürzungen zu ${arzPostid} nicht zerlegt, bleiben ohne Position gespeichert`,
            { details: z.befunde.join(' '), entity: 'postbuch', entityId: postid });
        }
      } catch (err) {
        // Nicht fatal: Die Kürzungen werden dann ohne Position gespeichert.
        appLog('WARN', 'erstattungsbescheid', `Kürzungszerlegung ${arzPostid} fehlgeschlagen: ${err.message}`, { entity: 'postbuch', entityId: postid });
      }
    }
    if (modelle.size) {
      await pool.query(
        `UPDATE erstattungsbescheid
         SET ai_kuerzung_model = $2, ai_kuerzung_tokens_in = $3,
             ai_kuerzung_tokens_out = $4, ai_kuerzung_cost_usd = $5
         WHERE postid = $1`,
        [postid, [...modelle].join(' → '), gesamt.tokensIn, gesamt.tokensOut, gesamt.costUsd]
      );
    }
  }

  // Alle Kürzungen in DB schreiben
  const allKuerzungen = [...kuerzungenForAi, ...kuerzungenDirect];
  let zeilenAnzahl = 0;
  for (const k of allKuerzungen) {
    const anteile = k.arz_postid
      ? zeilenJeKuerzung.get(`${k.arz_postid}:${k.eb_subid}/${k.kuerzung_index}`)
      : null;
    const zeilen = anteile?.length
      ? anteile.map(a => ({ arz_subid: a.arz_subid, betrag: a.betrag, begruendung: a.begruendung }))
      : [{ arz_subid: k.arz_subid, betrag: k.kuerzungsbetrag, begruendung: k.begruendung }];
    for (const z of zeilen) {
      await pool.query(
        `INSERT INTO erstattungsbescheid_kuerzung
           (postid, eb_subid, arz_postid, arz_subid, kuerzungsbetrag, begruendung)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [postid, k.eb_subid, k.arz_postid, z.arz_subid, z.betrag, z.begruendung]
      );
      zeilenAnzahl++;
    }
  }

  if (allKuerzungen.length > 0) {
    appLog('INFO', 'erstattungsbescheid', `${allKuerzungen.length} Kürzungen in ${zeilenAnzahl} Zeilen gespeichert`, { entity: 'postbuch', entityId: postid });
  }
}

// ── Discord-Nachricht ────────────────────────────────────────────────────────

function buildDiscordMessage(postid, ebData, matchResults, periodenBewertung) {
  const matched = matchResults.filter(m => m.arz_postid).length;
  const total = matchResults.length;
  const kuerzungenCount = matchResults.reduce((sum, m) => sum + (m.kuerzungen?.length || 0), 0);

  let msg = `### 📋 Erstattungsbescheid verarbeitet\n`;
  msg += `**${ebData.kostentraeger}** vom ${formatDatum(ebData.bescheiddatum) || '(kein Datum)'}\n`;
  msg += `Erstattungsbetrag: **${formatEuro(ebData.erstattungsbetrag) || '(kein Betrag)'}**\n`;
  msg += `Zuordnung: ${matched}/${total} Positionen zugeordnet\n`;
  msg += `PostID: ${postid}\n`;

  if (kuerzungenCount > 0) {
    msg += `\n⚠️ **${kuerzungenCount} Kürzung(en)** erkannt!\n`;
    for (const ep of matchResults) {
      for (const k of (ep.kuerzungen || [])) {
        msg += `• ${formatEuro(k.betrag) || '(kein Betrag)'}: ${(k.begruendung || '(ohne Begründung)').slice(0, 80)}\n`;
      }
    }
  }

  const abgeschlossen = periodenBewertung?.abgeschlossen || [];
  const restperioden = periodenBewertung?.restperioden || [];
  if (abgeschlossen.length > 0) {
    msg += `\n✅ **${abgeschlossen.length} Abrechnungsperiode(n)** abgeschlossen`;
  }
  if (restperioden.length > 0) {
    msg += `\n↪️ **${restperioden.length} Restperiode(n)** für nicht abgerechnete Rechnungen angelegt:\n`;
    for (const r of restperioden) {
      msg += `• ${r.person}/${r.kostentraeger}: Periode ${r.periode} aus ${r.ursprungsperiode} (${r.anzahl} Rg.)\n`;
    }
  }

  if (ebData.hinweise) {
    msg += `\n📝 Hinweise: ${ebData.hinweise.slice(0, 200)}`;
  }

  return msg;
}

// ── Manuelle Zuordnungs-Korrekturen ──────────────────────────────────────────
// Ermöglicht dem Nutzer, die (auto-gematchten) Verknüpfungen nachträglich zu
// korrigieren: EBP ↔ Arztrechnung (ganze Rechnung) und Kürzung ↔ Einzelposition (AEP).
// Alle Multi-Statement-Operationen laufen transaktional; Fehler tragen ein
// `.status`-Feld für saubere HTTP-Codes.

function httpError(message, status) {
  const e = new Error(message);
  e.status = status;
  return e;
}

/**
 * Berechnet EBP.kuerzungsbetrag als Summe der zugehörigen Einzel-Kürzungen neu.
 * `db` ist ein Transaktions-Client (oder der Pool).
 */
async function recalcEbpKuerzung(db, ebPostid, ebSubid) {
  await db.query(
    `UPDATE postbuch.erstattungsbescheid_einzelposition ep
        SET kuerzungsbetrag = (
          SELECT COALESCE(SUM(k.kuerzungsbetrag), 0)
          FROM postbuch.erstattungsbescheid_kuerzung k
          WHERE k.postid = ep.postid AND k.eb_subid = ep.subid
        )
      WHERE ep.postid = $1 AND ep.subid = $2`,
    [ebPostid, ebSubid]
  );
}

/**
 * Prüft, ob (arzPostid, arzSubid) eine existierende Arztrechnung-Einzelposition ist.
 */
async function assertAepExists(db, arzPostid, arzSubid) {
  const r = await db.query(
    `SELECT 1 FROM postbuch.arztrechnung_einzelposition WHERE postid = $1 AND subid = $2`,
    [arzPostid, arzSubid]
  );
  if (r.rows.length === 0) {
    throw httpError(`Einzelposition ${arzPostid}-${arzSubid} existiert nicht`, 400);
  }
}

/**
 * Kern der Positionszuordnung auf dem Client des Aufrufers: prüft die Rechnung
 * (Patientengruppe, Person, Ersetzung, PKV-Prüfungsschutz), setzt `arz_postid`
 * an der Position und lässt die Kind-Kürzungen folgen. Der Aufrufer hält die
 * Transaktion, hat die Bescheidzuordnung gesperrt und bewertet die Perioden
 * danach selbst neu.
 */
export async function setzeEbpZuordnungImClient(client, ebPostid, ebSubid, arzPostid, restoreKuerzungenArzSubid = null) {
  const epRes = await client.query(
    `SELECT ep.arz_postid, ep.behandelte_person, e.ist_tier
       FROM postbuch.erstattungsbescheid_einzelposition ep
       JOIN postbuch.erstattungsbescheid e ON e.postid = ep.postid
      WHERE ep.postid = $1 AND ep.subid = $2 FOR UPDATE OF ep`,
    [ebPostid, ebSubid]
  );
  if (epRes.rows.length === 0) throw httpError('Erstattungsbescheid-Position nicht gefunden', 404);
  const { arz_postid: prevArzPostid, behandelte_person: person, ist_tier: istTier } = epRes.rows[0];
  if (prevArzPostid === arzPostid) {
    return { unveraendert: true, prevArzPostid, prevKuerzungenArzSubid: [], abgeschlosseneHinweis: '' };
  }

  // Eine Vormerkung übernimmt den Personen- und Rechnungsbezug der Kürzung.
  // Erst die Kürzungen sperren, dann ihre bestehenden Vormerkungen prüfen.
  await client.query(
    `SELECT kuerzung_id FROM postbuch.erstattungsbescheid_kuerzung
      WHERE postid = $1 AND eb_subid = $2 ORDER BY kuerzung_id FOR UPDATE`,
    [ebPostid, ebSubid],
  );
  const pruefungen = await client.query(
    `SELECT 1 FROM postbuch.beihilfe_kuerzung_pkv_pruefung WHERE eb_postid = $1 AND eb_subid = $2 LIMIT 1`,
    [ebPostid, ebSubid],
  );
  if (pruefungen.rowCount) throw httpError('Die Rechnungszuordnung ist durch eine vorgemerkte oder eingereichte PKV-Prüfung geschützt.', 409);

  if (arzPostid != null) {
    const arzRes = await client.query(
      `SELECT EXISTS (
                SELECT 1 FROM postbuch.postbuch WHERE postid = $1
              ) AS dokument_existiert,
              EXISTS (
                SELECT 1 FROM postbuch.arztrechnung WHERE postid = $1
              ) AS ist_arztrechnung,
              (SELECT lebensbereich = 'tier' FROM postbuch.postbuch WHERE postid = $1) AS ist_tier,
              (SELECT behandelte_person FROM postbuch.arztrechnung WHERE postid = $1) AS behandelte_person,
              (SELECT von_postid FROM postbuch.dokument_beziehung
                WHERE zu_postid = $1 AND art = 'ersetzt') AS ersetzt_durch`,
      [arzPostid]
    );
    if (!arzRes.rows[0].dokument_existiert) throw httpError(`Dokument ${arzPostid} nicht gefunden`, 404);
    if (!arzRes.rows[0].ist_arztrechnung) {
      throw httpError(`${arzPostid} ist keine Arztrechnung`, 400);
    }
    if (Boolean(arzRes.rows[0].ist_tier) !== istTier) {
      throw httpError('Rechnung und Bescheid müssen derselben Patientengruppe angehören.', 409);
    }
    if (person && arzRes.rows[0].behandelte_person && person !== arzRes.rows[0].behandelte_person) {
      throw httpError('Die behandelte Person der Rechnung passt nicht zur Bescheidposition.', 409);
    }
    if (arzRes.rows[0].ersetzt_durch) {
      throw httpError(`${arzPostid} ist durch ${arzRes.rows[0].ersetzt_durch} ersetzt – bitte die Korrekturrechnung zuordnen.`, 409);
    }
  }

  // Zuordnung zu abgeschlossenen Perioden bleibt bewusst erlaubt (etwa eine
  // Nachzahlung, auch nach abgewähltem Kostenträger), wird aber vermerkt.
  let abgeschlosseneHinweis = '';
  if (arzPostid != null) {
    const abgeschlossen = await client.query(
      `SELECT ab.kostentraeger, ab.periode
         FROM postbuch.arztrechnung a
         JOIN postbuch.abrechnungsperiode_buch ab
           ON ab.person = a.behandelte_person
          AND ((ab.kostentraeger = 'PKV' AND ab.periode = a.abrechnungsperiode_pkv)
            OR (ab.kostentraeger = 'Beihilfe' AND ab.periode = a.abrechnungsperiode_beihilfe))
        WHERE a.postid = $1 AND ab.status = 'COMPLETED'
        ORDER BY ab.kostentraeger`,
      [arzPostid]
    );
    if (abgeschlossen.rowCount) {
      abgeschlosseneHinweis = ` (abgeschlossene Periode: ${abgeschlossen.rows
        .map((r) => `${r.kostentraeger} ${r.periode}`).join(', ')})`;
    }
  }

  await client.query(
    `UPDATE postbuch.erstattungsbescheid_einzelposition
        SET arz_postid = $3::text,
            ohne_rechnungsbezug_bestaetigt_am = CASE WHEN $3::text IS NOT NULL THEN NULL ELSE ohne_rechnungsbezug_bestaetigt_am END,
            ohne_rechnungsbezug_bestaetigt_von = CASE WHEN $3::text IS NOT NULL THEN NULL ELSE ohne_rechnungsbezug_bestaetigt_von END
      WHERE postid = $1 AND subid = $2`,
    [ebPostid, ebSubid, arzPostid]
  );

  // Bisherige Positionsbezüge der Kind-Kürzungen sichern, BEVOR sie zurückgesetzt werden –
  // wird dem Aufrufer zurückgegeben, damit ein Undo sie gezielt wiederherstellen kann.
  const kRes = await client.query(
    `SELECT kuerzung_id, arz_subid FROM postbuch.erstattungsbescheid_kuerzung
      WHERE postid = $1 AND eb_subid = $2`,
    [ebPostid, ebSubid]
  );
  const prevKuerzungenArzSubid = kRes.rows.map(r => ({ kuerzung_id: r.kuerzung_id, arz_subid: r.arz_subid }));

  if (Array.isArray(restoreKuerzungenArzSubid) && restoreKuerzungenArzSubid.length > 0) {
    // Undo-Pfad: arz_subid pro Kürzung gezielt wiederherstellen statt pauschal zu nullen
    for (const { kuerzung_id, arz_subid } of restoreKuerzungenArzSubid) {
      await client.query(
        `UPDATE postbuch.erstattungsbescheid_kuerzung
            SET arz_postid = $3::text, arz_subid = $4
          WHERE postid = $1 AND kuerzung_id = $2 AND eb_subid = $5`,
        [ebPostid, kuerzung_id, arzPostid, arz_subid, ebSubid]
      );
    }
  } else {
    // Kind-Kürzungen konsistent halten (arz_postid folgt, Positions-Link zurücksetzen)
    await client.query(
      `UPDATE postbuch.erstattungsbescheid_kuerzung
          SET arz_postid = $3::text, arz_subid = NULL
        WHERE postid = $1 AND eb_subid = $2`,
      [ebPostid, ebSubid, arzPostid]
    );
  }

  return { unveraendert: false, prevArzPostid, prevKuerzungenArzSubid, abgeschlosseneHinweis };
}

/**
 * Setzt oder löst die Zuordnung einer Erstattungsbescheid-Position (EBP) zu einer
 * (ganzen) Arztrechnung. `arzPostid = null` löst die Zuordnung.
 * Konsistenz: Die Kind-Kürzungen dieser EBP folgen der neuen Rechnung (arz_postid)
 * und verlieren ihren Positions-Link (arz_subid → NULL), da alte Positionen zu einer
 * anderen Rechnung gehören.
 */
export async function setEbpZuordnung(ebPostid, ebSubid, arzPostid, restoreKuerzungenArzSubid = null) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Ein manueller Kostenträgerwechsel sperrt dieselbe Dokumentzeile zuerst.
    await client.query(
      'SELECT postid FROM postbuch.postbuch WHERE postid = $1 FOR NO KEY UPDATE', [ebPostid],
    );
    // Vor jeder Zeilensperre: Eine parallel laufende EB-Verarbeitung desselben
    // Kostenträgers könnte sonst dieselbe Rechnung gleichzeitig belegen.
    await sperreZuordnungFuerBescheid(client, ebPostid);

    const kern = await setzeEbpZuordnungImClient(client, ebPostid, ebSubid, arzPostid, restoreKuerzungenArzSubid);
    const { prevArzPostid, prevKuerzungenArzSubid, abgeschlosseneHinweis } = kern;
    if (kern.unveraendert) {
      await client.query('COMMIT');
      return { arz_postid: arzPostid, prev_arz_postid: prevArzPostid, prev_kuerzungen_arz_subid: [], perioden_bewertung: null };
    }

    // Zuordnung geändert → betroffene Abrechnungsperioden im selben Zug neu
    // bewerten. Rücknahme + Bewertung sind idempotent, ein Undo führt also
    // zurück auf genau den vorherigen Periodenstand.
    const periodenBewertung = await bewertePeriodenNachBescheid(ebPostid, {
      grund: 'manuelle-zuordnung', db: client,
    });

    await client.query('COMMIT');
    uiLog('UPDATE', 'erstattungsbescheid', ebPostid,
      `EBP ${ebSubid}: Rechnung ${prevArzPostid || '(keine)'} → ${arzPostid || '(gelöst)'}${abgeschlosseneHinweis}`);
    return {
      arz_postid: arzPostid,
      prev_arz_postid: prevArzPostid,
      prev_kuerzungen_arz_subid: prevKuerzungenArzSubid,
      perioden_bewertung: periodenBewertung,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Nach dem Bestätigen einer Abrechnung: Bescheide, die schon vorher eingegangen
 * sind, fanden die Rechnungen nicht, weil ihre Periode noch sammelte. Jetzt
 * sind sie eingereicht; offene Positionen werden gegen genau diese Rechnungen
 * gematcht und die Perioden neu bewertet. Automatisch ist das vertretbar, weil
 * die Rechnungen nachweislich im eingereichten Paket standen.
 *
 * Berücksichtigt nur Bescheide des Kostenträgers, deren Bescheiddatum nicht
 * vor dem Start der Abrechnung liegt. Bescheide, deren Positionen schon
 * während der offenen Abrechnung von Hand auf diese Rechnungen gesetzt wurden,
 * werden ebenfalls neu bewertet. Eine Transaktion je Bescheid; ein Fehler
 * betrifft nur diesen Bescheid und wird protokolliert.
 *
 * @param {object} args
 * @param {Date|string} args.sessionStart Start der Abrechnung
 * @param {Array<{person, kostentraeger, snapshot_postids}>} args.ziele bestätigte Ziele
 * @returns {Promise<Array<{eb_postid, zugeordnet, abgeschlossen, fehler?}>>}
 */
export async function bewerteBescheideNachEinreichung({ sessionStart, ziele }) {
  const ergebnis = [];
  const jeKt = new Map();
  for (const z of ziele) {
    if (!['PKV', 'Beihilfe'].includes(z.kostentraeger)) continue;
    const eintrag = jeKt.get(z.kostentraeger) ?? { personen: new Set(), postids: new Set() };
    eintrag.personen.add(z.person);
    for (const postid of z.snapshot_postids || []) eintrag.postids.add(postid);
    jeKt.set(z.kostentraeger, eintrag);
  }

  for (const [kostentraeger, { personen, postids }] of jeKt) {
    if (postids.size === 0) continue;
    const personenListe = [...personen];
    const postidListe = [...postids];
    // Nur Vorauswahl ohne Sperre; maßgeblich ist die erneute Prüfung je Bescheid.
    const kandidaten = await pool.query(
      `SELECT DISTINCT e.postid
         FROM postbuch.erstattungsbescheid e
         JOIN postbuch.erstattungsbescheid_einzelposition ep ON ep.postid = e.postid
        WHERE e.kostentraeger = $1
          AND ((ep.arz_postid IS NULL AND ep.ohne_rechnungsbezug_bestaetigt_am IS NULL
                AND ep.behandelte_person = ANY($2::text[])
                AND e.bescheiddatum >= ($4::timestamptz AT TIME ZONE 'Europe/Berlin')::date)
               OR ep.arz_postid = ANY($3::text[]))
        ORDER BY e.postid`,
      [kostentraeger, personenListe, postidListe, sessionStart],
    );

    for (const { postid: ebPostid } of kandidaten.rows) {
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        // Dieselbe Reihenfolge wie die manuelle Zuordnung: Dokumentzeile,
        // Bescheidzuordnung, dann alle Perioden in einem Aufruf.
        await client.query('SELECT postid FROM postbuch.postbuch WHERE postid = $1 FOR NO KEY UPDATE', [ebPostid]);
        const ebKt = await sperreZuordnungFuerBescheid(client, ebPostid);
        if (ebKt !== kostentraeger) {
          await client.query('ROLLBACK');
          continue;
        }
        await sperrePeriodenFuerBescheid(client, ebPostid, kostentraeger, personenListe);

        const kopf = await client.query(
          `SELECT bescheiddatum,
                  bescheiddatum >= ($2::timestamptz AT TIME ZONE 'Europe/Berlin')::date AS nach_start
             FROM postbuch.erstattungsbescheid WHERE postid = $1`,
          [ebPostid, sessionStart],
        );
        const offen = kopf.rows[0]?.nach_start
          ? await client.query(
            `SELECT ep.subid, ep.behandelte_person, ep.rechnungsbetrag, ep.bezugsdatum
               FROM postbuch.erstattungsbescheid_einzelposition ep
              WHERE ep.postid = $1 AND ep.arz_postid IS NULL
                AND ep.ohne_rechnungsbezug_bestaetigt_am IS NULL
                AND ep.behandelte_person = ANY($2::text[])
                AND NOT EXISTS (SELECT 1 FROM postbuch.beihilfe_kuerzung_pkv_pruefung p
                                 WHERE p.eb_postid = ep.postid AND p.eb_subid = ep.subid)
              ORDER BY ep.subid
              FOR UPDATE OF ep`,
            [ebPostid, personenListe],
          )
          : { rows: [] };

        // Kandidaten: Rechnungen aus dem Paket, die jetzt eingereicht sind und
        // auf keinem Bescheid dieses Kostenträgers stehen.
        const spalte = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';
        const rechnungen = offen.rows.length === 0 ? { rows: [] } : await client.query(
          `SELECT a.postid, a.gesamtbetrag, a.behandelte_person, a.rechnungsdatum
             FROM postbuch.arztrechnung a
             JOIN postbuch.abrechnungsperiode_buch ab
               ON ab.person = a.behandelte_person AND ab.kostentraeger = $2
              AND ab.periode = a.${spalte} AND ab.status = 'SUBMITTED'
            WHERE a.postid = ANY($1::text[])
              AND NOT EXISTS (
                SELECT 1 FROM postbuch.erstattungsbescheid_einzelposition x
                  JOIN postbuch.erstattungsbescheid xe ON xe.postid = x.postid
                 WHERE x.arz_postid = a.postid AND xe.kostentraeger = $2)
              AND NOT EXISTS (
                SELECT 1 FROM postbuch.dokument_beziehung b
                 WHERE b.zu_postid = a.postid AND b.art = 'ersetzt')
            ORDER BY a.postid`,
          [postidListe, kostentraeger],
        );

        let zugeordnet = 0;
        if (rechnungen.rows.length > 0) {
          const positionen = offen.rows;
          const treffer = matchToInvoices({
            bescheiddatum: kopf.rows[0].bescheiddatum,
            einzelpositionen: positionen.map((ep) => ({
              behandeltePerson: ep.behandelte_person,
              bezugsdatum: ep.bezugsdatum,
              rechnungsbetrag: ep.rechnungsbetrag,
            })),
          }, rechnungen.rows, ebPostid);
          // matchToInvoices zählt Positionen ab 1 durch; zurück auf die echte subid.
          for (let i = 0; i < treffer.length; i++) {
            if (!treffer[i].arz_postid) continue;
            const kern = await setzeEbpZuordnungImClient(client, ebPostid, positionen[i].subid, treffer[i].arz_postid);
            if (!kern.unveraendert) zugeordnet++;
          }
        }

        const bewertung = await bewertePeriodenNachBescheid(ebPostid, { grund: 'nach-einreichung', db: client });
        await client.query('COMMIT');
        const abgeschlossen = bewertung.abgeschlossen?.length ?? 0;
        if (zugeordnet > 0 || abgeschlossen > 0) {
          appLog('INFO', 'erstattungsbescheid',
            `${ebPostid}: nach Bestätigung der Abrechnung ${zugeordnet} Position(en) zugeordnet, ${abgeschlossen} Periode(n) abgeschlossen`,
            { entity: 'postbuch', entityId: ebPostid });
        }
        ergebnis.push({ eb_postid: ebPostid, zugeordnet, abgeschlossen });
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        appLog('WARN', 'erstattungsbescheid',
          `${ebPostid}: Nachbewertung nach Bestätigung der Abrechnung fehlgeschlagen: ${err.message}`,
          { entity: 'postbuch', entityId: ebPostid });
        ergebnis.push({ eb_postid: ebPostid, zugeordnet: 0, abgeschlossen: 0, fehler: err.message });
      } finally {
        client.release();
      }
    }
  }
  return ergebnis;
}

/**
 * Legt eine neue Kürzung unter einer EBP an. Der Rechnungsbezug (arz_postid) wird
 * aus der EBP abgeleitet (nicht vom Client). `arzSubid` verknüpft optional eine
 * konkrete Einzelposition dieser Rechnung. Danach wird EBP.kuerzungsbetrag neu berechnet.
 */
export async function addKuerzung(ebPostid, ebSubid, { kuerzungsbetrag, begruendung = null, arzSubid = null, arzPostidHint = null }) {
  const betrag = Number(kuerzungsbetrag);
  if (!Number.isFinite(betrag)) throw httpError('Ungültiger Kürzungsbetrag', 400);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const epRes = await client.query(
      `SELECT arz_postid FROM postbuch.erstattungsbescheid_einzelposition
        WHERE postid = $1 AND subid = $2 FOR UPDATE`,
      [ebPostid, ebSubid]
    );
    if (epRes.rows.length === 0) throw httpError('Erstattungsbescheid-Position nicht gefunden', 404);
    const arzPostid = epRes.rows[0].arz_postid;

    if (arzSubid != null) {
      if (!arzPostid) throw httpError('Positions-Zuordnung nicht möglich: EBP hat keine verknüpfte Rechnung', 400);
      if (arzPostidHint && arzPostidHint !== arzPostid) {
        throw httpError(`Positions-Token gehört zu ${arzPostidHint}, die EBP ist aber ${arzPostid} zugeordnet`, 400);
      }
      await assertAepExists(client, arzPostid, arzSubid);
    }

    const ins = await client.query(
      `INSERT INTO postbuch.erstattungsbescheid_kuerzung
         (postid, eb_subid, arz_postid, arz_subid, kuerzungsbetrag, begruendung)
       VALUES ($1, $2, $3, $4, $5, $6)
       RETURNING kuerzung_id`,
      [ebPostid, ebSubid, arzPostid, arzSubid, betrag, begruendung || null]
    );

    await recalcEbpKuerzung(client, ebPostid, ebSubid);
    await client.query('COMMIT');
    uiLog('CREATE', 'erstattungsbescheid', ebPostid, `Kürzung +${betrag}€ zu EBP ${ebSubid}`);
    return { kuerzung_id: ins.rows[0].kuerzung_id, eb_subid: ebSubid, arz_postid: arzPostid };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Ändert Betrag, Begründung und/oder Positions-Zuordnung (arzSubid) einer Kürzung.
 * `arzSubid` wird gegen die Rechnung der zugehörigen EBP validiert. Bei Betragsänderung
 * wird EBP.kuerzungsbetrag neu berechnet.
 */
export async function updateKuerzung(ebPostid, kuerzungId, fields) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const kRes = await client.query(
      `SELECT k.eb_subid, ep.arz_postid
         FROM postbuch.erstattungsbescheid_kuerzung k
         JOIN postbuch.erstattungsbescheid_einzelposition ep
           ON ep.postid = k.postid AND ep.subid = k.eb_subid
        WHERE k.postid = $1 AND k.kuerzung_id = $2
        FOR UPDATE OF k`,
      [ebPostid, kuerzungId]
    );
    if (kRes.rows.length === 0) throw httpError('Kürzung nicht gefunden', 404);
    const ebSubid = kRes.rows[0].eb_subid;
    const arzPostid = kRes.rows[0].arz_postid;

    const updates = [];
    const params = [];
    let idx = 1;

    if ('kuerzungsbetrag' in fields) {
      const betrag = Number(fields.kuerzungsbetrag);
      if (!Number.isFinite(betrag)) throw httpError('Ungültiger Kürzungsbetrag', 400);
      updates.push(`kuerzungsbetrag = $${idx++}`); params.push(betrag);
    }
    if ('begruendung' in fields) {
      updates.push(`begruendung = $${idx++}`); params.push(fields.begruendung || null);
    }
    if ('arzSubid' in fields) {
      const arzSubid = fields.arzSubid;
      if (arzSubid != null) {
        if (!arzPostid) throw httpError('Positions-Zuordnung nicht möglich: EBP hat keine verknüpfte Rechnung', 400);
        if (fields.arzPostidHint && fields.arzPostidHint !== arzPostid) {
          throw httpError(`Positions-Token gehört zu ${fields.arzPostidHint}, die EBP ist aber ${arzPostid} zugeordnet`, 400);
        }
        await assertAepExists(client, arzPostid, arzSubid);
        updates.push(`arz_postid = $${idx++}`); params.push(arzPostid);
      }
      updates.push(`arz_subid = $${idx++}`); params.push(arzSubid);
    }

    if (updates.length === 0) throw httpError('Keine aktualisierbaren Felder angegeben', 400);

    params.push(ebPostid, kuerzungId);
    await client.query(
      `UPDATE postbuch.erstattungsbescheid_kuerzung SET ${updates.join(', ')}
        WHERE postid = $${idx++} AND kuerzung_id = $${idx++}`,
      params
    );

    if ('kuerzungsbetrag' in fields) await recalcEbpKuerzung(client, ebPostid, ebSubid);
    await client.query('COMMIT');
    uiLog('UPDATE', 'erstattungsbescheid', ebPostid, `Kürzung ${kuerzungId} (EBP ${ebSubid}) geändert`);
    return { eb_subid: ebSubid, arz_postid: arzPostid };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Löscht eine Kürzung (z. B. fälschlich als solche erkannt) und berechnet
 * EBP.kuerzungsbetrag neu.
 */
export async function deleteKuerzung(ebPostid, kuerzungId) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Eine VORGEMERKTE PKV-Prüfvormerkung blockiert per FK (bkpp_kuerzung_fkey,
    // ON DELETE RESTRICT) das Löschen der Kürzung. Hier gewollt löschbar (die
    // Vormerkung entfällt als Nebeneffekt, die UI warnt vorher per Bestätigungs-
    // dialog) — nur EINGEREICHT bleibt über den Trigger
    // fn_block_kuerzung_delete_with_pruefung gesperrt. Während einer aktiven
    // Abrechnungssession blockiert fn_block_bkpp_write_during_session dieses
    // DELETE zusätzlich.
    await client.query(
      `DELETE FROM postbuch.beihilfe_kuerzung_pkv_pruefung
        WHERE eb_postid = $1 AND kuerzung_id = $2 AND status = 'VORGEMERKT'`,
      [ebPostid, kuerzungId]
    );
    const kRes = await client.query(
      `DELETE FROM postbuch.erstattungsbescheid_kuerzung
        WHERE postid = $1 AND kuerzung_id = $2 RETURNING eb_subid, arz_postid`,
      [ebPostid, kuerzungId]
    );
    if (kRes.rows.length === 0) throw httpError('Kürzung nicht gefunden', 404);
    const ebSubid = kRes.rows[0].eb_subid;
    await recalcEbpKuerzung(client, ebPostid, ebSubid);
    await client.query('COMMIT');
    uiLog('DELETE', 'erstattungsbescheid', ebPostid, `Kürzung ${kuerzungId} (EBP ${ebSubid}) gelöscht`);
    return { eb_subid: ebSubid, arz_postid: kRes.rows[0].arz_postid };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.constraint === 'kuerzung_eingereicht_delete_guard') throw httpError(err.message, 409);
    throw err;
  } finally {
    client.release();
  }
}
