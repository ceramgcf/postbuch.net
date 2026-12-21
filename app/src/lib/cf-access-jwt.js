/**
 * lib/cf-access-jwt.js – Prüfung des Ausweises, den Cloudflare Access jeder
 * Anfrage über den Tunnel mitgibt (Header `Cf-Access-Jwt-Assertion`).
 *
 * Geprüft wird ohne Fremdbibliothek mit node:crypto:
 *   - Algorithmus fest RS256, Schlüssel aus dem JWKS der eigenen Team-Domain.
 *     Die Adresse kommt aus der gespeicherten Einrichtung, nie aus dem Token.
 *   - `iss` exakt die Team-Domain, `aud` enthält den Tag der eigenen
 *     Access-Anwendung, `exp`/`nbf` mit höchstens 60 s Toleranz.
 *   - `type === 'app'` und eine nicht leere `email`. Service-Token-Ausweise
 *     tragen keine E-Mail und werden damit abgelehnt.
 *
 * Ist das JWKS nicht abrufbar, gelten bekannte Schlüssel bis zu 24 h weiter.
 * Gibt es keinen passenden, wirft die Prüfung `JwksNichtErreichbar`: ohne
 * Prüfung keine Tür, aber auch kein „abgemeldet“, das die Seite neu laden ließe.
 */

import { createPublicKey, verify } from 'node:crypto';
import { guardedFetchJson } from './net-guard.js';

const TOLERANZ_S = 60;
const CACHE_MS = 60 * 60 * 1000;
// Unbekannte kid lädt höchstens alle 30 s neu: Eine Flut erfundener kids darf
// keine Flut von Abrufen auslösen.
const NACHLADEN_MIN_MS = 30 * 1000;
// Nach einem fehlgeschlagenen Abruf 30 s nicht erneut versuchen; bekannte
// Schlüssel bleiben bis 24 h nach dem letzten erfolgreichen Abruf gültig.
const FEHLER_PAUSE_MS = 30 * 1000;
const NOTFALL_MS = 24 * 60 * 60 * 1000;

/** Schlüsselliste von Cloudflare nicht abrufbar und kein bekannter Schlüssel passt. */
export class JwksNichtErreichbar extends Error {
  constructor() {
    super('Die Schlüssel von Cloudflare Access sind gerade nicht abrufbar.');
    this.name = 'JwksNichtErreichbar';
  }
}

/** Nur `<name>.cloudflareaccess.com` ist eine zulässige Team-Domain. */
export function istGueltigeTeamDomain(team) {
  return typeof team === 'string' && /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.cloudflareaccess\.com$/.test(team);
}

const b64 = (s) => Buffer.from(s, 'base64url');

/** Standard-Abruf des JWKS über net-guard (öffentliches Ziel, HTTPS). */
async function jwksAbrufen(team) {
  const daten = await guardedFetchJson(`https://${team}/cdn-cgi/access/certs`, {}, { timeoutMs: 10_000 });
  return Array.isArray(daten?.keys) ? daten.keys : [];
}

/**
 * Erzeugt einen Prüfer mit eigenem Schlüssel-Cache. `abrufen` ist für Tests
 * austauschbar.
 */
export function erzeugePruefer({ abrufen = jwksAbrufen, jetzt = () => Date.now() } = {}) {
  let cache = null; // { team, at, keys: Map<kid, KeyObject> }
  let fehler = null; // { team, at } des letzten fehlgeschlagenen Abrufs
  let laufend = null; // { team, p }: gleichzeitige Abrufe zusammenfassen

  function laden(team) {
    if (laufend?.team === team) return laufend.p;
    const p = (async () => {
      try {
        const roh = await abrufen(team);
        const keys = new Map();
        for (const k of roh) {
          if (!k || typeof k.kid !== 'string' || k.kty !== 'RSA') continue;
          try {
            keys.set(k.kid, createPublicKey({ key: { kty: k.kty, n: k.n, e: k.e }, format: 'jwk' }));
          } catch { /* unbrauchbarer Schlüssel: überspringen */ }
        }
        cache = { team, at: jetzt(), keys };
        fehler = null;
      } catch (err) {
        fehler = { team, at: jetzt() };
        throw err;
      } finally {
        laufend = null;
      }
    })();
    laufend = { team, p };
    return p;
  }

  async function schluesselFuer(team, kid) {
    const eigen = cache?.team === team ? cache : null;
    const alter = eigen ? jetzt() - eigen.at : Infinity;
    if (alter < CACHE_MS && eigen.keys.has(kid)) return eigen.keys.get(kid);
    const fehlerFrisch = () => fehler?.team === team && jetzt() - fehler.at < FEHLER_PAUSE_MS;
    if (alter >= NACHLADEN_MIN_MS && !fehlerFrisch()) {
      try { await laden(team); } catch { /* unten: bekannte Schlüssel oder Fehler */ }
    }
    const jetztEigen = cache?.team === team ? cache : null;
    if (jetztEigen?.keys.has(kid) && jetzt() - jetztEigen.at < NOTFALL_MS) return jetztEigen.keys.get(kid);
    if (fehlerFrisch()) throw new JwksNichtErreichbar();
    return undefined;
  }

  /**
   * @returns {Promise<string|null>} bestätigte E-Mail (klein geschrieben) oder null
   */
  async function pruefe(token, { team, aud }) {
    if (typeof token !== 'string' || !istGueltigeTeamDomain(team) || typeof aud !== 'string' || !aud) return null;
    const teile = token.split('.');
    if (teile.length !== 3) return null;
    const [h, p, s] = teile;
    try {
      const kopf = JSON.parse(b64(h).toString('utf8'));
      if (kopf?.alg !== 'RS256' || typeof kopf.kid !== 'string') return null;
      let key;
      try { key = await schluesselFuer(team, kopf.kid); } catch (err) { if (err instanceof JwksNichtErreichbar) throw err; return null; }
      if (!key) return null;
      if (!verify('RSA-SHA256', Buffer.from(`${h}.${p}`), key, b64(s))) return null;
      const c = JSON.parse(b64(p).toString('utf8'));
      const nun = jetzt() / 1000;
      const auds = Array.isArray(c.aud) ? c.aud : [c.aud];
      if (!auds.includes(aud)) return null;
      if (c.iss !== `https://${team}`) return null;
      if (typeof c.exp !== 'number' || c.exp + TOLERANZ_S < nun) return null;
      if (typeof c.nbf === 'number' && c.nbf - TOLERANZ_S > nun) return null;
      if (c.type !== 'app') return null;
      const email = typeof c.email === 'string' ? c.email.trim().toLowerCase() : '';
      return email || null;
    } catch (err) {
      if (err instanceof JwksNichtErreichbar) throw err;
      return null;
    }
  }

  return { pruefe, leeren: () => { cache = null; fehler = null; } };
}

const standard = erzeugePruefer();

/** Prüft mit dem gemeinsamen Schlüssel-Cache der App. */
export function pruefeAccessJwt(token, opts) {
  return standard.pruefe(token, opts);
}
