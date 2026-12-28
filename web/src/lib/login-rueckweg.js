/**
 * lib/login-rueckweg.js – Rücksprung nach der Anmeldung
 *
 * Wer ohne Sitzung einen Link öffnet (Push, Discord, Lesezeichen) oder dessen
 * Sitzung abläuft, landet nach der Anmeldung wieder auf der gewünschten Seite.
 * Das Ziel steht als `zurueck` in der Login-Adresse und gilt nur, wenn es ein
 * Pfad dieser App ist; fremde Adressen werden verworfen.
 */

/** Interner Pfad mit Query und Anker oder '/' als Rückfall. */
export function sichererPfad(wert) {
  if (typeof wert !== 'string' || !wert.startsWith('/')) return '/';
  let url;
  try { url = new URL(wert, window.location.origin); } catch { return '/'; }
  if (url.origin !== window.location.origin) return '/';
  if (url.pathname.startsWith('//') || url.pathname === '/login') return '/';
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Login-Adresse, die danach zur angegebenen Stelle zurückführt. */
export function loginAdresse({ pathname, search = '', hash = '' } = window.location) {
  const ziel = sichererPfad(`${pathname}${search}${hash}`);
  return ziel === '/' ? '/login' : `/login?zurueck=${encodeURIComponent(ziel)}`;
}

/** Ziel aus der Query der Login-Adresse. */
export function zielNachLogin(search = window.location.search) {
  return sichererPfad(new URLSearchParams(search).get('zurueck'));
}
