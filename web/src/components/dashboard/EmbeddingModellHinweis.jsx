/**
 * Dashboard-Hinweis: Der eingebaute Embedding-Dienst bietet auf diesem Gerät
 * ein treffsichereres Suchmodell an (nur Admins). Gewechselt wird in der
 * Embedding-Karte, nie von selbst. „Jetzt nicht“ gilt für die ganze Instanz
 * und dauerhaft.
 */
import { useNavigate } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { api } from '@/api/client';
import { useAuth } from '@/hooks/useAuth';
import { Button } from '@/components/ui/button';

export default function EmbeddingModellHinweis() {
  const { isAdmin } = useAuth();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { data } = useQuery({
    queryKey: ['embedding-hinweis'],
    queryFn: () => api.settings.ai.embedding.hinweis(),
    enabled: isAdmin,
    staleTime: 0,
    retry: false,
  });
  const ablehnen = useMutation({
    mutationFn: () => api.settings.ai.embedding.hinweisAblehnen(),
    onSuccess: () => qc.setQueryData(['embedding-hinweis'], { hinweis: null }),
  });

  const h = data?.hinweis;
  if (!isAdmin || !h) return null;

  return (
    <div className="rounded-lg border border-primary/25 bg-primary/5 px-4 py-3">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <Search className="mt-0.5 h-4 w-4 flex-shrink-0 text-primary" />
          <div className="min-w-0">
            <p className="text-sm font-medium">Treffsicherere Suche: {h.label}</p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Findet in deutschen Dokumenten besser als {h.jetzt} und läuft ebenfalls auf diesem Gerät, ohne Cloud.
              {h.groesseMb ? ` Download: rund ${h.groesseMb} MB.` : ''} Nach dem Wechsel werden die Embeddings im
              Hintergrund neu berechnet; bis dahin findet die Suche weniger.
              {' '}Später wechseln: Einstellungen → KI → Embeddings.
            </p>
            {ablehnen.error && <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">{ablehnen.error.message}</p>}
          </div>
        </div>
        <div className="flex gap-2 sm:flex-shrink-0">
          <Button variant="ghost" size="sm" onClick={() => ablehnen.mutate()} disabled={ablehnen.isPending}>Jetzt nicht</Button>
          <Button size="sm" onClick={() => navigate('/einstellungen?tab=ki#embeddings')}>Zur Modellwahl</Button>
        </div>
      </div>
    </div>
  );
}
