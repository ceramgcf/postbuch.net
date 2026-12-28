/**
 * Besonderheiten der auf iPhone und iPad installierten App („Zum
 * Home-Bildschirm“). Dort gibt es weder Adressleiste noch Neuladen-Knopf:
 *   - Eine geöffnete oder heruntergeladene Datei legt sich ohne Rückweg über
 *     die App (WebKit-Fehler 236943). Dateien gehen deshalb an das
 *     Teilen-Menü, das auch „In Dateien sichern“ und „Drucken“ enthält.
 *   - iOS holt die App nach Tagen unverändert aus dem Speicher zurück. Sie
 *     vergleicht dann ihre Fassung mit der des Servers.
 * Die Oberfläche dazu steht in components/IosApp.jsx.
 */

/** Nur WebKit kennt navigator.standalone; der Berührungstest schließt den Mac aus. */
export function istIosApp() {
  return typeof navigator !== 'undefined' && navigator.standalone === true && navigator.maxTouchPoints > 0;
}

let uebergabe = null;

/** Meldet die Oberfläche an, die Dateien entgegennimmt. */
export function setzeDateiUebergabe(fn) {
  uebergabe = fn;
  return () => { if (uebergabe === fn) uebergabe = null; };
}

/** Übergibt eine Datei an das Teilen-Menü; false, wenn das hier nicht der Weg ist. */
export function dateiUebergeben(url, name) {
  if (!istIosApp() || !uebergabe) return false;
  uebergabe(url, name);
  return true;
}

/**
 * Datei hinter einem Link, die über das Teilen-Menü gehen muss: Downloads und
 * eigene API-Dateien, die sonst in einem neuen Fenster aufgehen.
 */
export function dateiAusLink({ href, download, target }, herkunft) {
  if (!href) return null;
  if (download != null) return { url: href, name: download || undefined };
  const url = new URL(href, herkunft);
  if (target === '_blank' && url.origin === herkunft && url.pathname.startsWith('/api/')) return { url: href, name: undefined };
  return null;
}

/** Pfad des Hauptskripts aus der index.html; er wechselt mit jedem Build. */
export function hauptskript(html) {
  return /<script\b[^>]*\bsrc="(\/assets\/[^"]+)"/i.exec(html)?.[1] ?? null;
}

/** Liefert der Server eine andere Fassung aus als die laufende? */
export async function neueFassungDa() {
  const laeuft = document.querySelector('script[type="module"][src*="/assets/"]')?.getAttribute('src');
  if (!laeuft) return false;
  try {
    const res = await fetch('/index.html', { cache: 'no-store', credentials: 'include' });
    const neu = res.ok ? hauptskript(await res.text()) : null;
    return !!neu && neu !== laeuft;
  } catch {
    return false;
  }
}
