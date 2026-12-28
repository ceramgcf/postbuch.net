/**
 * service/zugang-extern-einrichtung.js – richtet den Zugang von außen bei
 * Cloudflare ein, schaltet ihn und baut ihn wieder ab.
 *
 * Ablauf (jeder Schritt idempotent, Zwischenstand in `tunnel_zustand`, ein
 * Abbruch lässt sich mit „Weiter“ fortsetzen):
 *   1. pruefen     Token aktiv, Zone gefunden, Konto, Name noch frei,
 *                  Zero-Trust-Team
 *   2. anmeldung   Einmal-PIN als Anmeldemethode
 *   3. zugriff     Allow-Regel (nur freigegebene E-Mails) + Access-Anwendung
 *                  → aud. Kommt VOR Tunnel und DNS: der Hostname ist nie
 *                  ohne Schutz erreichbar.
 *   4. tunnel      Tunnel (Konfiguration bei Cloudflare), Ingress → web:8080
 *   5. dns         CNAME auf den Tunnel; belegter Name ⇒ Abbruch, nie
 *                  überschreiben
 *   6. start       Startschlüssel holen, Host-Auftrag `tunnel:an`
 *   7. warten      bis Cloudflare den Tunnel als verbunden meldet ⇒ fertig
 *
 * Nie: Bypass-, Everyone- oder Service-Token-Regeln.
 */

import { query } from '../db.js';
import { appLog } from '../app-log.js';
import { erzeugeClient, gueltigeSubdomain, gueltigeZone, CloudflareFehler } from '../lib/cloudflare.js';
import { istGueltigeTeamDomain } from '../lib/cf-access-jwt.js';
import {
  API_TOKEN_KEY, leseZustand, schreibeZustand, aktualisiereZustand, leererZustand,
  freigegebeneEmails, setzeAdminEmail,
} from './zugang-extern.js';
import { tunnelSchalten } from './host-agent.js';
import { leseAgentStatus } from '../lib/update-agent-datei.js';

const APP_NAME = 'postbuch.net';
let laeuft = false;

export class EinrichtungsFehler extends Error {
  constructor(message, status = 400, extra = {}) {
    super(message);
    this.status = status;
    Object.assign(this, extra);
  }
}

/**
 * HTTP-Status für Fehler aus Einrichtung und Cloudflare. Ein Status von
 * Cloudflare wird nie durchgereicht: Ein 401 wegen eines abgelehnten
 * API-Tokens hieße für die Oberfläche „Sitzung abgelaufen“.
 */
export function httpStatusFuer(err) {
  if (err instanceof EinrichtungsFehler) return err.status >= 400 && err.status < 500 && err.status !== 401 ? err.status : 400;
  if (err instanceof CloudflareFehler) return !err.status || err.status >= 500 ? 502 : 422;
  return 500;
}

async function exklusiv(fn) {
  if (laeuft) throw new EinrichtungsFehler('Es läuft bereits ein Vorgang. Bitte kurz warten.', 409);
  laeuft = true;
  try { return await fn(); } finally { laeuft = false; }
}

// ── API-Token ───────────────────────────────────────────────────────────────

export async function leseApiToken() {
  const { rows } = await query('SELECT value FROM postbuch._settings WHERE key = $1', [API_TOKEN_KEY]);
  const v = rows[0]?.value;
  return typeof v === 'string' && v ? v : '';
}

export async function tokenHinterlegt() {
  return !!(await leseApiToken());
}

async function speichereApiToken(token) {
  if (token) {
    await query(
      `INSERT INTO postbuch._settings (key, value, updated_at) VALUES ($1, $2::jsonb, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [API_TOKEN_KEY, JSON.stringify(token)],
    );
  } else {
    await query('DELETE FROM postbuch._settings WHERE key = $1', [API_TOKEN_KEY]);
  }
}

function pruefeTokenForm(token) {
  const t = String(token ?? '').trim();
  if (!/^[A-Za-z0-9_-]{30,200}$/.test(t)) {
    throw new EinrichtungsFehler('Das sieht nicht wie ein Cloudflare-API-Token aus.');
  }
  return t;
}

async function client(fabrik) {
  const token = await leseApiToken();
  if (!token) throw new EinrichtungsFehler('Es ist kein Cloudflare-API-Token hinterlegt.', 412);
  return (fabrik || erzeugeClient)(token);
}

// ── Einrichtung ─────────────────────────────────────────────────────────────

function fehlerText(err) {
  return err instanceof CloudflareFehler || err instanceof EinrichtungsFehler
    ? err.message
    : 'Unerwarteter Fehler bei der Einrichtung.';
}

/**
 * Startet oder setzt die Einrichtung fort.
 * @param {object} p
 * @param {string} [p.token]      neuer API-Token (sonst gespeicherter)
 * @param {string} [p.zone]       z. B. beispiel.de
 * @param {string} [p.subdomain]  z. B. post
 * @param {string} [p.adminEmail] Adresse für admin von außen (optional)
 */
export async function einrichten({ token, zone, subdomain, adminEmail, angefordertVon = 'admin', fabrik } = {}) {
  return exklusiv(async () => {
    let { zustand } = await leseZustand({ frisch: true });
    if (zustand.phase === 'fertig') throw new EinrichtungsFehler('Der Zugang von außen ist bereits eingerichtet.', 409);
    if (zustand.phase === 'abbau') throw new EinrichtungsFehler('Bitte zuerst das Entfernen abschließen.', 409);

    if (token) {
      await speichereApiToken(pruefeTokenForm(token));
      zustand = await aktualisiereZustand({ tokenGesetztAm: new Date().toISOString() });
    }
    if (adminEmail !== undefined) await setzeAdminEmail(adminEmail || null);

    // Zone und Subdomain nur vor dem DNS-Schritt änderbar.
    const nachDns = ['start', 'warten'].includes(zustand.schritt);
    if (zone !== undefined || subdomain !== undefined) {
      const z = String(zone ?? zustand.zoneName ?? '').trim().toLowerCase().replace(/\.$/, '');
      const s = String(subdomain ?? zustand.subdomain ?? '').trim().toLowerCase();
      if (!gueltigeZone(z)) throw new EinrichtungsFehler('Die Domain ist ungültig.');
      if (!gueltigeSubdomain(s)) throw new EinrichtungsFehler('Der Name vor der Domain ist ungültig (Buchstaben, Ziffern, Bindestrich).');
      const hostname = `${s}.${z}`;
      if (nachDns && hostname !== zustand.hostname) {
        throw new EinrichtungsFehler('Die Adresse lässt sich jetzt nicht mehr ändern. Bitte zuerst „Entfernen“.', 409);
      }
      zustand = await aktualisiereZustand({ zoneName: z, subdomain: s, hostname });
    }
    if (!zustand.hostname) throw new EinrichtungsFehler('Bitte Domain und Namen angeben.');

    const emails = await freigegebeneEmails();
    if (!emails.length) {
      throw new EinrichtungsFehler('Es ist noch niemand für den Zugang von außen freigegeben. Bitte eine E-Mail für admin angeben oder bei einer Person „Zugang von außen“ einschalten.');
    }

    const cf = await client(fabrik);
    await aktualisiereZustand({ phase: 'einrichtung', fehler: null });
    try {
      zustand = await schrittPruefen(cf, zustand);
      zustand = await schrittAnmeldung(cf, zustand);
      zustand = await schrittZugriff(cf, zustand, emails);
      zustand = await schrittTunnel(cf, zustand);
      zustand = await schrittDns(cf, zustand);
      zustand = await schrittStart(cf, zustand, angefordertVon);
      appLog('INFO', 'zugang-extern', `Einrichtung bis zum Start durchlaufen: ${zustand.hostname}`);
      return zustand;
    } catch (err) {
      if (!(err instanceof CloudflareFehler || err instanceof EinrichtungsFehler)) console.error('[zugang-extern] Einrichtung:', err);
      const z = await aktualisiereZustand({ fehler: { text: fehlerText(err), schritt: err.schritt || null, am: new Date().toISOString() } });
      appLog('WARN', 'zugang-extern', `Einrichtung angehalten: ${fehlerText(err)}`);
      throw new EinrichtungsFehler(fehlerText(err), httpStatusFuer(err) === 500 ? 400 : httpStatusFuer(err), { zustand: z });
    }
  });
}

async function schrittPruefen(cf, zustand) {
  const t = await cf.tokenPruefen();
  if (t?.status !== 'active') throw new EinrichtungsFehler('Der API-Token ist nicht aktiv.', 400, { schritt: 'Token prüfen' });
  const zone = await cf.zoneFinden(zustand.zoneName);
  if (!zone) {
    throw new EinrichtungsFehler(`Die Domain ${zustand.zoneName} ist in diesem Cloudflare-Konto nicht zu finden, oder der Token darf sie nicht sehen.`, 400, { schritt: 'Zone suchen' });
  }
  if (zone.status && zone.status !== 'active') {
    throw new EinrichtungsFehler(`Die Domain ${zone.name} ist bei Cloudflare noch nicht aktiv (Nameserver umgestellt?).`, 400, { schritt: 'Zone suchen' });
  }
  const accountId = zone.account?.id;
  if (!accountId) throw new EinrichtungsFehler('Konto der Domain nicht ermittelbar.', 400, { schritt: 'Zone suchen' });
  // Vor der Access-Anwendung prüfen: Sonst läge bei einem schon benutzten Namen
  // kurz eine Anmeldung vor der bestehenden Webseite.
  await eigenerDnsEintrag(cf, zustand, zone.id);
  const org = await cf.organisation(accountId);
  const team = String(org?.auth_domain || '').toLowerCase();
  if (!istGueltigeTeamDomain(team)) {
    throw new EinrichtungsFehler('Cloudflare Zero Trust ist in diesem Konto noch nicht eingerichtet. Bitte im Cloudflare-Dashboard unter „Zero Trust“ einmal einen Teamnamen wählen und den kostenlosen Tarif abschließen.', 400, { schritt: 'Zero Trust prüfen' });
  }
  return aktualisiereZustand({
    schritt: 'anmeldung', zoneId: zone.id, accountId, accountName: zone.account?.name || null, team,
  });
}

async function schrittAnmeldung(cf, zustand) {
  const idp = await cf.einmalPinSicherstellen(zustand.accountId);
  return aktualisiereZustand({ schritt: 'zugriff', idpId: idp.id });
}

async function schrittZugriff(cf, zustand, emails) {
  const name = `${APP_NAME} – ${zustand.hostname}`;
  let policyId = zustand.policyId;
  if (policyId && !(await cf.policyLesen(zustand.accountId, policyId))) policyId = null;
  if (policyId) await cf.policySetzen(zustand.accountId, policyId, { name, emails });
  else policyId = (await cf.policyAnlegen(zustand.accountId, { name, emails })).id;
  zustand = await aktualisiereZustand({ policyId });

  let app = zustand.appId ? await cf.appLesen(zustand.accountId, zustand.appId) : null;
  const daten = { name, hostname: zustand.hostname, idpId: zustand.idpId, policyId };
  app = app ? await cf.appSetzen(zustand.accountId, app.id, daten) : await cf.appAnlegen(zustand.accountId, daten);
  if (!app?.aud) throw new EinrichtungsFehler('Cloudflare hat keine Anwendungskennung (aud) geliefert.', 400, { schritt: 'Access-Anwendung anlegen' });
  return aktualisiereZustand({ schritt: 'tunnel', appId: app.id, aud: app.aud, letzterAbgleich: new Date().toISOString() });
}

async function schrittTunnel(cf, zustand) {
  let tunnelId = zustand.tunnelId;
  if (tunnelId) {
    const t = await cf.tunnelLesen(zustand.accountId, tunnelId);
    if (!t || t.deleted_at) tunnelId = null;
  }
  if (!tunnelId) {
    const name = `postbuch-${zustand.hostname}`.replace(/[^a-z0-9.-]/g, '-').slice(0, 60);
    tunnelId = (await cf.tunnelAnlegen(zustand.accountId, name)).id;
    zustand = await aktualisiereZustand({ tunnelId });
  }
  await cf.tunnelKonfigurieren(zustand.accountId, tunnelId, zustand.hostname);
  return aktualisiereZustand({ schritt: 'dns' });
}

/**
 * Liefert den eigenen CNAME unter dem gewünschten Namen oder null, wenn der
 * Name frei ist. Ein fremder Eintrag bricht ab und wird nie überschrieben.
 */
export async function eigenerDnsEintrag(cf, zustand, zoneId = zustand.zoneId) {
  const vorhanden = await cf.dnsEintraege(zoneId, zustand.hostname);
  const ziel = zustand.tunnelId ? `${zustand.tunnelId}.cfargotunnel.com` : null;
  const eigener = ziel && vorhanden.find((r) => r.type === 'CNAME' && String(r.content).toLowerCase() === ziel);
  if (eigener) return eigener;
  if (vorhanden.length) {
    throw new EinrichtungsFehler(`Unter ${zustand.hostname} gibt es schon einen DNS-Eintrag. postbuch.net überschreibt ihn nicht. Bitte einen anderen Namen wählen oder den Eintrag bei Cloudflare selbst entfernen.`, 409, { schritt: 'DNS-Eintrag anlegen' });
  }
  return null;
}

async function schrittDns(cf, zustand) {
  const eigener = await eigenerDnsEintrag(cf, zustand);
  if (eigener) return aktualisiereZustand({ schritt: 'start', dnsId: eigener.id });
  const r = await cf.cnameAnlegen(zustand.zoneId, zustand.hostname, zustand.tunnelId);
  return aktualisiereZustand({ schritt: 'start', dnsId: r.id });
}

async function startAuftrag(cf, zustand, angefordertVon) {
  const tunnelToken = await cf.tunnelToken(zustand.accountId, zustand.tunnelId);
  if (typeof tunnelToken !== 'string' || !tunnelToken) {
    throw new EinrichtungsFehler('Cloudflare hat keinen Tunnel-Schlüssel geliefert.', 400, { schritt: 'Tunnel-Schlüssel holen' });
  }
  const r = await tunnelSchalten('an', { secret: tunnelToken, angefordertVon });
  // Arbeitet der Host-Dienst noch an einem anderen Auftrag (etwa dem Abbau
  // eines vorherigen Tunnels), wartet die Einrichtung; der Statusabruf
  // vergibt den Start, sobald er frei ist (startNachholen).
  if (!r.ok && r.grund === 'auftrag-laeuft') return null;
  if (!r.ok) {
    throw new EinrichtungsFehler('Der Host-Dienst von postbuch.net fehlt oder ist zu alt. Bitte zuerst postbuch.net aktualisieren.', 409, { schritt: 'Tunnel starten' });
  }
  return r.nonce;
}

/** Zustandsfelder nach einem Startversuch; ohne Nonce wird der Start nachgeholt. */
function startFelder(nonce, angefordertVon) {
  return { startNonce: nonce, startAm: new Date().toISOString(), startOffen: !nonce, startVon: angefordertVon };
}

async function schrittStart(cf, zustand, angefordertVon) {
  const nonce = await startAuftrag(cf, zustand, angefordertVon);
  return aktualisiereZustand({ schritt: 'warten', ...startFelder(nonce, angefordertVon) });
}

/** Holt einen zurückgestellten Startauftrag nach, sobald der Host-Dienst frei ist. */
async function startNachholen(cf, zustand) {
  if (laeuft) return zustand; // ein anderer Vorgang läuft; nächster Abruf holt nach
  return exklusiv(async () => {
    const { zustand: z } = await leseZustand({ frisch: true });
    if (z.schritt !== 'warten' || !z.startOffen) return z;
    const nonce = await startAuftrag(cf, z, z.startVon || 'admin');
    if (!nonce) return z;
    return (await aktualisiereZustand(startFelder(nonce, z.startVon), { wenn: { schritt: 'warten' } })) ?? z;
  });
}

/**
 * Wird vom Statusabruf gerufen: meldet Cloudflare den Tunnel als verbunden,
 * gilt die Einrichtung als fertig und der Kanal öffnet sich.
 */
export async function verbindungPruefen({ fabrik } = {}) {
  const { zustand } = await leseZustand({ frisch: true });
  if (zustand.schritt !== 'warten' || !zustand.tunnelId) return zustand;
  const cf = await client(fabrik);
  if (zustand.startOffen) return startNachholen(cf, zustand);
  const t = await cf.tunnelLesen(zustand.accountId, zustand.tunnelId).catch(() => null);
  const status = t?.status || 'unbekannt';
  if (status === 'healthy' || status === 'degraded') {
    // Nur, solange noch genau auf diesen Start gewartet wird: Ein gleichzeitiges
    // Aus- oder Entfernen darf nicht überschrieben werden.
    const neu = await aktualisiereZustand({
      phase: 'fertig', aktiv: true, schritt: null, fehler: null,
      selbsttest: { status, am: new Date().toISOString() },
    }, { wenn: { schritt: 'warten', phase: 'einrichtung', ...(zustand.startAm ? { startAm: zustand.startAm } : {}) } });
    if (!neu) return (await leseZustand({ frisch: true })).zustand;
    appLog('INFO', 'zugang-extern', `Tunnel verbunden, Zugang von außen eingeschaltet: ${zustand.hostname}`);
    return neu;
  }
  return aktualisiereZustand({ selbsttest: { status, am: new Date().toISOString() } });
}

// ── Schalten ────────────────────────────────────────────────────────────────

/** Aus: Kanal sofort zu, Host stoppt cloudflared. Cloudflare bleibt eingerichtet. */
export async function ausschalten({ angefordertVon = 'admin' } = {}) {
  return exklusiv(async () => {
    const { zustand } = await leseZustand({ frisch: true });
    // Wartet der Start noch, ist bei Cloudflare alles angelegt: dann gilt der
    // Zugang als eingerichtet und aus, und das Warten endet.
    const z = await aktualisiereZustand(zustand.schritt === 'warten'
      ? { aktiv: false, phase: 'fertig', schritt: null, startOffen: false }
      : { aktiv: false });
    const r = await tunnelSchalten('aus', { angefordertVon });
    appLog('INFO', 'zugang-extern', `Zugang von außen ausgeschaltet${r.ok ? '' : ` (Host-Auftrag offen: ${r.grund})`}`);
    return { zustand: z, hostAuftrag: r };
  });
}

/** Wieder an: frischer Startschlüssel, Kanal öffnet nach bestätigter Verbindung. */
export async function einschalten({ angefordertVon = 'admin', fabrik } = {}) {
  return exklusiv(async () => {
    const { zustand } = await leseZustand({ frisch: true });
    if (zustand.phase !== 'fertig' && zustand.schritt !== 'warten') {
      throw new EinrichtungsFehler('Der Zugang von außen ist noch nicht eingerichtet.', 409);
    }
    const cf = await client(fabrik);
    await abgleichIntern(cf, zustand);
    const nonce = await startAuftrag(cf, zustand, angefordertVon);
    appLog('INFO', 'zugang-extern', 'Zugang von außen wird eingeschaltet');
    return aktualisiereZustand({
      phase: 'einrichtung', aktiv: false, schritt: 'warten', ...startFelder(nonce, angefordertVon),
      restoreHinweis: false,
    });
  });
}

/**
 * Vollständig entfernen: Host stoppt und vergisst den Schlüssel, dann
 * DNS-Eintrag, Tunnel, Access-Anwendung und Regel bei Cloudflare löschen.
 * Scheitert ein Löschschritt, bleibt dessen Kennung in der Phase „abbau“
 * gespeichert (samt API-Token), damit „Entfernen“ wiederholbar ist.
 */
export async function entfernen({ angefordertVon = 'admin', tokenVergessen = false, fabrik } = {}) {
  return exklusiv(async () => {
    const { zustand } = await leseZustand({ frisch: true });
    await aktualisiereZustand({ aktiv: false, phase: 'abbau', schritt: null, startOffen: false });
    const host = await tunnelSchalten('entfernen', { angefordertVon }).catch((e) => ({ ok: false, grund: e.message }));
    const objekte = [
      ['dnsId', 'DNS-Eintrag', (cf) => cf.dnsLoeschen(zustand.zoneId, zustand.dnsId)],
      ['tunnelId', 'Tunnel', (cf) => cf.tunnelLoeschen(zustand.accountId, zustand.tunnelId)],
      ['appId', 'Access-Anwendung', (cf) => cf.appLoeschen(zustand.accountId, zustand.appId)],
      ['policyId', 'Zugriffsregel', (cf) => cf.policyLoeschen(zustand.accountId, zustand.policyId)],
    ].filter(([feld]) => zustand[feld]);
    const probleme = [];
    const rest = {};
    if (objekte.length && (await tokenHinterlegt()) && zustand.accountId) {
      const cf = await client(fabrik);
      for (const [feld, text, loeschen] of objekte) {
        try { await loeschen(cf); } catch (e) { probleme.push(`${text}: ${fehlerText(e)}`); rest[feld] = zustand[feld]; }
      }
    } else if (objekte.length) {
      probleme.push('Ohne API-Token lassen sich die Einträge bei Cloudflare nicht löschen.');
      for (const [feld] of objekte) rest[feld] = zustand[feld];
    }

    if (Object.keys(rest).length) {
      await schreibeZustand({
        ...leererZustand(),
        phase: 'abbau',
        accountId: zustand.accountId, zoneId: zustand.zoneId, hostname: zustand.hostname,
        ...rest,
        fehler: { text: `Nicht alles ließ sich bei Cloudflare löschen: ${probleme.join(' · ')} „Entfernen“ versucht es erneut; der API-Token bleibt dafür gespeichert.`, am: new Date().toISOString() },
      });
      appLog('WARN', 'zugang-extern', `Entfernen unvollständig: ${probleme.join('; ')}`);
    } else {
      if (tokenVergessen) await speichereApiToken('');
      await schreibeZustand(leererZustand());
      appLog('INFO', 'zugang-extern', 'Zugang von außen entfernt');
    }
    return { probleme, hostAuftrag: host };
  });
}

// ── Abgleich der freigegebenen E-Mails ──────────────────────────────────────

async function abgleichIntern(cf, zustand) {
  if (!zustand.policyId || !zustand.accountId) return false;
  const emails = await freigegebeneEmails();
  await cf.policySetzen(zustand.accountId, zustand.policyId, { name: `${APP_NAME} – ${zustand.hostname}`, emails });
  await aktualisiereZustand({ letzterAbgleich: new Date().toISOString(), abgleichFehler: null });
  return true;
}

/** Überträgt die aktuelle Außenliste zu Cloudflare. */
export async function abgleichen({ fabrik } = {}) {
  const { zustand } = await leseZustand({ frisch: true });
  if (!zustand.policyId || zustand.phase === 'abbau' || !(await tokenHinterlegt())) return { ok: false, grund: 'nicht-eingerichtet' };
  try {
    const cf = await client(fabrik);
    await abgleichIntern(cf, zustand);
    return { ok: true };
  } catch (err) {
    await aktualisiereZustand({ abgleichFehler: { text: fehlerText(err), am: new Date().toISOString() } });
    appLog('WARN', 'zugang-extern', `Abgleich der E-Mail-Liste mit Cloudflare fehlgeschlagen: ${fehlerText(err)}`);
    return { ok: false, grund: fehlerText(err) };
  }
}

/** Agent-Zustand für die Anzeige. */
export async function hostStatus() {
  const agent = await leseAgentStatus().catch(() => null);
  return {
    agentVorhanden: !!agent?.vorhanden,
    agentKannTunnel: !!agent?.capabilities?.includes('tunnel'),
    tunnelLaeuft: agent?.tunnelProfilAktiv ?? null,
  };
}
