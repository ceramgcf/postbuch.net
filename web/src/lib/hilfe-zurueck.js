/**
 * Rücksprung aus der Hilfe. Die App merkt sich bei jeder Navigation die
 * letzte Seite außerhalb der Hilfe (SeitenMerker in App.jsx). Die Hilfe zeigt
 * oben „Zurück zu …“ und führt genau dorthin – auch nach dem Blättern
 * zwischen Kapiteln, denn Hilfeseiten überschreiben den Merker nicht.
 */
import { NAV_ANALYSE, NAV_EINSTELLUNGEN, NAV_HAUPT, NAV_KRANKENVERSICHERUNG, NAV_LOGS, NAV_SALDEN } from '@/lib/navigation';

const KEY = 'postbuch.hilfeZurueck';
const OHNE = /^\/(hilfe|login|setup)(\/|$)/;

const BEKANNT = [
  { to: '/einrichtung', label: 'Einrichtungsassistent', phrase: 'zum Einrichtungsassistenten' },
  { to: '/importwege', label: 'Importwege' },
  { to: '/postbuch/', label: 'Dokument', phrase: 'zum Dokument' },
  { to: '/akten/', label: 'Akte', phrase: 'zur Akte' },
  ...[...NAV_HAUPT, ...NAV_ANALYSE, ...NAV_KRANKENVERSICHERUNG, NAV_SALDEN, NAV_LOGS, NAV_EINSTELLUNGEN]
    .map(({ to, label }) => ({ to, label })),
];

/** Text hinter „Zurück“ für eine Seite, z. B. „zur Akte“ oder „zu „Kürzungen““. */
export function ruecksprungText(pfad) {
  if (pfad === '/') return 'zum Dashboard';
  const treffer = BEKANNT
    .filter(({ to }) => to !== '/' && (pfad === to || pfad.startsWith(to.endsWith('/') ? to : `${to}/`)))
    .sort((a, b) => b.to.length - a.to.length)[0];
  if (!treffer) return 'zur vorherigen Seite';
  return treffer.phrase || `zu „${treffer.label}“`;
}

/** Vom SeitenMerker bei jedem Seitenwechsel aufgerufen. */
export function merkeSeite({ pathname, search }) {
  if (OHNE.test(pathname)) return;
  try {
    sessionStorage.setItem(KEY, JSON.stringify({ pfad: `${pathname}${search || ''}`, text: ruecksprungText(pathname) }));
  } catch { /* ohne Speicher kein Rücksprung */ }
}

export function leseRuecksprung() {
  try {
    const r = JSON.parse(sessionStorage.getItem(KEY) || 'null');
    return r?.pfad ? { pfad: r.pfad, text: r.text || ruecksprungText(r.pfad.split('?')[0]) } : null;
  } catch { return null; }
}
