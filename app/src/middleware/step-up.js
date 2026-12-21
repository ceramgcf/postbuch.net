/**
 * middleware/step-up.js – erneute Eingabe des Adminpassworts
 *
 * Für besonders heikle Aktionen reicht die laufende Sitzung nicht: das
 * Adminpasswort wird erneut verlangt, unabhängig von der Sitzung und mit
 * eigener Bremse gegen Durchprobieren (10 Fehlversuche in 5 Minuten).
 *
 * Genutzt von:
 *   - Anzeige des Backup-Passworts (immer)
 *   - Änderungen am Zugang von außen und an der Außenliste, wenn die Anfrage
 *     selbst über den Tunnel kommt (`stepUpWennExtern`)
 */

import { createHash, timingSafeEqual } from 'node:crypto';

const WINDOW_MS = 5 * 60 * 1000;
const MAX_ATTEMPTS = 10;
const versuche = new Map();

function digest(wert) {
  return createHash('sha256').update(String(wert ?? ''), 'utf8').digest();
}

function schluessel(req) {
  return req.kanalExtern ? `extern:${req.externEmail ?? ''}` : String(req.ip || 'unbekannt');
}

/**
 * Prüft das Adminpasswort. Liefert `null` bei Erfolg, sonst
 * `{ status, body, retryAfterSec? }` zum Antworten.
 */
export function pruefeAdminPasswort(req, passwort) {
  const key = schluessel(req);
  const jetzt = Date.now();
  // Abgelaufene Einträge anderer Schlüssel gelegentlich wegräumen.
  if (versuche.size > 100) {
    for (const [k, v] of versuche) if (jetzt - v.firstAt >= WINDOW_MS) versuche.delete(k);
  }
  const bisher = versuche.get(key);
  if (bisher && jetzt - bisher.firstAt >= WINDOW_MS) versuche.delete(key);
  else if (bisher && bisher.count >= MAX_ATTEMPTS) {
    const retryAfterSec = Math.max(1, Math.ceil((bisher.firstAt + WINDOW_MS - jetzt) / 1000));
    return { status: 429, retryAfterSec, body: { error: 'Zu viele Fehlversuche. Bitte kurz warten.', retryAfterSec } };
  }
  const erwartet = process.env.APP_PASSWORD;
  if (!erwartet || !passwort || !timingSafeEqual(digest(passwort), digest(erwartet))) {
    const akt = versuche.get(key);
    if (!akt) versuche.set(key, { count: 1, firstAt: jetzt });
    else akt.count += 1;
    return { status: 401, body: { error: 'Adminpasswort ist falsch.', stepUp: true } };
  }
  versuche.delete(key);
  return null;
}

export function antworteFehler(res, fehler) {
  if (fehler.retryAfterSec) res.set('Retry-After', String(fehler.retryAfterSec));
  return res.status(fehler.status).json(fehler.body);
}

/**
 * Middleware: kommt die schreibende Anfrage über den Tunnel, muss sie das
 * Adminpasswort im Header `X-Postbuch-Passwort` mitbringen. Lesende Anfragen
 * und Anfragen aus dem Heimnetz laufen unverändert durch.
 */
export function stepUpWennExtern(req, res, next) {
  if (!req.kanalExtern || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (verlangeStepUp(req, res)) next();
}

/**
 * Prüft das Adminpasswort aus `X-Postbuch-Passwort`. Liefert true, wenn es
 * stimmt; sonst ist die Antwort (401/429) schon gesendet und es kommt false.
 */
export function verlangeStepUp(req, res) {
  const roh = req.get('X-Postbuch-Passwort');
  let passwort = '';
  try { passwort = roh ? decodeURIComponent(roh) : ''; } catch { passwort = ''; }
  if (!passwort) {
    res.status(401).json({ error: 'Bitte das Adminpasswort bestätigen.', stepUp: true });
    return false;
  }
  const fehler = pruefeAdminPasswort(req, passwort);
  if (fehler) { antworteFehler(res, fehler); return false; }
  return true;
}

/** Nur für Tests. */
export function _versucheLeeren() {
  versuche.clear();
}
