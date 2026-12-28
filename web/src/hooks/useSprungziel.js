import { useEffect } from 'react';
import { useLocation } from 'react-router';

/**
 * Rollt zum Element mit dieser ID, wenn die Adresse mit `#<id>` darauf zeigt.
 * Zweimal, weil Karten darüber noch nachladen und das Ziel verschieben.
 */
export function useSprungziel(id, bereit = true) {
  const { hash, key } = useLocation();
  useEffect(() => {
    if (hash !== `#${id}` || !bereit) return undefined;
    const springen = () => document.getElementById(id)?.scrollIntoView({ block: 'start' });
    springen();
    const t = globalThis.setTimeout(springen, 700);
    return () => globalThis.clearTimeout(t);
  }, [hash, key, id, bereit]);
}
