/**
 * Treffervorschläge für offene Bescheidpositionen und ihre Übernahme.
 *
 * Das automatische Matching beim Auswerten eines Bescheids sucht nur in
 * eingereichten Perioden (`matchToInvoices`, Stufe 1). Bleibt eine Position
 * offen, kann das zwei Gründe haben, die beide hier als Vorschlag erscheinen:
 *
 * - Die Rechnung wurde erst nach dem Bescheid eingereicht (Treffer in einer
 *   eingereichten Periode). Übernehmen heißt: zuordnen.
 * - Die Rechnung wurde außerhalb von postbuch.net eingereicht und liegt noch
 *   in einer Sammelperiode (Stufe 2). Übernehmen heißt: zuordnen und die
 *   Rechnungen je Ursprungsperiode in eine neue eingereichte Periode buchen,
 *   die der Bescheid dann abschließt. Ohne das ginge die Rechnung mit der
 *   nächsten Abrechnung ein zweites Mal hinaus.
 *
 * Die Vorschläge werden beim Lesen berechnet (immer aktuell) und nie
 * automatisch übernommen: Gleicher Betrag bei gleicher Person
 * (Serienbehandlung) würde sonst eine Rechnung aus der nächsten Einreichung
 * ziehen. Gespeichert wird nur, was der Nutzer ablehnt
 * (`bescheid_vorschlag_abgelehnt`): Dieses Paar aus Position und Rechnung
 * wird nicht mehr vorgeschlagen.
 */
import pool from '../db.js';
import { uiLog } from '../log.js';
import { appLog } from '../app-log.js';
import { matchToInvoices, setzeEbpZuordnungImClient } from './erstattungsbescheid.js';
import {
  bewertePeriodenNachBescheid, sperreZuordnungFuerBescheid, sperrePeriodenFuerBescheid,
} from './periodenabschluss.js';
import { entferneLeereEingereichtePeriode } from './abrechnungsperiode.js';

const PERIODE_SPALTE = new Map([
  ['PKV', 'abrechnungsperiode_pkv'],
  ['Beihilfe', 'abrechnungsperiode_beihilfe'],
]);

function httpError(message, status, code) {
  const err = new Error(message);
  err.status = status;
  if (code) err.code = code;
  return err;
}

/**
 * Vorschläge für die offenen Positionen eines Bescheids.
 *
 * @param {{query: Function}} db Pool oder Client
 * @param {string} ebPostid
 * @returns {Promise<Object<number, object>>} je subid der Vorschlag:
 *   { arz_postid, periode, status, session_offen, name_arzt, rechnungsdatum, gesamtbetrag }
 */
export async function ladeVorschlaege(db, ebPostid) {
  const kopf = await db.query(
    `SELECT kostentraeger, ist_tier, bescheiddatum FROM postbuch.erstattungsbescheid WHERE postid = $1`, [ebPostid],
  );
  const kostentraeger = kopf.rows[0]?.kostentraeger;
  const spalte = PERIODE_SPALTE.get(kostentraeger);
  if (!spalte) return {};

  const offen = await db.query(
    `SELECT subid, behandelte_person, rechnungsbetrag, bezugsdatum
       FROM postbuch.erstattungsbescheid_einzelposition
      WHERE postid = $1 AND arz_postid IS NULL AND ohne_rechnungsbezug_bestaetigt_am IS NULL
        AND behandelte_person IS NOT NULL
      ORDER BY subid`,
    [ebPostid],
  );
  if (offen.rows.length === 0) return {};

  const rechnungen = await db.query(
    `SELECT a.postid, a.gesamtbetrag, a.behandelte_person, a.rechnungsdatum, a.name_arzt,
            ab.periode, ab.status::text AS status,
            EXISTS (SELECT 1 FROM postbuch._abrechnung_session_ziel z
                     WHERE z.person = ab.person AND z.kostentraeger = ab.kostentraeger
                       AND z.periode = ab.periode AND z.aktiv) AS session_offen
       FROM postbuch.arztrechnung a
       JOIN postbuch.mensch m ON m.kurzname = a.behandelte_person AND m.ist_tier = $2
       JOIN postbuch.abrechnungsperiode_buch ab
         ON ab.person = a.behandelte_person AND ab.kostentraeger = $1
        AND ab.periode = a.${spalte} AND ab.status IN ('SUBMITTED', 'COLLECTING')
      WHERE a.behandelte_person = ANY($3::text[])
        AND NOT EXISTS (
          SELECT 1 FROM postbuch.erstattungsbescheid_einzelposition x
            JOIN postbuch.erstattungsbescheid xe ON xe.postid = x.postid
           WHERE x.arz_postid = a.postid AND xe.kostentraeger = $1)
        AND NOT EXISTS (
          SELECT 1 FROM postbuch.dokument_beziehung b
           WHERE b.zu_postid = a.postid AND b.art = 'ersetzt')
      ORDER BY a.postid`,
    [kostentraeger, Boolean(kopf.rows[0].ist_tier),
      [...new Set(offen.rows.map((p) => p.behandelte_person))]],
  );
  if (rechnungen.rows.length === 0) return {};

  const abgelehnt = new Set((await db.query(
    `SELECT subid, arz_postid FROM postbuch.bescheid_vorschlag_abgelehnt WHERE eb_postid = $1`, [ebPostid],
  )).rows.map((a) => `${a.subid}:${a.arz_postid}`));

  const vorschlaege = {};
  // Eingereichte Rechnungen zuerst; nur was dort keinen Treffer hat, wird gegen
  // die sammelnden geprüft.
  let rest = offen.rows;
  for (const status of ['SUBMITTED', 'COLLECTING']) {
    const kandidaten = rechnungen.rows.filter((r) => r.status === status);
    if (rest.length === 0 || kandidaten.length === 0) continue;
    const treffer = matchToInvoices({
      bescheiddatum: kopf.rows[0].bescheiddatum,
      einzelpositionen: rest.map((p) => ({
        behandeltePerson: p.behandelte_person,
        bezugsdatum: p.bezugsdatum,
        rechnungsbetrag: p.rechnungsbetrag,
      })),
    }, kandidaten, ebPostid, {
      protokollieren: false,
      ausgeschlossen: (i, r) => abgelehnt.has(`${rest[i].subid}:${r.postid}`),
    });
    const naechsteRunde = [];
    treffer.forEach((t, i) => {
      if (!t.arz_postid) { naechsteRunde.push(rest[i]); return; }
      const r = kandidaten.find((k) => k.postid === t.arz_postid);
      vorschlaege[rest[i].subid] = {
        arz_postid: r.postid,
        periode: r.periode,
        status: r.status,
        session_offen: r.session_offen,
        name_arzt: r.name_arzt,
        rechnungsdatum: r.rechnungsdatum,
        gesamtbetrag: r.gesamtbetrag,
      };
    });
    // Eine Rechnung, die schon in Runde 1 vergeben ist, steht in Runde 2 nicht
    // zur Wahl (andere Statusgruppe), Doppelvergaben sind also ausgeschlossen.
    rest = naechsteRunde;
  }
  return vorschlaege;
}

/**
 * Übernimmt Vorschläge in einer Transaktion: ordnet die Positionen zu, bucht
 * Rechnungen aus Sammelperioden in neue eingereichte Perioden (je Person und
 * Ursprungsperiode eine, Satz der Ursprungsperiode, keine Restperiode) und
 * bewertet die Perioden des Bescheids neu.
 *
 * @param {string} ebPostid
 * @param {Array<{subid: number, arz_postid: string}>} zuordnungen
 */
export async function uebernehmeVorschlaege(ebPostid, zuordnungen) {
  if (!Array.isArray(zuordnungen) || zuordnungen.length === 0) {
    throw httpError('Keine Zuordnungen übergeben', 400);
  }
  const postids = zuordnungen.map((z) => z.arz_postid);
  if (new Set(postids).size !== postids.length || new Set(zuordnungen.map((z) => z.subid)).size !== zuordnungen.length) {
    throw httpError('Jede Rechnung und jede Position darf nur einmal vorkommen', 400);
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Reihenfolge wie bei der manuellen Zuordnung: Dokumentzeile,
    // Bescheidzuordnung, dann alle berührten Perioden in einem Aufruf.
    await client.query('SELECT postid FROM postbuch.postbuch WHERE postid = $1 FOR NO KEY UPDATE', [ebPostid]);
    const kostentraeger = await sperreZuordnungFuerBescheid(client, ebPostid);
    const spalte = PERIODE_SPALTE.get(kostentraeger);
    if (!spalte) throw httpError('Der Bescheid hat keinen Kostenträger', 409);

    const vorab = await client.query(
      `SELECT DISTINCT behandelte_person FROM postbuch.arztrechnung WHERE postid = ANY($1::text[])`, [postids],
    );
    await sperrePeriodenFuerBescheid(client, ebPostid, kostentraeger, vorab.rows.map((r) => r.behandelte_person));

    const rechnungen = await client.query(
      `SELECT a.postid, a.behandelte_person AS person, a.${spalte} AS periode,
              ab.status::text AS status, ab.satz
         FROM postbuch.arztrechnung a
         LEFT JOIN postbuch.abrechnungsperiode_buch ab
           ON ab.person = a.behandelte_person AND ab.kostentraeger = $2 AND ab.periode = a.${spalte}
        WHERE a.postid = ANY($1::text[])
        FOR UPDATE OF a`,
      [postids, kostentraeger],
    );
    const jeRechnung = new Map(rechnungen.rows.map((r) => [r.postid, r]));
    // Nach der Sperre neu prüfen: Person geändert heißt, die Vorab-Sperre passt nicht.
    if (rechnungen.rows.some((r) => !vorab.rows.some((v) => v.behandelte_person === r.person))) {
      throw httpError('Die behandelte Person einer Rechnung wurde gerade geändert. Bitte erneut versuchen.', 409);
    }

    const umzubuchen = [];
    for (const { subid, arz_postid: arzPostid } of zuordnungen) {
      // Die Position muss noch offen sein (oder schon genau diese Rechnung
      // tragen, Fall „Sammelperiode“): Eine veraltete Ansicht darf keine
      // inzwischen gesetzte Zuordnung überschreiben.
      const pos = await client.query(
        `SELECT arz_postid, ohne_rechnungsbezug_bestaetigt_am
           FROM postbuch.erstattungsbescheid_einzelposition WHERE postid = $1 AND subid = $2`,
        [ebPostid, Number(subid)],
      );
      if (!pos.rows[0]) throw httpError(`Position ${subid} nicht gefunden`, 404);
      const belegt = pos.rows[0].arz_postid
        ? pos.rows[0].arz_postid !== arzPostid
        : pos.rows[0].ohne_rechnungsbezug_bestaetigt_am != null;
      if (belegt) {
        throw httpError(`Position ${subid} wurde inzwischen anders zugeordnet. Bitte neu laden.`, 409, 'VORSCHLAG_VERALTET');
      }
      const r = jeRechnung.get(arzPostid);
      if (!r) throw httpError(`Rechnung ${arzPostid} nicht gefunden`, 404);
      if (r.status !== 'COLLECTING' && r.status !== 'SUBMITTED') {
        throw httpError(`Rechnung ${arzPostid} liegt nicht mehr in einer sammelnden oder eingereichten Periode.`, 409);
      }
      const schonBeschieden = await client.query(
        `SELECT ep.postid, ep.subid FROM postbuch.erstattungsbescheid_einzelposition ep
           JOIN postbuch.erstattungsbescheid e ON e.postid = ep.postid
          WHERE ep.arz_postid = $1 AND e.kostentraeger = $2
            AND NOT (ep.postid = $3 AND ep.subid = $4)
          LIMIT 1`,
        [arzPostid, kostentraeger, ebPostid, subid],
      );
      if (schonBeschieden.rows[0]) {
        throw httpError(`Rechnung ${arzPostid} steht bereits auf dem Erstattungsbescheid ${schonBeschieden.rows[0].postid}.`, 409);
      }
      if (r.status === 'COLLECTING') {
        const session = await client.query(
          `SELECT 1 FROM postbuch._abrechnung_session_ziel
            WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND aktiv LIMIT 1`,
          [r.person, kostentraeger, r.periode],
        );
        if (session.rows[0]) {
          throw httpError(`Die Abrechnung mit Rechnung ${arzPostid} ist noch nicht bestätigt. Bitte zuerst bestätigen.`, 409, 'ABRECHNUNG_SESSION_GESPERRT');
        }
        // Eine offene PKV-Prüfvormerkung zu dieser Rechnung bliebe sonst
        // ohne ihre Rechnung in der Sammelperiode zurück.
        if (kostentraeger === 'PKV') {
          const vormerkung = await client.query(
            `SELECT 1 FROM postbuch.beihilfe_kuerzung_pkv_pruefung p
               JOIN postbuch.erstattungsbescheid_kuerzung k ON k.kuerzung_id = p.kuerzung_id
              WHERE p.person = $1 AND p.kostentraeger = 'PKV' AND p.periode = $2
                AND p.status = 'VORGEMERKT' AND k.arz_postid = $3
              LIMIT 1`,
            [r.person, r.periode, arzPostid],
          );
          if (vormerkung.rows[0]) {
            throw httpError(`Zu Rechnung ${arzPostid} ist eine PKV-Prüfung vorgemerkt. Bitte zuerst verschieben oder entfernen.`, 409);
          }
        }
        umzubuchen.push(r);
      }
      await setzeEbpZuordnungImClient(client, ebPostid, Number(subid), arzPostid);
    }

    // Je Person und Ursprungsperiode eine neue eingereichte Periode.
    const gruppen = new Map();
    for (const r of umzubuchen) {
      const schluessel = `${r.person}\0${r.periode}`;
      const g = gruppen.get(schluessel) ?? { person: r.person, von: r.periode, satz: r.satz, postids: [] };
      g.postids.push(r.postid);
      gruppen.set(schluessel, g);
    }
    const neuePerioden = [];
    for (const g of gruppen.values()) {
      const neu = await client.query(
        `INSERT INTO postbuch.abrechnungsperiode_buch (person, kostentraeger, periode, status, satz)
         SELECT $1, $2, MAX(periode) + 1, 'SUBMITTED', $3
           FROM postbuch.abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2
         RETURNING periode`,
        [g.person, kostentraeger, g.satz],
      );
      const periode = neu.rows[0].periode;
      await client.query(
        `UPDATE postbuch.arztrechnung SET ${spalte} = $1 WHERE postid = ANY($2::text[])`,
        [periode, g.postids],
      );
      neuePerioden.push({ person: g.person, periode, von: g.von, postids: g.postids });
    }

    const bewertung = await bewertePeriodenNachBescheid(ebPostid, { grund: 'vorschlag-uebernommen', db: client });
    await client.query('COMMIT');

    uiLog('UPDATE', 'erstattungsbescheid', ebPostid,
      `${zuordnungen.length} Vorschlag/Vorschläge übernommen`
      + (neuePerioden.length
        ? `; außerhalb eingereicht: ${neuePerioden.map((p) => `${p.person}/${kostentraeger} ${p.von} → ${p.periode} (${p.postids.join(', ')})`).join('; ')}`
        : ''));
    return {
      kostentraeger,
      zuordnungen: zuordnungen.map(({ subid, arz_postid }) => ({ subid: Number(subid), arz_postid })),
      neue_perioden: neuePerioden.map(({ person, periode, von }) => ({ person, periode, von })),
      abgeschlossen: bewertung.abgeschlossen?.length ?? 0,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Nimmt eine Übernahme zurück, solange die dabei angelegten Perioden
 * unverändert sind: Positionen lösen, Rechnungen zurück in die höchste
 * Sammelperiode, neue Perioden löschen.
 *
 * @param {string} ebPostid
 * @param {{zuordnungen: Array<{subid, arz_postid}>, neue_perioden: Array<{person, periode}>}} uebernahme
 */
export async function nimmUebernahmeZurueck(ebPostid, { zuordnungen = [], neue_perioden: neuePerioden = [] }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT postid FROM postbuch.postbuch WHERE postid = $1 FOR NO KEY UPDATE', [ebPostid]);
    const kostentraeger = await sperreZuordnungFuerBescheid(client, ebPostid);
    const spalte = PERIODE_SPALTE.get(kostentraeger);
    if (!spalte) throw httpError('Der Bescheid hat keinen Kostenträger', 409);
    await sperrePeriodenFuerBescheid(client, ebPostid, kostentraeger, neuePerioden.map((p) => p.person));

    const unveraendert = httpError('Die übernommenen Perioden wurden inzwischen verändert. Rückgängig ist nicht mehr möglich.', 409);
    if (new Set(neuePerioden.map((p) => `${p.person}\0${p.periode}`)).size !== neuePerioden.length) {
      throw httpError('Ungültige Angaben', 400);
    }
    const uebernommen = new Set(zuordnungen.map((z) => z.arz_postid));
    for (const { person, periode } of neuePerioden) {
      const p = await client.query(
        `SELECT status::text AS status, eb_postid, ursprungsperiode,
                EXISTS (SELECT 1 FROM postbuch.abrechnungsperiode_buch k
                         WHERE k.person = ab.person AND k.kostentraeger = ab.kostentraeger
                           AND k.ursprungsperiode = ab.periode) AS hat_rest
           FROM postbuch.abrechnungsperiode_buch ab
          WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
        [person, kostentraeger, periode],
      );
      const z = p.rows[0];
      const passend = z && z.ursprungsperiode == null && !z.hat_rest
        && ((z.status === 'COMPLETED' && z.eb_postid === ebPostid) || (z.status === 'SUBMITTED' && z.eb_postid == null));
      if (!passend) throw unveraendert;
      // Die Periode darf genau die übernommenen Rechnungen enthalten: Was
      // danach hineingelegt wurde, wandert nicht mit zurück.
      const inhalt = await client.query(
        `SELECT postid FROM postbuch.arztrechnung WHERE behandelte_person = $1 AND ${spalte} = $2`,
        [person, periode],
      );
      if (inhalt.rows.length === 0 || inhalt.rows.some((r) => !uebernommen.has(r.postid))) throw unveraendert;
    }

    for (const { subid, arz_postid: arzPostid } of zuordnungen) {
      const ep = await client.query(
        `SELECT arz_postid FROM postbuch.erstattungsbescheid_einzelposition WHERE postid = $1 AND subid = $2`,
        [ebPostid, Number(subid)],
      );
      if (ep.rows[0]?.arz_postid !== arzPostid) throw unveraendert;
      await setzeEbpZuordnungImClient(client, ebPostid, Number(subid), null);
    }
    await bewertePeriodenNachBescheid(ebPostid, { grund: 'vorschlag-zurueckgenommen', db: client });

    for (const { person, periode } of neuePerioden) {
      const ziel = await client.query(
        `SELECT periode FROM postbuch.abrechnungsperiode_buch
          WHERE person = $1 AND kostentraeger = $2 AND status = 'COLLECTING'
          ORDER BY periode DESC LIMIT 1`,
        [person, kostentraeger],
      );
      if (!ziel.rows[0]) throw httpError(`Für ${person} gibt es keine sammelnde ${kostentraeger}-Periode.`, 409);
      await client.query(
        `UPDATE postbuch.arztrechnung SET ${spalte} = $1 WHERE behandelte_person = $2 AND ${spalte} = $3`,
        [ziel.rows[0].periode, person, periode],
      );
      if (!await entferneLeereEingereichtePeriode(client, person, kostentraeger, periode)) throw unveraendert;
    }

    await client.query('COMMIT');
    uiLog('UPDATE', 'erstattungsbescheid', ebPostid,
      `Übernahme von ${zuordnungen.length} Vorschlag/Vorschlägen zurückgenommen`);
    return { ok: true };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Zahl der Vorschläge für die Meldung nach dem Auswerten; Fehler zählen als 0. */
export async function zaehleVorschlaege(ebPostid) {
  try {
    return Object.keys(await ladeVorschlaege(pool, ebPostid)).length;
  } catch (err) {
    appLog('WARN', 'erstattungsbescheid', `${ebPostid}: Vorschläge nicht ermittelbar: ${err.message}`,
      { entity: 'postbuch', entityId: ebPostid });
    return 0;
  }
}

/** Abgelehnte Vorschläge eines Bescheids: je subid die abgelehnten Rechnungen. */
export async function ladeAbgelehnte(db, ebPostid) {
  const { rows } = await db.query(
    `SELECT a.subid, a.arz_postid
       FROM postbuch.bescheid_vorschlag_abgelehnt a
       JOIN postbuch.erstattungsbescheid_einzelposition ep ON ep.postid = a.eb_postid AND ep.subid = a.subid
      WHERE a.eb_postid = $1 AND ep.arz_postid IS NULL AND ep.ohne_rechnungsbezug_bestaetigt_am IS NULL
      ORDER BY a.subid, a.abgelehnt_am`,
    [ebPostid],
  );
  const ergebnis = {};
  for (const r of rows) (ergebnis[r.subid] ||= []).push(r.arz_postid);
  return ergebnis;
}

/** Prüft die Paare { subid, arz_postid } aus einer Anfrage (400 bei Unsinn). */
export function lesePaare(paare) {
  if (!Array.isArray(paare) || paare.length === 0 || paare.length > 200) {
    throw httpError('Keine Vorschläge angegeben.', 400);
  }
  return paare.map((p) => {
    const subid = Number(p?.subid);
    const arz = String(p?.arz_postid ?? '');
    if (!Number.isInteger(subid) || subid < 1 || subid > 2147483647 || !/^P\d{6}$/.test(arz)) throw httpError('Ungültiger Vorschlag.', 400);
    return { subid, arz_postid: arz };
  });
}

/**
 * Lehnt Vorschläge ab. Nur aktuelle Vorschläge sind ablehnbar; das verhindert,
 * dass eine veraltete Ansicht ein anderes Paar sperrt.
 */
export async function lehneVorschlaegeAb(ebPostid, paare, { von = null } = {}) {
  const liste = lesePaare(paare);
  const aktuell = await ladeVorschlaege(pool, ebPostid);
  for (const p of liste) {
    if (aktuell[p.subid]?.arz_postid !== p.arz_postid) {
      throw httpError(`Für Position ${p.subid} gibt es diesen Vorschlag nicht mehr. Bitte neu laden.`, 409, 'VORSCHLAG_VERALTET');
    }
  }
  try {
    await pool.query(
      `INSERT INTO postbuch.bescheid_vorschlag_abgelehnt (eb_postid, subid, arz_postid, abgelehnt_von)
       SELECT $1, x.subid, x.arz_postid, $4
         FROM unnest($2::int[], $3::text[]) AS x(subid, arz_postid)
       ON CONFLICT DO NOTHING`,
      [ebPostid, liste.map((p) => p.subid), liste.map((p) => p.arz_postid), von],
    );
  } catch (err) {
    // Position zwischen Prüfung und Eintrag gelöscht (Fremdschlüssel).
    if (err.code === '23503') throw httpError('Der Bescheid wurde inzwischen geändert. Bitte neu laden.', 409, 'VORSCHLAG_VERALTET');
    throw err;
  }
  uiLog('UPDATE', 'erstattungsbescheid', ebPostid,
    `${liste.length} Vorschlag/Vorschläge abgelehnt: ${liste.map((p) => `Position ${p.subid} (${p.arz_postid})`).join(', ')}`);
  return { abgelehnt: liste };
}

/** Hebt Ablehnungen auf; die Rechnungen werden wieder vorgeschlagen, sofern sie noch passen. */
export async function nimmAblehnungZurueck(ebPostid, paare) {
  const liste = lesePaare(paare);
  for (const p of liste) {
    await pool.query(
      `DELETE FROM postbuch.bescheid_vorschlag_abgelehnt WHERE eb_postid = $1 AND subid = $2 AND arz_postid = $3`,
      [ebPostid, p.subid, p.arz_postid],
    );
  }
  return { zurueckgenommen: liste };
}

/**
 * Alle Bescheide mit offenen Vorschlägen (Dashboard-Karte). Geprüft werden
 * nur Bescheide mit mindestens einer offenen Position.
 */
export async function offeneVorschlaegeUebersicht(db = pool) {
  const { rows } = await db.query(
    `SELECT e.postid, e.kostentraeger, e.bescheiddatum, p.kontakt, p.briefdatum,
            array_agg(DISTINCT ep.behandelte_person) FILTER (WHERE ep.behandelte_person IS NOT NULL) AS personen
       FROM postbuch.erstattungsbescheid e
       JOIN postbuch.postbuch p ON p.postid = e.postid
       JOIN postbuch.erstattungsbescheid_einzelposition ep ON ep.postid = e.postid
      WHERE ep.arz_postid IS NULL AND ep.ohne_rechnungsbezug_bestaetigt_am IS NULL
        AND e.kostentraeger IN ('PKV', 'Beihilfe')
        -- Nur Bescheide, für deren offene Positionen überhaupt eine Rechnung
        -- der Person in einer eingereichten oder sammelnden Periode liegt.
        AND EXISTS (
          SELECT 1 FROM postbuch.arztrechnung a
            JOIN postbuch.abrechnungsperiode_buch ab
              ON ab.person = a.behandelte_person AND ab.kostentraeger = e.kostentraeger
             AND ab.periode = CASE WHEN e.kostentraeger = 'PKV'
                                   THEN a.abrechnungsperiode_pkv ELSE a.abrechnungsperiode_beihilfe END
             AND ab.status IN ('SUBMITTED', 'COLLECTING')
           WHERE a.behandelte_person = ep.behandelte_person)
      GROUP BY e.postid, e.kostentraeger, e.bescheiddatum, p.kontakt, p.briefdatum
      ORDER BY COALESCE(e.bescheiddatum, p.briefdatum) DESC NULLS LAST, e.postid DESC
      LIMIT 200`,
  );
  const ergebnis = [];
  for (const r of rows) {
    const vorschlaege = await ladeVorschlaege(db, r.postid);
    const werte = Object.values(vorschlaege);
    if (werte.length === 0) continue;
    ergebnis.push({
      postid: r.postid,
      kostentraeger: r.kostentraeger,
      bescheiddatum: r.bescheiddatum || r.briefdatum,
      kontakt: r.kontakt,
      personen: r.personen || [],
      anzahl: werte.length,
      ausSammelperiode: werte.filter((v) => v.status === 'COLLECTING').length,
    });
  }
  return ergebnis;
}
