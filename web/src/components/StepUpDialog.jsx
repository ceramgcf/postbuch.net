import { useEffect, useRef, useState } from 'react';
import { ShieldCheck } from 'lucide-react';
import { setzeStepUpHandler } from '@/api/client';
import { Dialog, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Erneute Passwortabfrage für heikle Änderungen, die über den Zugang von
 * außen kommen (Cloudflare-Tunnel). Der API-Client fragt diesen Dialog, wenn
 * die App mit `stepUp` antwortet, und wiederholt die Anfrage mit dem Passwort.
 */
export default function StepUpDialog() {
  const [offen, setOffen] = useState(false);
  const [fehler, setFehler] = useState(null);
  const [passwort, setPasswort] = useState('');
  const aufloesen = useRef(null);

  useEffect(() => setzeStepUpHandler(({ fehler: f } = {}) => new Promise((resolve) => {
    aufloesen.current?.(null);
    aufloesen.current = resolve;
    setFehler(f || null);
    setPasswort('');
    setOffen(true);
  })), []);

  const beenden = (wert) => {
    const r = aufloesen.current;
    aufloesen.current = null;
    setOffen(false);
    setPasswort('');
    r?.(wert);
  };

  return (
    <Dialog open={offen} onOpenChange={(o) => { if (!o) beenden(null); }} size="sm">
      <form onSubmit={(e) => { e.preventDefault(); if (passwort) beenden(passwort); }}>
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-primary" />
          <DialogTitle>Adminpasswort bestätigen</DialogTitle>
        </div>
        <DialogDescription>
          Du bist von unterwegs angemeldet. Diese Änderung betrifft den Zugang von außen
          und braucht deshalb noch einmal das Adminpasswort.
        </DialogDescription>
        <Input
          type="password" autoComplete="current-password" autoFocus className="mt-4"
          value={passwort} onChange={(e) => setPasswort(e.target.value)} aria-label="Adminpasswort"
        />
        {fehler && <p className="mt-2 text-sm text-destructive">{fehler}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => beenden(null)}>Abbrechen</Button>
          <Button type="submit" disabled={!passwort}>Bestätigen</Button>
        </DialogFooter>
      </form>
    </Dialog>
  );
}
