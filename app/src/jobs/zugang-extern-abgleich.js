/**
 * jobs/zugang-extern-abgleich.js – hält die E-Mail-Liste bei Cloudflare
 * aktuell und schließt die Einrichtung ab, sobald der Tunnel verbunden ist.
 *
 * - `stosseAbgleichAn()` nach jeder Änderung an der Außenliste (gebündelt,
 *   2 s Verzögerung). Die App prüft die Zuordnung ohnehin bei jeder Anfrage
 *   selbst; der Abgleich hält nur die erste Linie (Cloudflare) passend.
 * - alle 6 Stunden ein Abgleich, damit ein verpasster Lauf nachgeholt wird
 * - während „warten“ jede Minute nachsehen, ob der Tunnel verbunden ist
 */

import { abgleichen, verbindungPruefen } from '../service/zugang-extern-einrichtung.js';
import { leseZustand } from '../service/zugang-extern.js';

const VERZOEGERUNG_MS = 2000;
const INTERVALL_MS = 6 * 60 * 60 * 1000;
const WARTEN_MS = 60 * 1000;
let zeitgeber = null;

export function stosseAbgleichAn() {
  clearTimeout(zeitgeber);
  zeitgeber = setTimeout(() => {
    zeitgeber = null;
    abgleichen().catch((err) => console.error('[zugang-extern] Abgleich:', err.message));
  }, VERZOEGERUNG_MS);
  zeitgeber.unref?.();
}

export function starteZugangExternJob() {
  const regelmaessig = setInterval(() => {
    abgleichen().catch((err) => console.error('[zugang-extern] Abgleich:', err.message));
  }, INTERVALL_MS);
  regelmaessig.unref?.();

  const warten = setInterval(async () => {
    try {
      const { zustand } = await leseZustand({ frisch: true });
      if (zustand.schritt === 'warten') await verbindungPruefen();
    } catch (err) {
      console.error('[zugang-extern] Verbindungsprüfung:', err.message);
    }
  }, WARTEN_MS);
  warten.unref?.();
}
