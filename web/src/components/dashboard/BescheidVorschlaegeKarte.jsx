/**
 * BescheidVorschlaegeKarte.jsx – Dashboard-Karte „Rechnungsvorschläge prüfen“
 *
 * Listet Erstattungsbescheide, deren offene Positionen passende Rechnungen
 * haben (service/bescheid-vorschlaege.js), und führt zum Bescheid. Dort werden
 * die Vorschläge übernommen oder abgelehnt; danach verschwindet der Eintrag.
 * Ohne offene Vorschläge erscheint die Karte nicht, ebenso wenig für Rollen
 * ohne Schreibrecht: Sie könnten im Bescheid nichts übernehmen oder ablehnen.
 */
import { Link } from 'react-router';
import { ArrowRight, Lightbulb } from 'lucide-react';
import { Card, CardContent } from '@/components/ui/card';
import { useBescheidVorschlaege } from '@/hooks/usePostbuch';
import { useAuth } from '@/hooks/useAuth';
import { formatDate } from '@/lib/utils';

function zeile(b) {
  const anzahl = b.anzahl === 1 ? '1 Vorschlag' : `${b.anzahl} Vorschläge`;
  const sammel = b.ausSammelperiode > 0
    ? (b.ausSammelperiode === b.anzahl ? ', aus der Sammelperiode' : `, davon ${b.ausSammelperiode} aus der Sammelperiode`)
    : '';
  return `${anzahl}${sammel}`;
}

export default function BescheidVorschlaegeKarte() {
  const { canWrite } = useAuth();
  const { data } = useBescheidVorschlaege({ enabled: canWrite });
  const bescheide = data?.bescheide || [];
  if (!canWrite || bescheide.length === 0) return null;

  return (
    <Card className="border-amber-300 bg-amber-50/70 dark:border-amber-900/60 dark:bg-amber-950/20">
      <CardContent className="space-y-2 py-4">
        <div className="flex items-center gap-2">
          <Lightbulb className="h-5 w-5 shrink-0 text-amber-600 dark:text-amber-400" />
          <h2 className="text-sm font-semibold">Rechnungsvorschläge prüfen</h2>
        </div>
        <p className="text-xs text-muted-foreground">
          Erstattungsbescheide mit offenen Positionen, zu denen passende Rechnungen gefunden wurden.
          Im Bescheid übernehmen oder ablehnen.
        </p>
        <ul className="divide-y divide-amber-200/70 dark:divide-amber-900/40">
          {bescheide.map((b) => (
            <li key={b.postid}>
              <Link to={`/postbuch/${b.postid}`}
                className="flex flex-wrap items-center gap-x-3 gap-y-0.5 rounded-md px-1 py-2 text-sm hover:bg-amber-100/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring dark:hover:bg-amber-950/40">
                <span className="font-mono text-xs">{b.postid}</span>
                <span className="font-medium">{[b.kostentraeger, b.personen.join(', ')].filter(Boolean).join(' · ')}</span>
                <span className="text-muted-foreground">
                  {[b.kontakt, b.bescheiddatum && `vom ${formatDate(b.bescheiddatum)}`].filter(Boolean).join(' ')}
                </span>
                <span className="ml-auto inline-flex items-center gap-1 text-xs font-medium text-amber-900 dark:text-amber-200">
                  {zeile(b)}
                  <ArrowRight className="h-3.5 w-3.5" />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
