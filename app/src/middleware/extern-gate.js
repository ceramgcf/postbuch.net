/**
 * middleware/extern-gate.js – Anfragen über den Cloudflare-Tunnel
 *
 * nginx nimmt Tunnel-Verkehr nur auf dem eigenen Listener 8080 an (nur im
 * Docker-Netz `tunnel` erreichbar) und setzt dort `X-Postbuch-Kanal: extern`.
 * Auf allen anderen Listenern setzt nginx den Header leer (= entfernt ihn),
 * ein Client kann ihn also nicht mitbringen.
 *
 * Die App prüft zusätzlich gegenseitig:
 *   - Kanal extern ⇒ X-Real-IP liegt im Tunnel-Subnetz (sonst 403)
 *   - X-Real-IP im Tunnel-Subnetz ⇒ Kanal extern (sonst 403)
 *   - Cloudflare-Header (Cf-Ray, Cf-Access-Jwt-Assertion) außerhalb des
 *     Kanals extern ⇒ 403 (ein Proxy, der Access umgeht, fällt sofort auf)
 *
 * Im Kanal extern:
 *   - Zugang nicht eingeschaltet ⇒ 403
 *   - /setup, /api/mcp, /api/internal, /api/webhooks ⇒ 404
 *   - Access-Ausweis (JWT) bei JEDER Anfrage prüfen ⇒ `req.externEmail`
 *   - angemeldete Sitzung: E-Mail muss zur Identität passen, sonst wird die
 *     Sitzung beendet (Bindung je Anfrage, nicht je Sitzung)
 */

import { pruefeAccessJwt, JwksNichtErreichbar } from '../lib/cf-access-jwt.js';
import { leseZustand, kanalOffen, externeEmailDer } from '../service/zugang-extern.js';
import { appLog } from '../app-log.js';

export const STANDARD_TUNNEL_NETZ = '10.213.47.0/28';
const GESPERRT_EXTERN_RE = /^\/(?:setup|api\/mcp|api\/internal|api\/webhooks)(?:\/|$)/i;

function ipv4ZuZahl(ip) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(String(ip ?? '').trim().replace(/^::ffff:/i, ''));
  if (!m) return null;
  const teile = m.slice(1).map(Number);
  if (teile.some((t) => t > 255)) return null;
  return ((teile[0] << 24) >>> 0) + (teile[1] << 16) + (teile[2] << 8) + teile[3];
}

/** Parst „a.b.c.d/n“; ungültig ⇒ null. */
export function parseNetz(cidr) {
  const [adr, laenge] = String(cidr ?? '').trim().split('/');
  const basis = ipv4ZuZahl(adr);
  const n = Number(laenge);
  if (basis === null || !Number.isInteger(n) || n < 8 || n > 30) return null;
  const maske = (0xffffffff << (32 - n)) >>> 0;
  return { netz: (basis & maske) >>> 0, maske };
}

export function ipImNetz(ip, netz) {
  const z = ipv4ZuZahl(ip);
  if (z === null || !netz) return false;
  return ((z & netz.maske) >>> 0) === netz.netz;
}

/** Tunnel-Subnetz aus der Umgebung; ungültig ⇒ Standard (und Warnung). */
export function tunnelNetz(env = process.env) {
  const roh = (env.POSTBUCH_TUNNEL_NETZ || '').trim();
  const netz = parseNetz(roh || STANDARD_TUNNEL_NETZ);
  if (netz) return netz;
  console.warn(`[extern-gate] POSTBUCH_TUNNEL_NETZ ungültig (${roh}), nutze ${STANDARD_TUNNEL_NETZ}`);
  return parseNetz(STANDARD_TUNNEL_NETZ);
}

function verweigern(res, status, code, error = status === 404 ? 'Not found' : 'Zugriff verweigert') {
  return res.status(status).json({ error, code });
}

/**
 * Fabrik, damit Tests Zustand, JWT-Prüfung und Identitätsauflösung ersetzen
 * können. Produktion nutzt `externGate`.
 */
export function erzeugeExternGate({
  netz = tunnelNetz(),
  zustandLesen = leseZustand,
  jwtPruefen = pruefeAccessJwt,
  emailDer = externeEmailDer,
  log = appLog,
} = {}) {
  return async function externGate(req, res, next) {
    const kanalExtern = req.get('X-Postbuch-Kanal') === 'extern';
    const ausTunnelNetz = ipImNetz(req.get('X-Real-IP'), netz);
    req.kanalExtern = false;

    if (!kanalExtern) {
      if (ausTunnelNetz) return verweigern(res, 403, 'kanal_widerspruch');
      if (req.get('Cf-Access-Jwt-Assertion') || req.get('Cf-Ray')) {
        log('WARN', 'security', `Cloudflare-Header außerhalb des Tunnels abgewiesen: ${req.method} ${req.path}`);
        return verweigern(res, 403, 'cloudflare_ohne_tunnel');
      }
      return next();
    }

    if (!ausTunnelNetz) {
      log('WARN', 'security', 'Kanal extern ohne Tunnel-Absender abgewiesen');
      return verweigern(res, 403, 'kanal_widerspruch');
    }

    req.kanalExtern = true;
    try {
      const { zustand } = await zustandLesen();
      if (!kanalOffen(zustand)) return verweigern(res, 403, 'extern_aus');
      if (GESPERRT_EXTERN_RE.test(req.path)) return verweigern(res, 404, 'extern_gesperrt');

      const email = await jwtPruefen(req.get('Cf-Access-Jwt-Assertion'), { team: zustand.team, aud: zustand.aud });
      if (!email) {
        // Abgelaufene oder fehlende Access-Sitzung: Oberfläche lädt neu,
        // Cloudflare fragt dann erneut nach dem Einmal-Code.
        return verweigern(res, 401, 'access_abgelaufen');
      }
      req.externEmail = email;

      const s = req.session;
      if (s?.authenticated) {
        const erwartet = await emailDer({ role: s.role, menschId: s.menschId, username: s.username });
        if (!erwartet || erwartet !== email) {
          log('WARN', 'security', `Sitzung von außen beendet: Ausweis passt nicht mehr zu ${s.username}`);
          await new Promise((r) => s.destroy(() => r()));
          res.clearCookie('connect.sid');
          return verweigern(res, 401, 'extern_bindung');
        }
      }
      return next();
    } catch (err) {
      // Nicht 401: das ließe die Oberfläche neu laden, obwohl die Anmeldung gilt.
      if (err instanceof JwksNichtErreichbar) {
        log('WARN', 'security', 'Schlüssel von Cloudflare Access nicht abrufbar, Anfrage von außen abgewiesen');
        return verweigern(res, 503, 'jwks_nicht_erreichbar', `${err.message} Bitte in einer Minute erneut versuchen.`);
      }
      console.error('[extern-gate] Fehler:', err);
      return verweigern(res, 503, 'extern_fehler');
    }
  };
}

let standardGate = null;
export function externGate(req, res, next) {
  standardGate ??= erzeugeExternGate();
  return standardGate(req, res, next);
}
