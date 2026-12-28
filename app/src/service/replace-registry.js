/**
 * service/replace-registry.js – Zuordnung von Scans zu Ersetzungsaufträgen.
 *
 * Löst der Benutzer im Ersetzen-Modus einen Scan aus, vergibt die App eine
 * zufällige Kennung und gibt sie dem Scan-Dienst mit. Der schreibt sie in den
 * Dateinamen (`…_ers-<kennung>.pdf`), und der Cleaner meldet genau diesen Namen
 * an /scan-registered und /scan-complete. Der Dateiname entscheidet also allein,
 * welcher Scan welches Dokument ersetzt: Ein gleichzeitiger fremder Scan kann
 * die Zuordnung nicht übernehmen, ein wiederholter Versuch des Cleaners findet
 * sie wieder, und ein Scanner, der erst nach dem Zeitlimit fertig wird, auch.
 *
 * Die Kennung gilt bis zum Ablauf ihrer Frist, nicht nur für einen Scan: Wer
 * dasselbe Dokument erneut scannt, während der erste Scan noch läuft, bekommt
 * dieselbe Kennung, und beide Dateien gehören zum selben Dokument.
 *
 * Die PostID steht bewusst nicht im Dateinamen: Nur eine hier hinterlegte
 * Kennung berechtigt zum Ersetzen.
 *
 * Der Stand liegt nur im Speicher. Nach einem Neustart der App läuft ein noch
 * offener Ersetzen-Scan als neues Dokument weiter.
 */

import { randomBytes } from 'node:crypto';

const TTL_MS = 24 * 60 * 60 * 1000; // deckt lange Texterkennung und Wiederholungen ab
const KENNUNG_RE = /_ers-([0-9a-f]{16})(?:_\d+)?\.pdf$/i;

const nachKennung = new Map(); // kennung → { postid, expiresAt }
const nachDatei = new Map();   // dateiname → { kennung, expiresAt } (Scan-Dienst ohne Kennung im Namen)
const erledigt = new Map();    // dateiname → { jobId, expiresAt }

const gueltig = (eintrag) => !!eintrag && Date.now() <= eintrag.expiresAt;

/** Legt eine Ersetzung an; für dieselbe PostID bleibt eine offene Kennung bestehen. */
export function reserviereErsetzung(postid) {
  for (const [kennung, e] of nachKennung) {
    if (e.postid === postid && gueltig(e)) {
      e.expiresAt = Date.now() + TTL_MS;
      return kennung;
    }
  }
  const kennung = randomBytes(8).toString('hex');
  nachKennung.set(kennung, { postid, expiresAt: Date.now() + TTL_MS });
  return kennung;
}

/** Koppelt eine Datei an die Ersetzung, deren Name die Kennung nicht trägt. */
export function koppleDatei(dateiname, kennung) {
  if (typeof dateiname !== 'string' || !dateiname || KENNUNG_RE.test(dateiname)) return;
  if (nachKennung.has(kennung)) nachDatei.set(dateiname, { kennung, expiresAt: Date.now() + TTL_MS });
}

function kennungAus(dateiname) {
  if (typeof dateiname !== 'string') return null;
  const m = KENNUNG_RE.exec(dateiname);
  if (m) return m[1].toLowerCase();
  const e = nachDatei.get(dateiname);
  return gueltig(e) ? e.kennung : null;
}

/** PostID, deren Datei dieser Scan ersetzt, oder null. Verbraucht nichts. */
export function ersetzungFuer(dateiname) {
  const e = nachKennung.get(kennungAus(dateiname));
  return gueltig(e) ? e.postid : null;
}

/** Trägt der Name eine Ersetzen-Kennung, die hier nicht (mehr) bekannt ist? */
export function istUnbekannteErsetzung(dateiname) {
  return typeof dateiname === 'string' && KENNUNG_RE.test(dateiname) && !ersetzungFuer(dateiname);
}

/** Der Austausch ist vollzogen: Wiederholungen derselben Datei erkennen. */
export function schliesseErsetzungAb(dateiname, jobId) {
  erledigt.set(dateiname, { jobId, expiresAt: Date.now() + TTL_MS });
}

/** Job, der diese Datei schon ausgetauscht hat, oder null. */
export function schonErsetzt(dateiname) {
  const e = erledigt.get(dateiname);
  return gueltig(e) ? e.jobId : null;
}

setInterval(() => {
  for (const karte of [nachKennung, nachDatei, erledigt]) {
    for (const [k, e] of karte) if (!gueltig(e)) karte.delete(k);
  }
}, 5 * 60 * 1000).unref?.();
