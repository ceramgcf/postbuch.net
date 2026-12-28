/**
 * Dashboard-Hinweis: Für die lokale KI gibt es ein genaueres Modell, das auf
 * diesem Rechner läuft (nur Admins). „Jetzt nicht“ gilt für die ganze Instanz
 * und dauerhaft; wechseln lässt sich jederzeit unter Einstellungen → KI, Karte „Lokale KI“.
 */
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Cpu } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';
import { LOKALE_KI_LINK, gb, ModellWechselDialog } from '@/components/settings/LokalesModell';

export default function LokalesModellHinweis() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const [fragen, setFragen] = useState(false);
  const { data } = useQuery({
    queryKey: ['lokalki-hinweis'],
    queryFn: () => api.updates.lokalkiHinweis(),
    enabled: isAdmin,
    staleTime: 60_000,
    retry: false,
  });
  const ablehnen = useMutation({
    mutationFn: () => api.updates.lokalkiHinweisAblehnen(),
    onSuccess: () => qc.setQueryData(['lokalki-hinweis'], { hinweis: null }),
  });
  const wechseln = useMutation({
    mutationFn: (wahl) => api.updates.hostconfig('module', `lokalki:${wahl}`),
    onSuccess: () => {
      qc.setQueryData(['lokalki-hinweis'], { hinweis: null });
      qc.invalidateQueries({ queryKey: ['updates'] });
      navigate(LOKALE_KI_LINK);
    },
  });

  const h = data?.hinweis;
  if (!isAdmin || !h) return null;
  const fehler = wechseln.error || ablehnen.error;

  return (
    <div className="rounded-lg border border-primary/25 bg-primary/5 px-4 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Cpu className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="text-sm font-medium">Genaueres Modell für die lokale KI: {h.neu.anzeige}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Es liest Beträge, Daten und Namen zuverlässiger als {h.jetzt.anzeige}, braucht aber länger
              {h.neu.dauer && h.jetzt.dauer ? ` (${h.neu.dauer} statt ${h.jetzt.dauer} je Dokument)` : ''}.
              {h.neu.fehltBytes > 0 && ` Download: ${gb(h.neu.fehltBytes)}.`} Später wechseln: Einstellungen → KI → Lokale KI.
            </p>
            {fehler && <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{fehler.message}</p>}
          </div>
        </div>
        <div className="flex gap-2 sm:flex-shrink-0">
          <Button variant="ghost" size="sm" onClick={() => ablehnen.mutate()} disabled={ablehnen.isPending || wechseln.isPending}>Jetzt nicht</Button>
          <Button size="sm" onClick={() => setFragen(true)} disabled={ablehnen.isPending || wechseln.isPending}>Wechseln</Button>
        </div>
      </div>
      {fragen && (
        <ModellWechselDialog
          jetzt={h.jetzt} neu={h.neu} laeuft={wechseln.isPending}
          onAbbrechen={() => setFragen(false)}
          onBestaetigen={() => { setFragen(false); wechseln.mutate(h.neu.wahl); }}
        />
      )}
    </div>
  );
}
