/**
 * Kanonische Menschen-API — die einzige schreibende Identitätsschnittstelle.
 *
 * Fachliche Person und App-Zugang liegen gemeinsam in `postbuch.mensch`. Die
 * früheren Tabellen `person`/`users` sind abgelöst; `routes/personen.js` ist nur
 * noch ein lesender Alias.
 */
import { Router } from 'express';
import { getClient, query } from '../db.js';
import { hashPassword } from '../auth-salt.js';
import { revokeUserAccess } from '../service/session-revocation.js';
import {
  ensureMenschCollectingPeriods, abgewaehlteKostentraeger, eingeschalteteKostentraeger,
  findeBelegteSammelperioden, entferneLeereSammelperioden,
} from '../service/mensch-perioden.js';
import {
  erstelleVorschau, loescheMensch, startePapierkorbLauf, LoeschFehler,
} from '../service/mensch-loeschung.js';
import { appLog } from '../app-log.js';
import { istZugangsAenderung } from '../lib/zugang-aenderung.js';
import { getGesamteTaxonomie } from '../lib/taxonomie.js';
import { GEMEINSAM_ORDNER } from '../service/storage-setup.js';
import { raeumeAblageNachLoeschung, benennePersonenordnerUm } from '../service/ablage-sollort.js';
import { entferne as entferneZweitenFaktor, menschenMitFaktor } from '../service/zweiter-faktor.js';
import { namensFehler, normalisiereNamen } from '../lib/kurzname.js';
import { normalisiereEmail } from '../service/zugang-extern.js';
import { stosseAbgleichAn } from '../jobs/zugang-extern-abgleich.js';
import { verlangeStepUp } from '../middleware/step-up.js';

const router = Router();
const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;
const ROLLEN = new Set(['vollzugriff', 'lesezugriff']);
const LESEBEREICHE = new Set(['alle', 'eigene']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

router.param('id', (req, res, next, id) => {
  if (!UUID_RE.test(id)) return res.status(400).json({ error: 'Ungültige ID.' });
  next();
});

/**
 * E-Mail, mit der dieser Datensatz von außen hinein darf ('' = gar nicht).
 * Funktioniert für DB-Zeilen (alt) und normalisierte Daten (neu).
 */
function aussenEmail(m) {
  if (!m) return '';
  const zugang = m.zugangExtern ?? m.zugang_extern;
  const archiviert = m.archiviert;
  return zugang && m.loginfaehig && m.aktiv && !archiviert ? normalisiereEmail(m.email) : '';
}

/**
 * Über den Tunnel darf die Außenliste nur nach erneuter Passwortabfrage
 * erweitert oder umgeschrieben werden. Einschränken (Zugang weg, Person
 * deaktiviert) geht ohne.
 */
function stepUpFuerAussenliste(req, res, alt, neu) {
  const vorher = aussenEmail(alt);
  const nachher = aussenEmail(neu);
  if (!req.kanalExtern || !nachher || nachher === vorher) return true;
  return verlangeStepUp(req, res);
}

/**
 * Der Kurzname ist bei Personenablage zugleich Ordnername auf erster Ebene.
 * Er darf deshalb weder mit dem Sammelordner, den Systemordnern (`_…`),
 * versteckten Ordnern (`.…`) noch mit einem Lebensbereichsordner kollidieren.
 * Groß-/Kleinschreibungs-Dubletten sind ausgeschlossen, weil OneDrive und
 * viele Sync-Clients Ordnernamen ohne Beachtung der Schreibweise vergleichen.
 */
async function pruefeKurznameAlsOrdner(executor, kurzname, eigeneId = null) {
  const klein = kurzname.toLowerCase();
  if (/^[_.]/.test(kurzname)) return 'Kurzname darf nicht mit _ oder . beginnen.';
  if (klein === GEMEINSAM_ORDNER.toLowerCase()) return `„${GEMEINSAM_ORDNER}“ ist als Ordnername reserviert.`;
  const taxonomie = await getGesamteTaxonomie();
  if (taxonomie.lebensbereiche.some((l) => String(l.label).toLowerCase() === klein)) {
    return 'Kurzname entspricht einem Lebensbereich und ist als Ordnername reserviert.';
  }
  const r = await executor(
    'SELECT 1 FROM postbuch.mensch WHERE lower(kurzname) = lower($1) AND ($2::uuid IS NULL OR id <> $2)',
    [kurzname, eigeneId],
  );
  if (r.rowCount) return 'Kurzname ist bereits vergeben (Groß-/Kleinschreibung wird nicht unterschieden).';
  return null;
}

function fehler(res, status, text, details = {}) {
  return res.status(status).json({ error: text, ...details });
}

function loeschFehler(res, err) {
  return fehler(res, err.status, err.message, {
    ...(err.code ? { code: err.code } : {}),
    ...(err.postid ? { postid: err.postid } : {}),
    ...(err.erstattungsbescheide ? { erstattungsbescheide: err.erstattungsbescheide } : {}),
    ...(err.hinweis ? { hinweis: err.hinweis } : {}),
  });
}

function normalisiere(body, alt = null) {
  const kurzname = normalisiereNamen(body.kurzname ?? alt?.kurzname);
  const anzeigename = String(body.anzeigename ?? alt?.anzeigename ?? '').trim();
  const kurznameFehler = namensFehler(kurzname, 'Kurzname');
  if (kurznameFehler) throw new Error(kurznameFehler);
  if (!anzeigename || anzeigename.length > 160) throw new Error('Anzeigename ist ungültig.');
  const farbe = body.farbe === undefined ? alt?.farbe ?? null : (body.farbe || null);
  if (farbe && !HEX_COLOR_RE.test(farbe)) throw new Error('Farbe muss #RRGGBB entsprechen.');
  const loginfaehig = body.loginfaehig ?? alt?.loginfaehig ?? false;
  const istTier = Boolean(body.ist_tier ?? alt?.ist_tier ?? false);
  const anmeldename = normalisiereNamen(body.anmeldename ?? alt?.anmeldename ?? kurzname);
  const rolle = body.rolle ?? alt?.rolle ?? 'lesezugriff';
  const prozentsatz = (wert, feld) => {
    if (wert == null || wert === '') return null;
    const zahl = Number(wert);
    if (!Number.isFinite(zahl) || zahl < 0 || zahl > 100) {
      throw new Error(`${feld} muss zwischen 0 und 100 liegen.`);
    }
    return zahl;
  };
  if (loginfaehig) {
    const anmeldenameFehler = namensFehler(anmeldename, 'Anmeldename');
    if (anmeldenameFehler) throw new Error(anmeldenameFehler);
    if (anmeldename.toLowerCase() === 'admin') throw new Error('Der Anmeldename „admin“ ist reserviert.');
  }
  if (loginfaehig && !ROLLEN.has(rolle)) throw new Error('Ungültige Rolle.');
  const lesebereichRoh = body.lesebereich ?? alt?.lesebereich ?? 'alle';
  if (!LESEBEREICHE.has(lesebereichRoh)) throw new Error('Ungültiger Lesebereich.');
  const gespeicherteRolle = loginfaehig ? rolle : (alt?.rolle ?? null);
  // „Nur eigene Dokumente“ gibt es ausschließlich für Lesezugriff; jeder
  // Rollenwechsel weg davon setzt den Bereich zurück (CHECK mensch_lesebereich_ck).
  const lesebereich = gespeicherteRolle === 'lesezugriff' ? lesebereichRoh : 'alle';
  const beihilfe = body.beihilfe ?? alt?.beihilfe ?? false;
  if (istTier && beihilfe) throw new Error('Für Tiere ist nur Tier-PKV möglich, keine Beihilfe.');
  if (istTier && loginfaehig) throw new Error('Ein Tier kann keinen App-Zugang erhalten.');
  const pkv = body.pkv ?? alt?.pkv ?? false;
  // Beitragsrückerstattung (BRE): nur für PKV-versicherte Menschen. Ohne PKV
  // oder bei Tieren wird der Schalter stillschweigend abgeschaltet; Betrag
  // und Abschlag bleiben als Vorbelegung stehen (CHECK mensch_bre_nur_pkv_ck).
  const breBetragRoh = body.bre_betrag === undefined ? alt?.bre_betrag : body.bre_betrag;
  let breBetrag = null;
  if (breBetragRoh != null && breBetragRoh !== '') {
    breBetrag = Number(breBetragRoh);
    if (!Number.isFinite(breBetrag) || breBetrag < 0 || breBetrag > 9999999999) {
      throw new Error('Beitragsrückerstattung muss ein Betrag ab 0 sein.');
    }
    breBetrag = Math.round(breBetrag * 100) / 100;
  }
  const geburtsdatumRoh = body.geburtsdatum === undefined ? alt?.geburtsdatum : body.geburtsdatum;
  let geburtsdatum = null;
  if (geburtsdatumRoh != null && geburtsdatumRoh !== '') {
    geburtsdatum = String(geburtsdatumRoh).slice(0, 10);
    const d = new Date(`${geburtsdatum}T00:00:00Z`);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(geburtsdatum) || Number.isNaN(d.getTime())
      || d.toISOString().slice(0, 10) !== geburtsdatum || geburtsdatum < '1900-01-01'
      || d.getTime() > Date.now()) {
      throw new Error('Geburtsdatum ist ungültig.');
    }
  }
  const breAbschlag = prozentsatz(body.bre_abschlag === undefined ? alt?.bre_abschlag : body.bre_abschlag, 'Abschlag');
  const breUeberwachen = Boolean(body.bre_ueberwachen ?? alt?.bre_ueberwachen ?? false)
    && Boolean(pkv) && !istTier;
  if (breUeberwachen && breBetrag == null) {
    throw new Error('Zum Überwachen der Beitragsrückerstattung ist ihre Höhe erforderlich.');
  }
  const email = body.email === undefined ? alt?.email ?? null : (String(body.email || '').trim() || null);
  if (email && email.length > 320) throw new Error('E-Mail-Adresse ist zu lang.');
  const zugangExtern = Boolean(body.zugang_extern ?? alt?.zugang_extern ?? false);
  if (zugangExtern && !normalisiereEmail(email)) {
    throw new Error('Für den Zugang von außen ist eine gültige E-Mail-Adresse nötig.');
  }
  return {
    kurzname,
    anzeigename,
    email,
    zugangExtern,
    aktiv: body.aktiv ?? alt?.aktiv ?? true,
    archiviert: body.archiviert ?? alt?.archiviert ?? false,
    pkv,
    beihilfe,
    istTier,
    pkvSatz: prozentsatz(body.pkv_satz === undefined ? alt?.pkv_satz : body.pkv_satz, 'PKV-Satz'),
    beihilfeSatz: prozentsatz(body.beihilfe_satz === undefined ? alt?.beihilfe_satz : body.beihilfe_satz, 'Beihilfe-Satz'),
    farbe,
    loginfaehig: Boolean(loginfaehig),
    anmeldename: loginfaehig ? anmeldename : (alt?.anmeldename ?? null),
    rolle: gespeicherteRolle,
    lesebereich,
    breUeberwachen,
    breBetrag,
    breAbschlag,
    geburtsdatum,
  };
}

router.get('/', async (_req, res) => {
  try {
    const r = await query(`
      SELECT m.id, m.kurzname, m.anmeldename, m.anzeigename, m.email, m.zugang_extern,
             m.loginfaehig, m.rolle, m.lesebereich, m.aktiv, m.archiviert, m.ist_tier, m.pkv, m.beihilfe,
             m.pkv_satz, m.beihilfe_satz, m.farbe, m.created_at, m.updated_at,
             m.bre_ueberwachen, m.bre_betrag, m.bre_abschlag, m.geburtsdatum,
             (SELECT count(*)::int FROM postbuch.arztrechnung WHERE behandelte_person=m.kurzname) AS arz_count,
             (SELECT count(*)::int FROM postbuch.arztbericht WHERE behandelte_person=m.kurzname) AS ab_count,
             (SELECT count(*)::int FROM postbuch.erstattungsbescheid_einzelposition WHERE behandelte_person=m.kurzname) AS eb_count,
             (SELECT count(*)::int FROM postbuch.postbuch WHERE familienmitglied=m.kurzname) AS adr_count,
             -- Distinkte Dokumente, in denen die Person Patient ist (Einzelpositionen sonst mehrfach gezählt)
             (SELECT count(*)::int FROM (
                SELECT postid FROM postbuch.arztrechnung WHERE behandelte_person=m.kurzname
                UNION SELECT postid FROM postbuch.arztbericht WHERE behandelte_person=m.kurzname
                UNION SELECT postid FROM postbuch.erstattungsbescheid_einzelposition WHERE behandelte_person=m.kurzname
              ) AS pd) AS patient_doc_count
        FROM postbuch.mensch m ORDER BY m.archiviert, m.anzeigename, m.kurzname`);
    const mitFaktor = await menschenMitFaktor();
    res.json(r.rows.map((m) => ({ ...m, zweiter_faktor: mitFaktor.has(String(m.id)) })));
  } catch (err) {
    console.error('[menschen] Liste:', err);
    res.status(500).json({ error: 'Menschen konnten nicht geladen werden.' });
  }
});

/**
 * Anmeldenamen sind ohne Groß-/Kleinschreibung eindeutig: der Login und die
 * Sperre nach Fehlversuchen vergleichen genauso. Der Index
 * mensch_anmeldename_lower_uq sichert das zusätzlich in der DB ab.
 */
async function anmeldenameVergeben(q, anmeldename, eigeneId = null) {
  const r = await q(
    `SELECT 1 FROM postbuch.mensch
      WHERE lower(anmeldename) = lower($1) AND ($2::uuid IS NULL OR id <> $2::uuid)
      LIMIT 1`,
    [anmeldename, eigeneId],
  );
  return r.rowCount > 0;
}

router.post('/', async (req, res) => {
  let daten;
  try { daten = normalisiere(req.body || {}); } catch (err) { return fehler(res, 400, err.message); }
  const passwort = req.body?.password;
  if (daten.loginfaehig && (!passwort || String(passwort).length < 6)) {
    return fehler(res, 400, 'Für einen Login ist ein Passwort mit mindestens 6 Zeichen erforderlich.');
  }
  if (!stepUpFuerAussenliste(req, res, null, daten)) return;
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const kollision = await pruefeKurznameAlsOrdner(client.query.bind(client), daten.kurzname);
    if (kollision) { await client.query('ROLLBACK'); return fehler(res, 409, kollision); }
    if (daten.loginfaehig && await anmeldenameVergeben(client.query.bind(client), daten.anmeldename)) {
      await client.query('ROLLBACK'); return fehler(res, 409, 'Anmeldename ist bereits vergeben (Groß-/Kleinschreibung zählt nicht).');
    }
    const passwordHash = daten.loginfaehig ? hashPassword(daten.anmeldename, passwort) : null;
    const m = await client.query(
      `INSERT INTO postbuch.mensch
        (kurzname, anmeldename, anzeigename, email, loginfaehig, password_hash, rolle,
         aktiv, archiviert, ist_tier, pkv, beihilfe, pkv_satz, beihilfe_satz, farbe, lesebereich,
         bre_ueberwachen, bre_betrag, bre_abschlag, geburtsdatum, zugang_extern)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21)
       RETURNING id`,
      [daten.kurzname, daten.loginfaehig ? daten.anmeldename : null, daten.anzeigename,
        daten.email, daten.loginfaehig, passwordHash, daten.loginfaehig ? daten.rolle : null,
        daten.aktiv, daten.archiviert, daten.istTier, daten.pkv, daten.beihilfe,
        daten.pkvSatz, daten.beihilfeSatz, daten.farbe,
        daten.loginfaehig ? daten.lesebereich : 'alle',
        daten.breUeberwachen, daten.breBetrag, daten.breAbschlag, daten.geburtsdatum,
        daten.zugangExtern],
    );
    const id = m.rows[0].id;
    await ensureMenschCollectingPeriods(client, {
      kurzname: daten.kurzname,
      pkv: daten.pkv,
      beihilfe: daten.beihilfe,
      pkvSatz: daten.pkvSatz,
      beihilfeSatz: daten.beihilfeSatz,
    });
    await client.query('COMMIT');
    appLog('INFO', 'mensch', 'Mensch angelegt', { entity: 'mensch', entityId: id });
    if (aussenEmail(daten)) stosseAbgleichAn();
    res.status(201).json({ id });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505' && err.constraint === 'mensch_zugang_extern_email_uk') {
      return fehler(res, 409, 'Diese E-Mail-Adresse hat schon eine andere Person für den Zugang von außen.');
    }
    if (err.code === '23505') return fehler(res, 409, 'Kurz- oder Anmeldename ist bereits vergeben.');
    console.error('[menschen] Anlegen:', err);
    res.status(500).json({ error: 'Mensch konnte nicht angelegt werden.' });
  } finally { client.release(); }
});

router.patch('/:id', async (req, res) => {
  const client = await getClient();
  try {
    await client.query('BEGIN');
    const found = await client.query('SELECT * FROM postbuch.mensch WHERE id=$1 FOR UPDATE', [req.params.id]);
    if (!found.rowCount) { await client.query('ROLLBACK'); return fehler(res, 404, 'Mensch nicht gefunden.'); }
    const alt = found.rows[0];
    let daten;
    try { daten = normalisiere(req.body || {}, alt); } catch (err) {
      await client.query('ROLLBACK'); return fehler(res, 400, err.message);
    }
    if (!stepUpFuerAussenliste(req, res, alt, daten)) { await client.query('ROLLBACK'); return; }
    const aussenlisteGeaendert = aussenEmail(alt) !== aussenEmail(daten);
    const loginRename = daten.loginfaehig && alt.anmeldename && daten.anmeldename !== alt.anmeldename;
    if (loginRename && !String(alt.password_hash || '').startsWith('scrypt$') && !req.body?.password) {
      await client.query('ROLLBACK');
      return fehler(res, 409, 'Vor dem Umbenennen muss das alte Passwortformat durch Login oder Passwort-Neusetzen aktualisiert werden.');
    }
    if (daten.loginfaehig && daten.anmeldename !== alt.anmeldename
      && await anmeldenameVergeben(client.query.bind(client), daten.anmeldename, alt.id)) {
      await client.query('ROLLBACK'); return fehler(res, 409, 'Anmeldename ist bereits vergeben (Groß-/Kleinschreibung zählt nicht).');
    }
    let passwordHash = alt.password_hash;
    if (req.body?.password !== undefined) {
      if (String(req.body.password).length < 6) { await client.query('ROLLBACK'); return fehler(res, 400, 'Passwort zu kurz.'); }
      passwordHash = hashPassword(daten.anmeldename, req.body.password);
    }
    if (daten.loginfaehig && !passwordHash) {
      await client.query('ROLLBACK'); return fehler(res, 400, 'Zum Aktivieren ist ein Passwort erforderlich.');
    }

    if (daten.kurzname !== alt.kurzname) {
      const kollision = await pruefeKurznameAlsOrdner(client.query.bind(client), daten.kurzname, alt.id);
      if (kollision) { await client.query('ROLLBACK'); return fehler(res, 409, kollision); }
      await client.query('UPDATE postbuch.abrechnungsperiode_buch SET person=$2 WHERE person=$1', [alt.kurzname, daten.kurzname]);
      await client.query('UPDATE postbuch.arztrechnung SET behandelte_person=$2 WHERE behandelte_person=$1', [alt.kurzname, daten.kurzname]);
      await client.query('UPDATE postbuch.arztbericht SET behandelte_person=$2 WHERE behandelte_person=$1', [alt.kurzname, daten.kurzname]);
      await client.query('UPDATE postbuch.erstattungsbescheid_einzelposition SET behandelte_person=$2 WHERE behandelte_person=$1', [alt.kurzname, daten.kurzname]);
      await client.query('UPDATE postbuch.postbuch SET familienmitglied=$2 WHERE familienmitglied=$1', [alt.kurzname, daten.kurzname]);
    }
    const zugangGeaendert = istZugangsAenderung({
      alt,
      neu: daten,
      loginRename,
      passwordHash,
    });
    // Abwählen von PKV/Beihilfe: Perioden bleiben unverändert, aber in eine
    // belegte Sammelperiode fallen danach keine neuen Rechnungen mehr. Das
    // braucht eine ausdrückliche Bestätigung.
    const abgewaehlt = abgewaehlteKostentraeger(alt, daten);
    if (abgewaehlt.length && req.body?.bestaetigt_kostentraeger_entfernen !== true) {
      const belegt = await findeBelegteSammelperioden(client, daten.kurzname, abgewaehlt);
      if (belegt.length) {
        await client.query('ROLLBACK');
        return fehler(res, 409, 'Für diesen Kostenträger gibt es eine offene Abrechnungsperiode mit Inhalt.', {
          code: 'KOSTENTRAEGER_OFFENE_PERIODE',
          perioden: belegt.map(({ kostentraeger, periode, rechnungen, vormerkungen }) => ({
            kostentraeger, periode, rechnungen, vormerkungen,
          })),
        });
      }
    }

    if (zugangGeaendert) await revokeUserAccess({ menschId: alt.id, username: alt.anmeldename }, client.query.bind(client));

    await ensureMenschCollectingPeriods(client, {
      kurzname: daten.kurzname,
      pkv: daten.pkv,
      beihilfe: daten.beihilfe,
      pkvSatz: daten.pkvSatz,
      beihilfeSatz: daten.beihilfeSatz,
      satzUebernehmen: eingeschalteteKostentraeger(alt, daten),
    });
    // Wer nicht mehr versichert ist, sammelt nichts mehr: leere Sammelperioden
    // des abgewählten Kostenträgers verschwinden, belegte bleiben bestehen.
    const geloeschtePerioden = await entferneLeereSammelperioden(client, daten.kurzname, abgewaehlt);

    await client.query(
      `UPDATE postbuch.mensch SET kurzname=$2,anzeigename=$3,email=$4,aktiv=$5,
       archiviert=$6,ist_tier=$7,pkv=$8,beihilfe=$9,pkv_satz=$10,beihilfe_satz=$11,farbe=$12,
       loginfaehig=$13,anmeldename=$14,password_hash=$15,rolle=$16,lesebereich=$17,
       bre_ueberwachen=$18,bre_betrag=$19,bre_abschlag=$20,geburtsdatum=$21,zugang_extern=$22,
       -- Eingeschränkte Nutzer erhalten keine Pushes; alte Abos verfallen.
       webpush_subscriptions = CASE WHEN $17 = 'eigene' THEN '[]'::jsonb ELSE webpush_subscriptions END,
       updated_at=now() WHERE id=$1`,
      [alt.id, daten.kurzname, daten.anzeigename, daten.email, daten.aktiv,
        daten.archiviert, daten.istTier, daten.pkv, daten.beihilfe, daten.pkvSatz,
        daten.beihilfeSatz, daten.farbe, daten.loginfaehig, daten.anmeldename,
        passwordHash, daten.rolle, daten.lesebereich,
        daten.breUeberwachen, daten.breBetrag, daten.breAbschlag, daten.geburtsdatum,
        daten.zugangExtern],
    );
    await client.query('COMMIT');
    if (aussenlisteGeaendert) stosseAbgleichAn();
    appLog('INFO', 'mensch', 'Mensch aktualisiert', { entity: 'mensch', entityId: alt.id });
    if (abgewaehlt.length) {
      const geloeschtText = geloeschtePerioden.length
        ? `leere Perioden gelöscht: ${geloeschtePerioden.map((p) => `${p.kostentraeger} ${p.periode}`).join(', ')}`
        : 'keine leere Periode gelöscht';
      appLog('INFO', 'mensch', `Kostenträger abgewählt: ${abgewaehlt.join(', ')} (${geloeschtText})`, {
        entity: 'mensch', entityId: alt.id,
      });
    }
    res.json({ ok: true, reauthenticate: zugangGeaendert });
    if (daten.kurzname !== alt.kurzname) {
      benennePersonenordnerUm(alt.id, daten.kurzname)
        .catch((err) => appLog('WARN', 'ablage', `Personenordner nicht umbenannt: ${err.message}`));
    }
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    if (err.code === '23505' && err.constraint === 'mensch_zugang_extern_email_uk') {
      return fehler(res, 409, 'Diese E-Mail-Adresse hat schon eine andere Person für den Zugang von außen.');
    }
    if (err.code === '23505') return fehler(res, 409, 'Kurz- oder Anmeldename ist bereits vergeben.');
    console.error('[menschen] Update:', err);
    res.status(500).json({ error: 'Mensch konnte nicht aktualisiert werden.' });
  } finally { client.release(); }
});

// POST /:id/zweiter-faktor-zuruecksetzen — Faktor entfernen, z. B. nach Verlust
// des Telefons. Beendet wie jede Zugangsänderung alle Sitzungen und MCP-Token,
// falls der Reset auf eine Kontoübernahme reagiert. Bei Pflicht richtet der
// Mensch den Faktor beim nächsten Login neu ein.
router.post('/:id/zweiter-faktor-zuruecksetzen', async (req, res) => {
  try {
    const r = await query('SELECT id, anmeldename FROM postbuch.mensch WHERE id = $1', [req.params.id]);
    if (!r.rowCount) return fehler(res, 404, 'Mensch nicht gefunden.');
    const m = r.rows[0];
    const entfernt = await entferneZweitenFaktor({ istAdmin: false, menschId: m.id, username: m.anmeldename }, 'vom Admin zurückgesetzt');
    if (entfernt) await revokeUserAccess({ menschId: m.id, username: m.anmeldename });
    res.json({ ok: true, entfernt });
  } catch (err) {
    console.error('[menschen] Zwei-Faktor-Reset:', err);
    res.status(500).json({ error: 'Zwei-Faktor-Anmeldung konnte nicht zurückgesetzt werden.' });
  }
});

// GET /:id/loesch-vorschau — was würde ein endgültiges Löschen anrichten?
// Rein lesend. Die Zahlen sind Entscheidungsgrundlage für das UI, aber keine
// Autorisierung: die Ausführung ermittelt alles noch einmal selbst.
router.get('/:id/loesch-vorschau', async (req, res) => {
  try {
    res.json(await erstelleVorschau(req.params.id));
  } catch (err) {
    if (err instanceof LoeschFehler) return loeschFehler(res, err);
    console.error('[menschen] Löschvorschau:', err);
    res.status(500).json({ error: 'Vorschau konnte nicht erstellt werden.' });
  }
});

// POST /:id/loeschen — endgültiges Löschen eines archivierten Menschen.
// Modus 'bezuege' entwertet nur die Zuordnungen, 'dokumente' löscht die
// Dokumente mit und verlangt zusätzlich den getippten Bestätigungssatz.
router.post('/:id/loeschen', async (req, res) => {
  try {
    const { zusammenfassung, papierkorb, ablage } = await loescheMensch({
      id: req.params.id,
      modus: req.body?.modus,
      bestaetigung: req.body?.bestaetigung,
      akteur: req.session?.username || 'admin',
    });
    const jobId = startePapierkorbLauf(papierkorb, zusammenfassung.kurzname,
      () => raeumeAblageNachLoeschung({ ...ablage, kurzname: zusammenfassung.kurzname }));
    stosseAbgleichAn();
    res.json({ ok: true, ...zusammenfassung, jobId });
  } catch (err) {
    if (err instanceof LoeschFehler) return loeschFehler(res, err);
    console.error('[menschen] Löschen:', err);
    res.status(500).json({ error: 'Mensch konnte nicht gelöscht werden.' });
  }
});

// Der schlichte Weg: löscht nur, wenn nirgends mehr ein Bezug hängt. Hängt
// doch einer, verweist die Fehlermeldung auf die beiden Modi oben.
router.delete('/:id', async (req, res) => {
  try {
    const { zusammenfassung, ablage } = await loescheMensch({ id: req.params.id, modus: 'nur-frei', akteur: req.session?.username || 'admin' });
    raeumeAblageNachLoeschung({ ...ablage, kurzname: zusammenfassung.kurzname })
      .catch((err) => appLog('WARN', 'ablage', `Personenordner nicht aufgeräumt: ${err.message}`));
    stosseAbgleichAn();
    res.json({ ok: true });
  } catch (err) {
    if (err instanceof LoeschFehler) return loeschFehler(res, err);
    console.error('[menschen] Löschen:', err);
    res.status(500).json({ error: 'Mensch konnte nicht gelöscht werden.' });
  }
});

export default router;
