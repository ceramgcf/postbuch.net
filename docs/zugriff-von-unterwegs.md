# Zugriff von unterwegs

postbuch.net läuft in deinem Heimnetz und gehört dorthin oder hinter ein VPN.
Eine **Portfreigabe** am Router, mit der die Oberfläche offen im Internet
steht, ist nicht vorgesehen und wird dringend abgeraten: postbuch.net ist nicht
für den offenen Betrieb gehärtet, daran ändert auch die optionale
[Zwei-Faktor-Anmeldung](sicherheit.md#zwei-faktor-anmeldung) nichts (siehe
[Sicherheit](sicherheit.md#grenzen--was-postbuchnet-nicht-leistet)).

Für unterwegs gibt es drei Wege:

| Weg | Passt, wenn … | Was ins Internet geht |
|---|---|---|
| [WireGuard über die FRITZ!Box](#weg-1-wireguard-über-die-fritzbox) | du eine FRITZ!Box mit aktuellem FRITZ!OS hast und dein Anschluss von außen erreichbar ist | nichts von postbuch.net, nur der VPN-Zugang der FRITZ!Box |
| [Tailscale](#weg-2-tailscale) | dein Anschluss von außen nicht erreichbar ist (z. B. viele Kabel- und Glasfaseranschlüsse mit DS-Lite) oder du keine FRITZ!Box hast | nichts, Tailscale vermittelt nur die Verbindung |
| [Zugang von außen über Cloudflare](#weg-3-zugang-von-außen-über-cloudflare) | ein VPN für dich nicht in Frage kommt, etwa weil du auf deinen Geräten keine VPN-App einrichten willst | postbuch.net selbst, hinter zwei Hürden |

**Empfohlen ist ein VPN** (Weg 1 oder 2): Das Smartphone baut eine
verschlüsselte Verbindung nach Hause auf und verhält sich danach so, als stünde
es im eigenen WLAN. Die Instanz bleibt für das Internet unsichtbar, und du
verzichtest auf nichts.

Der **Zugang von außen** (Weg 3) ist die einzige vorgesehene Ausnahme von der
Regel „nicht ins Internet“. Er öffnet keinen Port am Router, stellt postbuch.net
aber unter einer eigenen Adresse ins Internet. Davor stehen zwei Hürden: ein
Einmal-Code von Cloudflare an eine freigegebene E-Mail-Adresse und die normale
Anmeldung. Die Verschlüsselung endet dabei bei Cloudflare. Wähle ihn bewusst und
nur, wenn ein VPN für dich nicht passt.

## Vorab: Funktioniert es zu Hause?

Für Weg 1 und 2 prüfst du zuerst im Heimnetz, unter welcher Adresse du
postbuch.net aufrufst:

- **Mit DuckDNS-Domain** (z. B. `https://meinpostbuch.duckdns.org`): Diese
  Adresse funktioniert über das VPN genauso, inklusive installierter App und
  Push-Nachrichten. Das ist der empfohlene Fall. Die DuckDNS-Domain zeigt auf
  die Adresse des Servers im Heimnetz; genau deshalb ist sie nur von dort aus
  erreichbar, und das VPN bringt dich dorthin.
- **Ohne Domain** (z. B. `http://192.168.178.20:3420`): Auch diese Adresse geht
  über das VPN, im Browser. Eine installierte App und Push-Nachrichten
  brauchen aber eine HTTPS-Adresse (siehe [Mobil und PWA](mobil-und-pwa.md#als-app-installieren-pwa)).

Läuft postbuch.net auf einem Windows-PC, muss es im Heimnetz erreichbar sein
(siehe [Zugriff aus dem Heimnetz unter Windows](installation.md#zugriff-aus-dem-heimnetz-unter-windows)),
und der PC darf nicht schlafen, während du zugreifst. Das gilt für alle drei
Wege.

Hat die Domain zu Hause einen DNS-Rebind-Schutz gebraucht (siehe
[FAQ](faq.md#betrieb)), gilt dieselbe Ausnahme auch für das VPN, solange das
Smartphone den Router als DNS-Server nutzt. Bei der FRITZ!Box trägt die
WireGuard-Einrichtung das selbst ein.

Andere Router mit eingebautem VPN-Server (WireGuard oder OpenVPN) funktionieren
nach demselben Prinzip wie Weg 1; die Menüs heißen dort anders.

## Weg 1: WireGuard über die FRITZ!Box

Voraussetzung ist eine FRITZ!Box mit FRITZ!OS 7.50 oder neuer.

1. `http://fritz.box` öffnen und anmelden.
2. **Internet → Freigaben → VPN (WireGuard)** → **Verbindung hinzufügen**.
3. **Einzelgerät verbinden** wählen, **Weiter**, einen Namen vergeben (z. B.
   „Handy Anna“) und die Einrichtung abschließen. Die FRITZ!Box zeigt danach
   einen QR-Code.
4. Auf dem Smartphone die App **WireGuard** aus dem Play Store bzw. App Store
   installieren, dort **+** → **QR-Code scannen** und den Code abfotografieren.
5. Verbindung in der WireGuard-App einschalten und postbuch.net unter der
   gewohnten Adresse öffnen.

Kann die FRITZ!Box keine Verbindung von außen annehmen, meldet sie das bei der
Einrichtung oder die Verbindung kommt unterwegs nicht zustande. Häufigster
Grund ist ein Anschluss ohne eigene öffentliche IPv4-Adresse (DS-Lite).
Manche Anbieter schalten auf Anfrage eine öffentliche IPv4-Adresse frei;
sonst ist [Tailscale](#weg-2-tailscale) der einfachere Weg.

## Weg 2: Tailscale

[Tailscale](https://tailscale.com) baut ebenfalls WireGuard-Verbindungen auf,
braucht aber keine Portfreigabe und funktioniert auch hinter DS-Lite. Dafür
legst du ein eigenes, für den Privatgebrauch kostenloses Konto bei Tailscale
an. Tailscale vermittelt den Verbindungsaufbau zwischen deinen Geräten; die
Daten selbst laufen Ende-zu-Ende-verschlüsselt direkt zwischen ihnen. Prüfe
selbst, ob dir dieser zusätzliche Anbieter recht ist.

Auf dem Server, auf dem postbuch.net läuft:

```bash
curl -fsSL https://tailscale.com/install.sh | sh
echo 'net.ipv4.ip_forward = 1' | sudo tee /etc/sysctl.d/99-tailscale.conf
sudo sysctl -p /etc/sysctl.d/99-tailscale.conf
sudo tailscale up --advertise-routes=192.168.178.0/24
```

`192.168.178.0/24` ist das Heimnetz einer FRITZ!Box im Auslieferungszustand.
Liegt dein Server in einem anderen Netz, etwa `192.168.1.x`, lautet der Wert
`192.168.1.0/24`. Der letzte Befehl zeigt einen Anmeldelink; darüber meldest
du den Server an deinem Tailscale-Konto an.

Danach in der Tailscale-Verwaltung unter **Machines** beim Server die
angebotene Route unter **Subnets** freigeben. Auf dem Smartphone die
Tailscale-App installieren und mit demselben Konto anmelden. Android und iOS
übernehmen freigegebene Routen von selbst; postbuch.net ist dann unter der
gewohnten Adresse erreichbar.

## Im Alltag mit VPN

- **Push-Nachrichten kommen auch ohne VPN an.** Sie laufen über den
  Benachrichtigungsdienst des Browsers. Erst beim Antippen braucht die App die
  Verbindung nach Hause.
- **Ohne VPN zeigt die installierte App keine Daten.** Sie startet, erreicht
  den Server aber nicht. Einschalten genügt, ein Neustart der App ist nicht
  nötig.
- **Gleiches Netz am anderen Ende.** Bist du in einem fremden WLAN, das
  zufällig denselben Adressbereich nutzt wie dein Heimnetz (bei FRITZ!Boxen
  häufig `192.168.178.x`), kann das Smartphone die Adresse zu Hause nicht von
  der im fremden Netz unterscheiden. Dann über Mobilfunk verbinden oder das
  eigene Heimnetz dauerhaft auf einen selteneren Bereich umstellen.
- **Zugang wieder entziehen.** Ein verlorenes Smartphone entfernst du in der
  FRITZ!Box unter **VPN (WireGuard)** bzw. in der Tailscale-Verwaltung. Die
  angemeldete postbuch.net-Sitzung auf dem Gerät beendet erst eine
  Passwortänderung der betroffenen Person (siehe
  [Wenn ein Zugang endet](sicherheit.md#wenn-ein-zugang-endet)).

## Weg 3: Zugang von außen über Cloudflare

Mit dem Zugang von außen erreichst du postbuch.net unter einer eigenen Adresse
wie `https://post.beispiel.de`, ohne VPN. Der Weg führt über einen
**Cloudflare Tunnel**: Ein kleiner Dienst auf deinem Rechner baut von innen eine
Verbindung zu Cloudflare auf. Am Router wird kein Port geöffnet.

Wer hinein will, muss **zwei Hürden** nehmen:

1. **Einmal-Code von Cloudflare:** Cloudflare fragt nach einer E-Mail-Adresse
   und schickt einen Code dorthin. Nur Adressen, die du in postbuch.net
   freigegeben hast, kommen weiter. Die Bestätigung gilt danach 30 Tage auf
   diesem Gerät.
2. **Normale Anmeldung bei postbuch.net** mit Anmeldename und Passwort.

postbuch.net prüft zusätzlich bei jeder Anfrage selbst, dass die bei
Cloudflare bestätigte Adresse zu genau dem Konto gehört, mit dem du angemeldet
bist. Wer sich mit einer fremden freigegebenen Adresse bei Cloudflare
bestätigt, kommt damit nicht in dein Konto.

Der Zugang ist **optional** und lässt sich jederzeit aus- und wieder
einschalten oder ganz entfernen. Der Weg im Heimnetz (über die IP-Adresse oder
deine DuckDNS-Adresse) bleibt immer bestehen, ebenso ein VPN.

### Was du wissen solltest

> [!WARNING]
>
> Mit dem Zugang von außen ist postbuch.net aus dem Internet erreichbar. Das ist
> die einzige vorgesehene Ausnahme; ein VPN bleibt der sicherere Weg. Gib nur
> Personen frei, die den Zugang wirklich brauchen.

- **Die Verschlüsselung endet bei Cloudflare.** Zwischen deinem Gerät und
  Cloudflare ist die Verbindung verschlüsselt. Bei Cloudflare werden die Daten
  entschlüsselt und über den Tunnel, wieder verschlüsselt, zu dir nach Hause
  weitergeleitet. Cloudflare kann die Inhalte dabei technisch einsehen.
- **Es gelten die Bedingungen von Cloudflare.** Lies die
  [Nutzungsbedingungen](https://www.cloudflare.com/terms/) und die
  [Datenschutzerklärung](https://www.cloudflare.com/privacypolicy/) selbst und
  entscheide, ob sie für deine Dokumente passen.
- **Anmeldung nur per Einmal-Code:** postbuch.net richtet bei Cloudflare
  ausschließlich die Anmeldung per Einmal-Code ein. Nach 30 Tagen fragt
  Cloudflare je Gerät erneut. Die Anmeldung bei postbuch.net selbst bleibt
  davon unberührt.
- **Grenzen unterwegs:** Cloudflare nimmt höchstens 100 MB je Anfrage an. Ein
  [Archiv-Import](export-import.md) und das Einspielen eines Backups gehen
  deshalb nur im Heimnetz. Sehr lange laufende Anfragen bricht Cloudflare nach
  gut zwei Minuten ab.
- **Nur auf eigenen Geräten:** Die Bestätigung bei Cloudflare gilt 30 Tage
  auf dem Gerät. Melde dich nicht auf fremden oder gemeinsam genutzten Geräten
  an.
- **Eine Adresse für alles:** Die Adresse für unterwegs funktioniert auch zu
  Hause. Der Verkehr läuft dann ebenfalls über Cloudflare.

### Voraussetzungen

Bei Cloudflare arbeitest du in zwei Bereichen: im Dashboard
(`dash.cloudflare.com`: Konto, Domain, API-Token) und in Zero Trust
(`one.dash.cloudflare.com`). Tunnel, Zugriffsregel und DNS-Eintrag legt
postbuch.net selbst an; von Hand brauchst du nur:

- Eine **eigene Domain**, deren DNS bei **Cloudflare** verwaltet wird. Die
  Domain muss bei Cloudflare den Status „Aktiv“ haben.
- **Cloudflare Zero Trust** im selben Konto. Das geht nur von Hand: im Dashboard
  **Zero Trust** öffnen, einen Teamnamen wählen und den kostenlosen Tarif
  (**Zero Trust Free**) abschließen, er reicht aus. Cloudflare verlangt dafür ein
  Zahlungsmittel, belastet es aber nicht. Anleitung von Cloudflare:
  [Get started](https://developers.cloudflare.com/cloudflare-one/setup/).
  Die Anmeldung mit Einmal-Code (**One-time PIN**) musst du dort nicht
  hinzufügen, das erledigt postbuch.net bei der Einrichtung.
- Ein **API-Token**, mit dem postbuch.net die Einrichtung vornimmt und später
  die Freigaben abgleicht (Anleitung von Cloudflare:
  [Create API token](https://developers.cloudflare.com/fundamentals/api/get-started/create-token/)):
  1. Im Dashboard oben rechts über das Personen-Symbol **My Profile → API
     Tokens → Create Token** und dann **Start from scratch** (eigenes Token).
  2. Als Ausgangspunkt die **Account policy** wählen, das eigene Konto
     auswählen und diese Rechte hinzufügen:
     - Cloudflare Tunnel: Edit
     - Access: Apps and Policies: Edit
     - Access: Organizations, Identity Providers, and Groups: Edit
  3. Eine **Zone policy** hinzufügen, darin nur die eine Domain wählen und
     diese Rechte vergeben:
     - Zone: Read
     - DNS: Edit
  4. **Client IP Address Filtering** leer lassen, denn die Adresse deines
     Anschlusses wechselt. Bei **TTL** kein Ablaufdatum setzen: postbuch.net
     braucht den Token dauerhaft, um geänderte Freigaben zu Cloudflare zu
     übertragen.
  5. Token erstellen und sofort kopieren. Cloudflare zeigt ihn nur einmal.

Fehlt später ein Recht, ergänzt du es unter **API Tokens** mit **Edit**. Der
Token selbst bleibt dabei gleich; in postbuch.net musst du nichts neu
eintragen.

### Einrichten

Unter **Einstellungen → Personen & Zugänge → Zugang von außen → Einrichten**
(im Einrichtungsassistenten im Schritt **Personen**) führt ein Assistent durch
vier Schritte:

1. **Was das bedeutet:** die Hinweise oben.
2. **API-Token:** einfügen und **Prüfen**. postbuch.net zeigt die Domains, die
   der Token sehen darf. Der Token wird danach nie wieder angezeigt.
3. **Adresse:** Domain wählen und den Namen davor festlegen, z. B. `post` für
   `post.beispiel.de`. Gibt es unter diesem Namen schon einen DNS-Eintrag,
   bricht die Einrichtung ab; postbuch.net überschreibt nie einen fremden
   Eintrag.
4. **Wer darf hinein:** optional eine E-Mail-Adresse für `admin`. Personen
   schaltest du unter **Einstellungen → Personen & Zugänge** frei (siehe unten).
   Mindestens eine Adresse muss freigegeben sein.

Mit **Jetzt einrichten** legt postbuch.net bei Cloudflare alles selbst an: die
Anmeldung per Einmal-Code, die Zugriffsregel mit den freigegebenen Adressen,
den Tunnel und den DNS-Eintrag. Die Zugriffsregel entsteht dabei zuerst, die
Adresse ist also nie ungeschützt erreichbar. Danach startet der Tunnel auf
deinem Rechner. Sobald Cloudflare die Verbindung meldet, schaltet sich der
Zugang ein. Das dauert meist ein bis drei Minuten. Arbeitet dein Rechner noch
an einem anderen Auftrag, lädt er also zum Beispiel gerade die lokale KI
herunter, startet der Tunnel erst danach. Du kannst inzwischen im Assistenten
weitermachen oder die Seite verlassen: Die Einrichtung läuft im Hintergrund
weiter, nur der Rechner muss eingeschaltet bleiben.

Bricht ein Schritt ab, etwa wegen einer fehlenden Berechtigung des Tokens,
nennt die Karte den Grund. Nach der Korrektur setzt **Einrichtung fortsetzen**
an derselben Stelle fort. **Abbrechen und aufräumen** entfernt alles, was
bis dahin angelegt wurde.

Was postbuch.net bei Cloudflare angelegt hat, änderst du nicht im Dashboard von
Cloudflare, sondern nur in postbuch.net. Die Liste der freigegebenen Adressen
überschreibt postbuch.net beim nächsten Abgleich.

**Zum Testen** das Handy aus dem WLAN nehmen und die neue Adresse über mobile
Daten aufrufen: Erst fragt Cloudflare nach der E-Mail-Adresse und dem Code,
danach erscheint die Anmeldung von postbuch.net.

### Wer darf hinein?

- **Personen:** Im Bearbeiten-Dialog unter **Anmeldung erlauben** den Schalter
  **Zugang von außen** setzen. Dafür ist eine E-Mail-Adresse nötig, an die
  Cloudflare den Code schickt. Jede Adresse darf nur bei einer Person
  freigegeben sein. Personen mit Freigabe tragen in der Liste das Kennzeichen
  „Außen“.
- **admin:** bekommt in der Karte „Zugang von außen“ eine eigene Adresse. Sie
  darf dieselbe sein wie die einer Person.

Wer deaktiviert, archiviert oder ohne Anmeldung ist, kommt auch mit Freigabe
nicht hinein. Änderungen an der Liste überträgt postbuch.net nach wenigen
Sekunden zu Cloudflare. Entzogene Rechte wirken sofort, weil postbuch.net jede
Anfrage selbst prüft; eine laufende Sitzung endet dann.

Von unterwegs ist alles erlaubt, was auch zu Hause geht. Wer dort angemeldet
ist und den Zugang von außen umstellt oder eine Freigabe erweitert, muss vorher
noch einmal das **Adminpasswort** bestätigen.

### Aus- und einschalten, entfernen

- **Ausschalten** (Schalter in der Karte): Der Tunnel stoppt, von außen kommt
  niemand mehr hinein. Alles bei Cloudflare bleibt eingerichtet. Wer gerade
  selbst von unterwegs verbunden ist, sperrt sich damit aus und kann erst zu
  Hause wieder einschalten.
- **Einschalten:** startet den Tunnel neu und gleicht die freigegebenen
  Adressen ab.
- **Entfernen:** stoppt den Tunnel und löscht bei Cloudflare den DNS-Eintrag,
  den Tunnel und die Zugriffsregel, die postbuch.net angelegt hat. Domain und
  Cloudflare-Konto bleiben unberührt. Den API-Token löscht postbuch.net nur,
  wenn du im Dialog **Auch den API-Token löschen** anhakst. Lässt sich bei
  Cloudflare etwas nicht löschen, nennt die Karte den Grund, und **Erneut
  entfernen** versucht die übrigen Teile noch einmal. Der Token bleibt dafür
  gespeichert, bis alles entfernt ist.
- **Vor einer Deinstallation** von postbuch.net zuerst **Entfernen** klicken.
  Der Installer kann bei Cloudflare nichts löschen; er weist darauf hin,
  solange der Zugang noch eingerichtet ist.

Nach dem **Einspielen eines Backups** ist der Zugang von außen ausgeschaltet.
Läuft das gesicherte System noch, schalte ihn dort zuerst ab; dann in der Karte
**Hier übernehmen und einschalten** und die Rückfrage bestätigen. Zwei Systeme
dürfen nicht denselben Tunnel bedienen.

### Wenn etwas nicht klappt

- **„Dem API-Token fehlt eine Berechtigung“:** Rechte des Tokens mit der Liste
  unter [Voraussetzungen](#voraussetzungen) vergleichen, bei Cloudflare
  ergänzen und die Einrichtung fortsetzen.
- **„Zero Trust ist noch nicht eingerichtet“:** im Zero-Trust-Bereich von
  Cloudflare einen Teamnamen wählen, dann fortsetzen.
- **Cloudflare fragt nicht nach E-Mail und Einmal-Code:** Prüfe im Dashboard
  unter **Zero Trust → Integrations → Identity providers**, ob **One-time PIN**
  in der Liste steht. Wenn nicht, über **Add new identity provider → One-time
  PIN** hinzufügen. postbuch.net legt den Eintrag nur bei der Einrichtung an.
- **Kein Code per E-Mail:** Nur freigegebene Adressen bekommen einen Code.
  Schreibweise der Adresse bei der Person prüfen; Spam-Ordner ansehen.
- **„This One-Time PIN has already been used“, obwohl du den Code gerade erst
  bekommen hast:** Ein Sicherheitsfilter des Postfachs hat die E-Mail vorab
  geprüft und den Code dabei verbraucht. Das kommt vor allem bei
  Firmenpostfächern vor. Neuen Code anfordern; hilft das nicht, beim Filter den
  Absender von Cloudflare (Domain `notify.cloudflare.com`) freigeben lassen oder
  für die Person eine private Adresse hinterlegen. Details bei Cloudflare:
  [One-time PIN login](https://developers.cloudflare.com/cloudflare-one/integrations/identity-providers/one-time-pin/).
- **Nach dem Code kommt „Zugriff verweigert“:** Der Zugang ist ausgeschaltet
  oder die Einrichtung noch nicht fertig. Im Heimnetz die Karte ansehen.
- **Anmeldung scheitert trotz richtigem Passwort:** Die bei Cloudflare
  bestätigte Adresse gehört nicht zu diesem Konto. Mit der Adresse anmelden,
  die bei der Person bzw. für admin hinterlegt ist.
- **„Die Schlüssel von Cloudflare Access sind gerade nicht abrufbar“:**
  postbuch.net kann den Ausweis von Cloudflare kurzzeitig nicht prüfen und lässt
  deshalb niemanden von außen hinein. Nach einer Minute erneut versuchen; deine
  Anmeldung bleibt erhalten.
- **Seite lädt plötzlich neu und Cloudflare fragt wieder nach dem Code:** Die
  30 Tage sind abgelaufen. Code eingeben, danach geht es weiter.
- **Wieder ganz zurück:** In der Karte **Entfernen**. Zu Hause erreichst du
  postbuch.net weiter wie vorher.

---

Weiter: [Sicherheit](sicherheit.md) · [Zurück zur Übersicht](README.md)
