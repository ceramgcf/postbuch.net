import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BookOpen, ExternalLink, Globe, TriangleAlert } from 'lucide-react';
import { Link as RouterLink } from 'react-router';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogDescription, DialogFooter, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Testergebnis } from '@/components/ui/testergebnis';

const QUERY_KEY = ['zugang-extern'];
const CF_TOKENS = 'https://dash.cloudflare.com/profile/api-tokens';
const CF_ZERO_TRUST = 'https://one.dash.cloudflare.com/';
const CF_BEDINGUNGEN = 'https://www.cloudflare.com/terms/';
const CF_DATENSCHUTZ = 'https://www.cloudflare.com/privacypolicy/';

function Link({ href, children }) {
  return (
    <a href={href} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 text-primary underline-offset-2 hover:underline">
      {children}<ExternalLink className="h-3 w-3" />
    </a>
  );
}

function Schritt({ nr, titel, aktiv, erledigt, children }) {
  return (
    <div className={`rounded-lg border p-3 ${aktiv ? 'border-primary/50' : 'opacity-70'}`}>
      <p className="text-sm font-medium">
        <span className={`mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full text-xs ${erledigt ? 'bg-emerald-600 text-white' : 'bg-muted'}`}>{erledigt ? '✓' : nr}</span>
        {titel}
      </p>
      {aktiv && <div className="mt-2 space-y-2 text-sm">{children}</div>}
    </div>
  );
}

/** Aufklärung vor der Einrichtung. Keine Aussagen über Verträge oder Datenschutz des Anbieters. */
function Hinweise() {
  return (
    <div className="space-y-2 text-xs text-muted-foreground">
      <p>
        Damit erreichst du postbuch.net von unterwegs unter einer eigenen Adresse, ohne VPN. Wer hinein will,
        muss zwei Hürden nehmen: zuerst einen Einmal-Code, den Cloudflare an eine freigegebene E-Mail-Adresse
        schickt, danach die normale Anmeldung bei postbuch.net.
      </p>
      <p className="font-medium text-foreground">Du brauchst:</p>
      <ul className="list-disc space-y-0.5 pl-5">
        <li>eine eigene Domain, deren DNS bei Cloudflare verwaltet wird,</li>
        <li>ein Cloudflare-Konto mit eingerichtetem Zero Trust (Teamname gewählt; Cloudflare verlangt dafür ein Zahlungsmittel, auch für den kostenlosen Tarif),</li>
        <li>einen API-Token (nächster Schritt).</li>
      </ul>
      <div className="flex gap-2 rounded-md border border-amber-500/40 bg-amber-500/10 p-2 text-amber-900 dark:text-amber-100">
        <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" />
        <div className="space-y-1">
          <p>
            postbuch.net ist damit aus dem Internet erreichbar. Sicherer bleibt ein VPN ins Heimnetz; richte den
            Zugang von außen nur ein, wenn ein VPN für dich nicht passt. Die Verschlüsselung zwischen
            deinem Gerät und Cloudflare endet bei Cloudflare; dort werden die Daten entschlüsselt und auf einem
            zweiten, eigenen verschlüsselten Weg zu dir nach Hause weitergeleitet. Cloudflare kann die Inhalte
            dabei technisch einsehen.
          </p>
          <p>
            Für die Nutzung gelten die Bedingungen von Cloudflare. Bitte lies sie selbst und entscheide, ob sie für
            deine Dokumente passen: <Link href={CF_BEDINGUNGEN}>Nutzungsbedingungen</Link>,{' '}
            <Link href={CF_DATENSCHUTZ}>Datenschutzerklärung</Link>.
          </p>
        </div>
      </div>
      <p>
        Der Zugang im Heimnetz bleibt immer bestehen. Von unterwegs gelten Grenzen von Cloudflare: Uploads bis
        100 MB je Anfrage, ein Archiv-Import und das Einspielen eines Backups gehen deshalb nur zu Hause.
      </p>
    </div>
  );
}

function Assistent({ status, neuLaden }) {
  const [verstanden, setVerstanden] = useState(status.tokenHinterlegt);
  const [token, setToken] = useState('');
  const [zonen, setZonen] = useState(null);
  const [zone, setZone] = useState(status.zone || '');
  const [subdomain, setSubdomain] = useState(status.subdomain || 'postbuch');
  const [adminEmail, setAdminEmail] = useState(status.adminEmail || '');

  const pruefen = useMutation({
    mutationFn: () => api.zugangExtern.tokenPruefen(token.trim()),
    onSuccess: (r) => {
      setZonen(r.zonen);
      if (!zone && r.zonen.length === 1) setZone(r.zonen[0].name);
    },
  });
  const einrichten = useMutation({
    mutationFn: () => api.zugangExtern.einrichten({
      ...(token.trim() ? { token: token.trim() } : {}),
      zone, subdomain: subdomain.trim().toLowerCase(), adminEmail: adminEmail.trim(),
    }),
    onSettled: neuLaden,
  });

  // Mit hinterlegtem Token die freigegebenen Domains gleich laden, damit auch
  // beim erneuten Einrichten nur Domains mit DNS-Recht zur Auswahl stehen.
  const ladeHinterlegt = status.tokenHinterlegt && !token && zonen === null && pruefen.isIdle;
  useEffect(() => { if (ladeHinterlegt) pruefen.mutate(); }, [ladeHinterlegt]); // eslint-disable-line react-hooks/exhaustive-deps

  const tokenOk = !!zonen || (status.tokenHinterlegt && !token);
  const adresseOk = !!zone && /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(subdomain.trim().toLowerCase());
  const jemand = !!adminEmail.trim() || status.freigegebeneAnzahl > 0;
  const fortsetzen = status.phase === 'einrichtung' && !!status.schritt;
  // Scheiterte es an Domain oder Namen, ist die Adresse noch nicht erledigt.
  const adresseFehler = ['Zone suchen', 'DNS-Eintrag anlegen'].includes(status.fehler?.schritt);
  const adresseErledigt = fortsetzen && !adresseFehler;

  return (
    <div className="space-y-3">
      <Schritt nr={1} titel="Was das bedeutet" aktiv={!verstanden} erledigt={verstanden}>
        <Hinweise />
        <Button size="sm" onClick={() => setVerstanden(true)}>Verstanden, weiter</Button>
      </Schritt>

      <Schritt nr={2} titel="API-Token bei Cloudflare erstellen" aktiv={verstanden && !tokenOk} erledigt={tokenOk}>
        <ol className="list-decimal space-y-1 pl-5 text-xs text-muted-foreground">
          <li>Bei Cloudflare unter <Link href={CF_TOKENS}>Mein Profil → API-Token</Link> auf „Create Token“ und dann „Start from scratch“ (eigenes Token). Als Ausgangspunkt „Account“ wählen.</li>
          <li>
            In die <strong>Account policy</strong>:
            <ul className="mt-0.5 list-disc pl-5">
              <li>Cloudflare Tunnel: Edit</li>
              <li>Access: Apps and Policies: Edit</li>
              <li>Access: Organizations, Identity Providers, and Groups: Edit</li>
            </ul>
          </li>
          <li>
            Danach eine <strong>Zone policy</strong> hinzufügen, darin nur deine Domain wählen:
            <ul className="mt-0.5 list-disc pl-5">
              <li>Zone: Read</li>
              <li>DNS: Edit</li>
            </ul>
          </li>
          <li>„Client IP Address Filtering“ leer lassen und bei „TTL“ kein Ablaufdatum setzen: postbuch.net braucht den Token dauerhaft.</li>
          <li>Token erstellen und hier einfügen. postbuch.net legt ihn bei den übrigen Zugangsdaten ab und zeigt ihn nie wieder an.</li>
        </ol>
        <p className="text-xs text-muted-foreground">
          Zero Trust noch nicht eingerichtet? Unter <Link href={CF_ZERO_TRUST}>Cloudflare Zero Trust</Link> einmal einen Teamnamen wählen und den kostenlosen Tarif abschließen.
        </p>
        <div className="flex gap-2">
          <Input type="password" autoComplete="off" placeholder="API-Token" value={token} onChange={(e) => { setToken(e.target.value); setZonen(null); }} />
          <Button size="sm" onClick={() => pruefen.mutate()} disabled={!token.trim() || pruefen.isPending}>
            {pruefen.isPending ? 'Prüfe…' : 'Prüfen'}
          </Button>
        </div>
        {pruefen.isError && <Testergebnis status="fehler">{pruefen.error.message}</Testergebnis>}
      </Schritt>

      <Schritt nr={3} titel="Adresse für unterwegs" aktiv={verstanden && tokenOk && !adresseErledigt} erledigt={adresseErledigt}>
        {zonen ? (
          <select aria-label="Domain" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={zone} onChange={(e) => setZone(e.target.value)}>
            <option value="">Domain wählen …</option>
            {zonen.map((z) => <option key={z.name} value={z.name} disabled={!z.aktiv}>{z.name}{z.aktiv ? '' : ' (noch nicht aktiv)'}</option>)}
          </select>
        ) : (
          <Input aria-label="Domain" placeholder="Domain, z. B. beispiel.de" value={zone} onChange={(e) => setZone(e.target.value.trim().toLowerCase())} />
        )}
        <div className="flex min-w-0 flex-wrap items-center gap-1">
          <Input className="max-w-[12rem]" value={subdomain} onChange={(e) => setSubdomain(e.target.value)} autoCapitalize="none" aria-label="Name vor der Domain" />
          <span className="min-w-0 break-all text-sm text-muted-foreground">.{zone || 'beispiel.de'}</span>
        </div>
        <p className="text-xs text-muted-foreground">
          Unter dieser Adresse ist postbuch.net dann zu Hause und unterwegs erreichbar. Ein schon vorhandener
          DNS-Eintrag mit diesem Namen wird nie überschrieben.
        </p>
      </Schritt>

      <Schritt nr={4} titel="Wer darf von außen hinein?" aktiv={verstanden && tokenOk} erledigt={false}>
        <label htmlFor="zugang-admin-email-neu" className="text-xs font-medium">E-Mail für admin (optional)</label>
        <Input id="zugang-admin-email-neu" type="email" placeholder="E-Mail-Adresse" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} />
        <p className="text-xs text-muted-foreground">
          Personen schaltest du danach weiter unten in der Personenliste einzeln frei (Schalter „Zugang von außen“, E-Mail-Adresse nötig).
          Freigegeben sind derzeit {status.freigegebeneAnzahl} {status.freigegebeneAnzahl === 1 ? 'Adresse' : 'Adressen'}.
          Die Adresse für admin darf dieselbe wie die einer Person sein.
        </p>
        <Button onClick={() => einrichten.mutate()} disabled={!adresseOk || !jemand || einrichten.isPending || !status.host.agentKannTunnel}>
          {einrichten.isPending ? <><Spinner className="mr-2 h-4 w-4" />Richte ein…</> : fortsetzen ? 'Einrichtung fortsetzen' : 'Jetzt einrichten'}
        </Button>
        {!jemand && <Testergebnis status="info">Mindestens eine Adresse wird gebraucht.</Testergebnis>}
        {einrichten.isError && <Testergebnis status="fehler">{einrichten.error.message}</Testergebnis>}
      </Schritt>
    </div>
  );
}

function EntfernenDialog({ offen, setOffen, neuLaden, abbrechen }) {
  const [tokenVergessen, setTokenVergessen] = useState(false);
  const entfernen = useMutation({
    mutationFn: () => api.zugangExtern.entfernen({ tokenVergessen }),
    onSuccess: () => { setOffen(false); neuLaden(); },
  });
  return (
    <Dialog open={offen} onOpenChange={(o) => { if (!o && !entfernen.isPending) setOffen(false); }}>
      <DialogTitle>{abbrechen ? 'Einrichtung abbrechen?' : 'Zugang von außen entfernen?'}</DialogTitle>
      <DialogDescription>
        postbuch.net stoppt den Tunnel und löscht bei Cloudflare den DNS-Eintrag, den Tunnel und die
        Zugriffsregel, die es selbst angelegt hat. Die Domain selbst und dein Cloudflare-Konto bleiben unberührt.
        Zu Hause erreichst du postbuch.net weiter wie bisher. Lässt sich bei Cloudflare etwas nicht löschen,
        bleibt der API-Token gespeichert, damit du es erneut versuchen kannst.
      </DialogDescription>
      <label className="mt-3 flex items-center gap-2 text-sm">
        <input type="checkbox" checked={tokenVergessen} onChange={(e) => setTokenVergessen(e.target.checked)} />
        Auch den API-Token löschen
      </label>
      {entfernen.isError && <Testergebnis status="fehler">{entfernen.error.message}</Testergebnis>}
      <DialogFooter>
        <Button variant="outline" onClick={() => setOffen(false)} disabled={entfernen.isPending}>Abbrechen</Button>
        <Button variant="destructive" onClick={() => entfernen.mutate()} disabled={entfernen.isPending}>
          {entfernen.isPending ? 'Entferne…' : 'Entfernen'}
        </Button>
      </DialogFooter>
    </Dialog>
  );
}

export default function ZugangVonAussenCard() {
  const qc = useQueryClient();
  const [assistent, setAssistent] = useState(false);
  const [entfernenOffen, setEntfernenOffen] = useState(false);
  const [ausFrage, setAusFrage] = useState(false);
  const [uebernahmeFrage, setUebernahmeFrage] = useState(false);
  const [adminEmail, setAdminEmail] = useState(null);
  const status = useQuery({
    queryKey: QUERY_KEY,
    queryFn: api.zugangExtern.status,
    refetchInterval: (q) => (q.state.data?.schritt === 'warten' ? 5000 : false),
  });
  const neuLaden = () => {
    // Der Cloudfrei-Check führt den Tunnel als eigene Zeile.
    qc.invalidateQueries({ queryKey: ['cloudfrei-check'] });
    return qc.invalidateQueries({ queryKey: QUERY_KEY });
  };
  const s = status.data;

  // Während auf die Verbindung gewartet wird, fragt die App selbst bei Cloudflare nach.
  useEffect(() => {
    if (s?.schritt !== 'warten') return undefined;
    const t = setInterval(() => { api.zugangExtern.verbindungPruefen().then(neuLaden).catch(() => {}); }, 10000);
    return () => clearInterval(t);
  }, [s?.schritt]); // eslint-disable-line react-hooks/exhaustive-deps

  const schalten = useMutation({
    mutationFn: (an) => (an ? api.zugangExtern.an() : api.zugangExtern.aus()),
    onSettled: neuLaden,
  });
  const emailSpeichern = useMutation({
    mutationFn: () => api.zugangExtern.adminEmail(adminEmail.trim()),
    onSuccess: () => { setAdminEmail(null); neuLaden(); },
  });

  if (status.isLoading) return null;
  if (status.isError || !s) return null;

  const eingerichtet = s.phase === 'fertig';
  const imAufbau = s.phase === 'einrichtung';
  const imAbbau = s.phase === 'abbau';
  const wartet = s.schritt === 'warten';
  const adresse = s.hostname ? `https://${s.hostname}` : null;

  let beschreibung;
  if (eingerichtet && s.aktiv) beschreibung = <>Eingeschaltet. Von unterwegs und zu Hause erreichbar unter <a className="text-primary" href={adresse}>{s.hostname}</a>.</>;
  else if (eingerichtet) beschreibung = <>Eingerichtet, aber ausgeschaltet. Von außen kommt niemand hinein.</>;
  else if (wartet) beschreibung = <>Bei Cloudflare ist alles angelegt. Sobald der Tunnel verbunden ist, ist {s.hostname} erreichbar.</>;
  else if (imAufbau) beschreibung = <>Die Einrichtung ist angehalten und lässt sich fortsetzen.</>;
  else if (imAbbau) beschreibung = <>Das Entfernen ist nicht abgeschlossen. Von außen kommt niemand hinein.</>;
  else beschreibung = <>Optional: postbuch.net von unterwegs ohne VPN erreichen, mit Einmal-Code per E-Mail.</>;

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-start gap-2">
          <Globe className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
          <CardTitle className="flex-1 text-base">Zugang von außen über einen Cloudflare-Tunnel</CardTitle>
          <RouterLink to="/hilfe/zugriff-von-unterwegs#weg-3-zugang-von-außen-über-cloudflare" className="inline-flex shrink-0 items-center gap-1 text-xs font-medium text-primary hover:underline">
            <BookOpen className="h-3.5 w-3.5" />Hilfe
          </RouterLink>
        </div>
        <CardDescription className="text-xs pt-1">{beschreibung}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        {!s.host.agentKannTunnel && (
          <Testergebnis status="info">
            {s.host.agentVorhanden
              ? 'Der Host-Dienst von postbuch.net kann den Tunnel nicht schalten. Ein Update von postbuch.net bringt ihn auf den nötigen Stand.'
              : 'Ohne den Host-Dienst von postbuch.net lässt sich der Tunnel nicht schalten.'}
          </Testergebnis>
        )}

        {s.restoreHinweis && (
          <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 text-sm space-y-2">
            <p>
              Nach dem Einspielen eines Backups ist der Zugang von außen ausgeschaltet. Läuft das gesicherte System
              noch, schalte ihn dort zuerst ab: Zwei Systeme dürfen nicht denselben Tunnel bedienen.
            </p>
            <Button size="sm" onClick={() => setUebernahmeFrage(true)} disabled={schalten.isPending}>Hier übernehmen und einschalten …</Button>
          </div>
        )}

        {s.fehler && !eingerichtet && <Testergebnis status="fehler">{s.fehler.text}</Testergebnis>}
        {s.abgleichFehler && <Testergebnis status="fehler">E-Mail-Liste bei Cloudflare nicht aktualisiert: {s.abgleichFehler.text}</Testergebnis>}

        {eingerichtet && (
          <>
            <div className="flex items-center justify-between gap-3">
              <span className="text-sm">Eingeschaltet</span>
              <Switch
                label="Zugang von außen eingeschaltet"
                checked={s.aktiv}
                disabled={schalten.isPending || !s.host.agentKannTunnel}
                onCheckedChange={(an) => (an ? schalten.mutate(true) : s.ueberTunnel ? setAusFrage(true) : schalten.mutate(false))}
              />
            </div>
            <div className="space-y-1">
              <label htmlFor="zugang-admin-email" className="text-xs font-medium">E-Mail für admin</label>
              <div className="flex gap-2">
                <Input id="zugang-admin-email" type="email" placeholder="nicht freigegeben" value={adminEmail ?? s.adminEmail ?? ''} onChange={(e) => setAdminEmail(e.target.value)} />
                {adminEmail !== null && adminEmail !== (s.adminEmail ?? '') && (
                  <Button size="sm" onClick={() => emailSpeichern.mutate()} disabled={emailSpeichern.isPending}>Speichern</Button>
                )}
              </div>
              {emailSpeichern.isError && <Testergebnis status="fehler">{emailSpeichern.error.message}</Testergebnis>}
              <p className="text-xs text-muted-foreground">
                Freigegeben: {s.freigegebeneAnzahl} {s.freigegebeneAnzahl === 1 ? 'Adresse' : 'Adressen'}. Personen schaltest du weiter unten in der Personenliste frei.
              </p>
            </div>
            <Button size="sm" variant="outline" onClick={() => setEntfernenOffen(true)}>Entfernen …</Button>
          </>
        )}

        {wartet && (
          <div className="flex items-start gap-2 text-sm">
            <Spinner className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 space-y-1" role="status">
              <p>
                {s.startWartet
                  ? 'Der Tunnel startet, sobald der Rechner mit einem anderen Auftrag fertig ist …'
                  : 'Der Tunnel wird gestartet und verbunden …'}
              </p>
              <p className="text-xs text-muted-foreground">
                {s.startWartet
                  ? 'Lädt gerade noch die lokale KI, kann das je nach Internetleitung länger dauern.'
                  : 'Das dauert meist ein bis drei Minuten.'}
                {' '}Du kannst inzwischen weitermachen oder diese Seite verlassen: Die Einrichtung läuft im
                Hintergrund weiter, nur der Rechner muss eingeschaltet bleiben.
              </p>
            </div>
          </div>
        )}

        {imAbbau && (
          <Button size="sm" variant="outline" onClick={() => setEntfernenOffen(true)}>Erneut entfernen …</Button>
        )}

        {!eingerichtet && !wartet && !imAbbau && (assistent || imAufbau
          ? <Assistent status={s} neuLaden={neuLaden} />
          : <Button size="sm" onClick={() => setAssistent(true)}>Einrichten …</Button>)}

        {(imAufbau || wartet) && (
          <Button size="sm" variant="ghost" onClick={() => setEntfernenOffen(true)}>Abbrechen und aufräumen …</Button>
        )}

        {schalten.isError && <Testergebnis status="fehler">{schalten.error.message}</Testergebnis>}
      </CardContent>

      <EntfernenDialog offen={entfernenOffen} setOffen={setEntfernenOffen} neuLaden={neuLaden} abbrechen={imAufbau || wartet} />

      <Dialog open={uebernahmeFrage} onOpenChange={(o) => { if (!o) setUebernahmeFrage(false); }}>
        <DialogTitle>Tunnel hier übernehmen?</DialogTitle>
        <DialogDescription>
          Zwei Systeme dürfen nicht denselben Tunnel bedienen. Ist das gesicherte System noch in Betrieb, schalte
          den Zugang von außen dort zuerst aus. Danach übernimmt dieses System den Tunnel.
        </DialogDescription>
        <DialogFooter>
          <Button variant="outline" onClick={() => setUebernahmeFrage(false)}>Abbrechen</Button>
          <Button onClick={() => { setUebernahmeFrage(false); schalten.mutate(true); }}>Übernehmen und einschalten</Button>
        </DialogFooter>
      </Dialog>

      <Dialog open={ausFrage} onOpenChange={(o) => { if (!o) setAusFrage(false); }}>
        <DialogTitle>Von unterwegs ausschalten?</DialogTitle>
        <DialogDescription>
          Du bist gerade selbst über den Zugang von außen verbunden. Nach dem Ausschalten kommst du erst zu Hause
          wieder hinein und kannst ihn nur dort wieder einschalten.
        </DialogDescription>
        <DialogFooter>
          <Button variant="outline" onClick={() => setAusFrage(false)}>Abbrechen</Button>
          <Button variant="destructive" onClick={() => { setAusFrage(false); schalten.mutate(false); }}>Ausschalten</Button>
        </DialogFooter>
      </Dialog>
    </Card>
  );
}
