/**
 * lib/cloudflare.js – schlanker Client für die Cloudflare-API (v4)
 *
 * Nur das, was der Zugang von außen braucht: Token prüfen, Zone und Konto
 * finden, Zero-Trust-Organisation, Einmal-PIN-Anmeldung, Access-Anwendung mit
 * Allow-Regel, Tunnel mit Ingress, DNS-CNAME. Jede Verbindung läuft über
 * lib/net-guard.js. Der API-Token wird nie geloggt.
 *
 * Fehler werden als `CloudflareFehler` mit verständlicher deutscher Meldung
 * und dem Cloudflare-Code geworfen. `schritt` sagt, wobei es klemmte.
 */

import { guardedFetch, readLimitedText } from './net-guard.js';

const API = 'https://api.cloudflare.com/client/v4';
const TIMEOUT_MS = 20_000;
/**
 * Adresse unter der reservierten Domain .invalid (RFC 2606): bekommt nie einen
 * Einmal-Code. Zusammengesetzt, weil sie keine Kontaktadresse ist.
 */
export const NIEMAND_EMAIL = ['niemand', 'postbuch.invalid'].join('@');

export class CloudflareFehler extends Error {
  constructor(message, { status = 0, codes = [], schritt = null } = {}) {
    super(message);
    this.name = 'CloudflareFehler';
    this.status = status;
    this.codes = codes;
    this.schritt = schritt;
  }
}

function meldungZu(status, errors, schritt) {
  const text = (errors || []).map((e) => `${e.code ?? ''} ${e.message ?? ''}`.trim()).join('; ');
  if (status === 401) return 'Cloudflare lehnt den API-Token ab (ungültig oder abgelaufen).';
  if (status === 403) return `Dem API-Token fehlt eine Berechtigung${schritt ? ` (${schritt})` : ''}. Bitte die Rechte des Tokens prüfen.`;
  if (status === 429) return 'Cloudflare bremst gerade (zu viele Anfragen). Bitte in einer Minute erneut versuchen.';
  return `Cloudflare meldet einen Fehler${schritt ? ` bei „${schritt}“` : ''}${text ? `: ${text}` : ''}.`;
}

/**
 * Erzeugt einen Client. `fetchImpl` ist für Tests ersetzbar und bekommt
 * (url, init) wie fetch.
 */
export function erzeugeClient(token, { fetchImpl } = {}) {
  if (!token || typeof token !== 'string') throw new CloudflareFehler('Kein Cloudflare-API-Token hinterlegt.');
  // guardedFetch liefert { response }; die Testattrappe direkt eine Antwort.
  const holen = fetchImpl
    || (async (url, init) => (await guardedFetch(url, init, { timeoutMs: TIMEOUT_MS })).response);

  async function rufe(methode, pfad, { body, schritt, erlaube404 = false } = {}) {
    let res;
    try {
      res = await holen(`${API}${pfad}`, {
        method: methode,
        headers: {
          Authorization: `Bearer ${token}`,
          ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
        },
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch (err) {
      throw new CloudflareFehler(`Cloudflare ist nicht erreichbar (${err.message}).`, { schritt });
    }
    const text = fetchImpl ? await res.text() : await readLimitedText(res, 2 * 1024 * 1024);
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch { json = null; }
    if (erlaube404 && res.status === 404) return null;
    if (!res.ok || !json || json.success === false) {
      const errors = json?.errors || [];
      throw new CloudflareFehler(meldungZu(res.status, errors, schritt), {
        status: res.status, codes: errors.map((e) => e.code), schritt,
      });
    }
    return json;
  }

  const r = async (...a) => (await rufe(...a))?.result ?? null;

  return {
    /** Token aktiv? Liefert { id, status }. */
    async tokenPruefen() {
      return r('GET', '/user/tokens/verify', { schritt: 'Token prüfen' });
    },

    /** Zone per Name; liefert { id, name, account: { id, name }, status }. */
    async zoneFinden(name) {
      const liste = await r('GET', `/zones?name=${encodeURIComponent(name)}&per_page=5`, { schritt: 'Zone suchen' });
      return (liste || []).find((z) => z.name === name) || null;
    },

    async zonenListen() {
      return (await r('GET', '/zones?per_page=50', { schritt: 'Zonen auflisten' })) || [];
    },

    /**
     * Darf der Token die DNS-Einträge dieser Zone lesen? /zones listet auch
     * Zonen, für die der Token keine DNS-Rechte hat; nur 403 heißt „nein“,
     * andere Fehler lassen die Zone im Zweifel stehen.
     */
    async dnsZugriff(zoneId) {
      try {
        await rufe('GET', `/zones/${zoneId}/dns_records?per_page=1`, { schritt: 'DNS-Rechte prüfen' });
        return true;
      } catch (err) {
        return !(err instanceof CloudflareFehler && err.status === 403);
      }
    },

    /** Zero-Trust-Organisation; null, wenn (noch) keine existiert. */
    async organisation(accountId) {
      try {
        return await r('GET', `/accounts/${accountId}/access/organizations`, { schritt: 'Zero Trust prüfen', erlaube404: true });
      } catch (err) {
        // Ohne eingerichtete Organisation antwortet Cloudflare je nach Konto
        // mit 404 oder einem Fehlercode statt eines leeren Ergebnisses.
        if (err.status === 404 || err.status === 400) return null;
        throw err;
      }
    },

    async einmalPinSicherstellen(accountId) {
      const idps = (await r('GET', `/accounts/${accountId}/access/identity_providers`, { schritt: 'Anmeldemethoden lesen' })) || [];
      const vorhanden = idps.find((i) => i.type === 'onetimepin');
      if (vorhanden) return vorhanden;
      return r('POST', `/accounts/${accountId}/access/identity_providers`, {
        schritt: 'Einmal-PIN einrichten',
        body: { name: 'Einmal-PIN', type: 'onetimepin', config: {} },
      });
    },

    async policyAnlegen(accountId, { name, emails }) {
      return r('POST', `/accounts/${accountId}/access/policies`, {
        schritt: 'Zugriffsregel anlegen',
        body: policyBody(name, emails),
      });
    },

    async policySetzen(accountId, policyId, { name, emails }) {
      return r('PUT', `/accounts/${accountId}/access/policies/${policyId}`, {
        schritt: 'Zugriffsregel aktualisieren',
        body: policyBody(name, emails),
      });
    },

    async policyLesen(accountId, policyId) {
      return r('GET', `/accounts/${accountId}/access/policies/${policyId}`, { schritt: 'Zugriffsregel lesen', erlaube404: true });
    },

    async policyLoeschen(accountId, policyId) {
      return rufe('DELETE', `/accounts/${accountId}/access/policies/${policyId}`, { schritt: 'Zugriffsregel löschen', erlaube404: true });
    },

    async appAnlegen(accountId, { name, hostname, idpId, policyId }) {
      return r('POST', `/accounts/${accountId}/access/apps`, {
        schritt: 'Access-Anwendung anlegen',
        body: appBody({ name, hostname, idpId, policyId }),
      });
    },

    async appSetzen(accountId, appId, { name, hostname, idpId, policyId }) {
      return r('PUT', `/accounts/${accountId}/access/apps/${appId}`, {
        schritt: 'Access-Anwendung aktualisieren',
        body: appBody({ name, hostname, idpId, policyId }),
      });
    },

    async appLesen(accountId, appId) {
      return r('GET', `/accounts/${accountId}/access/apps/${appId}`, { schritt: 'Access-Anwendung lesen', erlaube404: true });
    },

    async appLoeschen(accountId, appId) {
      return rufe('DELETE', `/accounts/${accountId}/access/apps/${appId}`, { schritt: 'Access-Anwendung löschen', erlaube404: true });
    },

    async tunnelAnlegen(accountId, name) {
      return r('POST', `/accounts/${accountId}/cfd_tunnel`, {
        schritt: 'Tunnel anlegen',
        body: { name, config_src: 'cloudflare' },
      });
    },

    async tunnelLesen(accountId, tunnelId) {
      return r('GET', `/accounts/${accountId}/cfd_tunnel/${tunnelId}`, { schritt: 'Tunnel lesen', erlaube404: true });
    },

    async tunnelKonfigurieren(accountId, tunnelId, hostname) {
      return r('PUT', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/configurations`, {
        schritt: 'Tunnel konfigurieren',
        body: {
          config: {
            ingress: [
              { hostname, service: 'http://web:8080', originRequest: {} },
              { service: 'http_status:404' },
            ],
          },
        },
      });
    },

    /** Startschlüssel für cloudflared. Nie loggen, nie an den Browser. */
    async tunnelToken(accountId, tunnelId) {
      return r('GET', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/token`, { schritt: 'Tunnel-Schlüssel holen' });
    },

    async tunnelLoeschen(accountId, tunnelId) {
      await rufe('DELETE', `/accounts/${accountId}/cfd_tunnel/${tunnelId}/connections`, { schritt: 'Tunnel trennen', erlaube404: true }).catch(() => null);
      return rufe('DELETE', `/accounts/${accountId}/cfd_tunnel/${tunnelId}`, { schritt: 'Tunnel löschen', erlaube404: true });
    },

    async dnsEintraege(zoneId, name) {
      return (await r('GET', `/zones/${zoneId}/dns_records?name=${encodeURIComponent(name)}`, { schritt: 'DNS lesen' })) || [];
    },

    async cnameAnlegen(zoneId, name, tunnelId) {
      return r('POST', `/zones/${zoneId}/dns_records`, {
        schritt: 'DNS-Eintrag anlegen',
        body: {
          type: 'CNAME', name, content: `${tunnelId}.cfargotunnel.com`, proxied: true, ttl: 1,
          comment: 'postbuch.net – Zugang von außen',
        },
      });
    },

    async dnsLoeschen(zoneId, recordId) {
      return rufe('DELETE', `/zones/${zoneId}/dns_records/${recordId}`, { schritt: 'DNS-Eintrag löschen', erlaube404: true });
    },
  };
}

function policyBody(name, emails) {
  const liste = emails.length ? emails : [NIEMAND_EMAIL];
  return {
    name,
    decision: 'allow',
    include: liste.map((email) => ({ email: { email } })),
    exclude: [],
    require: [],
    session_duration: '720h',
  };
}

function appBody({ name, hostname, idpId, policyId }) {
  return {
    type: 'self_hosted',
    name,
    domain: hostname,
    session_duration: '720h',
    allowed_idps: idpId ? [idpId] : [],
    auto_redirect_to_identity: true,
    app_launcher_visible: false,
    policies: policyId ? [{ id: policyId, precedence: 1 }] : [],
  };
}

/** Prüft einen Hostnamen-Teil (Subdomain) auf DNS-taugliche Form. */
export function gueltigeSubdomain(s) {
  return /^(?=.{1,63}$)[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(String(s ?? ''));
}

/** Prüft einen Zonennamen. */
export function gueltigeZone(z) {
  return /^(?=.{3,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(String(z ?? ''));
}
