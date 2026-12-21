# Sicherheit

postbuch.net verwaltet die empfindlichsten Unterlagen eines Haushalts –
Arztrechnungen, Versicherungsvorgänge, Verträge. Dieses Kapitel beschreibt, wie
der Zugriff darauf geregelt ist, was von außen erreichbar ist und wo die Grenzen
liegen. Es beschreibt den Ist-Zustand, keine Absichtserklärung.

---

## Rollen und Zugänge

Es gibt genau **drei** Zugriffsstufen, und nur zwei davon sind Rollen in der
Datenbank:

| Stufe         | Woher                                                                                   | Darf                                                            |
| ------------- | --------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| `admin`       | fest der Benutzername `admin`, Passwort ausschließlich aus `APP_PASSWORD` in der `.env` | alles, einschließlich Einstellungen, Personen, Backup, Updates  |
| `vollzugriff` | im UI angelegte Person mit Zugang                                                       | alles Fachliche: erfassen, ändern, löschen, suchen, exportieren |
| `lesezugriff` | im UI angelegte Person mit Zugang                                                       | ausschließlich lesen – alle oder nur die eigenen Dokumente      |

**Der Administrator ist kein Datenbankbenutzer.** Er existiert nur, solange
`APP_PASSWORD` gesetzt ist, und sein Passwort lässt sich nicht in der Oberfläche
ändern – nur in der `.env`, gefolgt von einem Neustart des App-Containers. Es
gibt genau einen Admin pro Instanz.

`lesezugriff` wird nicht pro Route durchgesetzt, sondern zentral: **jede**
schreibende HTTP-Methode auf `/api/*` wird für diese Rolle abgelehnt. Eine
vergessene Prüfung in einer einzelnen Route kann diese Sperre nicht aushebeln.

Admin-Bereiche sind darüber hinaus vollständig abgeriegelt: Einstellungen,
Personen & Zugänge, Backup, Updates, das Verbinden der Dateiablage und die Verwaltung
der SQL-Salden-Quellen. Was auch Nicht-Admins sehen müssen, liefert ein eigener
Endpunkt mit einer **Feld-Whitelist** – nicht die vollständigen Einstellungen
mit ausgeblendeten Feldern.

Angelegt werden Zugänge unter ![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Personen & Zugänge**. Eine
Person muss keinen Zugang haben: Kinder tauchen typischerweise als Person in
Dokumenten auf, ohne sich jemals anmelden zu können.

Optional lässt sich je Person ein **Geburtsdatum** über die Datumsauswahl
eintragen. Die KI bekommt es bei der Analyse zusammen mit dem Namen genannt,
damit sie es etwa auf Rezepten nicht als Bezugs- oder Rechnungsdatum übernimmt.
Erkennt die KI trotzdem ein Rechnungs- oder Briefdatum, das am oder vor dem
Geburtstag der Person liegt, verwirft postbuch.net es: Es nimmt stattdessen das
Bezahl- bzw. Bezugsdatum oder lässt das Feld leer. Das Dokument landet dann zur
Prüfung, und am Dokument steht, welches Feld korrigiert wurde. Ohne Eintrag
entfallen Angabe und Prüfung.

![Einstellungen → Personen & Zugänge mit mehreren Personen und gemischten Rollen](screenshots/personen-zugaenge.png)

### Lesezugriff auf die eigenen Dokumente beschränken

Beim Lesezugriff legt das Feld **Sieht** fest, wie weit er reicht:

- **Alle Dokumente** – der gesamte Bestand der Instanz, nur ohne Ändern.
- **Nur eigene Dokumente** – ausschließlich die Dokumente, denen diese Person
  zugeordnet ist, in der Regel als Adressat. Dass jemand auf einer Arztrechnung
  als behandelte Person steht, macht das Dokument nicht zu seinem eigenen.

Ein typischer Haushalt: Die Mutter erledigt die Familienkorrespondenz und hat
Vollzugriff. Der Vater hat Lesezugriff auf alle Dokumente. Die minderjährigen
Kinder haben Lesezugriff nur auf ihre eigenen Dokumente – ihr Zeugnis, ihren
Ausbildungsvertrag, Post von der Krankenkasse an sie selbst.

Wer nur die eigenen Dokumente sieht, bekommt eine bewusst schlanke Oberfläche:
die Dokumentliste, die Dokumentansicht mit PDF, die Suche, die Hilfe und in den Einstellungen den Bereich **Persönlich**.
Übersicht, Analyse, Krankenversicherung, Akten, Wiedervorlagen, Verbleib,
Anpinnen, der Assistent, Export, Logs und Benachrichtigungen fehlen ganz. Sie
würden sonst Beträge, Namen oder Zusammenhänge aus fremden Dokumenten
verraten. Die Grenze setzt der Server durch, nicht die Oberfläche: Jede
Schnittstelle, die nicht ausdrücklich für diesen Lesebereich freigegeben ist,
lehnt die Anfrage ab, und ein fremdes Dokument antwortet so, als gäbe es es
nicht.

In der Personenliste trägt ein solcher Zugang das Abzeichen **Lesezugriff:
eigene Dokumente**. Welche Dokumente als eigene gelten, folgt der Person im
Dokument: Wird die Zuordnung eines Dokuments geändert, sieht es ab sofort nur
noch die neue Person.

### Wenn ein Zugang endet

Rollenwechsel, Änderung des Lesebereichs, Passwortänderung und Löschen einer Person **widerrufen in
derselben Datenbanktransaktion** alle Web-Sitzungen und alle MCP-Token dieser
Person. Wer ausgesperrt werden soll, ist damit sofort ausgesperrt – nicht erst
nach Ablauf des Sitzungscookies. Setzt der Administrator die
[Zwei-Faktor-Anmeldung](#zwei-faktor-anmeldung) einer Person zurück, beendet
das ebenfalls alle ihre Sitzungen und MCP-Token.

Für den Administrator gibt es das Gegenstück: Jede Admin-Sitzung trägt einen
Fingerabdruck des aktuellen `APP_PASSWORD`. Wird das Passwort in der `.env`
geändert und die App neu gestartet, passt der Fingerabdruck nicht mehr und alle
alten Admin-Sitzungen sind ungültig.

---

## Anmeldung

- **Sitzungen liegen in PostgreSQL**, nicht im Arbeitsspeicher. Sie überstehen
  einen Neustart des Containers – im laufenden Betrieb ist das Alltag. In
  Backups werden sie nicht mitgesichert, und ein Restore beendet alle
  bestehenden Sitzungen.
- **Anmeldenamen** unterscheiden nicht zwischen Groß- und Kleinschreibung:
  `Anna` und `anna` sind derselbe Zugang und können nicht zweimal vergeben
  werden. `admin` ist in jeder Schreibweise für den Administrator reserviert,
  auch die Anmeldung als `Admin` gelingt. Leerzeichen vor oder nach dem Namen
  werden ignoriert.
- **Cookie:** `httpOnly`, `sameSite=strict`, Laufzeit 7 Tage ab der letzten
  Nutzung: Jede Anfrage verlängert die Sitzung, abgemeldet wird erst nach 7 Tagen
  ohne Nutzung. Das `Secure`-Flag
  wird gesetzt, sobald die Anfrage tatsächlich über HTTPS kam. Ohne
  Reverse-Proxy im LAN wäre ein hartes `Secure` gleichbedeutend mit „kein Login
  möglich", deshalb ist es an das Protokoll gekoppelt.
- **Passwörter** werden mit scrypt gespeichert (N = 32768, r = 8, p = 1) und
  bekommen je Passwort einen zufälligen 128-Bit-Salt. Ältere, deterministisch
  abgeleitete Hashes werden beim nächsten erfolgreichen Login automatisch auf
  das aktuelle Verfahren gehoben.
- **Brute-Force-Bremse:** 10 Fehlversuche pro 5 Minuten, gezählt je Kombination
  aus IP und Benutzername. Danach `429` mit `Retry-After`. Erst wenn nur noch
  wenige Versuche übrig sind, nennt die Anmeldemaske die Restzahl – ein
  Vertipper soll keinen Zähler auslösen.
- Die Mindestlänge für Passwörter beträgt sechs Zeichen. Das ist eine untere
  Schranke der Software, keine Empfehlung.

### Zwei-Faktor-Anmeldung

Jeder Zugang – der Administrator eingeschlossen – kann zusätzlich zum Passwort
einen zweiten Faktor einrichten: einen 6-stelligen Code aus einer
Authenticator-App (TOTP nach RFC 6238, z. B. Microsoft Authenticator, Google
Authenticator, Aegis, 2FAS oder ein Passwortmanager). Eingerichtet wird er unter
![Einstellungen-Symbol](icons/settings.svg) **Einstellungen →
![Persönlich-Symbol](icons/user-round.svg) Persönlich → Zwei-Faktor-Anmeldung**:
QR-Code scannen oder den Schlüssel abtippen, den ersten Code eingeben, fertig.
In der App heißt der Eintrag „postbuch.net – *Instanzname*“ mit dem
Anmeldenamen darunter. Ein Logo übernehmen die Authenticator-Apps nicht aus dem
QR-Code; in Aegis und 2FAS lässt sich ein Symbol von Hand zuweisen.

- **Wiederherstellungscodes:** Beim Einrichten erzeugt postbuch.net zehn
  Einmalcodes und zeigt sie genau einmal an. Jeder ersetzt einmalig den Code
  aus der App, etwa nach dem Verlust des Telefons. Gespeichert wird nur ihr
  Hashwert. Neue Codes gibt es jederzeit in derselben Karte; die alten werden
  dabei ungültig.
- **Ablauf beim Anmelden:** Nach dem Passwort fragt die Anmeldemaske den Code
  ab. Dafür bleiben fünf Minuten, danach beginnt die Anmeldung von vorn. Jeder
  Code gilt nur einmal, auch innerhalb seines 30-Sekunden-Fensters.
- **Bremse:** Falsche Codes zählen zur oben beschriebenen Brute-Force-Bremse.
  Zusätzlich sperrt jeder Zugang nach fünf falschen Codes für 15 Minuten,
  unabhängig von der IP-Adresse.
- **Ändern und Abschalten:** Ein neues Gerät einrichten oder neue
  Wiederherstellungscodes erzeugen verlangt einen gültigen Code. Abschalten
  verlangt Passwort und Code. Das Einrichten beendet alle anderen Sitzungen des
  Zugangs.
- **Für alle vorschreiben:** Der Administrator kann unter
  ![Einstellungen-Symbol](icons/settings.svg) **Einstellungen →
  ![Personen-Symbol](icons/users.svg) Personen & Zugänge** die
  Zwei-Faktor-Anmeldung für alle Zugänge vorschreiben. Voraussetzung ist, dass
  er selbst einen Faktor eingerichtet hat. Wer noch keinen hat, richtet ihn bei
  der nächsten Anmeldung ein, bevor er weiterkommt. Laufende Sitzungen bleiben
  bestehen. Solange die Pflicht gilt, lässt sich der Faktor nicht abschalten.
- **Telefon verloren:** Mit einem Wiederherstellungscode anmelden und unter
  **Persönlich** ein neues Gerät einrichten. Sind auch die Codes weg, setzt der
  Administrator den Faktor in **Personen & Zugänge** mit **2FA zurücksetzen**
  zurück. Das beendet zugleich alle Sitzungen und MCP-Token dieses Zugangs.
  Personen mit eingerichtetem Faktor tragen dort das Badge **2FA**.
- **Geheimnisse:** Die Schlüssel der Authenticator-Apps liegen verschlüsselt in
  der Datenbank. Der dafür nötige Schlüssel gehört zu den
  [Geheimnissen](#geheimnisse), die ein unverschlüsseltes Backup weglässt.
  Wird ein solches Backup auf einer **anderen** Instanz eingespielt, nimmt sie
  keine Codes aus der App mehr an; die Anmeldung gelingt dann nur mit einem
  Wiederherstellungscode, danach den Faktor unter **Persönlich** neu
  einrichten. Auf derselben Instanz und mit verschlüsseltem Backup ändert sich
  nichts.
- **Nicht erfasst:** Die Zwei-Faktor-Anmeldung schützt die Anmeldung an der
  Oberfläche. [MCP-Token](#mcp-token) und Webhooks authentifizieren sich
  weiterhin allein mit ihrem Token bzw. Geheimnis.

#### Notschalter für den Administrator

Hat der Administrator Telefon und Wiederherstellungscodes verloren, hilft der
Zugang zum Server. In der `.env` die Zeile

```bash
POSTBUCH_TOTP_ADMIN_ZURUECKSETZEN=1
```

ergänzen und den App-Container neu erstellen
(`docker compose up -d --force-recreate --no-deps app`). Beim Start entfernt
postbuch.net den Faktor des Administrators und schreibt eine Warnung ins Log.
Danach die Zeile wieder entfernen und den Container erneut neu erstellen –
sonst wird der Faktor bei jedem Start erneut gelöscht. Gilt die Pflicht für
alle, richtet der Administrator den Faktor bei der nächsten Anmeldung neu ein.

> [!IMPORTANT]
>
> Wer die `.env` bearbeiten kann, kann damit den zweiten Faktor des
> Administrators abschalten. Das ist gewollt: Der Serverzugang ist ohnehin der
> Generalschlüssel der Instanz (siehe [Grenzen](#grenzen--was-postbuchnet-nicht-leistet)).

---

## Was von außen erreichbar ist

Im Auslieferungszustand hört postbuch.net auf **Port 3420** und ist damit im
lokalen Netz erreichbar, nicht aus dem Internet. Für HTTPS steht Caddy im
Profil `caddy` bereit, mit automatischem Zertifikat über DuckDNS oder eine
eigene Domain (siehe [Installation](installation.md)). Eine Portfreigabe am
Router ist nicht vorgesehen. Von unterwegs führt der empfohlene Weg über ein
VPN ins Heimnetz – siehe [Zugriff von unterwegs](zugriff-von-unterwegs.md).

Einzige vorgesehene Ausnahme ist der
[Zugang von außen](zugriff-von-unterwegs.md#weg-3-zugang-von-außen-über-cloudflare) über einen Cloudflare
Tunnel. Er öffnet keinen Port, stellt postbuch.net aber ins Internet; ein VPN
bleibt der sicherere Weg. Dann gelten zwei Hürden: ein Einmal-Code von Cloudflare an eine freigegebene
E-Mail-Adresse und die normale Anmeldung. postbuch.net prüft bei jeder Anfrage
über den Tunnel selbst, dass die bestätigte Adresse zum angemeldeten Konto
gehört. Der Tunnel erreicht nur die Weboberfläche, nicht App oder Datenbank;
Einrichtungsseite, MCP-Schnittstelle und interne Pfade sind über ihn gesperrt.
Änderungen am Zugang von außen und an den Freigaben verlangen dort zusätzlich
das Adminpasswort.

Ohne HTTPS fehlen drei Dinge gleichzeitig: die Installation als PWA, der
Service-Worker und das `Secure`-Flag am Sitzungscookie. Eine dauerhaft
installierte PWA braucht außerdem eine gleichbleibend erreichbare Adresse, weil
sie an den bisherigen Origin gebunden bleibt. Eine Instanz, die über das
Internet erreichbar sein soll, gehört deshalb ausnahmslos hinter TLS.

### Oberfläche nur über HTTPS

Mit Caddy lässt sich Port 3420 im Netz ganz schließen. Die Oberfläche hört dann
nur noch auf dem Rechner selbst und ist ausschließlich über die HTTPS-Adresse
erreichbar, auch zu Hause. Geschaltet wird das unter
![Globus-Symbol](icons/globe.svg) **Einstellungen → Allgemein → Erreichbarkeit**
mit **Nur noch über HTTPS erreichbar machen**; **Im Heimnetz wieder öffnen**
nimmt es zurück. Beide Knöpfe erscheinen nur, wenn du gerade über HTTPS
angemeldet bist, und nur für den Admin. Die Umstellung führt der Host-Agent
auf dem Server aus: Er setzt `WEB_BIND` in der `.env`
und erstellt den Web-Container neu, in der Regel innerhalb einer Minute.

Nach dem Schließen zeigt die Karte einen Countdown von zwei Minuten. In dieser
Zeit bestätigst du mit **Bestätigen**, dass du über HTTPS weiter hineinkommst.
Ohne Bestätigung öffnet der Host-Agent den Zugang im Heimnetz von selbst wieder.
Der Installer fragt dieselbe Einstellung bei einer Einrichtung mit DuckDNS ab.
Antwortet die HTTPS-Adresse am Ende der Installation nicht binnen drei Minuten,
etwa weil das Zertifikat noch fehlt, öffnet er Port 3420 wieder für das
Heimnetz und sagt das; geschlossen wird er dann später in den Einstellungen.
Auf dem Server selbst bleibt die Oberfläche unter `http://localhost:3420`
immer erreichbar, unter Windows also auf dem PC, auf dem postbuch.net läuft.
Wird HTTPS im Einrichtungsassistenten wieder abgeschaltet, öffnet postbuch.net
die Oberfläche dabei von selbst wieder für das Heimnetz.
Ohne Host-Agent gilt `WEB_BIND` in der `.env`: `127.0.0.1` für nur über HTTPS,
leer für alle Schnittstellen.

### Notausgang

Fällt HTTPS später aus, etwa weil DuckDNS, der Router oder das Zertifikat nicht
mehr mitspielen, kommst du über die Oberfläche nicht mehr hinein. Dann öffnet
ein Skript auf dem Server den Zugang im Heimnetz wieder. Per SSH oder direkt am
Gerät im Installationsordner ausführen:

```bash
cd ~/postbuch && ./scripts/zugang-heimnetz-oeffnen.sh
```

Das Skript setzt `WEB_BIND` in der `.env` zurück, erstellt nur den
Web-Container neu und nennt danach die Adresse, unter der die Oberfläche wieder
erreichbar ist, zum Beispiel `http://192.168.178.20:3420`. Daten und andere
Dienste bleiben unberührt. Darf dein Benutzer Docker nicht direkt verwenden,
fragt es nach dem `sudo`-Passwort.

### Scanner-Dienst

Mit dem Profil `scanner` kommt ein zweiter Port hinzu (`SCANNER_PORT`,
Standard 8080) für den
[Scan-Webhook](dokumente-importieren.md#weg-5-scan-webhook-im-eigenen-netz). Jeder
Aufruf braucht den Scanner-Token; ohne gültigen Token antwortet der Dienst mit
`401`, solange er noch keinen Token von der App bezogen hat, mit `503`.
Neuinstallationen binden den Port nur an den Rechner selbst. Für andere Geräte
im Netz gibt ihn der Admin unter ![Scanner-Symbol](icons/scan-line.svg)
**Einstellungen → Scanner** mit **Freigeben** frei; **Schließen** nimmt das
zurück. Auch das erledigt der Host-Agent über `SCANNER_BIND` in der `.env`.
Ohne Host-Agent gilt der Wert dort direkt: leer für freigegeben, `127.0.0.1`
für geschlossen.

### Interne Pfade

**Nicht von außen erreichbar**, obwohl sie am selben Port hängen:

| Pfad                   | Absicherung                                                                                                                                              |
| ---------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/api/webhooks/*`      | Webserver und App antworten von außen mit `404`, unabhängig von der Groß- und Kleinschreibung; zusätzlich Token-Prüfung per `X-Webhook-Token`              |
| `/api/internal/config` | Webserver und App antworten von außen mit `404`; nur im Docker-Netz erreichbar, verteilt Webhook- und Scanner-Token an Cleaner und Scanner                |

Die Sperre sitzt doppelt: im Webserver und noch einmal in der App, die jede über
den Webserver hereingereichte Anfrage an diese Pfade ablehnt.

Der 404-Block ist dabei nicht das einzige Schloss, sondern das zweite: Der
Webhook prüft seinen Token unabhängig davon, weil `/api/` sonst pauschal
durchgereicht wird. Fehlt der Token in der Datenbank, weist der Webhook jeden
Aufruf mit `503` ab.

Vor dem allgemeinen Cookie-Session-Schutz liegen mehrere eigenständig
abgesicherte Routen: `/api/health` für die Gesundheitsprüfung,
`/api/public/scanner-port` für die Auskunft über Scanner-Port und Freigabe (ohne
Token), `/api/auth`
für Login samt zweitem Faktor und Sitzungsprüfung, `/api/onedrive-auth`
für den Microsoft-OAuth-Flow mit eigener State-Prüfung, `/api/webhooks/*` mit
Token-Prüfung, `/api/mcp` mit Bearer-Token und `/api/internal/config` für den
internen Docker-Netzverkehr. Die Seite `/setup/restore` ist während der
Einrichtung mit dem Admin-Passwort und einer Fehlversuchsbegrenzung geschützt.

Der Webserver setzt außerdem `X-Content-Type-Options: nosniff`,
`X-Frame-Options: DENY`, `Referrer-Policy: same-origin` und eine
`Permissions-Policy`, die Mikrofon und Standort abschaltet und die Kamera nur
der eigenen Seite erlaubt (für den Kamerascan). Eingebettete fremde Seiten
bekommen keinen Kamerazugriff; die Bilder verlassen das Gerät erst als
fertige PDF beim Hochladen.

### MCP-Token

Der Zugriff durch externe KI-Werkzeuge läuft nicht über Cookies, sondern über
Bearer-Token (`pb_…`). Gespeichert wird ausschließlich deren SHA-256-Wert; den
Klartext zeigt die Oberfläche genau einmal beim Erzeugen. Token gehören zu einer
Person, können ablaufen und lassen sich einzeln widerrufen. Der MCP-Zugang ist
konstruktionsbedingt **lesend** – Details in [MCP-Zugriff](mcp.md).

---

## Ausgehende Verbindungen

Jede URL, die man in postbuch.net konfigurieren kann – der KI-Anbieter, der
WebDAV-Server – ist der Sache nach ein Werkzeug, um die Anwendung fremde
Adressen aufrufen zu lassen. Das ist beabsichtigt: ein Ollama im eigenen
Intranet ist genau das Ziel. Verboten wird deshalb nicht, sondern eingehegt:

- nur `http:` und `https:`, keine Zugangsdaten in der URL,
- **keine automatischen Weiterleitungen** – eine 30x-Antwort gilt als
  Konfigurationsfehler; nebenbei verhindert das, dass ein Anmelde-Header an
  einen fremden Host weitergereicht wird,
- der Name wird **selbst aufgelöst**, die IP geprüft und die Verbindung gegen
  genau diese geprüfte IP aufgebaut. Ohne diesen Schritt ließe sich jede
  Positivliste über DNS-Rebinding umgehen,
- private Ziele nur nach ausdrücklicher Freigabe pro Anbieter. Zwei Bereiche
  bleiben **immer** gesperrt, auch mit Freigabe: `169.254.0.0/16`
  (Cloud-Metadaten) und `100.64.0.0/10`,
- Zeitlimits und Größenbegrenzungen für Antworten,
- Fehlermeldungen privater Ziele werden nicht an den Browser durchgereicht –
  sonst wäre die Anwendung ein Lesegerät für das eigene Netz.

Wohin Daten überhaupt abfließen können, beantwortet der ![Cloudfrei-Symbol](icons/shield-check.svg) Cloudfrei-Check unter
![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Allgemein**; siehe [KI-Anbieter](ki-provider.md).

> [!WARNING]
>
> Die Discord-Anbindung ist experimentell und wird nicht empfohlen. Sie sendet
> Inhalte aus Dokument- und Fehlermeldungen an einen externen Dienst. Fehler bei
> Server-, Kanal-, Bot- oder Webhook-Berechtigungen können diese Daten für
> Unbefugte sichtbar machen. Nutze stattdessen PWA-/Browser-Push; eine neue
> Discord-Konfiguration verlangt in der Oberfläche eine ausdrückliche
> Risikobestätigung.

---

## Geheimnisse

**In der `.env`** stehen das Datenbankpasswort, das Sitzungsgeheimnis und das
Admin-Passwort. Die Datei wird nie in ein Repository eingecheckt und gehört
niemandem außer dem Server. Wer sie weitergibt, gibt die Instanz weg.

**In der Datenbank** stehen alle übrigen Zugangsdaten: OAuth-Token der Dateiablage,
WebDAV-App-Passwort, KI-Schlüssel und der Schlüssel, mit dem die Geheimnisse
der [Zwei-Faktor-Anmeldung](#zwei-faktor-anmeldung) verschlüsselt sind. Die API gibt sie **nie** zurück – weder
Administratoren noch dem eigenen Frontend. Erkannt werden sie an Namensregeln,
die sowohl beim Lesen als auch beim Schreiben greifen; die Oberfläche zeigt
entsprechend nur, _ob_ ein Schlüssel hinterlegt ist. Welche Einstellungen über
die API überhaupt gesetzt werden dürfen, regelt eine **Positivliste**: eine neue
Einstellung muss ausdrücklich eingetragen werden, statt dass jeder nicht
verbotene Name durchrutscht.

**Die Backup-Datei** ist standardmäßig verschlüsselt: Mit aktivierter
[Backup-Verschlüsselung](backup-wiederherstellung.md#backup-verschlüsselung)
liegt jede Sicherung samt dieser Zugangsdaten passwortgeschützt in der
Dateiablage. Wird die Verschlüsselung im Einrichtungsassistenten bewusst
abgelehnt oder später unter Einstellungen → Backup deaktiviert, lässt
postbuch.net die Zugangsdaten aus dem Backup weg; alle übrigen Daten stehen
darin im Klartext. Beim Einspielen eines solchen Backups behält die Instanz
ihre eigenen Zugangsdaten – siehe
[Backup und Wiederherstellung](backup-wiederherstellung.md).

### Wie weit der Zugriff auf die Dateiablage reicht

Das ist der Punkt mit der größten Tragweite in diesem Kapitel, deshalb steht er
ausdrücklich da:

**Bei OneDrive** gibt es zwei Zugriffsumfänge:

- **App-Ordner** (`Files.ReadWrite.AppFolder`, Standard für neue
  Verbindungen): postbuch.net arbeitet nur in seinem eigenen App-Ordner unter
  `Apps/`. Microsoft ordnet diesen Ordner deiner App-Registrierung zu. Für dich
  ist er ein gewöhnlicher Ordner, sichtbar über die OneDrive-App, den Explorer
  und onedrive.com; postbuch.net kommt nicht aus ihm heraus.
- **Vollzugriff** (`Files.ReadWrite.All`): lesen, ändern und löschen in
  **allen** Ordnern des verbundenen Microsoft-Kontos. Dafür kann der
  postbuch-Ordner an beliebiger Stelle im OneDrive liegen. Bestehende
  Verbindungen behalten diesen Umfang, bis du sie umstellst.

Welcher Umfang gilt, zeigt ![Einstellungen-Symbol](icons/settings.svg)
**Einstellungen → Dateiablage → Zugriffsumfang**. Dort lässt er sich in beide
Richtungen umstellen, siehe
[Zugriffsumfang umstellen](storage-backends.md#zugriffsumfang-umstellen).

**Bei einem WebDAV-Speicher** gilt dasselbe in anderer Form: Das App-Passwort
gilt für alle Dateien des Cloud-Kontos. Dass postbuch.net nur unterhalb seines
eigenen Ordners arbeitet, ist eine Selbstbeschränkung der Anwendung, keine
Grenze der Berechtigung.

Daraus folgt, was jeder Betreiber wissen muss:

- Das Token bzw. App-Passwort steht **unverschlüsselt in der Datenbank**
  (`_settings.onedrive_tokens` bzw. die WebDAV-Zugangsdaten).
- Ein verschlüsseltes Datenbank-Backup enthält es ebenfalls.
- **Wer Zugriff auf den Server, auf die Datenbank oder auf ein verschlüsseltes
  Backup samt Passwort hat, hat vollen Zugriff auf die gesamte Dateiablage** – bei OneDrive mit
  App-Ordner auf alle Dokumente darin, mit Vollzugriff auf dein komplettes
  Laufwerk, einschließlich aller Ordner, die mit postbuch.net nichts zu tun
  haben.

Gegenmaßnahmen, in dieser Reihenfolge:

1. Instanz im eigenen Netz oder hinter einem VPN betreiben, nicht per
   Portfreigabe offen im Internet. Wer den Zugang von außen nutzt, gibt nur
   die Personen frei, die ihn brauchen (siehe
   [Was von außen erreichbar ist](#was-von-außen-erreichbar-ist)).
2. Das Backup-Passwort so behandeln wie das Cloud-Passwort selbst.
3. Bei OneDrive den App-Ordner verwenden oder ein eigenes Microsoft-Konto nur
   für postbuch.net – dann reicht das Token nicht über die Ablage hinaus.
4. Oder einen eigenen WebDAV-Speicher nutzen: der Zugriff lässt sich dort
   einzeln widerrufen, und der Server gehört dir.

Widerrufen wird eine OneDrive-Verbindung unter ![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Dateiablage → Verbindung trennen**; unabhängig davon lässt sich die Berechtigung im
Microsoft-Konto unter _Datenschutz → Apps und Dienste_ entziehen. Ohne gültige
Verbindung ruht die Dokumentverarbeitung – die Metadaten in der Datenbank
bleiben unberührt.

---

## Herkunft der Software

Releases werden mit einem Ed25519-Schlüssel signiert, dessen privater Teil nur
dem Entwickler bekannt ist. Der Installer prüft die signierte
Release-Beschreibung und den Hash des Archivs, bevor er es verwendet; schlägt
die Prüfung fehl, bricht er ab. Der öffentliche Schlüssel steckt in der
installierten Version.

Sicherheitskorrekturen gibt es ausschließlich für das **jeweils neueste
Release**. Wie aktualisiert wird, steht in
[Betrieb und Troubleshooting](betrieb-troubleshooting.md).

Sicherheitslücken werden über die private Meldefunktion von GitHub (Reiter
**Security** → **Report a vulnerability**) gemeldet. Die Einzelheiten stehen in
`SECURITY.md` im Wurzelverzeichnis.

---

## Grenzen – was postbuch.net nicht leistet

Diese Punkte sind bewusst gewählt, nicht übersehen:

- **Nur eine Sichtbarkeitsgrenze.** Ein Lesezugriff lässt sich auf die
  eigenen Dokumente beschränken (siehe
  [oben](#lesezugriff-auf-die-eigenen-dokumente-beschränken)). Wer ändern darf,
  sieht dagegen immer alle Dokumente der Instanz. Wer mehrere voneinander
  getrennte Bestände mit jeweils eigenen Bearbeitern braucht, braucht getrennte
  Instanzen.
- **Kein Zugriffsprotokoll pro Dokument.** Die Seite ![Logs-Symbol](icons/scroll-text.svg) **Logs** verzeichnet
  Systemereignisse und Änderungen, nicht jeden Lesezugriff.
- **Keine Ende-zu-Ende-Verschlüsselung der Dokumente.** Sie liegen so in der
  Dateiablage, wie sie hereinkamen. Bei OneDrive kann der Anbieter sie lesen; wer das
  nicht will, betreibt einen eigenen WebDAV-Speicher.
- **Kein Schutz gegen einen kompromittierten Server.** Wer Zugriff auf den Host
  hat, hat Zugriff auf `.env`, Datenbank und alle Token – und damit auf die
  gesamte Dateiablage, nicht nur auf den postbuch-Ordner (siehe
  [Wie weit der Zugriff auf die Dateiablage reicht](#wie-weit-der-zugriff-auf-die-dateiablage-reicht)).
- **Nicht für den offenen Betrieb im Internet gehärtet.** Auch mit
  [Zwei-Faktor-Anmeldung](#zwei-faktor-anmeldung) wird dringend davon
  abgeraten, die Instanz per Portfreigabe aus dem Internet erreichbar zu
  machen. Der Zugriff von unterwegs gehört hinter ein VPN oder, als bewusst
  gewählte Ausnahme, hinter den
  [Zugang von außen](zugriff-von-unterwegs.md#weg-3-zugang-von-außen-über-cloudflare) mit Einmal-Code und
  Anmeldung.
- **Keine Passkeys.** Der zweite Faktor der Anmeldung bei postbuch.net ist ein
  Code aus einer Authenticator-App; Passkeys bzw. Sicherheitsschlüssel
  (WebAuthn) werden nicht unterstützt. Auch der Zugang von außen richtet bei
  Cloudflare nur die Anmeldung per Einmal-Code ein.

---

Weiter: [Architektur](architektur.md) · [Zurück zur Übersicht](README.md)
