# Dateiablage-Backends

Die PDFs selbst liegen nicht in der Datenbank, sondern in einer
**Dateiablage** – einem Cloud-Speicher, deinem eigenen Server oder einem Ordner
auf dem Rechner, auf dem postbuch.net läuft. In der Datenbank steht nur, welches Dokument zu welcher
Datei gehört. Damit ist die Dateiablage der Ort, an dem deine Dokumente wirklich
wohnen – und der Ort, den dein eigenes Backup erfassen muss (siehe
[Backup und Wiederherstellung](backup-wiederherstellung.md)).

> [!IMPORTANT]
>
> **Eine funktionsfähige Dateiablage ist zwingend.** Ohne eingerichtete
> Dateiablage kann postbuch.net keine Dokumente aufnehmen, verarbeiten oder
> sichern. Bereits einmal geöffnete PDFs liegen zusätzlich als begrenzte,
> regenerierbare Zwischenkopie in der Datenbank und bleiben dadurch teils auch
> ohne Dateiablage lesbar – einen sinnvollen Betriebsmodus ohne Dateiablage ergibt das
> aber nicht; wählbar ist nur, welches Backend du verwendest.

postbuch.net kennt drei Dateiablagen:

- **OneDrive** – Microsofts Cloud, angebunden über Microsoft Graph und eine
  eigene, kostenlose Azure-App.
- **WebDAV-Speicher** – dein eigener Server. Intern heißt dieses Backend
  `nextcloud`, der Adapter spricht aber generisches WebDAV der ownCloud-Familie
  (`oc:fileid`). Verifiziert gegen **Nextcloud** und **ownCloud**;
  **MagentaCLOUD** ist Nextcloud-basiert und funktioniert ebenfalls.
- **Ordner auf diesem Rechner** – ein gewöhnlicher Ordner auf dem Rechner, auf
  dem postbuch.net läuft. Intern heißt dieses Backend `lokal`. Es steht nur
  zur Wahl, wenn die Installation einen solchen Ordner eingebunden hat.

Alle drei werden über dieselbe interne Schnittstelle angesprochen
(`app/src/lib/storage/`). Alles, was oberhalb davon liegt – Pipeline,
Sortierung, Backup, Export, Disaster Recovery – kennt nur diese Schnittstelle
und nicht das konkrete Backend.

---

## Welche Dateiablage ist aktiv?

Die aktive Dateiablage steht in `_settings.storage_backend` und wird oben im Tab
![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Dateiablage**
unübersehbar angezeigt. Sie bestimmt **nur, wo neue Dokumente landen**.

![Die Dateiablage ist korrekt konfiguriert und aktiv](screenshots/ablage-aktiv.jpg)

Umgeschaltet wird sie an genau **einer** Stelle: am Ende eines Umzugslaufs
(unten, Abschnitt „Umzug"). Es gibt bewusst keinen Schalter „aktive Dateiablage
wechseln" – ein Umschalten ohne vorherige Kopie hinterlässt sonst Dokumente,
deren Dateien nicht mehr erreichbar sind.

Die Variable `STORAGE_BACKEND` in der `.env` wirkt **ausschließlich bei der
Erstinstallation gegen eine leere Datenbank**. Auf einer benutzten Instanz ist
ein Ändern dieser Zeile wirkungslos.

---

## OneDrive

Neue Verbindungen nutzen den **App-Ordner** (`Files.ReadWrite.AppFolder`):
Microsoft legt in deinem OneDrive unter `Apps/` einen Ordner für deine
App-Registrierung an, und postbuch.net arbeitet nur darin. Der Ordner ist für
dich ein gewöhnlicher Ordner in der OneDrive-App, im Explorer und auf
onedrive.com. Die Ablage liegt direkt in diesem App-Ordner, ein eigener
Wurzelordner ist nicht nötig. Nur wer mehrere Instanzen mit derselben
App-Registrierung betreibt, wählt bei der Einrichtung über **Stattdessen einen
Unterordner verwenden** für jede Instanz einen eigenen Unterordner im
App-Ordner. Instanzen mit eigener App-Registrierung haben ohnehin jeweils
ihren eigenen App-Ordner.

Ältere Verbindungen nutzen den **Vollzugriff** (`Files.ReadWrite.All`) auf alle
Ordner des Kontos; der postbuch-Ordner kann dann an beliebiger Stelle liegen.
Das Token liegt in beiden Fällen in der Datenbank (`_settings.onedrive_tokens`)
und in jedem verschlüsselten Backup, siehe
[Sicherheit](sicherheit.md#wie-weit-der-zugriff-auf-die-dateiablage-reicht).
Ganz auf eine Dateiablage zu verzichten ist nicht möglich. Eine OneDrive-Verbindung lässt sich für Wartung,
Neuverbindung oder einen Backend-Wechsel unter
![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Dateiablage →
Verbindung trennen** und zusätzlich im Microsoft-Konto unter _Datenschutz → Apps
und Dienste_ widerrufen. Solange keine funktionsfähige Dateiablage verbunden ist,
stehen die Dokumentfunktionen von postbuch.net still.

### Zugriffsumfang umstellen

Unter ![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Dateiablage
→ Zugriffsumfang** stellst du zwischen App-Ordner und Vollzugriff um. Die
Umstellung läuft automatisch, braucht aber einmal eine neue Anmeldung bei
Microsoft. Bis dahin pausiert die Verarbeitung neuer Dokumente.

**Auf den App-Ordner:**

1. postbuch.net verschiebt den Inhalt deines Ablageordners direkt in den
   App-Ordner unter `Apps/`; der leere Ablageordner kommt in den
   OneDrive-Papierkorb. Dateien, Ordner und ihre Verknüpfungen in postbuch.net
   bleiben erhalten. Der App-Ordner muss dafür leer sein. Hast du einzelne
   Ablageordner in OneDrive gelöscht, legt postbuch.net sie bei Bedarf neu
   an; fehlt ein Systemordner wie `_inbox`, legst du die Ordnerstruktur
   vorher mit dem Setup-Assistenten neu an. Bricht das
   Verschieben ab, setzt **Verschieben fortsetzen** in der Karte dort fort.
2. Die bisherige Anmeldung wird gelöscht.
3. Im Microsoft-Konto unter
   [Apps und Dienste](https://account.live.com/consent/Manage) bei deiner
   App-Registrierung den Zugriff entfernen. Sonst behält Microsoft die frühere
   Zustimmung zum Vollzugriff.
4. In der App-Registrierung unter **API-Berechtigungen** `Files.ReadWrite.All`
   durch `Files.ReadWrite.AppFolder` ersetzen.
5. In postbuch.net neu verbinden. Danach prüft postbuch.net alle Ablageordner,
   eine Stichprobe der Dokumente und ob der Zugriff außerhalb des App-Ordners
   gesperrt ist. Erlaubt Microsoft noch mehr, meldet die Karte das, und du
   wiederholst Schritt 3 und die Anmeldung.

**Zurück zum Vollzugriff:**

1. Die bisherige Anmeldung wird gelöscht.
2. In der App-Registrierung `Files.ReadWrite.All` eintragen, in postbuch.net
   neu verbinden und dem Zugriff auf alle Dateien zustimmen.
3. postbuch.net legt am früheren Ort des Ablageordners wieder einen
   Ablageordner an – gibt es den Ort nicht mehr, auf der obersten Ebene deines
   OneDrive –, verschiebt den Inhalt des App-Ordners hinein und prüft ihn. Der
   Ordner bekommt den früheren Namen, ohne einen solchen heißt er `postbuch`. Liegt die
   Ablage in einem Unterordner des App-Ordners, wird dieser als Ganzes
   zurückgeschoben.

Liegt die Ablage direkt in der obersten Ebene deines OneDrive statt in einem
eigenen Ordner, lässt sie sich nicht als Ganzes verschieben. Lege sie dann
zuerst per Ablage-Migration in einen eigenen Ordner.

Die Einrichtung ist unter
[OneDrive-App registrieren](onedrive-app-registrierung.md) beschrieben. Im
![Dateiablage-Symbol](icons/hard-drive.svg) Dateiablage-Tab wählst du zwischen zwei
Verbindungswegen:

| Weg                       | Was du brauchst                                                     | Wann sinnvoll                                     |
| ------------------------- | ------------------------------------------------------------------- | ------------------------------------------------- |
| **Gerätecode** (Standard) | nur eine Client-ID, kein Secret, keine Redirect-URI                 | Einfachster Weg; vermeidet auch den Secret-Ablauf |
| **App mit Secret**        | Client-ID, Client-Secret, Ablaufdatum und registrierte Redirect-URI | Bestandsregistrierungen                           |

Beide Wege benutzen deine **eigene** Azure-App; postbuch.net liefert keine
Client-ID mit. Ein Wechsel des Verbindungswegs trennt eine bestehende Verbindung
– danach ist eine neue Anmeldung nötig. Ein Client-Secret läuft spätestens nach
24 Monaten ab. Ist sein Ablaufdatum hinterlegt, erinnert postbuch.net 60 Tage
vorher; `AADSTS7000222` wird ausdrücklich als „Client-Secret abgelaufen“
angezeigt statt als allgemeiner Tokenfehler.

---

## Eigener WebDAV-Speicher

Zwei Angaben, in dieser Reihenfolge:

1. **Server-Adresse** – die Adresse, unter der du deine Cloud im Browser
   aufrufst, ohne `/index.php` und ohne Unterseite (z. B.
   `https://cloud.example.de`).
2. **Anmeldung** – zwei gleichwertige Wege:
   - **Schnell verbinden (Nextcloud/MagentaCLOUD)** nutzt den
     Nextcloud-Login-Flow v2: Du bekommst einen Link, meldest dich dort im
     Browser an und bestätigst den Zugriff. Nextcloud erzeugt daraufhin ein
     eigenes App-Passwort für postbuch.net. Der Vorgang läuft in einem
     Zeitfenster, das die Oberfläche als Countdown anzeigt; er lässt sich
     jederzeit abbrechen.
   - **Benutzername & App-Passwort** für ownCloud und alles andere. Erzeuge dort
     ein App-Passwort (meist unter _Einstellungen → Sicherheit →
     App-Passwörter_).

**Dein reguläres Cloud-Passwort gehört nie in postbuch.net.** Der Login-Flow
sieht es systembedingt nicht, und beim manuellen Weg trägst du bewusst ein
App-Passwort ein – das lässt sich in deiner Cloud einzeln widerrufen, ohne dass
du irgendwo sonst dein Passwort ändern musst.

> [!WARNING]
>
> Auch hier reicht der Zugriff über den postbuch-Ordner hinaus: Ein
> Nextcloud-App-Passwort gilt für **alle Dateien dieses Cloud-Kontos** – dass
> postbuch.net nur unterhalb seines eigenen Ordners arbeitet, ist eine
> Selbstbeschränkung der Anwendung, keine Grenze der Berechtigung. Das
> App-Passwort steht unverschlüsselt in der Datenbank und in jedem
> verschlüsselten Backup. Zwei Unterschiede zu OneDrive: Der Zugriff lässt sich in der
> Cloud jederzeit einzeln widerrufen, und der Server gehört möglicherweise dir.

### Adresse oder Konto ändern

Liegen bereits Dokumente im WebDAV-Speicher, fragt postbuch.net nach, bevor es
eine andere Adresse oder einen anderen Benutzernamen übernimmt: Die Dokumente
sind an diesen Server und dieses Konto gebunden. Zieht nur die Adresse um,
bestätigst du mit **Es ist derselbe Server**. Zeigt das andere Konto dieselben
Dateien, bestätigst du mit **Es sind dieselben Dateien**. Eine Anmeldung über den
Browser mit einem anderen Konto wird abgewiesen, solange Dokumente dort liegen;
die bisherige Verbindung bleibt dabei bestehen.

Für einen echten Wechsel auf einen anderen Speicher ziehst du die Dokumente mit
dem [Migrationsassistenten](#umzug-zwischen-den-dateiablagen) um.

### Unverschlüsselte Adressen

`http://` statt `https://` behandelt postbuch.net abgestuft:

| Ziel                                                    | Verhalten                                                      |
| ------------------------------------------------------- | -------------------------------------------------------------- |
| Öffentlich erreichbare Adresse per `http`               | **Blockiert.** Die Adresse lässt sich nicht speichern.         |
| Adresse im privaten Netz per `http` (z. B. `192.168.…`) | Möglich, aber nur nach ausdrücklicher Bestätigung per Checkbox |
| `https`                                                 | Normalfall, keine Rückfrage                                    |

> [!TIP]
>
> `http`-Adressen im privaten Netz werden auch dann erkannt, wenn die Dateiablage
> über einen DNS-Namen statt über ihre IP angesprochen wird – aufgelöst wird
> vor der Prüfung in jedem Fall.

Das ist kein Sonderfall der Dateiablage, sondern eine Eigenschaft aller ausgehenden
Verbindungen mit konfigurierbarer URL – mehr dazu unter
[Sicherheit](sicherheit.md).

### Selbsttest

Bei verbundenem WebDAV-Speicher gibt es einen
![Test-Symbol](icons/check-check.svg) **Selbsttest**. Er ist kein „funktioniert
die Verbindung?"-Ping, sondern ein Konformitätstest der Dateiablage-Schnittstelle: Er
legt Dateien mit Umlauten und Leerzeichen an, provoziert eine Namenskollision,
prüft, dass eine Datei nach dem Verschieben über dieselbe ID auffindbar bleibt,
vergleicht Prüfsummen nach dem Herunterladen und testet die Abwehr gefährlicher
Dateinamen.

Der Test arbeitet ausschließlich in einem eigenen Ordner
`<postbuch.net-Wurzelverzeichnis>/_postbuch_selftest/<zufällige ID>/` und räumt
genau diesen wieder ab. Er gibt keine fremden Dateinamen und keine fremden
Inhalte zurück und schaltet nichts um. Ein fehlgeschlagener Schritt mit
Schild-Symbol ist **sicherheitsrelevant** und sollte vor der Nutzung dieses
Servers geklärt werden.

---

## Ordner auf diesem Rechner

Die Dokumente liegen als gewöhnliche PDF-Dateien in einem Ordner des Rechners,
auf dem postbuch.net läuft. Es gibt nichts zu verbinden und kein Konto bei einem
Anbieter. Bei der Betriebsart „Komplett lokal“ legt der Installer den Ordner
fest; postbuch.net legt darin beim Einrichten seine
[Ordnerstruktur](#die-ordnerstruktur) an. Im Schritt **Ordner** schlägt der
Assistent vor, die Ablage direkt in den Ablageordner zu legen; ein eigener
Unterordner ist nur nötig, wenn sich mehrere Instanzen denselben Ordner teilen
(**Stattdessen einen Unterordner verwenden**).

Der Einrichtungsassistent bietet im Schritt **Dateiablage** zusätzlich
![Festplatten-Symbol](icons/hard-drive.svg) **Ordner auf diesem Rechner** an.
Ist noch kein Ordner festgelegt, etwa nach einer klassischen Installation,
zeigt die Karte danach **Ordner festlegen**; es gelten dieselben Regeln wie
beim [Wechsel des Ordners](#anderen-ordner-wählen).
Der Ordner liegt nie im Installationsverzeichnis: Eine Deinstallation löscht
es ganz, der Ablageordner bleibt mit allen Originalen stehen. Unter
![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Dateiablage** zeigt
die Karte den Ordner, wie ihn der Rechner selbst benennt (unter Windows etwa
`C:\Users\…\Documents\postbuch.net`), und den freien Platz. Den
[Selbsttest](#selbsttest) gibt es auch hier.

Was dabei zu beachten ist:

- **Sicherung:** Die Dokumente liegen nur auf diesem Rechner. postbuch.net
  sichert seine Datenbank in den Ordner `_backup` der Ablage – den ganzen Ordner
  musst du selbst regelmäßig auf ein anderes Laufwerk oder in einen
  Cloud-Speicher deiner Wahl sichern (siehe
  [Backup und Wiederherstellung](backup-wiederherstellung.md)).
- **Umbenennen und Verschieben:** Du kannst Dateien und Ordner im Explorer
  bzw. Dateimanager umbenennen und verschieben. postbuch.net findet sie über
  ihren Fingerabdruck wieder (siehe
  [Dateien manuell in der Dateiablage verschieben oder umbenennen](#dateien-manuell-in-der-dateiablage-verschieben-oder-umbenennen)).
  Neue Dateien in den Eingangsordner `_inbox` zu legen ist ausdrücklich
  vorgesehen.
- **Umzug in beide Richtungen:** Bestehende Dokumente aus OneDrive oder einem
  WebDAV-Speicher ziehen mit dem [Migrationsassistenten](#umzug-zwischen-den-dateiablagen)
  in diesen Ordner um, und genauso wieder zurück in eine Cloud. Den Ordner
  selbst wechselst du dagegen unter [Anderen Ordner wählen](#anderen-ordner-wählen).

### Anderen Ordner wählen

Der Ordner lässt sich nachträglich wechseln, etwa auf ein größeres Laufwerk,
ohne neu zu installieren. In der Karte unter
![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Dateiablage**
führt **Ordner ändern** dorthin. Das Feld nimmt einen vollständigen Pfad an,
unter Windows etwa `D:\postbuch-ablage`, unter Linux etwa
`/home/name/postbuch-ablage`. Liegt der eingegebene Ordner in OneDrive, weist
das Feld darauf hin, dass Windows die Ablage dann in die Microsoft-Cloud
synchronisiert. Der Abschnitt erscheint nur in einer Admin-Sitzung und nur,
wenn der Host-Agent den Wechsel unterstützt.

Nach einer Rückfrage übernimmt der Host-Agent:

1. postbuch.net hält kurz an und ist währenddessen nicht erreichbar.
2. Der Agent kopiert die ganze Ablage einschließlich `_backup` in den neuen
   Ordner und vergleicht danach Anzahl und Größe der Dateien.
3. postbuch.net startet mit dem neuen Ordner neu.

Der bisherige Ordner bleibt unverändert erhalten. Löschen kannst du ihn selbst,
sobald du dich überzeugt hast, dass alles da ist. Scheitert ein Schritt, bleibt
der bisherige Ordner aktiv, und die Karte nennt den Grund.

Für den neuen Ordner gilt:

- Er muss leer sein oder wird neu angelegt; der übergeordnete Ordner muss
  bereits existieren.
- Erlaubt sind Ordner unterhalb des eigenen Benutzerverzeichnisses und auf
  weiteren Laufwerken. Unter Windows sind das das eigene Profil unter
  `C:\Users\…` (nicht `Public` oder `Default`) sowie die Laufwerke `D:` bis
  `Z:`, unter Linux zusätzlich Ordner unter `/mnt/…/…`, `/media/…/…/…` und
  `/srv/…`. Nicht erlaubt sind Systemordner, der Installationsordner und der
  Modellordner der lokalen KI. Unter Windows muss es ein Windows-Ordner sein;
  ein Ordner im Linux-Teil der Instanz ginge bei einer Deinstallation verloren.
- Ordnernamen dürfen nicht mit einem Punkt oder einem Leerzeichen beginnen und
  nicht mit einem Leerzeichen enden. Die Zeichen `$`, `#`, `"`, `'` und der
  Gravis (`` ` ``) sowie unter Linux der Backslash sind nicht erlaubt; Leerzeichen, Umlaute und Klammern
  sind kein Problem.
- Verknüpfungen (Symlinks) im Pfad oder in der bisherigen Ablage werden
  abgelehnt.
- Solange ein [Umzug](#umzug-zwischen-den-dateiablagen) von oder zu diesem
  Ordner Dateien kopiert hat und weder aufgeräumt noch abgebrochen ist, lässt
  sich der Ordner nicht ändern.

---

## Was die Dateiablagen unterscheiden

Die Adapter melden ihre Fähigkeiten deklarativ; es wird nichts „ausprobiert".

| Eigenschaft                           | OneDrive | WebDAV-Speicher | Ordner auf diesem Rechner |
| ------------------------------------- | -------- | --------------- | ------------------------- |
| Anmeldung                             | OAuth    | App-Passwort    | keine                     |
| Pfadauflösung (Datei → lesbarer Pfad) | ja       | ja              | ja                        |
| Prüfsumme in den Metadaten            | nein     | nein            | nein                      |
| Freier Speicherplatz abfragbar        | ja       | nein            | ja                        |

Dass die Backends **keine** Prüfsumme in den Metadaten liefern, hat eine
praktische Folge: Wo postbuch.net eine Datei wirklich verifizieren muss – Umzug,
Disaster Recovery –, wird sie heruntergeladen und lokal gehasht. Das kostet Zeit
und Datenvolumen, ist aber der einzige belastbare Weg.

---

## Die Ordnerstruktur

Konfiguriert wird **nur der Wurzelordner** (Standard `postbuch`, mehrstufige
Pfade wie `archiv/postbuch` sind erlaubt; bei OneDrive im App-Ordner und bei
einem [Ordner auf diesem Rechner](#ordner-auf-diesem-rechner) liegt die Struktur
standardmäßig direkt in diesem Ordner, als Wurzel `/`; diese Wurzel gibt es nur
dort) – festgelegt im
Pflichtschritt
![Ordner-Symbol](icons/folder-open.svg) **Ordner** des
[Einrichtungsassistenten](installation.md#der-einrichtungsassistent). Alles
darunter verwaltet postbuch.net selbst. Die Verbindungskarte des
WebDAV-Speichers zeigt den Wurzelordner nur an, festgelegt wird er im
Ordner-Schritt. Angelegt wird:

**Sieben Systemordner**

| Ordner                                                | Inhalt                                                                                                           |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `<postbuch.net-Wurzelverzeichnis>/_inbox`             | Eingangsordner – hier hineingelegte Dateien werden automatisch verarbeitet und importiert                        |
| `<postbuch.net-Wurzelverzeichnis>/_failed`            | Fehlgeschlagene Verarbeitungen                                                                                   |
| `<postbuch.net-Wurzelverzeichnis>/_suspended`         | Dokumente mit offenem Duplikat-Verdacht                                                                          |
| `<postbuch.net-Wurzelverzeichnis>/_trash`             | Von postbuch.net selbst verwalteter Papierkorb                                                                   |
| `<postbuch.net-Wurzelverzeichnis>/_backup`            | Datenbank-Backups; im Unterordner `user` die selbst ausgelösten Sicherungen, die nie automatisch gelöscht werden |
| `<postbuch.net-Wurzelverzeichnis>/_abrechnung_merged` | Zusammengeführte Abrechnungs-PDFs                                                                                |
| `<postbuch.net-Wurzelverzeichnis>/_debug`             | KI-Debuglogs, nur bei aktiviertem Debug-Modus                                                                    |

**Ein Ordner je Lebensbereich** – zwölf Stück, fest mit dem Release ausgeliefert
(_Tier_, _Steuer & Behörden_, _Vorsorge & Absicherung_, _Gesundheit_, _Beruf_,
_Bildung_, _Mobilität_, _Versorgung_, _Wohnen_, _Finanzen_, _Freizeit_,
_Allgemeines_). Steht der Lebensbereich in der
[Ablagestruktur](#ablagestruktur-wählen) nicht auf der ersten Ebene, liegen sie
stattdessen unter den Ordnern der Ebene davor.

Unterhalb der Lebensbereiche gibt es **Ordner je Dokumentart**. Diese entstehen
**nicht** im Voraus, sondern erst, wenn das erste Dokument einer Kombination
Lebensbereich × Dokumentart abgelegt wird. Aus 12 Lebensbereichen und 18
Dokumentarten würden sonst über 200 leere Ordner – angelegt wird nur, was
tatsächlich belegt ist. Enthält ein Dokumentart-Name Zeichen, die OneDrive in
Ordnernamen verbietet (`\ / : * ? " < > |`), wird für den Ordnernamen ersetzt;
die Anzeige in der App bleibt unverändert.

### Ablagestruktur wählen

Wie die Dokumentordner unterhalb des Wurzelordners gegliedert sind, legt die
Karte **Ablagestruktur** unter ![Dateiablage-Symbol](icons/hard-drive.svg)
**Einstellungen → Dateiablage** fest:

| Struktur               | Pfad unterhalb des Wurzelordners           |
| ---------------------- | ------------------------------------------ |
| **Nach Lebensbereich** | `<Lebensbereich>/<Dokumentart>` (Standard) |
| **Nach Person**        | `<Person>/<Lebensbereich>/<Dokumentart>`   |
| **Benutzerdefiniert**  | ein bis vier frei gewählte Ebenen          |

Bei **Benutzerdefiniert** öffnet sich eine Auswahl mit vier Ebenen. Die erste
Ebene ist Pflicht, die übrigen können `(nicht besetzt)` bleiben. Eine Ebene
lässt sich erst wählen, wenn die darüber besetzt ist, und jede Ebene bietet
nur an, was weiter oben noch nicht vergeben ist. Unter der Auswahl steht der
entstehende Pfad; **Übernehmen** startet die Umstellung. Zur Wahl stehen:

| Ebene             | Ordnername                                                      |
| ----------------- | --------------------------------------------------------------- |
| **Person**        | Kurzname der Person (siehe unten), ohne Person `Gemeinsam`      |
| **Lebensbereich** | Name des Lebensbereichs                                         |
| **Dokumentart**   | Name der Dokumentart                                            |
| **Jahr**          | Jahr des Briefdatums, ohne Briefdatum `Ohne Datum`              |
| **Richtung**      | `Eingang` oder `Ausgang`                                        |

Ergibt die Auswahl genau eine der beiden Vorlagen, zeigt die Karte diese
Vorlage als aktiv an. Die Systemordner
(`_inbox`, `_trash` …) bleiben unverändert direkt unter dem Wurzelordner.
Alle Dokumentordner entstehen erst, wenn das erste Dokument dort abgelegt
wird.

Die Umstellung verschiebt den gesamten Bestand des aktiven Backends im
Hintergrund, Datei für Datei; die Karte zeigt den Fortschritt. Neue Dokumente
landen sofort in der neuen Struktur. Wird während des Umzugs eine andere
Struktur gewählt, bricht postbuch.net den laufenden Umzug nach dem gerade
bewegten Dokument ab und ersetzt ihn durch den Umzug in die neue Struktur.
Erst wenn alle Dateien umgezogen sind, entfernt postbuch.net die leer
gewordenen Ordner früherer Strukturen. Ordner, in denen noch fremde Dateien
liegen, bleiben stehen und werden im Ergebnis gezählt. Schlägt das Verschieben
einzelner Dateien fehl, bleiben alle alten Ordner stehen; die Karte listet die
betroffenen Dokumente, und ein erneuter Klick auf die aktive Struktur setzt
den Umzug fort. Die Dateien behalten dabei ihre Datei-ID, der Zugriff aus
postbuch.net funktioniert also während des ganzen Umzugs. Nur Sync-Programme
auf angeschlossenen Rechnern haben bei großen Beständen entsprechend viel
abzugleichen.

Enthält die Struktur die Ebene Person, legt die Karte zusätzlich fest, wonach
sich die Personenordner richten:

- **Adressat** (Standard): die Person, an die das Dokument gerichtet ist.
- **Behandelte Person bzw. Tier:** Bei Arztrechnungen, Arztberichten und
  Erstattungsbescheiden zählt die behandelte Person oder das behandelte Tier.
  Die Rechnung für die Behandlung eines Kindes landet damit im Ordner des
  Kindes, auch wenn sie an einen Elternteil adressiert ist. Nennt ein Dokument
  keine eindeutige behandelte Person, etwa ein Erstattungsbescheid mit
  Positionen für mehrere Personen, oder ist die behandelte Person nicht unter
  **Personen & Zugänge** erfasst, gilt der Adressat.

Diese Auswahl erscheint auf der Karte, sobald die aktive Struktur die Ebene
Person enthält, und im Bestätigungsdialog jeder Umstellung auf eine solche
Struktur. Eine Änderung verschiebt wie ein Strukturwechsel den gesamten
Bestand.

Enthält die Struktur die Ebene Person, prüft postbuch.net vor der Umstellung,
ob sich alle Kurznamen als Ordnernamen eignen. Ein Kurzname darf nicht mit `_`
oder `.` beginnen und nicht `Gemeinsam` lauten; außerdem dürfen sich zwei
Kurznamen nicht nur in der Groß- und Kleinschreibung unterscheiden. Steht
Person auf der ersten Ebene, darf ein Kurzname zusätzlich keinem
Lebensbereich, keiner Dokumentart und keinem Jahres- oder Richtungsordner
entsprechen. Passt ein Kurzname nicht, nennt die Karte ihn samt Grund, und er
muss zuerst unter **Einstellungen → Personen & Zugänge** geändert werden.
Beim Anlegen und Umbenennen von Personen gelten die Grundregeln sowie der
Ausschluss von Lebensbereichsnamen.

Die Ablage folgt Änderungen am Dokument automatisch, soweit die betroffene
Angabe eine Ebene der Struktur ist:

- **Andere Person am Dokument:** Die Datei wandert in den Ordner der neuen
  Person bzw. nach `Gemeinsam`. Richten sich die Personenordner nach der
  behandelten Person, gilt das auch für eine geänderte behandelte Person
  einer Arztrechnung. Ein Erstattungsbescheid wird zunächst beim Adressaten
  abgelegt und wandert nach dem Abgleich seiner Positionen gegebenenfalls in
  den Ordner der behandelten Person.
- **Briefdatum in ein anderes Jahr geändert:** Die Datei wandert in den
  passenden Jahresordner.
- **Richtung geändert:** Die Datei wandert nach `Eingang` bzw. `Ausgang`.
- **Lebensbereich oder Dokumentart geändert:** Die Datei wandert in den
  passenden Ordner.
- **Kurzname geändert:** Die Personenordner werden umbenannt; die Dateien
  bleiben, wo sie sind.
- **Person gelöscht:** Ihre verbleibenden Dokumente wandern zum Adressaten
  bzw. nach `Gemeinsam`, anschließend werden ihre leeren Personenordner
  entfernt.

Zwei Regeln gelten überall, auch beim Umzug:

- **Vorhandene Ordner werden nie überschrieben** – es wird nur ihre ID
  gelesen. Gelöscht wird ein Ordner nur, wenn er leer ist und nach einem
  Wechsel der Ablagestruktur oder dem Löschen einer Person nicht mehr gebraucht
  wird. Die Karte ![Verschieben-Symbol](icons/arrow-left-right.svg)
  **Wurzelordner umziehen** (siehe unten) lässt sich deshalb mit **demselben**
  Wurzelordner gefahrlos erneut auslösen; sie markiert jeden Ordner als _neu_
  oder _vorhanden_.
- Die Ordner-IDs stehen **je Backend getrennt** unter
  `_settings.storage_folders[<backend>]`. Beide Dateiablagen können also gleichzeitig
  eine vollständige Struktur haben.

### Wurzelordner umziehen

Ist einmal ein Wurzelordner eingerichtet – nach dem Pflichtschritt
![Ordner-Symbol](icons/folder-open.svg) **Ordner** ist das auf jedem
Einrichtungsweg der Fall –, steht unter ![Dateiablage-Symbol](icons/hard-drive.svg)
**Einstellungen → Dateiablage** dieselbe Karte weiter zur Verfügung, jetzt unter dem
Namen ![Verschieben-Symbol](icons/arrow-left-right.svg) **Wurzelordner
umziehen**. Ein **anderer** eingetragener Pfad ist ein echter Umzug: Die Karte
legt die Struktur unter dem neuen Ordner an und verschiebt anschließend den
**gesamten Dokumentenbestand des aktiven Backends** dorthin – der bisherige
Ordner bleibt dabei unangetastet. Dokumente in einem anderen, nicht mehr
aktiven Backend (z. B. nach einem Dateiablage-Umzug mit gemischtem Bestand) laufen
dabei nicht mit.

Weil ein Umzug nichts ist, was beiläufig passieren sollte, fragt postbuch.net
einmal nach, sobald der eingetragene Ordner vom eingerichteten abweicht:
_„Sollen die Daten wirklich dorthin umgezogen werden?"_ Erst nach der
Bestätigung wird verschoben.

Bleibt der eingetragene Pfad dagegen unverändert – das Feld ist beim Öffnen der
Karte bereits mit dem aktuellen Wurzelordner vorausgefüllt, ein Klick genügt –,
entfällt die Rückfrage, und die Karte läuft sofort durch. Das ist kein reiner
Leerlauf: Im selben Zug geht postbuch.net **jedes** Dokument des aktiven
Backends mit gespeicherter Datei-ID einzeln durch (direkt über die ID aufgelöst, kein Durchsuchen der
Dateiablage nötig – siehe [unten](#dateien-manuell-in-der-dateiablage-verschieben-oder-umbenennen))
und verschiebt es in seinen korrekten Ordner der gewählten
[Ablagestruktur](#ablagestruktur-wählen), falls es dort nicht bereits liegt. Das gilt ausdrücklich auch für Dateien, die von Hand
irgendwo außerhalb der postbuch.net-Ordnerstruktur gelandet sind: Sie werden
über ihre ID gefunden und zurückgeholt, ganz gleich ob der Wurzelordner-Pfad
dabei geändert oder unverändert gelassen wurde.

Beide Schritte – Ordner anlegen und anschließend den Dokumentenbestand
verschieben – zeigen dabei je einen eigenen Fortschrittsbalken mit
Live-Zählstand. Der Umzug läuft auch dann im Hintergrund bis zum Ende weiter,
wenn die Einstellungsseite währenddessen verlassen oder neu geladen wird.

Findet postbuch.net dabei auffällig viele Dateien nicht, löst es keine
Verknüpfung und meldet, dass die Ablage falsch eingebunden wirkt. Während ein
[Umzug zwischen den Dateiablagen](#umzug-zwischen-den-dateiablagen) kopiert oder
aufräumt, lässt sich der Wurzelordner nicht umziehen.

### Der postbuch.net-Papierkorb

> [!IMPORTANT]
>
> Der Papierkorb von postbuch.net ist der gewöhnliche Ordner
> **`<postbuch.net-Wurzelverzeichnis>/_trash`** in der Dateiablage. Er ist **nicht**
> der Papierkorb von OneDrive oder Nextcloud.

Beim Löschen eines Dokuments verschiebt und benennt postbuch.net dessen PDF in
diesem Ordner um. Erst nach der bestätigten Verschiebung wird der
Datenbankeintrag gelöscht. Auch verworfene Duplikate, ersetzte PDF-Versionen und
beim Dateiablage-Umzug ausdrücklich aufgeräumte Quelldateien landen dort.

`<postbuch.net-Wurzelverzeichnis>/_trash` ist technisch ein normaler Unterordner
des konfigurierten Wurzelordners. Deshalb gilt:

- **Keine automatische Leerung:** Weder postbuch.net noch OneDrive oder
  Nextcloud löschen Dateien aus `<postbuch.net-Wurzelverzeichnis>/_trash` nach
  einer Aufbewahrungsfrist. Sie bleiben dort, bis du sie selbst verschiebst oder
  löschst.
- **Nicht im Cloud-Papierkorb suchen:** Eine über postbuch.net gelöschte Datei
  erscheint nicht im OneDrive- oder Nextcloud-Systempapierkorb. Öffne in der
  Dateiablage stattdessen `<postbuch.net-Wurzelverzeichnis>/_trash`.
- **PDF und Datensatz sind verschieden:** Nach dem Löschen eines Dokuments ist
  die PDF noch in `<postbuch.net-Wurzelverzeichnis>/_trash`, der
  Datenbankeintrag mit Metadaten, Notizen und Verknüpfungen aber nicht. Soll die
  PDF wieder in postbuch.net erscheinen, verschiebe sie nach
  `<postbuch.net-Wurzelverzeichnis>/_inbox` oder importiere sie erneut; sie wird
  als neues Dokument verarbeitet.
- **Undo beim PDF-Ersetzen:** Die alte Version bleibt ebenfalls in
  `<postbuch.net-Wurzelverzeichnis>/_trash`. Solange sie dort liegt, kann
  postbuch.net den Austausch mit **Strg+Z** rückgängig machen.

Willst du Speicherplatz freigeben, räumst du
`<postbuch.net-Wurzelverzeichnis>/_trash` bewusst selbst über die Oberfläche
deiner Dateiablage auf. Erst dieses manuelle Löschen kann die Dateien in den
Systempapierkorb des Anbieters verschieben; ab dann gelten dessen eigene
Aufbewahrungsregeln.

---

## Eingangsordner-Polling

Damit eine Datei, die du direkt in `<postbuch.net-Wurzelverzeichnis>/_inbox`
legst, verarbeitet und importiert wird, fragt postbuch.net den Ordner regelmäßig
ab. Einstellbar unter ![Einstellungen-Symbol](icons/settings.svg)
**Einstellungen → Dateiablage → Automatisches Polling**:

| Feld                 | Bedeutung                                       |
| -------------------- | ----------------------------------------------- |
| Polling aktiv        | Schaltet die Abfrage ganz ab                    |
| Intervall (Sekunden) | Standard 60 s, empfohlen 30–120 s, Minimum 10 s |

Eingeschaltet wird das Polling nicht von Hand, sondern beim Anlegen der
Ordnerstruktur: Sobald `<postbuch.net-Wurzelverzeichnis>/_inbox` existiert,
läuft die Abfrage mit 60 Sekunden. Wer sie danach ausschaltet, behält diese
Entscheidung – sie wird nicht wieder überschrieben.

postbuch.net merkt sich dabei **nicht** einen Zeitstempel, sondern welche
Dateien gerade in Bearbeitung sind. Grund: Eine Datei, die aus einem anderen
Ordner zurück in die Inbox verschoben wird, behält ihr ursprüngliches
Erstellungsdatum – eine zeitstempelbasierte Erkennung würde sie nie wieder
aufgreifen.

---

## Umzug zwischen den Dateiablagen

In ![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Dateiablage**
steht unter der aktiven Dateiablage für jede andere Dateiablage ein Knopf
**Umziehen**. Er öffnet einen eigenständigen **Migrationsassistenten**
(`/ablage-umzug`, analog zum Einrichtungsassistenten) statt Karten direkt in den
Einstellungen aufzuklappen. Der Umzug funktioniert zwischen allen drei
Dateiablagen in jede Richtung – OneDrive, WebDAV-Speicher und
[Ordner auf diesem Rechner](#ordner-auf-diesem-rechner) –, immer mit demselben
Ablauf. Der Ordner auf diesem Rechner wird als Ziel angeboten, sobald er
eingebunden ist oder sich noch festlegen lässt; festgelegt wird er dann im
ersten Schritt des Assistenten. Der Umzug verkraftet Unterbrechungen – bei
einigen tausend Dokumenten läuft er Stunden.

Der Assistent lässt sich jederzeit über das ![Schließen-Symbol](icons/x.svg)
oben schließen, ohne dass Fortschritt verloren geht: Der Zustand steht im
laufenden Migrationslauf auf dem Server, nicht im Browser. Solange ein Lauf
offen ist, zeigt das Dashboard einen Hinweisbanner mit einem Link zurück in den
Assistenten – genau an die Stelle, an der es weitergeht.

![Migrationsassistent im Schritt „Kopieren" mit Fortschrittsbalken und den Schaltflächen Pausieren/Fortsetzen](screenshots/ablage-umzug.png)

### Überblick und Trockenlauf

Der Assistent führt durch fünf Schritte:

**1. Überblick.** Zeigt Quelle und Ziel und verlangt, dass das Zielbackend
verbunden ist (beim Ordner auf diesem Rechner: dass er festgelegt und
eingebunden ist). Die Verbindungskarte des Zielbackends bleibt dabei **immer**
sichtbar, nicht nur solange die Verbindung fehlt – so lässt sich eine
bestehende Verbindung auch trennen und mit einem anderen Konto neu aufbauen,
ohne den Assistenten zu verlassen.

**2. Trockenlauf.** Zwei Teilschritte mit eigenem Fortschrittsbalken: zuerst die
Ordnerstruktur im Ziel anlegen (oder finden – bestehende Ordner werden dabei nie
überschrieben), erst danach lässt sich der eigentliche Trockenlauf starten.
Dieser erste Teilschritt wird bei **jedem** Lauf frisch ausgeführt, auch wenn
zuvor schon einmal eine Ordnerstruktur angelegt wurde – er verlässt sich
niemals auf einen zwischengespeicherten „ist schon eingerichtet"-Zustand,
sondern prüft live gegen das Zielbackend nach. Wurden Ordner dort von Hand
gelöscht, fällt das hier sofort auf, statt erst beim stillen Scheitern jedes
einzelnen Uploads im Schritt „Kopieren". Der Trockenlauf selbst zählt, **ohne
etwas zu kopieren oder zu ändern**, und erfasst dabei immer den gesamten
Bestand im Quellbackend – eine Begrenzung gibt es nicht mehr. Das Ergebnis
nennt die Zahl kopierbarer Dokumente, Dokumente ohne Datei, Dokumente ohne
Zielordner sowie das, was bewusst in der Quelle zurückbleibt (fehlgeschlagene
Verarbeitungen, pausierte Duplikate).

### Kopieren, Pausieren und Abbrechen

**3. Kopieren.** Der Start („Kopieren starten") sitzt bewusst hier und nicht
schon im Trockenlauf-Schritt, erst nach einer bestätigten Checkbox. Pro
Dokument: aus der Quelle herunterladen → SHA-256 gegen den gespeicherten Wert
prüfen → ins Ziel hochladen → Ziel-ID sofort speichern → **erneut vom Ziel
herunterladen und noch einmal hashen** → erst dann die Datenbankzeile
umschreiben.

Der zweite Download ist kein Übereifer: Ein Upload, den ein Reverse-Proxy
unterwegs abgeschnitten hat, antwortet trotzdem mit „OK". Ohne die Nachkontrolle
fiele die Beschädigung erst beim Öffnen auf – dann aber möglicherweise ohne
Quelle.

**Pausieren ist jederzeit sicher.** Bereits kopierte Dateien liegen dann auf
beiden Dateiablagen; gelöscht wird nichts. Ein Wiederanlauf greift nur Dokumente auf,
die offen, fehlerhaft oder erst halb übertragen sind, und überspringt alles,
was im Ziel bereits mit passender Prüfsumme liegt – verglichen wird **immer**
über die Prüfsumme, nie über Name oder Größe.

Ist eine Dateiablage vorübergehend nicht erreichbar, hält der Lauf von selbst an.
Die betroffenen Dokumente bleiben offen und werden beim Fortsetzen erneut
versucht. Auch nach einem Neustart von postbuch.net steht ein unterbrochener Lauf
auf „pausiert“ und lässt sich fortsetzen.

Bleiben einzelne Dokumente liegen, erscheint eine **Restliste** mit Fehlertext
und drei Möglichkeiten je Zeile: _Erneut_ versuchen, als _Ohne Datei_ markieren
oder das Dokument löschen. Alternativ lässt sich der Lauf mit „Trotzdem
abschließen" beenden.

**Umzug abbrechen.** Solange weder umgeschaltet noch aufgeräumt wurde, zeigt
der Assistent oberhalb der Schritte durchgehend einen Knopf „Umzug abbrechen" –
unabhängig davon, in welchem Schritt gerade gearbeitet wird. Läuft gerade ein
Trockenlauf oder ein Kopiervorgang, hält der Klick diesen zuerst an; in beiden
Fällen dreht er anschließend alles, was dieser Lauf bereits kopiert hat, wieder
zurück. Die betroffenen Dokumentzeilen zeigen danach wieder auf ihre
Originaldatei im Quellbackend. Die Kopien im Zielbackend werden dabei **nicht**
gelöscht, sie bleiben nur unverknüpft liegen – der Rückbau ist damit
verlustfrei. Der Lauf gilt danach als abgebrochen; ein neuer Umzug beginnt bei
Schritt 1.

### Umschalten und Abschluss

**4. Umschalten.** Bis hierher landen neue Dokumente weiterhin in der alten
Dateiablage. Unmittelbar vor dem eigentlichen Umschalten prüft der Assistent noch
einmal auf **Nachzügler** – Dokumente in der alten Dateiablage, die kein Teil dieses
Laufs sind, etwa weil sie erst nach dem Trockenlauf hinzukamen. Solange
Nachzügler offen sind, bleibt Umschalten **gesperrt**; ein Klick nimmt sie in
den Lauf auf und schickt zurück in den Kopier-Schritt, damit sie mitkopiert
werden. Verloren gehen Nachzügler nie – jede Dokumentzeile merkt sich ihr
eigenes Backend und bleibt lesbar –, aber sie sollen nicht unbemerkt in der
alten Dateiablage liegen bleiben. Das eigentliche Umschalten ist ein eigener,
ausdrücklich zu bestätigender Klick; die Prüfsummen werden dabei gegen das neue
Ziel neu erfasst, damit die Notfallwiederherstellung sofort wieder greift.

**5. Abschluss.** Optional lassen sich die Quelldateien aufräumen (mit eigenem
Fortschrittsbalken) – ein zweistufig bestätigter Schritt, der die Quelldateien
nur in **`<postbuch.net-Wurzelverzeichnis>/_trash`** verschiebt, nicht löscht.
Der Ordner wird [nicht automatisch geleert](#der-postbuchnet-papierkorb).
Dateien, auf die noch eine offene Duplikat-Entscheidung oder ein
Fehler-Dokument zeigt, bleiben liegen. Lassen sich einzelne Dateien nicht
verschieben, bleibt das Aufräumen offen und lässt sich wiederholen. „Jetzt nicht" verlässt den Assistenten,
ohne etwas zu entscheiden – der Hinweisbanner im Dashboard bleibt bestehen und
führt jederzeit hierher zurück. Wer das Aufräumen bewusst nie nachholen will,
kann es über „Aufräumen dauerhaft überspringen" (mit eigener Rückfrage)
abschließend ausblenden; der Assistent kehrt danach zu den Einstellungen
zurück.

Ist aufgeräumt und war die alte Dateiablage eine Cloud, bietet der Assistent
zusätzlich an, die Verbindung zu ihr gleich mit zu trennen – sie wird ab hier
nicht mehr gebraucht. Das ist optional und lässt sich ebenso gut später nachholen, unter **Einstellungen →
Dateiablage** (siehe nächster Abschnitt).

> [!IMPORTANT]
>
> Auch nach dem Aufräumen liegen die Quelldateien nur im Papierkorb der alten
> Dateiablage – postbuch.net löscht dort nie endgültig etwas. Um den Speicherplatz
> wirklich freizugeben (den Papierkorb der alten Dateiablage leeren, ein nicht mehr
> gebrauchtes Konto kündigen o. Ä.), muss selbst in der alten Dateiablage aktiv
> gehandelt werden. Der Assistent weist am Ende ausdrücklich darauf hin.

### Der Rückweg

Ein Rückumzug ist **kein Zurückspulen** eines alten Laufs, sondern ein neuer
Lauf mit vertauschter Quelle und vertauschtem Ziel über den aktuellen
Datenbestand.

### Mischbestand ist ein gültiger, aber provisorischer Zustand

Jede Dokumentzeile merkt sich ihr eigenes Backend. Eine Datei bleibt dort, wo
sie liegt, auch wenn inzwischen umgeschaltet wurde. Ein pausierter oder
abgebrochener Umzug hinterlässt deshalb keine kaputte Installation, sondern
eine, die weiterläuft: alte Dokumente aus der alten Dateiablage, neue aus der neuen.
Beide Backends bleiben dabei lesbar und schreibbar – nichts geht verloren,
nichts muss sofort nachgeholt werden.

Damit ein begonnener Umzug aber nicht unbemerkt liegen bleibt, zeigt das
Dashboard in diesem Zustand einen Hinweisbanner mit einem Link zurück in den
Migrationsassistenten – direkt an die Stelle, an der es weitergeht. Der Ton
unterscheidet sich je nach Stand: Solange noch kopiert oder umgeschaltet werden
muss, ist der Banner eine deutliche Erinnerung; ist bereits umgeschaltet und nur
noch das optionale Aufräumen der Quelle offen, ist er neutral gehalten. Fehlt zu
einem Mischbestand ein zugehöriger Lauf (etwa nach einem manuellen Eingriff),
zeigt ein zweiter, allgemeinerer Banner die Anzahl der Dokumente je Backend mit
einem Link zu **Einstellungen → Dateiablage**. Der Banner verschwindet erst, wenn
alle Dokumente im Zielbackend liegen und (optional) die Quelle aufgeräumt ist.

> [!WARNING]
>
> Der Mischzustand sollte schnellstmöglich beendet werden, indem der Umzug
> abgeschlossen wird. Ein Mischbestand ist **nicht für den Dauerbetrieb**
> gedacht: Er ist ein Übergangszustand, der nur während eines Umzugs entsteht.
> Wer ihn dauerhaft belässt, hat seine Dokumente in zwei Wurzelverzeichnissen,
> die er beide sichern muss.

Unabhängig von einem konkreten Umzug gilt: Ist neben der aktiven Dateiablage noch
eine zweite Backend-Verbindung hinterlegt (typischerweise ein Rest nach einem
abgeschlossenen oder übersprungenen Aufräumen), zeigt **Einstellungen →
Dateiablage** dafür ganz oben eine Warn-Karte mit einem Knopf, um die ungenutzte
Verbindung zu trennen.

---

## Dateien manuell in der Dateiablage verschieben oder umbenennen

Wird ein bereits importiertes Dokument von Hand in der Dateiablage bewegt oder
umbenannt – im Explorer, in der OneDrive-App, in der Nextcloud-Weboberfläche –,
merkt postbuch.net das zunächst gar nicht, und muss es auch nicht: Gespeichert
wird pro Dokument nicht der Pfad, sondern eine unveränderliche **Datei-ID**
(`storage_id`). Sowohl Microsoft Graph als auch `oc:fileid` bei Nextcloud/
ownCloud überstehen Verschieben und Umbenennen unbeschadet – die ID bleibt
gleich, der Pfad wird bei Bedarf live neu aufgelöst. Genau das prüft auch der
[Selbsttest](#selbsttest) des WebDAV-Speichers automatisiert.

Beim [Ordner auf diesem Rechner](#ordner-auf-diesem-rechner) vergibt
postbuch.net die ID selbst, denn ein gewöhnliches Dateisystem kennt keine.
Findet es eine Datei unter ihrer ID nicht mehr am gewohnten Platz, gleicht es
die ganze Ablage ab und erkennt die Datei an ihrem SHA-256-Fingerabdruck
wieder, egal unter welchem Namen und in welchem Ordner sie jetzt liegt. Die ID
wandert mit, das Dokument öffnet sich wie zuvor. Ordner erkennt postbuch.net
an den Namen der Dateien und Unterordner, die sie enthalten; ein umbenannter
Ordner behält so seine ID und mit ihr seine Rolle in der Ordnerstruktur.

- **Kopien:** Eine Datei, deren Original noch an seinem Platz liegt, ist eine
  Kopie und bekommt eine eigene ID. Das Dokument bleibt mit dem Original
  verknüpft.
- **Gleicher Inhalt mehrfach:** Fehlt eine von mehreren inhaltsgleichen
  Dateien, übernimmt eine inhaltsgleiche Datei ohne eigene Verknüpfung ihren
  Platz. Welche das ist, spielt keine Rolle, der Inhalt ist identisch.
- **Veränderter Inhalt:** Eine Datei, die außerhalb von postbuch.net
  bearbeitet wurde, hat einen anderen Fingerabdruck und wird nicht
  wiedererkannt. Das Dokument gilt dann als fehlend (siehe
  [Wenn eine Datei endgültig fehlt](#wenn-eine-datei-endgültig-fehlt)).
- **Ordner:** Ein Ordner wird nur wiedererkannt, wenn sein Inhalt beim
  Umbenennen oder Verschieben gleich bleibt. Wird zugleich etwas hinzugefügt
  oder entfernt, finden sich die Dateien darin trotzdem einzeln wieder.

Die folgenden Punkte beziehen sich auf OneDrive und den WebDAV-Speicher.

Aufgelöst wird eine ID dabei nie durch Durchsuchen der Dateiablage, sondern **direkt**
– bei OneDrive über den Graph-Endpunkt `/items/{id}`, bei Nextcloud über
DAV-SEARCH nach `oc:fileid` bzw., wenn der Server SEARCH nicht kennt (ownCloud),
über den Endpunkt `/remote.php/dav/meta/{id}`. Bei OneDrive und bei Nextcloud
ist das genau ein Request pro Dokument, unabhängig davon, wie viele Dateien
insgesamt in der Dateiablage liegen. Bei ownCloud fällt zusätzlich der zunächst
fehlschlagende SEARCH-Versuch an, bevor der Meta-Endpunkt bzw. PROPFIND als
Fallback greift – dort sind es dann mehrere Requests pro Dokument.

- **Umbenennen** wirkt sich nur auf die Anzeige aus. Der neue Name landet
  spätestens beim nächsten Lauf des Hintergrundabgleichs (unten) in
  `storage_filename`; bis dahin zeigt postbuch.net noch den alten Namen,
  obwohl der Zugriff bereits vorher funktioniert.
- **Verschieben innerhalb derselben Dateiablage** ist bei beiden Backends
  unkritisch – unabhängig davon, in welchen Ordner, auch außerhalb der von
  postbuch.net angelegten Struktur und auch außerhalb des konfigurierten
  Wurzelordners. Der Zugriff auf den Dateiinhalt – Anzeigen, Ersetzen,
  Löschen – prüft nur die aufgelöste ID, nie den aktuellen Pfad der Datei.
  Das gilt für OneDrive genauso wie für Nextcloud/ownCloud: Auch wenn die
  einzelnen Nextcloud-Datei-IDs kleine, fortlaufende Dezimalzahlen sind statt
  langer Zufallsstrings, bleibt jede in der Datenbank gespeicherte ID
  uneingeschränkt abrufbar, egal wohin die Datei von Hand verschoben wurde –
  eine kaputte Dateiablage durch ein einziges verschobenes Dokument soll es nicht
  geben.
- **Ordentlich einsortiert** wird eine so verschobene Datei trotzdem wieder,
  auch wenn sie schon vorher normal erreichbar war: Ein Klick auf
  ![Verschieben-Symbol](icons/arrow-left-right.svg) **Wurzelordner umziehen**
  in ![Dateiablage-Symbol](icons/hard-drive.svg) **Einstellungen → Dateiablage** (siehe
  [oben](#wurzelordner-umziehen)) – auch mit unverändertem Pfad – geht jedes
  Dokument mit gespeicherter ID durch und räumt es zurück in seinen korrekten
  Ordner, falls es dort nicht mehr liegt. Das ist
  reine Ordnung in der Dateiablage, keine Voraussetzung für den Zugriff.

> [!NOTE]
>
> Ein echtes, nicht behebbares Problem entsteht erst, wenn die Datei-ID selbst
> verschwindet – die Datei wurde gelöscht, in eine andere Cloud kopiert oder
> durch ein eigenes Cloud-Backup ersetzt. Dann hilft auch **Wurzelordner
> umziehen** nicht mehr, sondern nur ein eigenes Backup der Datei oder die
> [Disaster Recovery](#wenn-sich-alle-datei-ids-geändert-haben) über den
> SHA-256-Fingerabdruck.

Im Hintergrund läuft dafür turnusmäßig (wöchentlich) ein Fingerprint-Abgleich:
Er prüft für jedes Dokument mit Datei-ID Namen und Änderungszeitpunkt gegen die
Dateiablage und zieht Abweichungen automatisch nach – derselbe Mechanismus, der im
Ernstfall die Disaster-Recovery-Zuordnung über SHA-256 erst ermöglicht. Meldet
die Dateiablage dabei für eine Datei-ID ein bestätigtes „nicht gefunden", löst
derselbe Lauf gleich die Verknüpfung (siehe unten) – ein eigener zweiter
Rundgang durch die gesamte Dateiablage ist dafür nicht nötig.

### Wenn eine Datei endgültig fehlt

Meldet die Dateiablage für die Datei-ID eines Dokuments ausdrücklich „nicht
gefunden" – nicht bloß vorübergehend nicht erreichbar, sondern nachweislich
gelöscht oder verschoben, ohne dass sich das über die ID auflösen lässt –,
löst postbuch.net die Verknüpfung. Das Dokument bleibt mit allen Daten,
Notizen und Zuordnungen erhalten, zeigt aber kein PDF mehr an.

Geprüft wird das automatisch beim [Wurzelordner umziehen](#wurzelordner-umziehen),
über den wöchentlichen Fingerprint-Abgleich (siehe oben) sowie jederzeit auf
Zuruf über den Knopf ![Suche-Symbol](icons/search.svg) **Dateiablage auf fehlende
Dateien prüfen** in ![Dateiablage-Symbol](icons/hard-drive.svg)
**Einstellungen → Dateiablage**. Betroffene Dokumente findest du in der
Dokumentliste über den Filter **„Nur wenn Datei in der Dateiablage fehlt"** (siehe
[Die Oberfläche](oberflaeche.md#dokumente)).

Fehlt bei der Prüfung oder beim wöchentlichen Abgleich mehr als die Hälfte der
Dateien (und mindestens drei), ist eher der Ablageordner falsch eingebunden, als
dass jede Datei einzeln verschwunden wäre – etwa wenn eine Sicherung in einen neuen,
leeren Ordner eingespielt wurde. Dann löst postbuch.net keine Verknüpfung, und die
Prüfung meldet, dass der Ablageordner zu kontrollieren ist.

Auf der Dokumentendetailseite ersetzt in diesem Fall der Knopf
![PDF-ersetzen-Symbol](icons/file-up.svg) **Fehlende PDF reimportieren** den
sonst gleich aussehenden **PDF ersetzen**-Knopf (siehe
[Die Dokumentansicht](dokumentansicht.md#pdf-ersetzen)): Es gibt nichts mehr
zu ersetzen, wohl aber eine neue Datei unter derselben Postnummer nachzureichen.

---

## Wenn sich alle Datei-IDs geändert haben

Spielst du in deiner Cloud ein eigenes Backup ein, bekommen die Dateien dort in
der Regel neue IDs – postbuch.net findet dann nichts mehr, obwohl alle Dateien
da sind. Genau dafür gibt es die **Disaster Recovery** im selben Tab: Sie hasht
jede Datei unterhalb eines angegebenen Stammordners und ordnet sie über die
gespeicherten SHA-256-Fingerabdrücke wieder zu.

Beschrieben ist das zusammen mit den übrigen Notfallwegen in
[Backup und Wiederherstellung](backup-wiederherstellung.md#disaster-recovery-verlorene-datei-verknüpfungen).

---

Weiter: [KI-Anbieter](ki-provider.md) · [Zurück zur Übersicht](README.md)
