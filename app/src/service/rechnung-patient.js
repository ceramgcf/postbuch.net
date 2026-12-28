/**
 * service/rechnung-patient.js – behandelte Person einer Arztrechnung wechseln.
 *
 * Eine Periodennummer gilt nur zusammen mit der Person. Beim Wechsel der
 * behandelten Person wird die Rechnung deshalb aus den Perioden der bisherigen
 * Person gelöst und nach derselben Regel wie eine neue Rechnung zugeordnet:
 * höchste sammelnde Periode je Kostenträger, sofern die Person dort versichert
 * ist. Aus einer Periode, die nicht mehr sammelt, wechselt eine Rechnung nicht.
 */

import { ZahlungFehler } from './rechnung-zahlung.js';
import { sperreBescheidzuordnung, sperrePerioden } from './perioden-sperre.js';
import { throwIfSessionLocked } from './abrechnungsperiode.js';

export const KOSTENTRAEGER_SPALTEN = [
  { kostentraeger: 'PKV', spalte: 'abrechnungsperiode_pkv', flag: 'pkv' },
  { kostentraeger: 'Beihilfe', spalte: 'abrechnungsperiode_beihilfe', flag: 'beihilfe' },
];

/**
 * Prüft, ob eine Rechnung die Perioden ihrer bisherigen Person verlassen darf.
 * Die Perioden müssen vorher gesperrt sein.
 *
 * @returns {Promise<{kostentraeger: string, periode: number}|null>} die erste
 *   Periode, die nicht mehr sammelt, sonst null
 */
export async function findeFestePeriode(client, person, perioden) {
  for (const { kostentraeger, spalte } of KOSTENTRAEGER_SPALTEN) {
    const periode = perioden[spalte];
    if (person == null || periode == null) continue;
    const r = await client.query(
      `SELECT status FROM postbuch.abrechnungsperiode_buch
        WHERE person = $1 AND kostentraeger = $2 AND periode = $3 FOR SHARE`,
      [person, kostentraeger, periode]
    );
    if (r.rows[0] && r.rows[0].status !== 'COLLECTING') return { kostentraeger, periode };
  }
  return null;
}

/**
 * Bereitet den Wechsel vor und ordnet die Perioden neu zu. Läuft in der
 * Transaktion des Aufrufers, der danach die Person selbst schreibt.
 *
 * @param {import('pg').PoolClient} client  Client mit offener Transaktion
 * @param {string} postid
 * @param {string|null} neu  Kurzname oder null
 * @returns {Promise<{alt: string|null, neu: string|null, pkv: number|null, beihilfe: number|null}|null>}
 *   null, wenn sich die Person nicht ändert oder die Rechnung fehlt
 */
export async function wechselePatient(client, postid, neu) {
  const vorab = await client.query(
    'SELECT behandelte_person FROM postbuch.arztrechnung WHERE postid = $1', [postid]
  );
  if (!vorab.rows[0]) return null;
  const alt = vorab.rows[0].behandelte_person ?? null;
  if (alt === neu) return null;

  await sperreBescheidzuordnung(client, KOSTENTRAEGER_SPALTEN.map((k) => k.kostentraeger));
  await sperrePerioden(client, [alt, neu].flatMap((person) =>
    KOSTENTRAEGER_SPALTEN.map(({ kostentraeger }) => ({ person, kostentraeger }))));

  const { rows: [rechnung] } = await client.query(
    `SELECT behandelte_person, abrechnungsperiode_pkv, abrechnungsperiode_beihilfe
       FROM postbuch.arztrechnung WHERE postid = $1 FOR UPDATE`,
    [postid]
  );
  if (!rechnung) return null;
  if ((rechnung.behandelte_person ?? null) !== alt) {
    throw new ZahlungFehler(409, 'Die behandelte Person der Rechnung wurde gerade geändert. Bitte erneut versuchen.');
  }

  const { rows: [bescheid] } = await client.query(
    `SELECT postid FROM (
       SELECT postid FROM postbuch.erstattungsbescheid_einzelposition WHERE arz_postid = $1
       UNION
       SELECT postid FROM postbuch.erstattungsbescheid_kuerzung WHERE arz_postid = $1
     ) b ORDER BY postid LIMIT 1`,
    [postid]
  );
  if (bescheid) {
    throw new ZahlungFehler(409, `Die Rechnung steht auf dem Erstattungsbescheid ${bescheid.postid}. Zuerst dort die Zuordnung lösen, dann den Patienten ändern.`);
  }

  const fest = await findeFestePeriode(client, alt, rechnung);
  if (fest) {
    throw new ZahlungFehler(409, `Die Rechnung liegt in der ${fest.kostentraeger}-Periode ${fest.periode} von ${alt}, die nicht mehr sammelt. Der Patient lässt sich deshalb nicht ändern.`);
  }
  for (const { kostentraeger, spalte } of KOSTENTRAEGER_SPALTEN) {
    if (alt != null && rechnung[spalte] != null) {
      await throwIfSessionLocked(client, alt, kostentraeger, rechnung[spalte]);
    }
  }

  // Eine ersetzte Rechnung fordert nichts mehr und gehört in keine Periode.
  const ersetzt = (await client.query(
    `SELECT 1 FROM postbuch.dokument_beziehung WHERE zu_postid = $1 AND art = 'ersetzt'`, [postid]
  )).rowCount > 0;
  const { rows: [mensch] } = await client.query(
    'SELECT pkv, beihilfe FROM postbuch.mensch WHERE kurzname = $1', [neu]
  );

  const ziel = {};
  for (const { kostentraeger, spalte, flag } of KOSTENTRAEGER_SPALTEN) {
    ziel[spalte] = null;
    if (ersetzt || !mensch?.[flag]) continue;
    const r = await client.query(
      `SELECT MAX(periode) AS periode FROM postbuch.abrechnungsperiode_buch
        WHERE person = $1 AND kostentraeger = $2 AND status = 'COLLECTING'`,
      [neu, kostentraeger]
    );
    ziel[spalte] = r.rows[0].periode ?? null;
    if (ziel[spalte] != null) await throwIfSessionLocked(client, neu, kostentraeger, ziel[spalte]);
  }

  await client.query(
    `UPDATE postbuch.arztrechnung
        SET behandelte_person = $2, abrechnungsperiode_pkv = $3, abrechnungsperiode_beihilfe = $4
      WHERE postid = $1`,
    [postid, neu, ziel.abrechnungsperiode_pkv, ziel.abrechnungsperiode_beihilfe]
  );
  return { alt, neu, pkv: ziel.abrechnungsperiode_pkv, beihilfe: ziel.abrechnungsperiode_beihilfe };
}
