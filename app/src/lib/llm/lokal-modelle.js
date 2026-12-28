/**
 * lib/llm/lokal-modelle.js – liest die Manifeste der lokalen KI
 *
 * Je Modell eine Datei: lokal-modelle.kv (Gemma, läuft auf jeder Ausstattung)
 * und lokal-modelle-glimmer.kv (nur Karten, für die es dort eine Stufe gibt).
 * Host-Agenten vor 2.13 kennen nur die erste.
 *
 * Dieselben Dateien liest der Host-Agent in Bash; deshalb Zeilenformat statt JSON.
 * Die App braucht das Manifest nur zur Anzeige (Stack-Reiter: Modell, Größe,
 * Stufe) und zum Vergleich mit dem, was der Agent als geladen meldet. Laden,
 * Prüfen und Starten macht ausschließlich der Agent.
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const VERZEICHNIS = path.dirname(fileURLToPath(import.meta.url));

/** Modell ohne ausdrückliche Wahl und auf Rechnern ohne passende Karte. */
export const LOKAL_STANDARD = 'gemma';

/**
 * Wählbare Modelle, bestes zuerst. `denkart` steuert die Anfragefelder
 * (lokalDenkFelder in thinking-policy.js). `dauer` gilt für eine Karte mit
 * 12 GB (Messung: internaldocs/testablaeufe/modellvergleich/).
 */
export const LOKAL_MODELLE = Object.freeze([
  Object.freeze({
    wahl: 'glimmer', manifest: 'lokal-modelle-glimmer.kv', denkart: 'stufe',
    merkmal: 'gute Leseleistung, aber langsam', dauer: 'etwa 5 bis 15 Minuten',
  }),
  Object.freeze({
    wahl: 'gemma', manifest: 'lokal-modelle.kv', denkart: 'schalter',
    merkmal: 'schnell, aber nur Basisleistung mit mehr Lesefehlern', dauer: 'etwa 1 bis 3 Minuten',
  }),
]);

const SHA256_RE = /^[0-9a-f]{64}$/;
const DATEI_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}\.gguf$/;
const URL_PRAEFIX = 'https://huggingface.co/unsloth/';
const ROLLEN = new Set(['modell', 'mmproj', 'mtp']);
const JA_NEIN = new Set(['ja', 'nein']);
// Zusätzliche Startwerte, die der Agent in data/lokalki.env übersetzt.
const START = { bild_token: /^[1-9][0-9]{1,4}$/, entwurf_typ: /^draft-(mtp|dflash2)$/, entwurf_max: /^[1-9][0-9]?$/ };

/**
 * Zerlegt den Manifest-Text. Wirft bei jedem Formfehler – ein kaputtes Manifest
 * ist ein Release-Fehler und soll im Test auffallen, nicht still übergangen werden.
 *
 * @param {string} text
 * @param {{ cpuPflicht?: boolean }} [opts]  false = Modell darf Ausstattungen auslassen
 * @returns {{ modell: {schluessel,anzeige,lizenz}, dateien: object[], stufen: object[] }}
 */
export function parseManifest(text, { cpuPflicht = true } = {}) {
  let modell = null;
  const dateien = [];
  const stufen = [];
  const start = {};
  for (const [i, roh] of String(text).split('\n').entries()) {
    const zeile = roh.trim();
    if (!zeile || zeile.startsWith('#')) continue;
    const f = zeile.split('|');
    const fehler = (was) => new Error(`lokal-modelle.kv Zeile ${i + 1}: ${was}`);
    switch (f[0]) {
      case 'modell':
        if (f.length !== 4 || modell) throw fehler('modell-Zeile ungültig oder doppelt');
        modell = { schluessel: f[1], anzeige: f[2], lizenz: f[3] };
        break;
      case 'datei': {
        if (f.length !== 6) throw fehler('datei-Zeile braucht 6 Felder');
        const [, rolle, datei, sha256, bytes, url] = f;
        if (!ROLLEN.has(rolle)) throw fehler(`unbekannte Rolle ${rolle}`);
        if (!DATEI_RE.test(datei)) throw fehler(`Dateiname ${datei}`);
        if (!SHA256_RE.test(sha256)) throw fehler('sha256');
        if (!/^[1-9][0-9]{0,12}$/.test(bytes)) throw fehler('bytes');
        if (!url.startsWith(URL_PRAEFIX) || !url.endsWith(`/${datei}`) || /[\s"'`$\\]/.test(url)) throw fehler('url');
        if (dateien.some((d) => d.rolle === rolle)) throw fehler(`Rolle ${rolle} doppelt`);
        dateien.push({ rolle, datei, sha256, bytes: Number(bytes), url });
        break;
      }
      case 'stufe': {
        if (f.length !== 10) throw fehler('stufe-Zeile braucht 10 Felder');
        const [, name, vramAb, gpu, kontext, schichten, mtp, warnung, ram, anzeige] = f;
        if (!/^[a-z0-9-]{1,32}$/.test(name)) throw fehler('Stufenname');
        if (!/^[0-9]{1,6}$/.test(vramAb) || !/^[0-9]{4,7}$/.test(kontext) || !/^[0-9]{1,7}$/.test(ram)) throw fehler('Zahl');
        if (!JA_NEIN.has(gpu) || !JA_NEIN.has(mtp) || !JA_NEIN.has(warnung)) throw fehler('ja/nein');
        if (!/^(all|auto|[0-9]{1,3})$/.test(schichten)) throw fehler('gpu_schichten');
        stufen.push({
          name, vramAbMiB: Number(vramAb), gpu: gpu === 'ja', kontext: Number(kontext),
          gpuSchichten: schichten, mtp: mtp === 'ja', warnung: warnung === 'ja', ramMiB: Number(ram), anzeige,
        });
        break;
      }
      case 'start':
        if (f.length !== 3 || !START[f[1]]?.test(f[2]) || f[1] in start) throw fehler('start-Zeile ungültig oder doppelt');
        start[f[1]] = f[2];
        break;
      default:
        throw fehler(`unbekannter Zeilentyp ${f[0]}`);
    }
  }
  if (!modell) throw new Error('lokal-modelle.kv: modell-Zeile fehlt');
  for (const rolle of ['modell', 'mmproj']) {
    if (!dateien.some((d) => d.rolle === rolle)) throw new Error(`lokal-modelle.kv: Datei ${rolle} fehlt`);
  }
  if (stufen.some((s) => s.mtp) && !dateien.some((d) => d.rolle === 'mtp')) {
    throw new Error('lokal-modelle.kv: Stufe mit mtp ohne mtp-Datei');
  }
  if (!stufen.length) throw new Error('lokal-modelle.kv: Stufe fehlt');
  if (cpuPflicht && !stufen.some((s) => !s.gpu && s.vramAbMiB === 0)) throw new Error('lokal-modelle.kv: CPU-Stufe fehlt');
  return { modell, dateien, stufen, start };
}

const cache = new Map();

/** Manifest eines Modells im installierten Release (einmal gelesen). */
export function ladeManifest(wahl = LOKAL_STANDARD) {
  if (!cache.has(wahl)) {
    const m = LOKAL_MODELLE.find((x) => x.wahl === wahl);
    if (!m) throw new Error(`Unbekanntes lokales Modell: ${wahl}`);
    cache.set(wahl, parseManifest(fs.readFileSync(path.join(VERZEICHNIS, m.manifest), 'utf8'),
      { cpuPflicht: wahl === LOKAL_STANDARD }));
  }
  return cache.get(wahl);
}

/** Registereintrag samt Anzeigename zum Modellschlüssel des Agenten, sonst null. */
export function modellZuSchluessel(schluessel) {
  if (!schluessel) return null;
  for (const m of LOKAL_MODELLE) {
    const { modell } = ladeManifest(m.wahl);
    if (modell.schluessel === schluessel) return { ...m, ...modell };
  }
  return null;
}

/**
 * Wählt die Stufe für eine erkannte Grafikkarte – dieselbe Regel wie im Agenten:
 * erste Stufe in Manifest-Reihenfolge, deren Bedingung erfüllt ist.
 *
 * @param {{ stufen: object[] }} manifest
 * @param {{ vramMiB: number }|null} gpu  null = keine nutzbare NVIDIA-Karte
 */
export function waehleStufe(manifest, gpu) {
  const vram = gpu && Number.isFinite(gpu.vramMiB) ? gpu.vramMiB : null;
  return manifest.stufen.find((s) => (s.gpu ? vram != null && vram >= s.vramAbMiB : true)) || null;
}

/** Dateien, die eine Stufe braucht. */
export function dateienFuerStufe(manifest, stufe) {
  return manifest.dateien.filter((d) => d.rolle !== 'mtp' || stufe?.mtp);
}

/** Download-Größe einer Stufe in Bytes. */
export function bytesFuerStufe(manifest, stufe) {
  return dateienFuerStufe(manifest, stufe).reduce((s, d) => s + d.bytes, 0);
}

/**
 * Mindestausstattung der lokalen KI – dieselben Werte wie in
 * scripts/postbuch-hostconfig.sh (HOSTCONFIG_LOKALKI_*). Den
 * Mindest-Arbeitsspeicher legt jede Stufe selbst fest (ramMiB im Manifest).
 */
export const LOKALKI_GRENZEN = Object.freeze({
  flottVramMiB: 7629,             // unter 8 GB Grafikspeicher wird es extrem langsam
  reserveBytes: 5 * 1024 ** 3,    // nach dem Modell müssen 5 GiB frei bleiben
});

const gbText = (bytes) => Math.round(bytes / 1e9).toLocaleString('de-DE');

/** Nutzbarer Grafikspeicher in MiB; 0 ohne Karte oder ohne Docker-Freigabe. */
function nutzbarerVram(stack) {
  const gpu = stack?.gpu;
  return gpu?.dockerBereit && Number.isFinite(gpu.vramMiB) ? gpu.vramMiB : 0;
}

/**
 * Taugt der Rechner für die lokale KI? Grundlage ist der Stack-Teil des
 * Agenten-Heartbeats. Unbekannte Werte (älterer Agent) sperren nicht – der
 * Agent prüft beim Einschalten selbst noch einmal.
 *
 * @param {object|null} stack  agent.stack
 * @param {string} [wahl]  Modell; ohne Angabe das im Agenten gewählte
 * @returns {{ ramMiB: number|null, vramMiB: number, minRamMiB: number|null,
 *   langsam: boolean, sperrgrund: string|null }|null}
 */
export function lokalkiEignung(stack, wahl = stack?.lokalki?.wahl || LOKAL_STANDARD) {
  if (!stack) return null;
  const g = LOKALKI_GRENZEN;
  const vramMiB = nutzbarerVram(stack);
  const ramMiB = Number.isFinite(stack.ramMiB) ? stack.ramMiB : null;
  const manifest = ladeManifest(wahl);
  const stufe = waehleStufe(manifest, vramMiB > 0 ? { vramMiB } : null);
  const minRamMiB = stufe ? stufe.ramMiB : null;
  const lk = stack.lokalki;
  // Bedarf und Vorhandenes je Modell meldet der Agent ab 2.13, davor nur für Gemma.
  const stand = lk?.modelle?.find((m) => m.wahl === wahl)
    || (wahl === (lk?.wahl || LOKAL_STANDARD) && lk?.bedarf ? { bytes: lk.bedarf.bytes, vorhandenBytes: lk.vorhandenBytes } : null);
  const fehltBytes = Number.isFinite(stand?.bytes)
    ? Math.max(0, stand.bytes - (stand.vorhandenBytes || 0)) : null;
  const frei = Number.isFinite(stack.platteFreiBytes) ? stack.platteFreiBytes : null;

  let sperrgrund = null;
  if (!stufe) {
    sperrgrund = `${manifest.modell.anzeige} braucht eine NVIDIA-Grafikkarte mit mindestens 12 GB Grafikspeicher.`;
  } else if (ramMiB != null && ramMiB < minRamMiB) {
    sperrgrund = `Zu wenig Arbeitsspeicher: Vorhanden sind rund ${gbText(ramMiB * 1024 ** 2)} GB, `
      + `die lokale KI braucht ${stufe.gpu ? 'mit dieser Grafikkarte' : 'ohne NVIDIA-Grafikkarte'} `
      + `mindestens ${gbText(minRamMiB * 1024 ** 2)} GB.`;
  } else if (fehltBytes != null && frei != null && frei < fehltBytes + g.reserveBytes) {
    sperrgrund = `Zu wenig freier Speicherplatz: Das Modell braucht noch rund ${gbText(fehltBytes)} GB, danach müssen `
      + `mindestens 5 GB frei bleiben. Frei sind ${gbText(frei)} GB.`;
  }
  return { ramMiB, vramMiB, minRamMiB, langsam: vramMiB < g.flottVramMiB, sperrgrund };
}

/**
 * Modelle, unter denen dieser Rechner wählen kann, bestes zuerst. Eines ohne
 * passende Stufe fehlt ganz; fehlt nur Speicher oder Platz, steht der Grund in
 * `sperrgrund`. Der Wechsel braucht einen Agenten, der `modelle` meldet.
 */
export function waehlbareModelle(stack) {
  const lk = stack?.lokalki;
  if (!lk?.modelle) return [];
  const vramMiB = nutzbarerVram(stack);
  const liste = [];
  for (const m of LOKAL_MODELLE) {
    const manifest = ladeManifest(m.wahl);
    const stufe = waehleStufe(manifest, vramMiB > 0 ? { vramMiB } : null);
    if (!stufe) continue;
    const stand = lk.modelle.find((x) => x.wahl === m.wahl);
    const bytes = bytesFuerStufe(manifest, stufe);
    liste.push({
      wahl: m.wahl, anzeige: manifest.modell.anzeige, merkmal: m.merkmal,
      // Die Dauer ist auf einer 12-GB-Karte gemessen und gilt nur dort.
      dauer: stufe.vramAbMiB >= 11500 ? m.dauer : null,
      bytes, fehltBytes: Math.max(0, bytes - (stand?.vorhandenBytes || 0)),
      aktiv: lk.modell === manifest.modell.schluessel,
      sperrgrund: lokalkiEignung(stack, m.wahl)?.sperrgrund || null,
    });
  }
  return liste.map((m, i) => ({ ...m, empfohlen: i === 0 }));
}

/**
 * Dashboard-Hinweis auf ein besseres Modell: nur bei laufender lokaler KI und
 * wenn der Wechsel hier und jetzt möglich ist. `abgelehnt` ist der Schlüssel
 * des Modells, zu dem ein Admin „Jetzt nicht“ gesagt hat.
 */
export function modellHinweis(stack, abgelehnt = null) {
  const lk = stack?.lokalki;
  if (!lk?.profilAktiv || !lk.modell) return null;
  const liste = waehlbareModelle(stack);
  const neu = liste.find((m) => m.empfohlen);
  const jetzt = liste.find((m) => m.aktiv);
  if (!neu || !jetzt || neu.aktiv || neu.sperrgrund) return null;
  const { schluessel } = ladeManifest(neu.wahl).modell;
  if (abgelehnt === schluessel) return null;
  return { schluessel, neu, jetzt };
}
