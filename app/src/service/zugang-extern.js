/**
 * service/zugang-extern.js – Zustand des „Zugangs von außen“ und die Frage,
 * wer über den Tunnel hinein darf.
 *
 * Zwei Verteidigungslinien: Cloudflare Access (Einmal-Code an eine
 * freigegebene E-Mail) und die normale Anmeldung. Die App verlässt sich nicht
 * auf die Liste bei Cloudflare, sondern prüft bei JEDER Anfrage über den
 * Tunnel selbst, dass die bestätigte E-Mail zur angemeldeten Identität gehört.
 *
 * Zustand in `_settings`:
 *   - `tunnel_zustand` (jsonb): Phase, an/aus, Cloudflare-IDs, Team-Domain,
 *     aud, Hostname, letzte Prüfungen. Kein Geheimnis, aber
 *     sicherheitskritisch (Team-Domain und aud bestimmen, wessen Ausweise
 *     gelten). Ändern nur über routes/zugang-extern.js.
 *   - `zugang_extern_admin_email`: Adresse für `admin` von außen.
 *   - `cloudflare_api_token`: Geheimnis (lib/geheime-settings.js).
 */

import { query } from '../db.js';
import { istGueltigeTeamDomain } from '../lib/cf-access-jwt.js';

export const ZUSTAND_KEY = 'tunnel_zustand';
export const ADMIN_EMAIL_KEY = 'zugang_extern_admin_email';
export const API_TOKEN_KEY = 'cloudflare_api_token';

const CACHE_MS = 5000;
let cache = null; // { at, zustand, adminEmail }

export function normalisiereEmail(email) {
  const e = String(email ?? '').trim().toLowerCase();
  return /^[^\s@]{1,64}@[^\s@]{1,255}$/.test(e) ? e : '';
}

/** Leerer Grundzustand. */
export function leererZustand() {
  return { phase: 'nichts', aktiv: false };
}

async function ladeRoh() {
  const { rows } = await query(
    `SELECT key, value FROM postbuch._settings WHERE key = ANY($1::text[])`,
    [[ZUSTAND_KEY, ADMIN_EMAIL_KEY]],
  );
  const m = new Map(rows.map((r) => [r.key, r.value]));
  const z = m.get(ZUSTAND_KEY);
  return {
    zustand: z && typeof z === 'object' && !Array.isArray(z) ? z : leererZustand(),
    adminEmail: normalisiereEmail(m.get(ADMIN_EMAIL_KEY)),
  };
}

/** Zustand mit kurzem Cache: das Gate fragt bei jeder Tunnel-Anfrage. */
export async function leseZustand({ frisch = false } = {}) {
  if (!frisch && cache && Date.now() - cache.at < CACHE_MS) return cache;
  const roh = await ladeRoh();
  cache = { at: Date.now(), ...roh };
  return cache;
}

export function cacheLeeren() {
  cache = null;
}

async function setzeSetting(key, value) {
  await query(
    `INSERT INTO postbuch._settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
    [key, JSON.stringify(value)],
  );
  cacheLeeren();
}

/** Schreibt den Zustand (vollständig ersetzt; Aufrufer mischt selbst). */
export async function schreibeZustand(zustand) {
  await setzeSetting(ZUSTAND_KEY, zustand);
}

/**
 * Mischt `teil` atomar in den gespeicherten Zustand (eine Anweisung, kein
 * Lesen-Ändern-Schreiben). Mit `wenn` nur, solange der gespeicherte Zustand
 * diese Felder enthält; sonst null. So überschreibt ein Hintergrundabgleich
 * kein gleichzeitiges Ausschalten.
 * @returns {Promise<object|null>} neuer Zustand oder null (Bedingung verfehlt)
 */
export async function aktualisiereZustand(teil, { wenn = null } = {}) {
  const basis = JSON.stringify(leererZustand());
  const { rows } = wenn
    ? await query(
      `UPDATE postbuch._settings SET value = value || $2::jsonb, updated_at = NOW()
        WHERE key = $1 AND jsonb_typeof(value) = 'object' AND value @> $3::jsonb
        RETURNING value`,
      [ZUSTAND_KEY, JSON.stringify(teil), JSON.stringify(wenn)],
    )
    : await query(
      `INSERT INTO postbuch._settings (key, value, updated_at) VALUES ($1, $3::jsonb || $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET
         value = (CASE WHEN jsonb_typeof(postbuch._settings.value) = 'object'
                       THEN postbuch._settings.value ELSE $3::jsonb END) || $2::jsonb,
         updated_at = NOW()
       RETURNING value`,
      [ZUSTAND_KEY, JSON.stringify(teil), basis],
    );
  cacheLeeren();
  return rows[0]?.value ?? null;
}

/** Ungültige Eingabe (400). */
export class EingabeFehler extends Error {
  constructor(message) {
    super(message);
    this.status = 400;
  }
}

export async function setzeAdminEmail(email) {
  const e = email ? normalisiereEmail(email) : '';
  if (email && !e) throw new EingabeFehler('Die E-Mail-Adresse ist ungültig.');
  await setzeSetting(ADMIN_EMAIL_KEY, e || null);
}

/**
 * Darf der Kanal „extern“ gerade überhaupt etwas? Nur wenn die Einrichtung
 * abgeschlossen, eingeschaltet und mit gültiger Team-Domain und aud versehen ist.
 */
export function kanalOffen(zustand) {
  return !!(zustand && zustand.phase === 'fertig' && zustand.aktiv === true
    && istGueltigeTeamDomain(zustand.team) && typeof zustand.aud === 'string' && zustand.aud);
}

/**
 * E-Mail-Adresse der Identität, die über den Tunnel angemeldet sein darf.
 * Liefert die normalisierte Adresse oder '' (= darf nicht von außen).
 */
export async function externeEmailDer({ role, menschId, username }) {
  if (role === 'admin' && username === 'admin') {
    return (await leseZustand()).adminEmail;
  }
  if (!menschId) return '';
  const { rows } = await query(
    `SELECT email FROM postbuch.mensch
      WHERE id = $1 AND zugang_extern AND loginfaehig AND aktiv AND NOT archiviert`,
    [menschId],
  );
  return normalisiereEmail(rows[0]?.email);
}

/**
 * Darf sich `username` über den Tunnel mit der bestätigten E-Mail anmelden?
 * Wird VOR der Passwortprüfung gefragt; die Antwort verrät nichts (neutraler
 * 401 bei nein).
 */
export async function anmeldungErlaubt(username, externEmail) {
  const email = normalisiereEmail(externEmail);
  if (!email) return false;
  const name = String(username ?? '').trim();
  if (name.toLowerCase() === 'admin') {
    return (await leseZustand()).adminEmail === email;
  }
  const { rows } = await query(
    `SELECT 1 FROM postbuch.mensch
      WHERE lower(anmeldename) = lower($1) AND zugang_extern AND loginfaehig AND aktiv
        AND NOT archiviert AND lower(btrim(email)) = $2
      LIMIT 1`,
    [name, email],
  );
  return rows.length > 0;
}

/** Alle Adressen, die Cloudflare Access durchlassen soll (sortiert, eindeutig). */
export async function freigegebeneEmails() {
  const { rows } = await query(
    `SELECT lower(btrim(email)) AS email FROM postbuch.mensch
      WHERE zugang_extern AND loginfaehig AND aktiv AND NOT archiviert AND email IS NOT NULL`,
  );
  const menge = new Set(rows.map((r) => normalisiereEmail(r.email)).filter(Boolean));
  const admin = (await leseZustand({ frisch: true })).adminEmail;
  if (admin) menge.add(admin);
  return [...menge].sort();
}

/** Öffentlicher Ausschnitt des Zustands für die Oberfläche (keine Geheimnisse). */
export function zustandFuerAnzeige(zustand, { adminEmail, tokenHinterlegt }) {
  const z = zustand || leererZustand();
  return {
    phase: z.phase || 'nichts',
    aktiv: z.aktiv === true,
    schritt: z.schritt || null,
    hostname: z.hostname || null,
    zone: z.zoneName || null,
    subdomain: z.subdomain || null,
    accountName: z.accountName || null,
    adminEmail: adminEmail || null,
    tokenHinterlegt: !!tokenHinterlegt,
    tokenGesetztAm: z.tokenGesetztAm || null,
    fehler: z.fehler || null,
    letzterAbgleich: z.letzterAbgleich || null,
    selbsttest: z.selbsttest || null,
    vorherigeBasis: z.vorherigeBasis || null,
    hauptadresse: z.hauptadresse === true,
  };
}
