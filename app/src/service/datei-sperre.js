/**
 * service/datei-sperre.js – ein Dateitausch je Dokument zur Zeit
 *
 * Ersetzen, Rückgängig und Drehen lesen die Datei eines Dokuments, schreiben
 * sie in der Ablage neu und führen danach Datenbank und PDF-Cache nach. Zwei
 * solche Abläufe am selben Dokument würden sich gegenseitig die Datei unter den
 * Händen wegziehen; der zweite wird deshalb abgewiesen (409).
 *
 * Der Zähler je Dokument sagt lesenden Abrufen, ob die Datei seit dem Beginn
 * ihres Downloads getauscht wurde. Ein überholter Download darf nicht in den
 * PDF-Cache.
 */

const gesperrt = new Set();
const zaehler = new Map(); // postid → Zahl der begonnenen Dateitausche

export async function mitDateiSperre(postid, fn) {
  if (gesperrt.has(postid)) {
    const err = new Error('Die Datei dieses Dokuments wird gerade geändert. Bitte gleich noch einmal versuchen.');
    err.statusCode = 409;
    throw err;
  }
  gesperrt.add(postid);
  zaehler.set(postid, (zaehler.get(postid) || 0) + 1);
  try {
    return await fn();
  } finally {
    gesperrt.delete(postid);
  }
}

/** Stand der Datei; ändert sich mit jedem Dateitausch. */
export function dateiStand(postid) {
  return zaehler.get(postid) || 0;
}

/** Läuft kein Tausch, und lief seit `stand` auch keiner? */
export function dateiUnveraendert(postid, stand) {
  return !gesperrt.has(postid) && dateiStand(postid) === stand;
}
