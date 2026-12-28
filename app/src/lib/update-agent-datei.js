/**
 * lib/update-agent-datei.js — die Übergabe App ↔ Host-Agent
 *
 * **Der app-Container bleibt unprivilegiert.** Kein Docker-Socket, kein Mount
 * des Quellbaums, kein `docker`-Aufruf. Die App darf ein Update *anfordern*,
 * niemals ausführen. Ausgeführt wird es von `scripts/postbuch-update-agent.sh`
 * auf dem Host (systemd-Timer als root, cron als Fallback).
 *
 * Einzige Berührungsfläche ist ein Verzeichnis, das beide sehen:
 *
 *   /data/update/
 *     agent.json        ← Agent → App: Heartbeat, auch ohne Arbeit
 *     anforderung.kv    ← App → Agent: key=value, Agent löscht sie nach Abholung
 *     status.json       ← Agent → App: Zustand des laufenden/letzten Laufs
 *     update.log        ← Agent → App: Klartext, App liest nur den Schwanz
 *     bestaetigung.kv   ← App → Agent: Quittung „Oberfläche nur über HTTPS“
 *     duckdns-ip-aus    ← App → Agent: DuckDNS-Adresse nicht nachführen (leer)
 *     verlauf/<nonce>/  ← Agent: abgeschlossene Läufe (zugleich Nonce-Sperre)
 *
 * **`anforderung.kv` ist bewusst `key=value`, kein JSON.** Der Agent ist ein
 * Bash-Skript; ein JSON-Parser in Bash wäre entweder eine Abhängigkeit (`jq`)
 * oder gebastelt. Umgekehrt sind `agent.json`/`status.json` JSON, weil sie der
 * Agent aus einem *festen Vokabular* schreibt und nur die App sie liest.
 *
 * **Zustände:** angefordert → laeuft → erfolgreich | fehlgeschlagen | abgelehnt
 *
 * **Replay-Schutz zweifach:** der Agent führt eine Nonce nur einmal aus
 * (`verlauf/<nonce>/` ist die Sperre) *und* lehnt Anforderungen ab, deren
 * `angefordertAm` älter als 10 Minuten ist. Eine zurückkopierte alte
 * `anforderung.kv` löst damit kein zweites Update aus.
 */

import { randomBytes } from 'node:crypto';
import fs from 'node:fs/promises';
import { release as kernelVersion, uptime } from 'node:os';
import path from 'node:path';

export const UPDATE_DIR = process.env.POSTBUCH_UPDATE_DIR || '/data/update';

/** Protokollversion der Übergabe. Agent und App müssen übereinstimmen. */
export const AGENT_PROTOKOLL = 2;
export const UPDATE_ANFORDERUNG_PROTOKOLL = 1;

/** Ab wann gilt ein Heartbeat als veraltet ⇒ „kein Agent vorhanden"? */
const HEARTBEAT_MAX_ALTER_MS = 10 * 60 * 1000;

/**
 * Nach dem Einschalten oder Aufwachen des Rechners meldet sich der Agent erst
 * nach rund zwei Minuten. So lange gilt der bekannte Agent weiter als vorhanden.
 */
const ANLAUF_MS = 5 * 60 * 1000;
const TAKT_MS = 30 * 1000;
let letzterTakt = Date.now();
let aufgewachtAm = 0;

/** Springt die Uhr zwischen zwei Takten weiter als zwei Minuten, hat der Rechner geschlafen. */
function taktPruefen(jetzt = Date.now()) {
  if (jetzt - letzterTakt > 2 * 60 * 1000) aufgewachtAm = jetzt;
  letzterTakt = jetzt;
}
setInterval(taktPruefen, TAKT_MS).unref();

/** Läuft der Rechner erst seit Kurzem (wieder)? `uptime()` ist auch im Container die des Hosts. */
export function rechnerLaeuftAn({ jetzt = Date.now(), laufzeitMs = uptime() * 1000 } = {}) {
  taktPruefen(jetzt);
  return laufzeitMs < ANLAUF_MS || jetzt - aufgewachtAm < ANLAUF_MS;
}

/** Gilt der Heartbeat als aktuell? */
export function heartbeatGilt(t, { jetzt = Date.now(), laeuftAn = false } = {}) {
  return Number.isFinite(t) && (jetzt - t < HEARTBEAT_MAX_ALTER_MS || laeuftAn);
}

/** Ab wann darf der Agent eine Anforderung nicht mehr ausführen? */
export const ANFORDERUNG_MAX_ALTER_MIN = 10;

/** So viele Log-Zeilen gehen ans UI. */
const LOG_TAIL_ZEILEN = 200;
const LOG_TAIL_MAX_BYTES = 256 * 1024;

const P = {
  agent:       () => path.join(UPDATE_DIR, 'agent.json'),
  anforderung: () => path.join(UPDATE_DIR, 'anforderung.kv'),
  status:      () => path.join(UPDATE_DIR, 'status.json'),
  bestaetigung: () => path.join(UPDATE_DIR, 'bestaetigung.kv'),
  log:         () => path.join(UPDATE_DIR, 'update.log'),
  duckdnsAus:  () => path.join(UPDATE_DIR, 'duckdns-ip-aus'),
};

/** Entfernt den sichtbaren Log-Tail des vorigen Laufs vor einer neuen Anfrage. */
async function altesLogEntfernen() {
  try {
    await fs.unlink(P.log());
  } catch (err) {
    // Kein Log ist beim ersten Lauf normal. Ein nicht löschbares altes Log darf
    // die eigentliche, atomare Update-Anforderung aber nicht verhindern.
    if (err?.code !== 'ENOENT') return;
  }
}

const STATUS_WERTE = ['laeuft', 'erfolgreich', 'fehlgeschlagen', 'abgelehnt'];
/** Läuft-Typen: eine echte Software-Version oder ein reiner Host-Konfigurationsauftrag. */
const LAUF_TYP_WERTE = ['update', 'netzwerk', 'module', 'port', 'duckdns', 'freigabe', 'ablage'];
const MODI = ['normal', 'dry-run'];
const DOCKER_ARTEN = ['direkt', 'sudo'];

async function leseJson(pfad) {
  try {
    const roh = await fs.readFile(pfad, 'utf8');
    if (roh.length > 64 * 1024) return null;
    const o = JSON.parse(roh);
    return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
  } catch {
    return null;
  }
}

// Der Windows-Installer meldet den zuletzt lokal geprüften Zustand.
export async function leseWindowsFirewall() {
  const status = await leseJson(path.join(UPDATE_DIR, 'firewall-status.json'));
  if (!status && !/microsoft/i.test(kernelVersion())) return null;
  const zeit = typeof status?.zeit === 'string' && Number.isFinite(Date.parse(status.zeit)) ? status.zeit : null;
  // Ältere Installer melden keine Ports; dann bleibt die Liste null.
  const ports = Array.isArray(status?.ports)
    ? status.ports.filter((p) => Number.isInteger(p) && p >= 1 && p <= 65535).slice(0, 16)
    : null;
  return { aktiv: zeit && typeof status.aktiv === 'boolean' ? status.aktiv : null, zeit, ports };
}

/**
 * Die Windows-Firewall kann nur der Installer ändern. Wird HTTPS danach in
 * postbuch.net eingeschaltet, fehlt der HTTPS-Port in der Freigabe, und andere
 * Geräte erreichen die Domain nicht. `fehlendePorts` nennt solche Ports; leer,
 * wenn nichts fehlt oder es sich nicht feststellen lässt (ältere Installer).
 */
export function windowsFirewallMitLuecken(fw, httpsAktiv, httpsPort) {
  if (!fw) return fw;
  const fehlendePorts = fw.aktiv === true && Array.isArray(fw.ports) && httpsAktiv === true
    && Number.isInteger(httpsPort) && !fw.ports.includes(httpsPort)
    ? [httpsPort]
    : [];
  return { ...fw, fehlendePorts };
}

// ── Agent-Heartbeat ──────────────────────────────────────────────────────────

/**
 * Ist ein Host-Agent vorhanden und aktuell?
 *
 * „Vorhanden" heißt: `agent.json` existiert, die Protokollversion passt und der
 * Heartbeat ist jünger als 10 Minuten oder der Rechner läuft gerade erst an. Ein einmal installierter, aber
 * gestoppter Timer soll die GUI nicht dazu bringen, einen Installieren-Button
 * anzubieten, der nie abgeholt wird.
 *
 * @returns {Promise<{vorhanden:boolean, modus:string|null, docker:string|null,
 *                    schreibbar:boolean, letzterLaufAm:string|null, version:number|null}>}
 */
export async function leseAgentStatus() {
  const leer = { vorhanden: false, modus: null, docker: null, schreibbar: false, letzterLaufAm: null, version: null, capabilities: [], lan: null, scannerProfilAktiv: null, embeddingProfilAktiv: null, tunnelProfilAktiv: null, freigaben: null, webBestaetigungBis: null, stack: null, duckdnsIp: null };
  const o = await leseJson(P.agent());
  if (!o) return leer;

  const version = Number(o.version);
  if (version !== 1 && version !== AGENT_PROTOKOLL) {
    return { ...leer, version: Number.isFinite(version) ? version : null, capabilities: [] };
  }

  const letzterLaufAm = typeof o.letzterLaufAm === 'string' ? o.letzterLaufAm : null;
  const t = letzterLaufAm ? Date.parse(letzterLaufAm) : NaN;
  const frisch = heartbeatGilt(t, { laeuftAn: rechnerLaeuftAn() });

  return {
    vorhanden: frisch,
    modus:  MODI.includes(o.modus) ? o.modus : null,
    docker: DOCKER_ARTEN.includes(o.docker) ? o.docker : null,
    // Der Agent prüft selbst, ob er in /data/update schreiben kann. Ohne
    // Schreibrecht (Docker hat das Verzeichnis als root angelegt, der Agent
    // läuft als Nutzer) bleibt das Feature aus — und die GUI erklärt warum,
    // statt einen Button anzubieten, dessen Klick ins Leere geht.
    schreibbar: o.schreibbar === true,
    letzterLaufAm,
    version,
    capabilities: version === 1
      ? ['update']
      : (Array.isArray(o.capabilities)
        ? o.capabilities.filter((c) => CAPABILITIES.includes(c))
        : []),
    // Primäre LAN-Schnittstelle des Hosts (Interface der Default-Route). Nur
    // der Host-Agent kennt die echte Subnetzmaske; die App liest sie hier
    // ausschließlich als Prefill-Vorschlag für die Scanner-Suche. Streng
    // validiert, weil sie zwar aus festem Agent-Vokabular stammt, aber dennoch
    // von außerhalb des app-Containers kommt.
    lan: leseLan(o.lan),
    scannerProfilAktiv: typeof o.scannerProfilAktiv === 'boolean' ? o.scannerProfilAktiv : null,
    embeddingProfilAktiv: typeof o.embeddingProfilAktiv === 'boolean' ? o.embeddingProfilAktiv : null,
    tunnelProfilAktiv: typeof o.tunnelProfilAktiv === 'boolean' ? o.tunnelProfilAktiv : null,
    // Port-Freigaben aus der .env des Hosts (SCANNER_BIND/WEB_BIND): lan,
    // lokal oder anders (von Hand gesetzte Adresse).
    freigaben: leseFreigaben(o.freigaben),
    // Offene Bestätigung nach „Oberfläche nur über HTTPS“ (ISO-Zeitpunkt).
    webBestaetigungBis: typeof o.webBestaetigungBis === 'string'
      && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/.test(o.webBestaetigungBis) ? o.webBestaetigungBis : null,
    // Dienste, GPU und Modelle für den Reiter „Stack“.
    stack: leseStack(o.stack),
    // Zeigt die DuckDNS-Domain auf diesen Rechner? Der Agent trägt eine neue
    // Heimnetz-Adresse selbst nach, solange der Eintrag ihm gehört.
    duckdnsIp: leseDuckdnsIp(o.duckdnsIp),
  };
}

const CAPABILITIES = [
  'update', 'zielversion', 'netzwerk', 'module', 'embedding', 'port', 'freigabe',
  'postgres-umzug', 'lokalki', 'entfernen', 'stack', 'ablage', 'duckdns-schalter',
  'tunnel', 'lokalki-modelle',
];

const STACK_DIENSTE = [
  'postbuch-postgres', 'postbuch-app', 'postbuch-web', 'postbuch-embedding',
  'postbuch-llm', 'postbuch-scanner', 'postbuch-cleaner', 'postbuch-caddy',
  'postbuch-tunnel',
];
const ZAHL = (v, max = Number.MAX_SAFE_INTEGER) => (Number.isSafeInteger(v) && v >= 0 && v <= max ? v : null);
const KURZ = (v, re) => (typeof v === 'string' && re.test(v) ? v : null);
const LOKAL_WAHL_RE = /^(gemma|glimmer)$/;

/**
 * Validiert den Stack-Teil des Heartbeats (Reiter „Stack“). Kommt von
 * außerhalb des Containers: nur bekannte Dienste, feste Muster, Zahlen.
 */
function leseStack(st) {
  if (!st || typeof st !== 'object' || Array.isArray(st)) return null;
  const g = st.gpu && typeof st.gpu === 'object' ? st.gpu : null;
  const gpu = g && ZAHL(g.vramMiB, 10_000_000) != null
    ? { name: KURZ(g.name, /^[A-Za-z0-9 ._()-]{0,128}$/) || '', vramMiB: g.vramMiB, dockerBereit: g.dockerBereit === true }
    : null;
  const dienste = (Array.isArray(st.dienste) ? st.dienste : [])
    .filter((d) => d && STACK_DIENSTE.includes(d.name))
    .map((d) => ({
      name: d.name,
      zustand: KURZ(d.zustand, /^[a-z]{1,20}$/) || 'unbekannt',
      health: ['healthy', 'unhealthy', 'starting', 'none'].includes(d.health) ? d.health : 'none',
      imageBytes: ZAHL(d.imageBytes),
    }));
  const l = st.lokalki && typeof st.lokalki === 'object' ? st.lokalki : null;
  const b = l?.bedarf && typeof l.bedarf === 'object' ? l.bedarf : null;
  const lokalki = l ? {
    profilAktiv: l.profilAktiv === true,
    stufe: KURZ(l.stufe, /^[a-z0-9-]{1,32}$/),
    modell: KURZ(l.modell, /^[a-z0-9][a-z0-9.-]{0,63}$/),
    bedarf: b ? {
      modell: KURZ(b.modell, /^[a-z0-9][a-z0-9.-]{0,63}$/),
      stufe: KURZ(b.stufe, /^[a-z0-9-]{1,32}$/),
      gpu: b.gpu === true,
      kontext: ZAHL(b.kontext, 10_000_000),
      ramMiB: ZAHL(b.ramMiB, 10_000_000),
      bytes: ZAHL(b.bytes),
    } : null,
    vorhandenBytes: ZAHL(l.vorhandenBytes),
    vollstaendig: l.vollstaendig === true,
    // Ab Agent 2.13: gewähltes Modell und Stand je Modell.
    wahl: KURZ(l.wahl, LOKAL_WAHL_RE),
    modelle: Array.isArray(l.modelle) ? l.modelle
      .filter((m) => m && KURZ(m.wahl, LOKAL_WAHL_RE))
      .slice(0, 8)
      .map((m) => ({ wahl: m.wahl, bytes: ZAHL(m.bytes), vorhandenBytes: ZAHL(m.vorhandenBytes) })) : null,
  } : null;
  return { gpu, dienste, lokalki, platteFreiBytes: ZAHL(st.platteFreiBytes), ramMiB: ZAHL(st.ramMiB, 10_000_000) };
}

const FREIGABE_WERTE = ['lan', 'lokal', 'anders'];
function leseFreigaben(f) {
  if (!f || typeof f !== 'object' || Array.isArray(f)) return null;
  return {
    scanner: FREIGABE_WERTE.includes(f.scanner) ? f.scanner : null,
    web: FREIGABE_WERTE.includes(f.web) ? f.web : null,
  };
}

/** Validiert das optionale `lan`-Feld des Heartbeats zu {ip, prefix} oder null. */
function leseLan(lan) {
  if (!lan || typeof lan !== 'object' || Array.isArray(lan)) return null;
  const ip = String(lan.ip || '');
  const prefix = Number(lan.prefix);
  const oktette = ip.split('.');
  const ipOk = oktette.length === 4
    && oktette.every((t) => /^\d{1,3}$/.test(t) && Number(t) >= 0 && Number(t) <= 255);
  if (!ipOk || !Number.isInteger(prefix) || prefix < 1 || prefix > 32) return null;
  return { ip, prefix };
}

const DUCKDNS_STAENDE = ['ok', 'aktualisiert', 'fremd', 'fehler', 'unbekannt', 'aus'];
const ISO_ZEIT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;

function ipv4(v) {
  if (typeof v !== 'string') return null;
  const t = v.split('.');
  return t.length === 4 && t.every((x) => /^\d{1,3}$/.test(x) && Number(x) <= 255) ? v : null;
}

/** Validiert den DuckDNS-Teil des Heartbeats (festes Vokabular, Adressen, Zeitpunkte). */
export function leseDuckdnsIp(d) {
  if (!d || typeof d !== 'object' || Array.isArray(d) || !DUCKDNS_STAENDE.includes(d.stand)) return null;
  return {
    stand: d.stand,
    domain: typeof d.domain === 'string' && /^[a-z0-9-]{1,63}\.duckdns\.org$/.test(d.domain) ? d.domain : null,
    dns: ipv4(d.dns),
    eigene: ipv4(d.eigene),
    geprueftAm: typeof d.geprueftAm === 'string' && ISO_ZEIT.test(d.geprueftAm) ? d.geprueftAm : null,
    aktualisiertAm: typeof d.aktualisiertAm === 'string' && ISO_ZEIT.test(d.aktualisiertAm) ? d.aktualisiertAm : null,
  };
}

/**
 * Schalter „DuckDNS-Adresse automatisch nachführen“. Standard ist an; nur das
 * Abschalten hinterlässt eine leere Merkdatei, die der Host-Agent liest. Sie
 * gehört zum Rechner, nicht zur Sicherung: Eine feste IP ist eine Eigenschaft
 * des Heimnetzes, nicht der Daten.
 */
export async function leseDuckdnsNachfuehren() {
  try {
    await fs.lstat(P.duckdnsAus());
    return false;
  } catch (err) {
    if (err?.code === 'ENOENT') return true;
    throw err;
  }
}

export async function setzeDuckdnsNachfuehren(an) {
  if (typeof an !== 'boolean') throw new Error('an muss true oder false sein.');
  if (an) {
    await fs.rm(P.duckdnsAus(), { force: true });
    return;
  }
  await fs.mkdir(UPDATE_DIR, { recursive: true });
  try {
    await fs.writeFile(P.duckdnsAus(), '', { mode: 0o644, flag: 'wx' });
  } catch (err) {
    if (err?.code !== 'EEXIST') throw err;
  }
}

// ── Anforderung (App → Agent) ────────────────────────────────────────────────

/** Liegt noch eine unabgeholte Anforderung? @returns {Promise<object|null>} */
export async function leseAnforderung() {
  let roh;
  try {
    roh = await fs.readFile(P.anforderung(), 'utf8');
  } catch {
    return null;
  }
  const out = {};
  for (const zeile of roh.split('\n')) {
    const i = zeile.indexOf('=');
    if (i <= 0) continue;
    out[zeile.slice(0, i).trim()] = zeile.slice(i + 1).trim();
  }
  return Object.keys(out).length ? out : null;
}

/**
 * Schreibt eine Update-Anforderung — atomar (write + rename) und mit 0600.
 * Atomar, weil der Agent im Sekundentakt liest: ohne rename könnte er eine
 * halb geschriebene Datei abholen und mit fehlender Prüfsumme starten.
 *
 * @returns {Promise<string>} die Nonce
 */
export async function schreibeAnforderung({ zielVersion, erwarteterSha256, angefordertVon }) {
  const nonce = randomBytes(16).toString('hex');
  const inhalt = [
    `protokoll=${UPDATE_ANFORDERUNG_PROTOKOLL}`,
    `nonce=${nonce}`,
    `zielVersion=${zielVersion}`,
    `angefordertAm=${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
    `angefordertVon=${String(angefordertVon || 'admin').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) || 'admin'}`,
    `erwarteterSha256=${erwarteterSha256}`,
    '',
  ].join('\n');

  await fs.mkdir(UPDATE_DIR, { recursive: true });
  // Zwischen Anforderung und erstem Agenten-Log darf niemals der Text des
  // vorherigen Laufs im Dialog erscheinen.
  await altesLogEntfernen();
  const tmp = `${P.anforderung()}.tmp`;
  await fs.writeFile(tmp, inhalt, { mode: 0o600 });
  await fs.rename(tmp, P.anforderung());
  return nonce;
}

/** Form des cloudflared-Startschlüssels (Base64). Agent prüft dieselbe Form. */
export const TUNNEL_SECRET_RE = /^[A-Za-z0-9+/=]{40,1024}$/;

export async function schreibeHostAnforderung({ typ, wert, secret = '', pfad = '', angefordertVon }) {
  const erlaubte = new Set(['netzwerk', 'module', 'port', 'duckdns', 'freigabe', 'ablage', 'tunnel']);
  if (!erlaubte.has(typ)) throw new Error('Unbekannter Hostauftrag.');
  const sauber = String(wert || '');
  const geheim = String(secret || '');
  // Der Tunnel-Startschlüssel ist Base64 (mit + / =), alle übrigen
  // Geheimnisse kommen ohne diese Zeichen aus.
  const geheimRe = typ === 'tunnel' ? TUNNEL_SECRET_RE : /^[A-Za-z0-9._-]{1,512}$/;
  if (typ === 'tunnel' && !['an', 'aus', 'entfernen'].includes(sauber)) throw new Error('Hostauftrag enthält ungültige Werte.');
  if (typ === 'tunnel' && (sauber === 'an') !== !!geheim) throw new Error('Hostauftrag enthält ungültige Werte.');
  if (!/^[A-Za-z0-9.:/_-]{1,300}$/.test(sauber) || (geheim && !geheimRe.test(geheim))) {
    throw new Error('Hostauftrag enthält ungültige Werte.');
  }
  // Ordnerpfad (Auftrag `ablage`): Freitext, deshalb Base64. Inhaltlich prüft
  // ihn pruefeAblagePfad vorab und der Agent erneut auf dem Host.
  const pfadB64 = pfad ? Buffer.from(String(pfad), 'utf8').toString('base64') : '';
  if (pfadB64.length > 1100 || (typ === 'ablage') !== !!pfadB64) throw new Error('Hostauftrag enthält ungültige Werte.');
  const nonce = randomBytes(16).toString('hex');
  const inhalt = [
    `protokoll=${AGENT_PROTOKOLL}`,
    `typ=${typ}`,
    `nonce=${nonce}`,
    `angefordertAm=${new Date().toISOString().replace(/\.\d{3}Z$/, 'Z')}`,
    `angefordertVon=${String(angefordertVon || 'admin').replace(/[^A-Za-z0-9._-]/g, '').slice(0, 40) || 'admin'}`,
    `wert=${sauber}`,
    ...(geheim ? [`secret=${geheim}`] : []),
    ...(pfadB64 ? [`pfad=${pfadB64}`] : []),
    '',
  ].join('\n');
  await fs.mkdir(UPDATE_DIR, { recursive: true });
  const tmp = `${P.anforderung()}.tmp`;
  await fs.writeFile(tmp, inhalt, { mode: 0o600, flag: 'wx' });
  await fs.rename(tmp, P.anforderung());
  return nonce;
}

/**
 * Quittiert „Oberfläche nur über HTTPS“. Der Agent vergleicht die Nonce mit
 * seiner privaten Merkdatei; eine Quittung ohne offene Bestätigung bleibt
 * wirkungslos.
 */
export async function schreibeWebBestaetigung(nonce) {
  if (!/^[0-9a-f]{32}$/.test(String(nonce || ''))) throw new Error('Ungültige Nonce.');
  await fs.mkdir(UPDATE_DIR, { recursive: true });
  const tmp = `${P.bestaetigung()}.tmp`;
  await fs.rm(tmp, { force: true });
  await fs.writeFile(tmp, `nonce=${nonce}\n`, { mode: 0o600, flag: 'wx' });
  await fs.rename(tmp, P.bestaetigung());
}

/**
 * Nimmt eine noch nicht abgeholte Anforderung zurück. Ein bereits LAUFENDER
 * Lauf wird nie abgebrochen — mitten im Entpacken abzubrechen hinterließe einen
 * halben Quellbaum.
 *
 * @returns {Promise<boolean>} true, wenn etwas entfernt wurde
 */
export async function entferneAnforderung() {
  try {
    await fs.unlink(P.anforderung());
    return true;
  } catch {
    return false;
  }
}

// ── Status + Log (Agent → App) ───────────────────────────────────────────────

/**
 * Zustand des laufenden bzw. zuletzt beendeten Laufs.
 *
 * Der Zustand liegt auf Platte, nicht im React-State: `app` und `web` werden
 * mitten im Lauf neu erstellt, und ein Browser-Reload danach muss die Anzeige
 * korrekt rekonstruieren können.
 */
export async function leseLaufStatus() {
  const o = await leseJson(P.status());
  if (!o) return null;
  const status = STATUS_WERTE.includes(o.status) ? o.status : null;
  if (!status) return null;
  const txt = (v, n = 200) => (typeof v === 'string' ? v.slice(0, n) : null);
  return {
    nonce:      /^[0-9a-f]{32}$/.test(String(o.nonce || '')) ? o.nonce : null,
    status,
    phase:      txt(o.phase, 40),
    // Ältere Agenten schreiben noch kein `typ` ins status.json — dann ist es
    // ein echtes Software-Update, das war vor Hostaufträgen der einzige Fall.
    typ:        LAUF_TYP_WERTE.includes(o.typ) ? o.typ : 'update',
    begonnenAm: txt(o.begonnenAm, 40),
    beendetAm:  txt(o.beendetAm, 40),
    exitCode:   Number.isInteger(o.exitCode) ? o.exitCode : null,
    meldung:    txt(o.meldung, 500),
    // Fortschritt langer Hostaufträge (Modell-Download).
    fortschrittBytes: ZAHL(o.fortschrittBytes),
    gesamtBytes:      ZAHL(o.gesamtBytes),
  };
}

/**
 * Die letzten Zeilen des Agent-Logs. Gelesen wird nur der Dateischwanz — ein
 * Update-Log kann durch die Docker-Build-Ausgabe mehrere MB groß werden.
 *
 * @returns {Promise<string>}
 */
export async function leseLogTail(zeilen = LOG_TAIL_ZEILEN) {
  let fh;
  try {
    fh = await fs.open(P.log(), 'r');
    const { size } = await fh.stat();
    const start = Math.max(0, size - LOG_TAIL_MAX_BYTES);
    const buf = Buffer.alloc(Math.min(size, LOG_TAIL_MAX_BYTES));
    await fh.read(buf, 0, buf.length, start);
    const alle = buf.toString('utf8').split('\n');
    // Bei angeschnittenem Anfang die erste (halbe) Zeile verwerfen.
    if (start > 0) alle.shift();
    return alle.slice(-zeilen).join('\n');
  } catch {
    return '';
  } finally {
    await fh?.close().catch(() => {});
  }
}

/** Ist gerade ein Lauf aktiv? */
export function laufAktiv(lauf) {
  return lauf?.status === 'laeuft';
}
