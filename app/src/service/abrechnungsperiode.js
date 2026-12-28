/**
 * service/abrechnungsperiode.js — Manuelle Perioden-Operationen
 *
 * Der Session-Lifecycle (Start/Bestätigen/Ablehnen/Cleanup der Abrechnungs-
 * sessions) lebt seit der Härtung (E4) in service/abrechnung-session.js —
 * dort liegen auch die vier relationalen Session-Tabellen als Wahrheit.
 * Diese Datei bleibt bewusst nur für die Perioden-Operationen zuständig:
 *   - setPeriodeStatus()     — SUBMITTED↔COLLECTING umschalten (auch generisch nutzbar)
 *   - omitPeriode()          – COLLECTING→OMITTED + neue COLLECTING+1 (nur mit Kostenträger-Flag)
 *   - restorePeriode()       — Generisches Status-Restore (Undo-Helper)
 *   - deletePeriodeHighest() — Höchste COLLECTING löschen (Rechnungen → nächsthöhere COLLECTING)
 *   - mergePerioden()        — Source-COLLECTING in Target-COLLECTING mergen
 *   - bearbeitePeriode()     — Erstattungssatz bzw. BRE-Schwelle einer offenen Periode ändern
 *
 * Zurückgehaltene Perioden (WITHHELD, Beitragsrückerstattung, service/bre.js)
 * nimmt keine der Altoperationen an. Ihr einziger Rückweg ist das Einreichen
 * über den Abrechnungsassistenten bzw. das Häkchen „BRE-unbeachtlich“ je
 * Rechnung. Bearbeiten (Satz/Schwelle) ist erlaubt.
 */

import pool from '../db.js';
import { appLog } from '../app-log.js';
import { sperrePerioden } from './perioden-sperre.js';

// ── Manuelle Perioden-Operationen ─────────────────────────────────────────────

/**
 * Räumt das Herkunftsfeld `ursprungsperiode` auf, wenn eine Periode manuell
 * gelöscht oder zusammengeführt wird.
 *
 * Bewusst ohne lückenlose Mehrfachherkunft: Nach einem Merge stammen die
 * Rechnungen der Zielperiode aus zwei Quellen — eine einzelne Ursprungsnummer
 * wäre dann schlicht falsch. Das Feld entfällt deshalb, die Beziehung bleibt
 * nur noch im Anwendungsprotokoll nachvollziehbar.
 *
 * @param {number} geloeschtePeriode  Periode, die verschwindet (verwaiste Kinder)
 * @param {number|null} zielPeriode   Periode, die deren Rechnungen übernimmt
 */
export async function loeseHerkunftAuf(client, person, kostentraeger, geloeschtePeriode, zielPeriode) {
  const entityId = `${person}/${kostentraeger}/${geloeschtePeriode}`;

  const eigene = await client.query(
    `SELECT ursprungsperiode FROM abrechnungsperiode_buch
     WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
    [person, kostentraeger, geloeschtePeriode]
  );
  const eigeneHerkunft = eigene.rows[0]?.ursprungsperiode ?? null;
  if (eigeneHerkunft != null) {
    appLog('INFO', 'abrechnungsperiode',
      `Herkunft entfällt: Periode ${geloeschtePeriode} (aus ${eigeneHerkunft}) wird aufgelöst`,
      { entity: 'abrechnungsperiode', entityId });
  }

  const verwaist = await client.query(
    `UPDATE abrechnungsperiode_buch SET ursprungsperiode = NULL
     WHERE person = $1 AND kostentraeger = $2 AND ursprungsperiode = $3
     RETURNING periode`,
    [person, kostentraeger, geloeschtePeriode]
  );
  for (const r of verwaist.rows) {
    appLog('INFO', 'abrechnungsperiode',
      `Herkunft entfällt: Periode ${r.periode} verliert ihre Ursprungsperiode ${geloeschtePeriode} (aufgelöst)`,
      { entity: 'abrechnungsperiode', entityId });
  }

  if (zielPeriode != null) {
    const ziel = await client.query(
      `SELECT ursprungsperiode AS alt FROM abrechnungsperiode_buch
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND ursprungsperiode IS NOT NULL
       FOR UPDATE`,
      [person, kostentraeger, zielPeriode]
    );
    if (ziel.rows.length > 0) {
      await client.query(
        `UPDATE abrechnungsperiode_buch SET ursprungsperiode = NULL
         WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
        [person, kostentraeger, zielPeriode]
      );
      appLog('INFO', 'abrechnungsperiode',
        `Herkunft entfällt: Zielperiode ${zielPeriode} (bisher aus ${ziel.rows[0].alt}) übernimmt Rechnungen aus Periode ${geloeschtePeriode}`,
        { entity: 'abrechnungsperiode', entityId });
    }
  }
}

/**
 * Löscht eine eingereichte Periode, die durch Umbuchen leer geworden ist –
 * typischerweise eine Restperiode, deren letzte Rechnung erneut eingereicht
 * wird. Leer heißt: kein Abschlussbescheid, keine Rechnung, keine Anpinnung,
 * keine Prüfvormerkung. Eine Periode, die je Ziel einer Abrechnungssession war,
 * bleibt als Spur dieser Einreichung stehen und kann manuell abgeschlossen
 * werden. Der Aufrufer hält die Periodensperre.
 *
 * @returns {Promise<boolean>} true, wenn die Periode gelöscht wurde
 */
export async function entferneLeereEingereichtePeriode(client, person, kostentraeger, periode) {
  const spalte = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';
  const kandidat = await client.query(
    `SELECT 1 FROM abrechnungsperiode_buch ab
      WHERE ab.person = $1 AND ab.kostentraeger = $2 AND ab.periode = $3
        AND ab.status = 'SUBMITTED' AND ab.eb_postid IS NULL
        AND NOT EXISTS (SELECT 1 FROM arztrechnung a
                         WHERE a.behandelte_person = ab.person AND a.${spalte} = ab.periode)
        AND NOT EXISTS (SELECT 1 FROM dokument_pin d
                         WHERE d.person = ab.person AND d.kostentraeger = ab.kostentraeger
                           AND d.periode = ab.periode)
        AND NOT EXISTS (SELECT 1 FROM beihilfe_kuerzung_pkv_pruefung b
                         WHERE b.person = ab.person AND b.kostentraeger = ab.kostentraeger
                           AND b.periode = ab.periode)
        AND NOT EXISTS (SELECT 1 FROM _abrechnung_session_ziel z
                         WHERE z.person = ab.person AND z.kostentraeger = ab.kostentraeger
                           AND z.periode = ab.periode)
      FOR UPDATE`,
    [person, kostentraeger, periode]
  );
  if (kandidat.rows.length === 0) return false;
  await loeseHerkunftAuf(client, person, kostentraeger, periode, null);
  await client.query(
    `DELETE FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
    [person, kostentraeger, periode]
  );
  appLog('INFO', 'abrechnungsperiode',
    `Leere eingereichte Periode ${person}/${kostentraeger}/${periode} nach Umbuchen gelöscht`,
    { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${periode}` });
  return true;
}

/**
 * Blockiert konkurrierende Ziel-/Dokument-/Vormerkungsoperationen, solange für
 * (person, kostentraeger, periode) eine aktive Abrechnungssession existiert.
 * `client` muss die Periodenzeile bereits FOR UPDATE gesperrt haben.
 */
export async function throwIfSessionLocked(client, person, kostentraeger, periode) {
  const locked = await client.query(
    `SELECT 1 FROM _abrechnung_session_ziel
     WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND aktiv LIMIT 1`,
    [person, kostentraeger, periode]
  );
  if (locked.rows.length > 0) {
    const err = new Error('Für diese Periode läuft bereits eine Abrechnungssession. Bitte zuerst abschließen oder abbrechen.');
    err.code = 'ABRECHNUNG_SESSION_GESPERRT';
    throw err;
  }
}

/**
 * Entfernt erledigte Session-Reservierungen, bevor ihre referenzierte
 * Periode gelöscht wird. Abgebrochene, verworfene oder abgelaufene Sessions
 * setzen ihre Zielzeilen bewusst nur auf `aktiv = false`, damit die Session
 * selbst als Historie bestehen bleiben kann. Die FK auf die Periode ist aber
 * RESTRICT; ohne diese lokale Bereinigung würde eine fachlich freigegebene
 * Periode beim Merge/Löschen trotzdem an einer rein historischen
 * Reservierungszeile hängen bleiben.
 *
 * Aktive Reservierungen werden hier absichtlich nicht angerührt. Der Aufrufer
 * hat sie unmittelbar zuvor über throwIfSessionLocked geprüft und bricht bei
 * einer solchen Session ab.
 */
export async function entferneInaktiveSessionZiele(client, person, kostentraeger, periode) {
  await client.query(
    `DELETE FROM _abrechnung_session_ziel
     WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND NOT aktiv`,
    [person, kostentraeger, periode]
  );
}

/**
 * Hängt alle Anpinnungen einer Periode auf eine andere um, bevor die Periode
 * gelöscht wird (die FK ist RESTRICT). Gibt die Dokumente zurück, damit das
 * Rückgängigmachen genau diese zurückholt.
 *
 * @returns {Promise<string[]>} postids der umgehängten Anpinnungen
 */
async function haengePinsUm(client, person, kostentraeger, von, nach) {
  const r = await client.query(
    `UPDATE dokument_pin SET periode = $1
     WHERE person = $2 AND kostentraeger = $3 AND periode = $4
     RETURNING postid`,
    [nach, person, kostentraeger, von]
  );
  return r.rows.map((zeile) => zeile.postid);
}

/**
 * Blockiert Operationen, die eine offene ('VORGEMERKT') PKV-Prüfvormerkung als
 * Nebeneffekt verlieren lassen würden. Vormerkungen existieren ausschließlich
 * für kostentraeger='PKV' (Schema-CHECK), daher no-op für Beihilfe.
 */
async function throwIfOffenePruefvormerkung(client, person, kostentraeger, periode, meldung) {
  if (kostentraeger !== 'PKV') return;
  const offen = await client.query(
    `SELECT 1 FROM beihilfe_kuerzung_pkv_pruefung
     WHERE person = $1 AND kostentraeger = 'PKV' AND periode = $2 AND status = 'VORGEMERKT' LIMIT 1`,
    [person, periode]
  );
  if (offen.rows.length > 0) {
    const err = new Error(meldung);
    err.code = 'PKV_PRUEFUNG_OFFEN';
    throw err;
  }
}

// Anzeigenamen der Status für Fehlermeldungen, die bis in die Oberfläche
// durchgereicht werden. Die Enum-Werte selbst bleiben in DB und API unverändert.
const STATUS_ANZEIGE = {
  COLLECTING: 'SAMMELT',
  SUBMITTED: 'EINGEREICHT',
  COMPLETED: 'ABGESCHLOSSEN',
  OMITTED: 'AUSGELASSEN',
  WITHHELD: 'ZURÜCKGEHALTEN',
};
const anzeige = (status) => STATUS_ANZEIGE[status] || status;

/**
 * Setzt eine Periode auf einen neuen Status.
 * Erlaubte Übergänge (sonst Fehler):
 *   - SUBMITTED → COLLECTING   (manuelle Rückstufung)
 *   - COLLECTING → SUBMITTED   (Undo von SUBMITTED→COLLECTING)
 *   - OMITTED → COLLECTING     (Undo von COLLECTING→OMITTED)
 *   - COLLECTING → OMITTED     (Redo nach OMITTED-Undo)
 *   - SUBMITTED → COMPLETED    (manueller Abschluss, nur ohne Rechnungen)
 *   - COMPLETED → SUBMITTED    (Wieder öffnen, nur ohne Abschlussbescheid)
 *
 * Eine eingereichte Periode ohne Rechnungen (nur Anpinnungen oder
 * PKV-Prüfvormerkungen) kann kein Bescheid abschließen, denn der Abschluss
 * hängt an Rechnungstreffern (service/periodenabschluss.js). Sie wird deshalb
 * von Hand abgeschlossen und trägt dann keinen `eb_postid`.
 */
export async function setPeriodeStatus({ person, kostentraeger, periode, targetStatus, expectedCurrentStatus }) {
  const VALID = new Set(['COLLECTING', 'SUBMITTED', 'COMPLETED', 'OMITTED']);
  if (!VALID.has(targetStatus)) throw new Error(`Ungültiger Zielstatus: ${targetStatus}`);
  if (!['PKV', 'Beihilfe'].includes(kostentraeger)) throw new Error('Ungültiger Kostenträger');

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    const cur = await client.query(
      `SELECT status, eb_postid FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
      [person, kostentraeger, periode]
    );
    if (cur.rows.length === 0) throw new Error('Periode nicht gefunden');
    const currentStatus = cur.rows[0].status;
    const ebPostid = cur.rows[0].eb_postid;

    if (expectedCurrentStatus && currentStatus !== expectedCurrentStatus) {
      throw new Error(`Aktueller Status ist '${anzeige(currentStatus)}', erwartet '${anzeige(expectedCurrentStatus)}'`);
    }

    // Übergangsregeln
    const allowed = {
      SUBMITTED:   ['COLLECTING', 'COMPLETED'],
      COLLECTING:  ['SUBMITTED', 'OMITTED'],
      OMITTED:     ['COLLECTING'],
      COMPLETED:   ['SUBMITTED'],
    };
    if (currentStatus === 'COMPLETED' && ebPostid) {
      throw new Error('ABGESCHLOSSEN-Perioden können nur durch Löschen des Erstattungsbescheids zurückgesetzt werden');
    }
    if (currentStatus === 'WITHHELD') {
      throw new Error('ZURÜCKGEHALTEN-Perioden werden nur über den Abrechnungsassistenten eingereicht');
    }
    if (!allowed[currentStatus]?.includes(targetStatus)) {
      throw new Error(`Übergang ${anzeige(currentStatus)} → ${anzeige(targetStatus)} nicht erlaubt`);
    }

    await throwIfSessionLocked(client, person, kostentraeger, periode);

    if (currentStatus === 'SUBMITTED' && targetStatus === 'COMPLETED') {
      const spalte = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';
      const rechnungen = await client.query(
        `SELECT count(*)::int AS anzahl FROM arztrechnung WHERE behandelte_person = $1 AND ${spalte} = $2`,
        [person, periode]
      );
      if (rechnungen.rows[0].anzahl > 0) {
        const err = new Error('Perioden mit Rechnungen schließt der Erstattungsbescheid ab. Manuell abschließen lassen sich nur Perioden ohne Rechnungen.');
        err.code = 'PERIODE_HAT_RECHNUNGEN';
        throw err;
      }
      // Noch nicht eingereichte Anhänge gehören in die nächste Einreichung,
      // nicht in eine abgeschlossene Periode.
      const vorgemerkt = await client.query(
        `SELECT 1 FROM dokument_pin
          WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND status = 'VORGEMERKT'
         UNION ALL
         SELECT 1 FROM beihilfe_kuerzung_pkv_pruefung
          WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND status = 'VORGEMERKT'
         LIMIT 1`,
        [person, kostentraeger, periode]
      );
      if (vorgemerkt.rows.length > 0) {
        const err = new Error('Die Periode enthält noch vorgemerkte Anhänge. Bitte zuerst verschieben oder entfernen.');
        err.code = 'PERIODE_HAT_VORMERKUNGEN';
        throw err;
      }
    }

    if (currentStatus === 'COLLECTING' && (targetStatus === 'SUBMITTED' || targetStatus === 'OMITTED')) {
      await throwIfOffenePruefvormerkung(client, person, kostentraeger, periode,
        targetStatus === 'SUBMITTED'
          ? 'Periode enthält offene PKV-Prüfvormerkungen. Einreichung nur über den erweiterten Abrechnungsassistenten möglich.'
          : 'Periode enthält offene PKV-Prüfvormerkungen. Bitte zuerst verschieben oder entfernen.');
    }

    await client.query(
      `UPDATE abrechnungsperiode_buch SET status = $4
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
      [person, kostentraeger, periode, targetStatus]
    );

    // SUBMITTED → COLLECTING (manuelle Rückstufung): eingereichte Prüfvormerkungen
    // wieder vormerkbar machen. Das frühere Einreichungsdatum bleibt als Audit stehen.
    if (currentStatus === 'SUBMITTED' && targetStatus === 'COLLECTING' && kostentraeger === 'PKV') {
      await client.query(
        `UPDATE beihilfe_kuerzung_pkv_pruefung SET status = 'VORGEMERKT'
         WHERE person = $1 AND kostentraeger = 'PKV' AND periode = $2 AND status = 'EINGEREICHT'`,
        [person, periode]
      );
    }
    // Anpinnungen folgen dem Status in beide Richtungen; `eingereicht_am`
    // kennzeichnet, was schon einmal eingereicht war.
    if (currentStatus === 'SUBMITTED' && targetStatus === 'COLLECTING') {
      await client.query(
        `UPDATE dokument_pin SET status = 'VORGEMERKT'
         WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND status = 'EINGEREICHT'`,
        [person, kostentraeger, periode]
      );
    }
    if (currentStatus === 'COLLECTING' && targetStatus === 'SUBMITTED') {
      await client.query(
        `UPDATE dokument_pin SET status = 'EINGEREICHT'
         WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND status = 'VORGEMERKT'
           AND eingereicht_am IS NOT NULL`,
        [person, kostentraeger, periode]
      );
      const offenePins = await client.query(
        `SELECT 1 FROM dokument_pin
         WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND status = 'VORGEMERKT' LIMIT 1`,
        [person, kostentraeger, periode]
      );
      if (offenePins.rows.length > 0) {
        const err = new Error('An dieser Periode sind Dokumente angepinnt, die noch nicht eingereicht wurden. Einreichung nur über den Abrechnungsassistenten möglich.');
        err.code = 'PERIODE_HAT_VORMERKUNGEN';
        throw err;
      }
    }

    await client.query('COMMIT');
    appLog('INFO', 'abrechnungsperiode',
      `Status ${currentStatus}→${targetStatus}: ${person}/${kostentraeger}/${periode}`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${periode}` });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Setzt eine COLLECTING-Periode auf OMITTED und legt neue COLLECTING+1 an,
 * sofern noch keine höhere COLLECTING für (person, kt) existiert.
 *
 * Gibt {createdPeriode} zurück — die neu angelegte COLLECTING-Periode (oder null).
 */
export async function omitPeriode({ person, kostentraeger, periode }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    const cur = await client.query(
      `SELECT status FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
      [person, kostentraeger, periode]
    );
    if (cur.rows.length === 0) throw new Error('Periode nicht gefunden');
    if (cur.rows[0].status !== 'COLLECTING') throw new Error('Nur SAMMELT-Perioden können auf AUSGELASSEN gesetzt werden');

    await throwIfSessionLocked(client, person, kostentraeger, periode);
    await throwIfOffenePruefvormerkung(client, person, kostentraeger, periode,
      'Periode enthält offene PKV-Prüfvormerkungen. Bitte zuerst verschieben oder entfernen.');

    await client.query(
      `UPDATE abrechnungsperiode_buch SET status = 'OMITTED'
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
      [person, kostentraeger, periode]
    );

    // Neue COLLECTING nur anlegen, wenn keine weitere existiert und die Person
    // den Kostenträger noch hat (abgewählt: nichts mehr zu sammeln).
    const stillColl = await client.query(
      `SELECT 1 FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND status = 'COLLECTING' LIMIT 1`,
      [person, kostentraeger]
    );
    const flag = await client.query(
      `SELECT CASE $2::text WHEN 'PKV' THEN pkv ELSE beihilfe END AS aktiv
         FROM postbuch.mensch WHERE kurzname = $1`,
      [person, kostentraeger]
    );
    let createdPeriode = null;
    if (stillColl.rows.length === 0 && flag.rows[0]?.aktiv === true) {
      const ins = await client.query(
        `INSERT INTO abrechnungsperiode_buch (person, kostentraeger, periode, status, satz)
         SELECT $1, $2, COALESCE(MAX(periode), 0) + 1, 'COLLECTING',
                CASE $2::text
                  WHEN 'PKV' THEN (SELECT pkv_satz FROM postbuch.mensch WHERE kurzname = $1)
                  ELSE (SELECT beihilfe_satz FROM postbuch.mensch WHERE kurzname = $1)
                END
         FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2
         RETURNING periode`,
        [person, kostentraeger]
      );
      createdPeriode = ins.rows[0]?.periode ?? null;
    }

    await client.query('COMMIT');
    appLog('INFO', 'abrechnungsperiode',
      `OMITTED: ${person}/${kostentraeger}/${periode}${createdPeriode ? ` (neue COLLECTING=${createdPeriode})` : ''}`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${periode}` });
    return { createdPeriode };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Löscht die höchste COLLECTING-Periode für (person, kt). Zulässig nur,
 * wenn mindestens 2 COLLECTING existieren und die Zielperiode die höchste ist.
 * Vor dem Löschen werden alle Rechnungen dieser Periode auf die
 * nächst-niedrigere COLLECTING umgebucht.
 *
 * Gibt Snapshot {deletedPeriode, movedPostIds, targetPeriode, satz, movedKuerzungen, movedPins} zurück (für Undo).
 */
export async function deleteHighestCollecting({ person, kostentraeger, periode }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    const colls = await client.query(
      `SELECT periode, satz FROM abrechnungsperiode_buch
       WHERE person = $1 AND kostentraeger = $2 AND status = 'COLLECTING'
       ORDER BY periode DESC FOR UPDATE`,
      [person, kostentraeger]
    );
    if (colls.rows.length < 2) throw new Error('Mindestens zwei SAMMELT-Perioden nötig');
    const highest = colls.rows[0].periode;
    const nextLower = colls.rows[1].periode;
    if (periode !== highest) throw new Error(`Nur die höchste SAMMELT-Periode (${highest}) darf gelöscht werden`);

    await throwIfSessionLocked(client, person, kostentraeger, highest);
    await throwIfSessionLocked(client, person, kostentraeger, nextLower);

    const periodeCol = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';

    // Rechnungen der zu löschenden Periode umbuchen auf nextLower
    const moved = await client.query(
      `UPDATE arztrechnung SET ${periodeCol} = $1
       WHERE behandelte_person = $2 AND ${periodeCol} = $3
       RETURNING postid`,
      [nextLower, person, highest]
    );

    // Offene/eingereichte PKV-Prüfvormerkungen dieser Periode auf die
    // verbleibende Zielperiode umhängen — dürfen nie als Nebeneffekt verlorengehen.
    let movedKuerzungen = [];
    if (kostentraeger === 'PKV') {
      const movedK = await client.query(
        `UPDATE beihilfe_kuerzung_pkv_pruefung
         SET periode = $1, vorherige_periode = $3
         WHERE person = $2 AND kostentraeger = 'PKV' AND periode = $3
         RETURNING eb_postid, eb_subid, kuerzung_id`,
        [nextLower, person, highest]
      );
      movedKuerzungen = movedK.rows;
    }
    const movedPins = await haengePinsUm(client, person, kostentraeger, highest, nextLower);

    await loeseHerkunftAuf(client, person, kostentraeger, highest, nextLower);

    await entferneInaktiveSessionZiele(client, person, kostentraeger, highest);

    await client.query(
      `DELETE FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
      [person, kostentraeger, highest]
    );

    await client.query('COMMIT');
    appLog('INFO', 'abrechnungsperiode',
      `Höchste COLLECTING gelöscht: ${person}/${kostentraeger}/${highest} – ${moved.rows.length} Rg., ${movedKuerzungen.length} Prüfvormerkung(en), ${movedPins.length} Anpinnung(en) → Periode ${nextLower}`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${highest}` });
    return {
      deletedPeriode: highest,
      movedPostIds: moved.rows.map(r => r.postid),
      targetPeriode: nextLower,
      satz: colls.rows[0].satz,
      movedKuerzungen,
      movedPins,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Merged eine Source-Periode in die höchste COLLECTING-Periode.
 * Source darf COLLECTING oder OMITTED sein (für OMITTED-Merge).
 * Alle Rechnungen werden umgebucht, die Source-Periode wird gelöscht.
 *
 * Gibt Snapshot {mergedPeriode, movedPostIds, targetPeriode, sourceStatus, satz, movedKuerzungen, movedPins} zurück (für Undo).
 */
export async function mergePerioden({ person, kostentraeger, sourcePeriode, targetPeriode }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    const src = await client.query(
      `SELECT status, satz FROM abrechnungsperiode_buch
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
      [person, kostentraeger, sourcePeriode]
    );
    if (src.rows.length === 0) throw new Error('Source-Periode nicht gefunden');
    const sourceStatus = src.rows[0].status;
    if (!['COLLECTING', 'OMITTED'].includes(sourceStatus)) {
      throw new Error(`Quellperiode muss SAMMELT oder AUSGELASSEN sein (ist ${anzeige(sourceStatus)})`);
    }
    if (sourcePeriode === targetPeriode) throw new Error('Source und Target sind identisch');

    const colls = await client.query(
      `SELECT periode FROM abrechnungsperiode_buch
       WHERE person = $1 AND kostentraeger = $2 AND status = 'COLLECTING'
       ORDER BY periode DESC FOR UPDATE`,
      [person, kostentraeger]
    );
    const collPerioden = colls.rows.map(r => r.periode);
    if (collPerioden.length === 0) throw new Error('Keine SAMMELT-Periode als Ziel vorhanden');
    const highest = collPerioden[0];
    if (targetPeriode !== highest) throw new Error(`Ziel muss die höchste SAMMELT-Periode (${highest}) sein`);

    await throwIfSessionLocked(client, person, kostentraeger, sourcePeriode);
    await throwIfSessionLocked(client, person, kostentraeger, targetPeriode);

    const periodeCol = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';
    const moved = await client.query(
      `UPDATE arztrechnung SET ${periodeCol} = $1
       WHERE behandelte_person = $2 AND ${periodeCol} = $3
       RETURNING postid`,
      [targetPeriode, person, sourcePeriode]
    );

    // Offene/eingereichte PKV-Prüfvormerkungen der Source transaktional auf das
    // Ziel umhängen — dürfen nie als Nebeneffekt des Merges verlorengehen.
    let movedKuerzungen = [];
    if (kostentraeger === 'PKV') {
      const movedK = await client.query(
        `UPDATE beihilfe_kuerzung_pkv_pruefung
         SET periode = $1, vorherige_periode = $3
         WHERE person = $2 AND kostentraeger = 'PKV' AND periode = $3
         RETURNING eb_postid, eb_subid, kuerzung_id`,
        [targetPeriode, person, sourcePeriode]
      );
      movedKuerzungen = movedK.rows;
    }
    const movedPins = await haengePinsUm(client, person, kostentraeger, sourcePeriode, targetPeriode);

    await loeseHerkunftAuf(client, person, kostentraeger, sourcePeriode, targetPeriode);

    await entferneInaktiveSessionZiele(client, person, kostentraeger, sourcePeriode);

    await client.query(
      `DELETE FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
      [person, kostentraeger, sourcePeriode]
    );

    await client.query('COMMIT');
    appLog('INFO', 'abrechnungsperiode',
      `Merged (${sourceStatus}): ${person}/${kostentraeger}/${sourcePeriode} → ${targetPeriode} (${moved.rows.length} Rg., ${movedKuerzungen.length} Prüfvormerkung(en), ${movedPins.length} Anpinnung(en))`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${sourcePeriode}` });
    return {
      mergedPeriode: sourcePeriode,
      movedPostIds: moved.rows.map(r => r.postid),
      targetPeriode,
      sourceStatus,
      satz: src.rows[0].satz,
      movedKuerzungen,
      movedPins,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Löscht eine COLLECTING-Periode und setzt die AP-Zuordnung ihrer Rechnungen
 * auf NULL (Rechnungen sind dann keiner Abrechnungsperiode mehr zugeordnet).
 * Im Gegensatz zu mergePerioden/deleteHighestCollecting werden die Rechnungen
 * NICHT auf eine andere Periode umgebucht.
 *
 * Anwendung: wenn die User explizit "AP entfernen" wählen (gefährliche Option).
 *
 * Gibt Snapshot {deletedPeriode, clearedPostIds, satz} zurück (für Undo).
 */
export async function nullAPForCollectingPeriode({ person, kostentraeger, periode }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    const cur = await client.query(
      `SELECT status, satz FROM abrechnungsperiode_buch
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
      [person, kostentraeger, periode]
    );
    if (cur.rows.length === 0) throw new Error('Periode nicht gefunden');
    if (cur.rows[0].status !== 'COLLECTING') {
      throw new Error('Nur SAMMELT-Perioden können so entfernt werden');
    }

    await throwIfSessionLocked(client, person, kostentraeger, periode);
    if (kostentraeger === 'PKV') {
      // Jede Vormerkung (offen oder eingereicht) referenziert diese Periode fachlich
      // fest — ohne Zielperiode gäbe es keinen gültigen Bezug mehr für den Prüffall.
      const offen = await client.query(
        `SELECT 1 FROM beihilfe_kuerzung_pkv_pruefung
         WHERE person = $1 AND kostentraeger = 'PKV' AND periode = $2 LIMIT 1`,
        [person, periode]
      );
      if (offen.rows.length > 0) {
        const err = new Error('Periode enthält PKV-Prüfvormerkungen, die dadurch ihren notwendigen Periodenbezug verlieren würden. Bitte zuerst verschieben oder entfernen.');
        err.code = 'PKV_PRUEFUNG_OFFEN';
        throw err;
      }
    }
    const pins = await client.query(
      `SELECT 1 FROM dokument_pin
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3 LIMIT 1`,
      [person, kostentraeger, periode]
    );
    if (pins.rows.length > 0) {
      const err = new Error('An dieser Periode sind Dokumente angepinnt. Bitte die Anpinnungen zuerst lösen oder die Periode auf eine andere umbuchen.');
      err.code = 'PERIODE_HAT_ANPINNUNGEN';
      throw err;
    }

    const periodeCol = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';
    const cleared = await client.query(
      `UPDATE arztrechnung SET ${periodeCol} = NULL
       WHERE behandelte_person = $1 AND ${periodeCol} = $2
       RETURNING postid`,
      [person, periode]
    );

    await loeseHerkunftAuf(client, person, kostentraeger, periode, null);

    await entferneInaktiveSessionZiele(client, person, kostentraeger, periode);

    await client.query(
      `DELETE FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
      [person, kostentraeger, periode]
    );

    await client.query('COMMIT');
    appLog('INFO', 'abrechnungsperiode',
      `AP genullt + Periode gelöscht: ${person}/${kostentraeger}/${periode} (${cleared.rows.length} Rg.)`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${periode}` });
    return {
      deletedPeriode: periode,
      satz: cur.rows[0].satz,
      clearedPostIds: cleared.rows.map(r => r.postid),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Undo-Helper: Legt eine zuvor gelöschte/gemergte Periode neu an
 * und bucht die Rechnungen zurück. Nur für Undo gedacht.
 * `status` default COLLECTING, kann OMITTED sein wenn Source vor dem Merge OMITTED war.
 *
 * Das Herkunftsfeld `ursprungsperiode` wird bewusst NICHT wiederhergestellt:
 * Es entfällt beim Merge endgültig (siehe loeseHerkunftAuf) und bleibt nur im
 * Anwendungsprotokoll erhalten.
 */
export async function restoreCollectingFromMerge({
  person, kostentraeger, periode, postIds, status, movedKuerzungen, movedPins, satz,
}) {
  const targetStatus = status === 'OMITTED' ? 'OMITTED' : 'COLLECTING';
  const periodeCol = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';
  const rechnungen = Array.isArray(postIds) ? postIds : [];
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    // Die Nummer kann inzwischen neu vergeben sein. Eine Periode mit anderem
    // Status (eingereicht, abgeschlossen, zurückgehalten …) bleibt unberührt.
    const vorhanden = await client.query(
      `SELECT status FROM abrechnungsperiode_buch
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
      [person, kostentraeger, periode]
    );
    const vorhandenerStatus = vorhanden.rows[0]?.status;
    if (vorhandenerStatus === 'WITHHELD') {
      throw new Error('Rückgängig nicht möglich: Die Periode hält inzwischen Rechnungen für die Beitragsrückerstattung zurück');
    }
    if (vorhandenerStatus && vorhandenerStatus !== targetStatus) {
      throw new Error(`Rückgängig nicht möglich: Periode ${periode} gibt es inzwischen mit dem Status ${anzeige(vorhandenerStatus)}`);
    }

    // Aktive Abrechnungssessions haben den Inhalt ihrer Perioden festgehalten.
    const beruehrt = await client.query(
      `SELECT DISTINCT ${periodeCol} AS periode FROM arztrechnung
       WHERE postid = ANY($1::text[]) AND behandelte_person = $2 AND ${periodeCol} IS NOT NULL
       UNION
       SELECT periode FROM dokument_pin
       WHERE postid = ANY($3::text[]) AND person = $2 AND kostentraeger = $4`,
      [rechnungen, person, Array.isArray(movedPins) ? movedPins : [], kostentraeger]
    );
    for (const p of new Set([periode, ...beruehrt.rows.map((r) => r.periode)])) {
      await throwIfSessionLocked(client, person, kostentraeger, p);
    }

    if (!vorhandenerStatus) {
      await client.query(
        `INSERT INTO abrechnungsperiode_buch (person, kostentraeger, periode, status, satz)
         SELECT $1, $2, $3, $4,
                CASE WHEN $5::boolean THEN $6::numeric
                     WHEN $2::text = 'PKV' THEN p.pkv_satz
                     ELSE p.beihilfe_satz
                END
         FROM postbuch.mensch p WHERE p.kurzname = $1`,
        [person, kostentraeger, periode, targetStatus, satz !== undefined, satz ?? null]
      );
    }

    // Nur Rechnungen ohne Periode oder in einer Sammelperiode kehren zurück.
    // Was seither eingereicht oder zurückgehalten wurde, bleibt dort.
    let zurueck = 0;
    if (rechnungen.length > 0) {
      const r = await client.query(
        `UPDATE arztrechnung a SET ${periodeCol} = $1
         WHERE a.postid = ANY($2::text[]) AND a.behandelte_person = $3
           AND (a.${periodeCol} IS NULL OR EXISTS (
             SELECT 1 FROM abrechnungsperiode_buch w
             WHERE w.person = $3 AND w.kostentraeger = $4 AND w.periode = a.${periodeCol}
               AND w.status = 'COLLECTING'
           ))`,
        [periode, rechnungen, person, kostentraeger]
      );
      zurueck = r.rowCount;
      if (zurueck === 0) {
        throw new Error('Rückgängig nicht möglich: Die Rechnungen sind inzwischen eingereicht oder anders zugeordnet');
      }
    }

    // Exakt die im Snapshot enthaltenen Vormerkungen und Anpinnungen
    // zurückhängen, sofern sie noch in einer Sammelperiode stehen.
    let restoredKuerzungen = 0;
    if (kostentraeger === 'PKV' && Array.isArray(movedKuerzungen)) {
      for (const k of movedKuerzungen) {
        const r = await client.query(
          `UPDATE beihilfe_kuerzung_pkv_pruefung v
           SET periode = $1, vorherige_periode = NULL
           WHERE eb_postid = $2 AND eb_subid = $3 AND kuerzung_id = $4 AND person = $5
             AND EXISTS (
               SELECT 1 FROM abrechnungsperiode_buch w
               WHERE w.person = v.person AND w.kostentraeger = 'PKV' AND w.periode = v.periode
                 AND w.status = 'COLLECTING')`,
          [periode, k.eb_postid, k.eb_subid, k.kuerzung_id, person]
        );
        restoredKuerzungen += r.rowCount;
      }
    }
    let restoredPins = 0;
    if (Array.isArray(movedPins) && movedPins.length > 0) {
      const r = await client.query(
        `UPDATE dokument_pin d SET periode = $1
         WHERE d.postid = ANY($2::text[]) AND d.person = $3 AND d.kostentraeger = $4
           AND EXISTS (
             SELECT 1 FROM abrechnungsperiode_buch w
             WHERE w.person = $3 AND w.kostentraeger = $4 AND w.periode = d.periode
               AND w.status = 'COLLECTING')`,
        [periode, movedPins, person, kostentraeger]
      );
      restoredPins = r.rowCount;
    }

    await client.query('COMMIT');
    appLog('INFO', 'abrechnungsperiode',
      `Restore (${targetStatus}): ${person}/${kostentraeger}/${periode} (${zurueck} von ${rechnungen.length} Rg., ${restoredKuerzungen} Prüfvormerkung(en), ${restoredPins} Anpinnung(en))`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${periode}` });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Undo-Helper für omitPeriode: Setzt OMITTED→COLLECTING zurück UND entfernt
 * optional die bei omit() automatisch angelegte Folge-COLLECTING.
 */
export async function undoOmit({ person, kostentraeger, periode, autoCreatedPeriode }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    // Ohne diese Prüfung meldete der Aufruf auch für fremde Status Erfolg und
    // räumte über autoCreatedPeriode trotzdem eine leere SAMMELT-Periode ab.
    const cur = await client.query(
      `SELECT status FROM abrechnungsperiode_buch WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
      [person, kostentraeger, periode]
    );
    if (cur.rows.length === 0) throw new Error('Periode nicht gefunden');
    if (cur.rows[0].status !== 'OMITTED') throw new Error('Nur AUSGELASSEN-Perioden können auf SAMMELT zurückgesetzt werden');
    await throwIfSessionLocked(client, person, kostentraeger, periode);

    await client.query(
      `UPDATE abrechnungsperiode_buch SET status = 'COLLECTING'
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND status = 'OMITTED'`,
      [person, kostentraeger, periode]
    );

    if (Number.isInteger(autoCreatedPeriode)) {
      await throwIfSessionLocked(client, person, kostentraeger, autoCreatedPeriode);
      // Nur löschen, wenn leer (keine Rechnungen, Anpinnungen, Prüfvormerkungen) und COLLECTING
      const periodeCol = kostentraeger === 'PKV' ? 'abrechnungsperiode_pkv' : 'abrechnungsperiode_beihilfe';
      const inhalt = await client.query(
        `SELECT 1 FROM arztrechnung WHERE behandelte_person = $1 AND ${periodeCol} = $2
         UNION ALL
         SELECT 1 FROM dokument_pin WHERE person = $1 AND kostentraeger = $3 AND periode = $2
         UNION ALL
         SELECT 1 FROM beihilfe_kuerzung_pkv_pruefung WHERE person = $1 AND kostentraeger = $3 AND periode = $2
         LIMIT 1`,
        [person, autoCreatedPeriode, kostentraeger]
      );
      if (inhalt.rows.length === 0) {
        await loeseHerkunftAuf(client, person, kostentraeger, autoCreatedPeriode, null);
        await entferneInaktiveSessionZiele(client, person, kostentraeger, autoCreatedPeriode);
        await client.query(
          `DELETE FROM abrechnungsperiode_buch
           WHERE person = $1 AND kostentraeger = $2 AND periode = $3 AND status = 'COLLECTING'`,
          [person, kostentraeger, autoCreatedPeriode]
        );
      }
    }

    await client.query('COMMIT');
    appLog('INFO', 'abrechnungsperiode',
      `Undo OMIT: ${person}/${kostentraeger}/${periode}`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${periode}` });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Bearbeiten-Dialog der Periodenseite: ändert den Erstattungssatz einer
 * offenen (COLLECTING) oder zurückhaltenden (WITHHELD) Periode und – nur bei
 * WITHHELD – deren BRE-Schwelle. Nicht übergebene Felder bleiben unverändert;
 * `satz: null` entfernt den Periodensatz (dann gilt wieder der Satz der Person).
 *
 * @param {{person:string, kostentraeger:string, periode:number,
 *          satz?: number|null, breSchwelle?: number}} eingabe
 */
export async function bearbeitePeriode({ person, kostentraeger, periode, satz, breSchwelle }) {
  if (!['PKV', 'Beihilfe'].includes(kostentraeger)) throw httpFehler('Ungültiger Kostenträger', 400);
  if (!person || !Number.isInteger(periode)) throw httpFehler('Periode fehlt', 400);
  const satzGesetzt = satz !== undefined;
  const schwelleGesetzt = breSchwelle !== undefined;
  if (!satzGesetzt && !schwelleGesetzt) throw httpFehler('Keine Änderung angegeben', 400);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await sperrePerioden(client, [{ person, kostentraeger }]);

    const cur = await client.query(
      `SELECT status, satz, bre_schwelle FROM abrechnungsperiode_buch
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR UPDATE`,
      [person, kostentraeger, periode]
    );
    if (cur.rows.length === 0) throw httpFehler('Periode nicht gefunden', 404);
    const { status } = cur.rows[0];
    if (!['COLLECTING', 'WITHHELD'].includes(status)) {
      throw httpFehler(`Nur SAMMELT- und ZURÜCKGEHALTEN-Perioden lassen sich bearbeiten (ist ${anzeige(status)})`, 409);
    }
    if (schwelleGesetzt && status !== 'WITHHELD') {
      throw httpFehler('Eine BRE-Schwelle gibt es nur an ZURÜCKGEHALTEN-Perioden', 400);
    }

    try {
      await throwIfSessionLocked(client, person, kostentraeger, periode);
    } catch (err) {
      err.status = 409;
      throw err;
    }

    const neuerSatz = satzGesetzt ? satz : cur.rows[0].satz;
    const neueSchwelle = schwelleGesetzt ? breSchwelle : cur.rows[0].bre_schwelle;
    await client.query(
      `UPDATE abrechnungsperiode_buch SET satz = $4, bre_schwelle = $5
       WHERE person = $1 AND kostentraeger = $2 AND periode = $3`,
      [person, kostentraeger, periode, neuerSatz, neueSchwelle]
    );

    await client.query('COMMIT');
    const teile = [];
    if (satzGesetzt) teile.push(`Satz ${cur.rows[0].satz ?? '–'} → ${neuerSatz ?? '–'}`);
    if (schwelleGesetzt) teile.push(`BRE-Schwelle ${cur.rows[0].bre_schwelle} → ${neueSchwelle}`);
    appLog('INFO', 'abrechnungsperiode',
      `Periode bearbeitet: ${person}/${kostentraeger}/${periode} (${teile.join(', ')})`,
      { entity: 'abrechnungsperiode', entityId: `${person}/${kostentraeger}/${periode}` });
    return { person, kostentraeger, periode, status, satz: neuerSatz, bre_schwelle: neueSchwelle };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

function httpFehler(message, status) {
  const e = new Error(message);
  e.status = status;
  return e;
}
