# Backup und Wiederherstellung

Ein vollständiges Backup von postbuch.net besteht aus **zwei** Teilen, und nur
einen davon erledigt die Anwendung selbst:

| Teil                                                                          | Wer kümmert sich          | Wo liegt es                                                          |
| ----------------------------------------------------------------------------- | ------------------------- | -------------------------------------------------------------------- |
| **Datenbank** – Metadaten, Klassifikation, Akten, Abrechnungen, Einstellungen | postbuch.net, automatisch | Ordner `<postbuch.net-Wurzelverzeichnis>/_backup` der aktiven Dateiablage |
| **Dokumente** – die PDFs selbst                                               | **du**                    | dort, wo du deine Dateiablage sicherst                                    |

Diese Trennung ist der wichtigste Punkt des ganzen Kapitels. Wer nur den
automatischen Datenbank-Dump hat, hat kein Backup seiner Dokumente – er hat eine
sehr genaue Beschreibung von Dateien, die möglicherweise nicht mehr existieren.

![Einstellungen → Backup mit dem Warnhinweis und der Karte „Backup-Einstellungen"](screenshots/backup-tab.png)

---

## Was im Dump steht

**Enthalten:** sämtliche Dokumentdaten (Titel, Beträge, Daten, Klassifikation,
Zuordnung zu Personen, Akten, Verbleib, Fristen, Abrechnungsperioden,
Einreichungen, Erstattungen), alle Personen und Zugänge samt Passwort-Hashes,
eingerichteter [Zwei-Faktor-Anmeldung](sicherheit.md#zwei-faktor-anmeldung)
(Geheimnis verschlüsselt, Wiederherstellungscodes nur als Hashwert) und alle
Einstellungen aus `_settings`.

**Zugangsdaten nur verschlüsselt:** Mit der standardmäßig aktiven
[Backup-Verschlüsselung](#backup-verschlüsselung) ist die gesamte Datei
passwortgeschützt und enthält auch **alle Zugangsdaten dieser Instanz**: die
Verbindung zur Dateiablage (OAuth-Token, Client-Secret bzw. WebDAV-
App-Passwort), jeden hinterlegten KI-Schlüssel, Discord-Zugang,
Webhook- und Scanner-Token, den privaten Schlüssel für Push-Mitteilungen, den
Schlüssel der Zwei-Faktor-Geheimnisse und das Sitzungsgeheimnis. Ein
unverschlüsseltes Backup lässt genau diese Einträge weg; alles andere steht
darin im Klartext.

**Nicht enthalten:** die PDF-Originale. Die Tabelle `post_files` ist nur ein
Abrufcache und wird per `--exclude-table-data` bewusst ohne Inhalt gesichert.
Dasselbe gilt für den semantischen Hilfekorpus: Seine Abschnitte und Embeddings
stammen vollständig aus der mitgelieferten Dokumentation und werden deshalb
nicht in jede Sicherung kopiert. Ebenfalls ohne Inhalt gesichert werden die
Web-Sitzungen: Ein Restore bringt keine alten Anmeldungen zurück. Nicht
enthalten ist außerdem die Datei `.env` des Servers.

**Die Backup-Datei gehört nicht in fremde Hände.** Wer ein
verschlüsseltes Backup samt Passwort hat, hat Zugriff auf deine Dateiablage und
deine KI-Konten. Ein unverschlüsseltes enthält keine Zugangsdaten, aber alle
Dokumentendaten im Klartext; lesen kann es jeder, der die Datei hat. Sie gehört
nicht in einen Support-Chat, nicht in ein Ticketsystem und nicht in einen
öffentlich erreichbaren Ordner.

> [!CAUTION]
>
> Bei OneDrive mit Vollzugriff reicht dieser Zugriff über den postbuch-Ordner
> hinaus: Das gespeicherte Token trägt dann die Berechtigung
> `Files.ReadWrite.All` und öffnet **das komplette Laufwerk** des verbundenen
> Microsoft-Kontos. Mit App-Ordner bleibt es auf die Ablage beschränkt. Für ein
> WebDAV-App-Passwort gilt, dass es meist das ganze Cloud-Konto öffnet.
> Hintergrund:
> [Sicherheit](sicherheit.md#wie-weit-der-zugriff-auf-die-dateiablage-reicht).

---

## Teil 1 – Die Datenbank sichern

### Einrichten

![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Backup** (nur für
Administratoren). Zwei Angaben:

- ![Backup-Symbol](icons/archive.svg) **Automatisches Backup** – Schalter. Aus
  schaltet man ihn nur mit ausdrücklicher Bestätigung: postbuch.net verlangt die
  Eingabe des Wortes `NOBACKUP`.
- **Cron-Ausdruck** – Standard `0 4 * * *`, also täglich um 04:00 Uhr. Zeitzone
  ist fest `Europe/Berlin`. Der Ausdruck wird vor dem Speichern validiert.

Läuft postbuch.net zum eingestellten Zeitpunkt nicht – etwa weil der Rechner
nachts aus ist oder schläft –, wird die verpasste Sicherung nachgeholt: etwa
zehn Minuten nach dem Start von postbuch.net, nach dem Aufwachen aus dem
Ruhezustand spätestens innerhalb einer Stunde. Auch nach mehreren verpassten
Terminen entsteht dabei nur eine Sicherung. Scheitert ein Lauf, versucht
postbuch.net es frühestens sechs Stunden später erneut. Der eingestellte
Zeitpunkt bleibt der reguläre Termin. Ist eine fällige Sicherung seit mindestens
24 Stunden nicht gelungen, warnt das [Dashboard](oberflaeche.md#dashboard) und
nennt das Datum.

Voraussetzung ist ein eingerichteter Backup-Ordner. Er entsteht als
`<postbuch.net-Wurzelverzeichnis>/_backup` unterhalb des Wurzelordners, sobald
dessen [Ordnerstruktur angelegt ist](storage-backends.md#die-ordnerstruktur).
Fehlt er, zeigt die Backup-Karte einen Hinweis und der Job bricht mit einer
Warnung im Protokoll ab.

Mit ![Sichern-Symbol](icons/play.svg) **Jetzt sichern** läuft ein einzelner
Durchgang sofort los – sinnvoll vor jedem Update und vor jedem größeren
Eingriff. Die Karte zeigt dabei an, dass die Sicherung läuft, und nennt am Ende
den Dateinamen.

Selbst ausgelöste Sicherungen – der Knopf ![Sichern-Symbol](icons/play.svg)
**Jetzt sichern** und die Zwangssicherung vor einem Restore – landen im
Unterordner `<postbuch.net-Wurzelverzeichnis>/_backup/user`. Sie sind damit von
der automatischen Ausdünnung ausgenommen: postbuch.net löscht sie nie. Wer dort
aufräumen will, tut das selbst in der Dateiablage.

### Was ein Lauf erzeugt

Pro Durchgang entstehen **zwei** Dateien – bei den automatischen Läufen direkt
in `<postbuch.net-Wurzelverzeichnis>/_backup`, bei den selbst ausgelösten in
`<postbuch.net-Wurzelverzeichnis>/_backup/user`:

| Datei                                         | Format                                            | Zweck                                       |
| --------------------------------------------- | ------------------------------------------------- | ------------------------------------------- |
| `postbuch_<zeitstempel>_v<version>.pgdump.gz` | `pg_dump -F c`, gzip                              | Wiederherstellung über die Weboberfläche    |
| `postbuch_<zeitstempel>_v<version>.sql.gz`    | `pg_dump -F p --create --clean --if-exists`, gzip | Rückfallebene für die Handarbeit mit `psql` |

Die App-Version steht im Dateinamen, damit sie auch an einer einzeln kopierten
Datei ablesbar bleibt. Zusätzlich schreibt postbuch.net **vor** dem Dump eine
Herkunftszeile in die Datenbank: App-Version, SHA-256 des Schemas und
PostgreSQL-Version. Dadurch reist diese Auskunft im Dump mit und steht auch dann
zur Verfügung, wenn die Datei umbenannt wurde.

### Aufbewahrung

Nach jedem erfolgreichen Lauf greift eine gestaffelte Retention-Regel:

- **0–6 Tage:** alle erfolgreichen Backup-Stände,
- **7–30 Tage:** der neueste Stand jeder ISO-Kalenderwoche,
- **31–365 Tage:** der neueste Stand jedes Kalendermonats,
- **älter als 365 Tage:** der neueste Stand jedes Kalenderhalbjahrs – ohne
  zeitliches Enddatum.

Die Regel betrifft ausschließlich die automatischen Läufe direkt in
`<postbuch.net-Wurzelverzeichnis>/_backup`. Der Unterordner
`<postbuch.net-Wurzelverzeichnis>/_backup/user` mit den selbst ausgelösten
Sicherungen wird dabei nicht betreten – dort wird nichts gelöscht, egal wie alt
es ist. Mehrere automatische Läufe am selben Tag bleiben in den ersten sieben
Kalendertagen vollständig erhalten. Entschieden wird anhand der
`.pgdump.gz`-Dateien; der zugehörige SQL-Dump wird immer synchron mitgelöscht.

Praktisch heißt das: Auch ein Fehler, der erst nach mehreren Jahren auffällt,
kann noch über einen Halbjahresstand erreichbar sein. Je älter der benötigte
Stand ist, desto gröber ist allerdings das verfügbare Zeitraster.

### Backup-Verschlüsselung

Datenbank-Backups werden standardmäßig verschlüsselt: Jede Sicherung wird mit
einem Passwort (AES-256-GCM) verschlüsselt, bevor sie in die Dateiablage
geschrieben wird. Das Passwort legst du im Einrichtungsassistenten im Tab
„Backup" fest; der Assistent gilt erst als abgeschlossen, wenn dort entweder ein
Passwort gesetzt oder – nach ausdrücklicher Warnung – bewusst auf
Verschlüsselung verzichtet wurde. Später verwaltest du sie unter
![Schlüssel-Symbol](icons/key-round.svg) **Einstellungen → Backup →
Backup-Verschlüsselung**. Wird sie dort erst nachträglich eingeschaltet, werden
bereits vorhandene Backup-Dateien **nicht** nachträglich verschlüsselt.

#### Wie das technisch funktioniert

- Jede Instanz erzeugt beim ersten Aktivieren genau einen **Daten-Schlüssel
  (DEK)**, mit dem alle verschlüsselten Backups tatsächlich verschlüsselt
  werden. Das eingegebene Passwort verschlüsselt nicht die Datei selbst,
  sondern nur diesen DEK („Envelope Encryption“). Der DEK bleibt danach für
  immer derselbe – bei jedem Passwortwechsel und auch, wenn die
  Verschlüsselung ab- und wieder eingeschaltet wird.
- Die Instanz führt einen **Schlüsselbund**: den aktuellen DEK und jeden
  weiteren, der ihr je begegnet ist, etwa aus einem eingespielten Backup einer
  anderen Instanz. Ein Backup, dessen DEK im Schlüsselbund steht, öffnet
  postbuch.net beim Wiederherstellen ohne jede Passworteingabe.
- Der verpackte DEK steckt zusätzlich an zwei Stellen in der Dateiablage:
  - **im Kopf jeder einzelnen Backup-Datei**, verpackt mit dem Passwort, das
    beim Erstellen dieser Datei gültig war. Dieser Kopf wird nie nachträglich
    verändert.
  - **in der Schlüsseldatei `schluessel.json`** im Backup-Ordner
    `<postbuch.net-Wurzelverzeichnis>/_backup`. Sie enthält den gesamten
    Schlüsselbund, verpackt mit dem jeweils _aktuellen_ Passwort. Wer die
    Schlüsseldatei und das aktuelle Passwort hat, öffnet damit jedes Backup
    der Instanz – auch ohne laufende Instanz. Es gibt bewusst keine eigene
    Schlüsseldatei pro Backup, nur diese eine gemeinsame.
- Die Schlüsseldatei wird bei jeder Passwortänderung neu geschrieben und vor
  jedem Backup sowie bei jedem App-Start abgeglichen. So steht sie auch nach
  einer Wiederherstellung oder einem Wechsel der Dateiablage im Backup-Ordner
  des aktiven Speichers. Einträge, die sich mit dem aktuellen Passwort nicht
  öffnen lassen, verwirft postbuch.net dabei nie; sie bleiben mit ihrem
  eigenen Passwort erhalten.
- Am Dateianfang steht bei einer verschlüsselten Sicherung statt der
  gzip-Kennung die Kennung `PBE1`. Unverschlüsselte Backups bleiben normale
  `.gz`-Dateien und laufen unverändert durch jeden Restore-Weg – alte Backups
  sind von einer nachträglich aktivierten Verschlüsselung nicht betroffen.

#### Passwort ändern

Ein Passwortwechsel (dieselbe Karte, „Passwort ändern“) berechnet den DEK nicht
neu – er wird nur neu verpackt, in `schluessel.json` und in den Einstellungen
dieser Instanz. Der Kopf bereits bestehender Backup-Dateien bleibt dabei
unangetastet und damit an das damalige Passwort gebunden.

Praktisch bedeutet das: Zusammen mit der Schlüsseldatei genügt immer das
**aktuelle** Passwort. Nur wer eine einzelne ältere Backup-Datei ohne
Schlüsseldatei und ohne laufende Instanz öffnen muss, braucht das Passwort, das
beim Erstellen dieser Datei gültig war. Die Karte weist beim Ändern darauf hin.

#### Welches Passwort wann genügt

| Situation | Was nötig ist |
|---|---|
| Wiederherstellen in der laufenden Instanz, die das Backup erstellt hat | nichts – der Schlüsselbund öffnet es |
| Wiederherstellen in einer anderen oder frisch installierten Instanz, deren Dateiablage den Backup-Ordner mit `schluessel.json` enthält | das aktuelle Passwort |
| Neuaufsetzen über `/setup/restore` | das aktuelle Passwort **und** die Schlüsseldatei – oder das beim Erstellen gültige Passwort allein |
| Kommandozeile ohne jede Instanz | wie beim Neuaufsetzen |

> [!WARNING]
>
> Es gibt **keinen Zurücksetzen-Mechanismus**. Wer ein Passwort verliert und
> weder eine laufende Instanz mit passendem Schlüsselbund noch die
> Schlüsseldatei mit dem passenden aktuellen Passwort zur Hand hat, kann die
> betroffenen verschlüsselten Backups nicht mehr öffnen. Notiere dir jedes
> gesetzte Passwort sofort in einem Passwortmanager und sichere
> `schluessel.json` zusammen mit den Backups. Solange die Instanz noch läuft,
> lässt sich das aktuell gültige Passwort über
> ![Schlüssel-Symbol](icons/key-round.svg) **Einstellungen → Backup → Passwort
> anzeigen** erneut einsehen – zur Bestätigung ist dabei das Admin-Passwort
> erneut einzugeben. Ein bereits gewechseltes, altes Passwort zeigt
> postbuch.net dabei nicht mehr an.

#### Ohne Verschlüsselung

Verschlüsselung lässt sich sowohl im Einrichtungsassistenten als auch später in
den Einstellungen ausdrücklich ablehnen bzw. wieder abschalten – jeweils erst
nach einer Bestätigung, dass Backups dann unverschlüsselt in der Dateiablage liegen.
Solche Backups enthalten keine Zugangsdaten (siehe
[Was im Dump steht](#was-im-dump-steht)). Das ist jederzeit nachholbar, ändert
aber nichts an bereits geschriebenen Dateien. Beim Abschalten bleiben Schlüsselbund, Passwort und Schlüsseldatei
erhalten: Bereits verschlüsselte Backups lassen sich weiter wiederherstellen,
und beim Wiedereinschalten verwendet postbuch.net denselben DEK weiter.

---

## Wiederherstellen

> **Ein Restore ist nicht umkehrbar.** Alles, was nach dem Zeitpunkt des Backups
> entstanden ist, ist danach weg.

Deshalb steht vor jeder Wiederherstellung über die Oberfläche eine
**Zwangssicherung**: Der Bestätigungsdialog verlangt zuerst einen Klick auf
![Start-Symbol](icons/play.svg) **Sicherung starten**, sichert damit den
_aktuellen_ Stand nach `<postbuch.net-Wurzelverzeichnis>/_backup/user` und gibt
das Wiederherstellen erst frei, wenn dieser Lauf durch ist. Solange er läuft,
bleibt der Knopf gesperrt – das Abwarten gehört dazu.

Schlägt die Sicherung fehl, nennt der Dialog den Fehler und bietet zwei Wege:
den Lauf erneut versuchen oder – nach ausdrücklicher Warnung – mit
![Wiederherstellen-Symbol](icons/rotate-ccw.svg) **Ohne Sicherung
wiederherstellen** trotzdem fortfahren. Dann gibt es keinen Rückweg: Der
aktuelle Datenbestand wird überschrieben und ist verloren. Dieser Fall wird im
Protokoll festgehalten.

### Aus der Liste

Die Karte ![Backup-Symbol](icons/archive.svg) **Verfügbare Backups** zeigt alle
`.pgdump.gz`-Dateien aus dem Backup-Ordner, gruppiert nach _Diese Woche_ /
_Diesen Monat_ / _Dieses Jahr_ / _Älter_. Jede Zeile nennt Dateiname,
App-Version, die ersten Stellen des Schema-Fingerabdrucks, Zeitpunkt und Größe.
Die Liste umfasst beide Ordner: Selbst ausgelöste Sicherungen aus
`<postbuch.net-Wurzelverzeichnis>/_backup/user` stehen zwischen den
automatischen und tragen die Markierung **Von Hand**.

Verschlüsselte Backups tragen zusätzlich die Markierung **Verschlüsselt**,
soweit die Datenbank ihren Backup-Eintrag kennt. Beim Wiederherstellen öffnet
postbuch.net ein verschlüsseltes Backup zuerst mit dem Schlüsselbund der
Instanz – im Normalfall ist dafür gar keine Eingabe nötig. Kennt die Instanz
den Schlüssel nicht, blendet der Dialog ein Feld **Backup-Passwort** ein, und
derselbe Knopf versucht es erneut – die bereits gelaufene Zwangssicherung gilt
dabei weiter. Angenommen wird das beim Erstellen der Datei gültige Passwort
oder das aktuelle Passwort zur Schlüsseldatei im Backup-Ordner. Ein falsches
Passwort meldet der Dialog sofort zurück; nach zehn Fehlversuchen innerhalb von
fünf Minuten sperrt postbuch.net weitere Versuche kurzzeitig.

Stammt ein Backup aus einer **neueren** App-Version als der installierten, warnt
der Bestätigungsdialog. In dem Fall zuerst postbuch.net aktualisieren, dann
einspielen – ein älteres Schema kann die neueren Daten nicht bedienen.

#### Was beim Einspielen passiert

Der eigentliche Restore läuft in **einer einzigen Transaktion**: das Schema
`postbuch` wird verworfen, der Dump eingespielt, alles zusammen bestätigt.
Die Backup-Verschlüsselung dreht ein Restore dabei nicht zurück: Schalter,
Passwort und DEK der laufenden Instanz bleiben stehen, weil sie zur
Schlüsseldatei in der Dateiablage passen. Die Schlüssel aus dem eingespielten
Stand kommen zusätzlich in den Schlüsselbund.
Enthält das Backup keine Zugangsdaten, weil es unverschlüsselt ist, behält die
Instanz ihre eigenen: Ablage, KI und Tokens funktionieren nach dem Restore
weiter. Zugangsdaten, die ein Backup mitbringt, gelten dagegen wie gesichert.
Basisadresse, DuckDNS-Domain und Port der Weboberfläche gehören zu diesem
Rechner und bleiben immer die der laufenden Instanz – auch wenn die Sicherung
von einem anderen System stammt. Was die Instanz davon nicht eingerichtet hat,
übernimmt sie auch nicht aus der Sicherung; eine fehlende Basisadresse kommt aus
`APP_BASE_URL` der Installation. Lief das gesicherte System unter einer
DuckDNS-Adresse, bietet der Hinweis nach dem Einspielen an, sie zu übernehmen
(siehe [Selbstprüfung](#nach-dem-einspielen-selbstprüfung)).
Enthält die Datei gar keinen postbuch.net-Datenbestand (etwa ein leerer Dump oder
der einer anderen Anwendung), bricht das Einspielen mit einer Meldung ab.
Bricht irgendein Schritt ab, rollt PostgreSQL komplett zurück und die Datenbank
steht unverändert da. Danach beendet sich der App-Container absichtlich und wird
von Docker neu gestartet, damit Verbindungen, Sitzungen und Zwischenspeicher
sauber sind. Alle Web-Sitzungen, auch die eigene, sind danach beendet. Die
Oberfläche wartet währenddessen auf die App und leitet anschließend zur
Anmeldung. Meldet sich die App nach zwei Minuten noch nicht zurück, zeigt der
Dialog **Erneut prüfen** und **Zur Anmeldung** und lässt sich schließen.

Läuft beim Einspielen gerade der Aufbau des Hilfekorpus, hält postbuch.net ihn
vorher an. Beim Neustart erkennt postbuch.net den absichtlich leeren
Hilfekorpus und baut ihn mit dem wiederhergestellten Embedding-Provider
automatisch neu auf. Bis der Lauf abgeschlossen ist, bleibt die lokale
Textsuche der Hilfe verfügbar. Weil kein alter Hilfekorpus im Backup steckt,
werden dabei alle Hilfeabschnitte neu eingebettet; je nach Provider können
dafür geringe Nutzungskosten entstehen.

### Aus einer lokalen Datei

Die Karte ![Upload-Symbol](icons/upload.svg) **Lokales Backup einspielen** nimmt
eine `.pgdump.gz` vom eigenen Rechner entgegen – für den Fall, dass die Dateiablage
gerade nicht erreichbar ist oder das Backup von einer anderen Instanz stammt.
Die Datei wird auf ihre gzip-Kennung **oder** ihre Verschlüsselungskennung
geprüft, das Größenlimit liegt bei 500 MB; ab da ist der Ablauf identisch – samt
vorgeschalteter Zwangssicherung und, falls der Schlüsselbund die Datei nicht
öffnet, der Passwortabfrage. Das gilt auch für eine frisch installierte
Instanz: Ist die Dateiablage mit dem alten Backup-Ordner verbunden, genügt das
aktuelle Passwort, weil postbuch.net die Schlüsseldatei dort selbst findet.

### Beim Neuaufsetzen

Wird eine Instanz frisch installiert oder neu aufgesetzt, fragt `install.sh`
nach der Betriebsart ausdrücklich **„Backup einspielen? [j/n]"**. Bei _j_ legt der Installer das
Admin-Passwort neu fest und spielt die Sicherung nach dem Start gleich selbst ein:

- Hat er die Sicherung in einem weiterverwendeten Ablageordner gefunden
  (Betriebsart **Komplett lokal**, siehe
  [Installation](installation.md#komplett-lokal)), nennt er sie mit Datum und
  fragt, ob er sie einspielen soll. Mit _n_ geht es zur nächsten Frage.
- Sonst fragt er nach dem Pfad zur Sicherungsdatei. Unter Windows geht auch ein
  Windows-Pfad wie `C:\Users\…\postbuch_….pgdump.gz`.
- Ist die Sicherung verschlüsselt, fragt er das Backup-Passwort ab und prüft
  es. Bei einem falschen Passwort fragt er erneut, so oft wie nötig; nach
  mehreren Fehlversuchen kurz hintereinander bittet er um eine kurze Pause. Bei einer
  Sicherung aus dem Ablageordner nimmt postbuch.net die `schluessel.json` aus
  demselben Ordner `_backup` selbst mit.

Eine leere Eingabe beim Pfad oder beim Passwort verschiebt das Einspielen in
den Browser. Dann blendet der Installer die Adresse ein, unter Windows öffnet
sie sich gleich im Browser:

```
http://<server>:3420/setup/restore
```

Eine gefundene Sicherung steht dort oben mit dem Knopf **Diese Sicherung
einspielen**; ist sie verschlüsselt, steht das Feld **Backup-Passwort** direkt
darüber. Eine andere Datei lässt sich darunter trotzdem hochladen. Das
Adminpasswort ist in beiden Fällen nötig.

Diese Seite existiert nur, solange die Wiederherstellung aussteht; danach
verschwindet sie. Sie ist mit dem Admin-Passwort aus der `.env` geschützt und
begrenzt Fehlversuche. Nach erfolgreichem Einspielen werden alle im Dump
enthaltenen Sitzungen verworfen und das Sitzungsgeheimnis der neuen Instanz
gesetzt – angemeldet wird sich also mit dem Passwort, das beim Installieren
vergeben wurde, nicht mit dem der alten Instanz.

#### Zugangsdaten und verschlüsselte Backups

Ein unverschlüsseltes Backup bringt keine Zugangsdaten mit. Die neue Instanz
behält dann ihre eigenen Tokens; Dateiablage, KI-Schlüssel und Discord werden
danach in den Einstellungen neu hinterlegt bzw. neu verbunden. Kopierte
Webhook-URLs und Scanner-Kurzbefehle der alten Instanz gelten nicht mehr, und
Push-Mitteilungen werden auf jedem Gerät neu eingeschaltet.

Ist das eingespielte Backup verschlüsselt, blendet die Seite zusätzlich ein Feld
**Backup-Passwort** und die Auswahl **Schlüsseldatei (optional)** ein und
begrenzt die Fehlversuche beim Backup-Passwort eigenständig, unabhängig vom
Admin-Passwort. Die Seite läuft, bevor die Dateiablage verbunden ist; die
Schlüsseldatei wird deshalb von Hand mitgegeben. Zwei Wege führen zum Ziel:

- **Aktuelles Passwort und Schlüsseldatei:** `schluessel.json` aus dem
  Backup-Ordner `<postbuch.net-Wurzelverzeichnis>/_backup` herunterladen, auf
  der Seite auswählen und das zuletzt gesetzte Backup-Passwort eingeben. Das
  funktioniert für jedes Backup der alten Instanz, egal wie oft das Passwort
  seither gewechselt wurde.
- **Passwort zum Erstellungszeitpunkt:** das Passwort, das beim Erstellen genau
  dieser Datei gültig war – ohne Schlüsseldatei.

Die Schlüsseldatei darf höchstens 6 KB groß sein; eine echte `schluessel.json`
bleibt weit darunter. Nach dem Einspielen übernimmt die neue Instanz den
Schlüsselbund aus dem Backup und alle Schlüssel der mitgegebenen
Schlüsseldatei.

Hier gibt es keine Zwangssicherung – die Instanz ist frisch, es existiert noch
kein Stand, den man sichern könnte. Nach dem Einspielen wartet die Seite auf
den Neustart und leitet zur Anmeldung. Dauert der Neustart länger als zwei
Minuten, bietet sie **Erneut prüfen** und **Zur Anmeldung** an.

Soll doch kein Backup eingespielt werden, führt **Ohne Backup neu einrichten**
unten auf der Seite zurück in den normalen Ablauf. Auch dafür ist das
Admin-Passwort nötig. Der Knopf funktioniert nur, solange die Datenbank noch
keine Dokumente enthält. Danach verschwindet `/setup/restore`, und nach der
ersten Admin-Anmeldung startet der
[Einrichtungsassistent](installation.md#der-einrichtungsassistent).

Das ist der saubere Weg für einen Serverwechsel: neue Maschine, Installer,
Backup einspielen, Dateiablage verbinden.

### Nach dem Einspielen: Selbstprüfung

Vor jedem Backup hält postbuch.net in der Datenbank fest, auf welchem System es
entsteht: welche Dateiablage aktiv ist, ob ein Ablageordner auf dem Rechner
eingerichtet ist und welche Dienste laufen (lokale KI samt Modell, eingebauter
Embedding-Dienst, Scanner, HTTPS über DuckDNS). Dieses Profil reist im Backup
mit, verschlüsselt wie unverschlüsselt. Backups aus Versionen vor 3.0 haben es
noch nicht. Ist darin ein Scanner eingetragen, schaltet postbuch.net den
Scanner-Dienst nach dem Einspielen trotzdem selbst ein.

Nach jedem Restore – aus der Liste, aus einer lokalen Datei oder beim
Neuaufsetzen – vergleicht postbuch.net das gesicherte Profil mit dem System,
auf dem das Backup jetzt läuft, und prüft zusätzlich die Pflichtpunkte des
[Einrichtungsassistenten](installation.md#der-einrichtungsassistent)
(Ablage erreichbar, KI eingerichtet usw.):

- **Ist eine Pflichtprüfung rot,** öffnet sich bei der ersten
  Admin-Anmeldung nach dem Restore einmalig der Einrichtungsassistent. Im
  Schritt **Willkommen** steht jede rote Prüfung mit ihrem Befund und einem
  Link zum Schritt, in dem sie behoben wird, dazu alles, was vom gesicherten
  System abweicht.
- **Auf dem Dashboard** steht für Admins die Karte **Nach der
  Wiederherstellung noch zu prüfen**, sobald etwas vom gesicherten System
  abweicht. Sie nennt auch die roten Pflichtprüfungen und bleibt, bis der
  Assistent abgeschlossen oder die Karte mit **Erledigt – Hinweis ausblenden**
  quittiert ist.
- **Weicht nichts vom gesicherten System ab,** zeigt das Dashboard keine
  Karte – auch dann nicht, wenn eine Pflichtprüfung dort schon rot war.

Was im gesicherten System schon entschieden war, bleibt nach dem Restore
entschieden: Die Backup-Einstellungen gelten als bewusst gewählt, ein
abgeschlossener Assistent bleibt abgeschlossen, bestandene Tests von Ablage
und KI gelten weiter.

Erkannt werden:

| Abweichung | Was zu tun ist |
|---|---|
| Das Backup nutzte einen Ablageordner auf dem Rechner, hier ist keiner festgelegt | Den Ordner mit den Originalen herüberkopieren und unter **Ablage** festlegen – ohne Host-Agent per Installer, Betriebsart **Komplett lokal**, mit demselben Ordner |
| Im festgelegten Ablageordner fehlen die Dateien der Dokumente, etwa weil die Sicherung in einen neuen, leeren Ordner eingespielt wurde | Den Ordner mit den Originalen in diesen Ordner kopieren oder ihn unter **Ablage** als Ablageordner festlegen. Bis dahin lassen sich die Dokumente nicht öffnen; ihre Verknüpfungen bleiben erhalten |
| Dieses System hat einen Ablageordner, das gesicherte System hatte keinen und nutzte OneDrive oder Nextcloud | Optional: mit **Umzug vorbereiten** alle Dokumente per [Ablage-Umzug](storage-backends.md#umzug-zwischen-den-dateiablagen) in den Ordner auf diesem Rechner kopieren |
| Lokale KI oder Embedding-Dienst liefen im gesicherten System, hier nicht | Auf geeigneter Hardware unter **Einstellungen → KI** in den Karten [Lokale KI](ki-provider.md#eingebaute-lokale-ki) und **Embeddings** einschalten. Wenn die lokale KI auf diesem Rechner nicht läuft, im Assistenten unter **KI** einen erreichbaren Anbieter einrichten und dessen Modelle den Aufgaben zuordnen |
| Der Scanner-Dienst lief im gesicherten System, hier nicht | Nichts: postbuch.net schaltet ihn nach dem Einspielen selbst wieder ein, die Einstellungen des Scanners kommen aus der Sicherung. Der Hinweis bleibt nur stehen, wenn das scheitert; den Stand zeigt [Einstellungen → Stack](betrieb-troubleshooting.md#der-stack) |
| HTTPS lief im gesicherten System, hier nicht, und die DuckDNS-Adresse ist dieselbe | Im Assistenten unter **Instanz** einrichten |
| Das gesicherte System war unter einer DuckDNS-Adresse mit HTTPS erreichbar, die dieses System nicht nutzt | Ein einziger Hinweis **HTTPS-Adresse … übernehmen?**, auch wenn HTTPS hier noch gar nicht läuft. Mit **Adresse übernehmen** öffnet sich im Assistenten unter **Instanz** das Feld **TLS über DuckDNS** mit der bisherigen Domain. Das DuckDNS-Token steht nicht in der Sicherung: Es steht auf duckdns.org nach der Anmeldung oben auf der Seite. Den alten Rechner vorher abschalten oder dort HTTPS abschalten. Nach **TLS aktivieren** trägt postbuch.net die [Heimnetz-Adresse dieses Rechners](installation.md#neue-heimnetz-adresse-des-rechners) selbst bei DuckDNS ein |
| Der Host-Agent meldet sich nicht | Installer erneut ausführen (**Update**); ohne Agent lassen sich die Dienste nicht vergleichen |
| Zugangsdaten, die im gesicherten System eingetragen waren, fehlen hier (OneDrive-Anmeldung, Nextcloud-App-Passwort, KI-Schlüssel, Discord) – typisch nach einem unverschlüsselten Backup | Mit **Neu eintragen** im Assistenten unter **Ablage** bzw. **KI** neu eintragen und testen, Discord unter Einstellungen → Benachrichtigungen |

Das Profil nennt nur, welche Zugangsdaten eingetragen waren, nie ihre Werte.
Backups aus Versionen vor der Selbstprüfung enthalten kein Profil. Dann prüft
postbuch.net nur die Pflichtpunkte und die DuckDNS-Adresse.

### Zwischen „Komplett lokal“ und „Klassisch“

Ein Backup bringt die Einstellungen der alten Instanz vollständig mit,
darunter die gewählte Dateiablage und die KI-Anbieter. Die
[Betriebsart](installation.md#komplett-lokal), die der Installer anbietet, gilt
nur für eine leere Instanz; ein eingespieltes Backup hat Vorrang.

- **Backup einer klassischen Instanz auf einem PC mit „Komplett lokal“:**
  Die Dokumente bleiben in OneDrive bzw. Nextcloud und sind nach dem Verbinden
  wieder da. Der lokale Ablageordner bleibt zunächst ungenutzt; die
  [Selbstprüfung](#nach-dem-einspielen-selbstprüfung) bietet an, die Dokumente
  per Ablage-Umzug dorthin zu kopieren. Die eingebaute lokale KI
  lässt sich unter [Einstellungen → KI → Lokale KI](ki-provider.md#eingebaute-lokale-ki)
  einschalten und den Modellklassen zuordnen.
- **Ablage auf einem Rechner an einen anderen Rechner umziehen**, etwa vom
  Windows-PC auf einen Raspberry Pi: Den ganzen Ablageordner samt `_backup` auf
  den neuen Rechner kopieren und dort den Installer starten. Bei
  „Backup einspielen?“ **n** antworten, als Betriebsart **Komplett lokal**
  wählen und als Ablageordner den kopierten Ordner angeben. Der Installer
  erkennt die Ablage und bietet an, sie
  [weiterzuverwenden und die neueste Sicherung daraus einzuspielen](installation.md#komplett-lokal).
  Hat der neue Rechner keine passende Grafikkarte, lehnst du die lokale KI ab
  und wählst danach unter `Einstellungen → KI` einen anderen Anbieter; erst
  dann werden neue Dokumente verarbeitet.
- Spielst du das Backup einer Instanz mit lokaler Ablage dagegen in eine
  Installation ohne Ablageordner ein, geht nichts verloren, aber die Dokumente
  lassen sich nicht öffnen, und neue können nicht abgelegt werden. Die
  Selbstprüfung meldet das nach dem Restore. Installiere dann neu wie im
  vorigen Punkt.

### Von Hand

Der SQL-Dump ist der Ausweg, wenn die Weboberfläche nicht mehr startet:

```bash
gunzip -c postbuch_<zeitstempel>_v<version>.sql.gz | psql -h <host> -U <user> postgres
```

Er enthält `CREATE DATABASE` und die passenden `DROP`-Anweisungen und wird
deshalb gegen die Datenbank `postgres` eingespielt, nicht gegen `postbuch`.

> [!IMPORTANT]
>
> Bei aktiver Backup-Verschlüsselung ist auch dieser SQL-Dump verschlüsselt –
> `gunzip` schlägt dann auf der rohen Datei fehl. Vorher entschlüsseln, wie im
> nächsten Abschnitt beschrieben.

#### Verschlüsselte Datei auf der Kommandozeile entschlüsseln

Das App-Image enthält ein Werkzeug, das eine verschlüsselte `.sql.gz` oder
`.pgdump.gz` in die normale gzip-Datei zurückverwandelt. Es liest die Datei von
der Standardeingabe und schreibt das Ergebnis auf die Standardausgabe. Passwort
und Schlüsseldatei übergibt es nur über Umgebungsvariablen, damit sie weder in
der Prozessliste noch in der Shell-Historie landen.

Im Installationsverzeichnis, bei laufendem Stack:

```bash
read -rs BACKUP_PASSWORT && export BACKUP_PASSWORT
docker compose exec -T -e BACKUP_PASSWORT app \
  node src/cli/backup-entschluesseln.js \
  < postbuch_<zeitstempel>_v<version>.sql.gz > klartext.sql.gz
```

Mit dem aktuellen Passwort zusätzlich die Schlüsseldatei mitgeben:

```bash
export BACKUP_SCHLUESSELDATEI="$(cat schluessel.json)"
docker compose exec -T -e BACKUP_PASSWORT -e BACKUP_SCHLUESSELDATEI app \
  node src/cli/backup-entschluesseln.js < backup.sql.gz > klartext.sql.gz
```

Startet der App-Container nicht mehr, läuft das Werkzeug auch in einem
Einmal-Container desselben Images:
`docker compose run --rm --no-deps -T --entrypoint node -e BACKUP_PASSWORT app src/cli/backup-entschluesseln.js < backup.sql.gz > klartext.sql.gz`.

Rückgabewert `0` heißt entschlüsselt (oder war gar nicht verschlüsselt), `2`
heißt, das Passwort passt nicht. Danach `unset BACKUP_PASSWORT
BACKUP_SCHLUESSELDATEI`. Die Klartextdatei enthält alle Zugangsdaten
unverschlüsselt und gehört nach dem Einspielen gelöscht.

---

## Teil 2 – Die Dokumente sichern

Die Originale liegen ausschließlich in deiner Dateiablage. Für ihre Sicherung ist
postbuch.net nicht zuständig – und kann es auch nicht sein: es hat dort keinen
zweiten Speicherort, den es beschreiben dürfte.

### Warum die Cloud allein kein Backup ist

Ein Cloud-Speicher schützt gegen einen Festplattendefekt, aber nicht gegen die
Fälle, die tatsächlich eintreten: eine versehentliche Löschung, ein
Verschlüsselungstrojaner auf dem synchronisierenden PC, ein gesperrtes Konto.
Synchronisation ist keine Kopie, sondern eine Replikation – auch von Schäden.
Auch der
[postbuch.net-Papierkorb `<postbuch.net-Wurzelverzeichnis>/_trash`](storage-backends.md#der-postbuchnet-papierkorb)
ist kein Backup. Er wird zwar weder von postbuch.net noch von OneDrive oder
Nextcloud automatisch geleert, liegt aber in derselben synchronisierten Dateiablage
und schützt deshalb nicht vor Kontoverlust, Verschlüsselung oder einem
versehentlichen Löschen des gesamten Wurzelordners.

### Bei einem Ordner auf diesem Rechner

Liegt die Ablage in einem [Ordner auf dem Rechner](storage-backends.md#ordner-auf-diesem-rechner),
liegen Originale und Datenbank-Sicherungen (`_backup`) auf derselben Platte.
Fällt sie aus oder trifft ein Verschlüsselungstrojaner den PC, ist beides weg.
Die Schritte 1 und 2 unten entfallen dann; nimm den ganzen Ablageordner direkt
in ein Backup auf einem **anderen** Datenträger oder in einer Cloud deiner Wahl
auf, mit Versionsständen und automatisch, etwa mit dem Dateiversionsverlauf von
Windows auf eine externe Platte. Für Schritt 4 und die Nebenwirkungen unten gilt
dasselbe.

### Der empfohlene Weg

Eine vollständige, offline verfügbare Kopie auf einem Desktop-PC, die vom
normalen PC-Backup miterfasst wird. Vier Schritte:

**1. Cloud-Client auf einem Desktop-PC einrichten.** Für OneDrive der
mitgelieferte Client von Windows bzw. macOS, für einen WebDAV-Speicher der
Nextcloud- oder ownCloud-Desktop-Client. Angemeldet wird sich mit dem Konto, in
dem der postbuch.net-Wurzelordner liegt. Es genügt, genau diesen Wurzelordner zu
synchronisieren.

**2. Den Ordner dauerhaft offline verfügbar machen.** Beide Client-Familien
laden standardmäßig nur Platzhalter herunter – die Datei erscheint im Explorer,
liegt aber nicht auf der Platte. Ein Backup solcher Platzhalter sichert nichts.

| Client                     | Einstellung                                                                                                 |
| -------------------------- | ----------------------------------------------------------------------------------------------------------- |
| OneDrive (Windows/macOS)   | Rechtsklick auf den Wurzelordner → **Immer auf diesem Gerät behalten**                                      |
| Nextcloud/ownCloud Desktop | **Virtuelle Dateien** für diesen Ordner deaktivieren bzw. den Ordner als normale Synchronisation einrichten |

Danach prüfen: Die Ordnergröße im Dateimanager muss ungefähr dem Belegungsstand
in der Cloud entsprechen. Stimmt sie nicht, sind noch Platzhalter im Spiel.

**3. Diesen Ordner in das PC-Backup aufnehmen.** Welches Werkzeug –
Dateiversionsverlauf, Time Machine, Duplicati, Veeam Agent, Restic – ist
zweitrangig; entscheidend sind drei Eigenschaften: das Ziel ist **nicht**
derselbe Cloud-Speicher, es gibt **Versionsstände** (nicht nur eine gespiegelte
Kopie), und das Backup läuft **automatisch**. Die Aufbewahrung sollte mindestens
so weit reichen wie die der Datenbank-Backups – sonst gibt es Datenbankstände,
zu denen die passenden Dateien fehlen.

**4. Einmal einen Rückweg proben.** Eine einzelne PDF aus dem Backup zurückholen
und öffnen. Ein Backup, aus dem noch nie etwas zurückgeholt wurde, ist eine
Vermutung.

### Zwei Nebenwirkungen

Der Ordner `<postbuch.net-Wurzelverzeichnis>/_backup` liegt innerhalb des
Wurzelordners. Die Datenbank-Dumps werden also automatisch mitgesichert –
praktisch, aber es bedeutet auch: **die lokale Kopie enthält alle
Dokumentendaten**, mit aktiver Backup-Verschlüsselung samt der Zugangsdaten
verschlüsselt, ohne sie im Klartext und ohne Zugangsdaten. Das Ziel des
PC-Backups gehört verschlüsselt, und der
externe Datenträger gehört nicht offen herumliegend angeschlossen.

Der zweite Punkt ist die Serverdatei **`.env`**. Sie steht in keinem Dump und
enthält Datenbankpasswort, Sitzungsgeheimnis und Admin-Passwort. Sie muss nicht
mitgesichert werden – beim Neuaufsetzen erzeugt der Installer alle Werte neu –,
aber das Admin-Passwort gehört in einen Passwortmanager, sonst steht man beim
Wiederaufbau vor der eigenen Anmeldemaske.

---

## Der Ernstfall

Ein vollständiger Wiederaufbau in der Reihenfolge, in der er funktioniert:

1. **Server aufsetzen**, `install.sh` ausführen, bei „Backup einspielen?" _j_
   antworten und ein Admin-Passwort vergeben.
2. **Datenbank-Dump einspielen** über `/setup/restore`. War der Dump
   verschlüsselt, das zuletzt gesetzte Backup-Passwort und `schluessel.json`
   aus dem Backup-Ordner bereithalten – oder das beim Erstellen gültige
   Passwort (siehe [Beim Neuaufsetzen](#beim-neuaufsetzen)).
3. **Dateiablage verbinden** – ein verschlüsselter Dump bringt die Zugangsdaten
   mit, bei OneDrive kann je nach Alter des Backups eine neue Anmeldung nötig
   sein. Nach einem unverschlüsselten Dump werden Dateiablage und KI-Schlüssel
   neu eingetragen. Codes aus der Authenticator-App gelten dann nicht mehr:
   Wer einen zweiten Faktor eingerichtet hatte, meldet sich mit einem
   Wiederherstellungscode an und richtet ihn unter **Persönlich** neu ein; für
   den Administrator gibt es zusätzlich den
   [Notschalter](sicherheit.md#notschalter-für-den-administrator).
4. **Dokumente prüfen.** Sind die Originale in der Dateiablage unverändert vorhanden,
   ist man fertig.
5. Wurden die Dokumente aus einem Backup in die Dateiablage zurückgespielt, sind ihre
   Datei-Kennungen neu vergeben. Dann folgt der Lauf aus
   [Disaster Recovery: verlorene Datei-Verknüpfungen](#disaster-recovery-verlorene-datei-verknüpfungen).

Die Reihenfolge von Schritt 2 (Datenbank) und dem Zurückspielen der Dokumente in
die Dateiablage ist dabei egal – beides muss nur abgeschlossen sein, bevor der
DR-Lauf aus Schritt 5 startet. Er gleicht rein über den gespeicherten
SHA-256-Fingerabdruck ab, unabhängig davon, wann welcher Teil zurückkam.

> [!NOTE]
>
> Anders als die spätere Wiederherstellung über die Weboberfläche (Abschnitt
> [Aus der Liste](#aus-der-liste)) prüft `/setup/restore` **keine**
> Versionsangabe im Dateinamen. Ein zu einer neueren postbuch.net-Version
> gehörender Dump lässt sich hier also anstandslos in eine ältere, frisch
> installierte Version einspielen – `install.sh` installiert zwar praktisch
> immer die aktuelle Version, wer aber bewusst eine ältere Version für den
> Neuaufbau wählt, sollte vorher die im Dateinamen stehende Version des Backups
> mit der installierten vergleichen.

---

## Disaster Recovery: verlorene Datei-Verknüpfungen

postbuch.net merkt sich zu jedem Dokument die **Kennung** der Datei in der
Dateiablage, nicht ihren Pfad. Das ist im Normalbetrieb der stabilere Weg –
Verschieben und Umbenennen ändern nichts. Es hat aber einen Bruchpunkt: Wird die
Dateiablage selbst aus einem Backup zurückgespielt, vergibt der Anbieter neue
Kennungen. Die Dateien sind vollständig da, die Datenbank ist vollständig da,
aber keine Zeile findet mehr ihre Datei.

Genau dafür gibt es unter ![Einstellungen-Symbol](icons/settings.svg)
**Einstellungen → Dateiablage** die Karte
![Wiederherstellen-Symbol](icons/rotate-ccw.svg) **Disaster Recovery**.

![Einstellungen → Dateiablage, aufgeklappte Karte „Disaster Recovery" mit Fortschrittsbalken der SHA-256-Fingerabdrücke](screenshots/disaster-recovery.png)

### Fingerabdrücke – die Voraussetzung

Wiedergefunden werden kann nur, wovon ein Fingerabdruck existiert. postbuch.net
berechnet dafür laufend den SHA-256 jeder Datei und merkt sich zusätzlich
Dateinamen und Änderungszeitpunkt:

- **Wöchentlich**, sonntags um 03:00 Uhr, läuft ein Abgleich. Neu geladen und
  gehasht wird nur, was noch keinen Fingerabdruck hat oder sich seit dem letzten
  Lauf geändert hat.
- **Beim Start** stößt die App fünf Minuten nach dem Hochfahren einen Erstlauf
  an, falls Zeilen ohne Fingerabdruck existieren.
- **Fingerprint-Sync** startet den Lauf von Hand.

Der Balken in der Karte zeigt „x / y Dokumente gehasht". Steht dort **nicht**
_Vollständig_, ist der Notfallkoffer unvollständig – und der beste Zeitpunkt,
das zu bemerken, ist vor dem Notfall. Jede Zeile wird gegen ihr eigenes Backend
geprüft; ein Mischbestand aus einem laufenden Umzug ist dabei unproblematisch.

### Der Wiederherstellungslauf

Im Feld **Stamm-Ordner** steht entweder ein Pfad (etwa `postbuch`) oder eine
Element-Kennung. **Auflösen** prüft die Eingabe und zeigt den gefundenen Ordner
zur Bestätigung, erst dann startet **Recovery starten** den Lauf. Er arbeitet in
vier Phasen:

1. **Scannen** – rekursiv über alle Dateien unterhalb des Stamm-Ordners, jede
   wird heruntergeladen und gehasht. Das ist der langsame Teil und dauert je
   nach Bestand einige Minuten bis deutlich länger.
2. **Abgleich über den Fingerabdruck** – jede Datenbankzeile bekommt die Kennung
   der Datei mit passendem SHA-256.
3. **Rückfall über den Dateinamen** – für die Zeilen, die so nicht zugeordnet
   werden konnten, wird der Dateiname verglichen (Groß-/Kleinschreibung egal).
   Der Fingerabdruck wird dabei nachgetragen.
4. **Bericht** – Statistik und die Liste dessen, was offen blieb.

Der Lauf ist **auf einer intakten Dateiablage unschädlich**: korrekte Verknüpfungen
werden auf denselben Wert gesetzt, also nicht verändert. Zeilen ohne
Fingerabdruck werden nie automatisch angefasst, und bei einem Fehler bricht der
Lauf ab, statt stillschweigend weiterzulaufen. Gearbeitet wird gegen genau ein
Backend, das in der Sitzung festgehalten ist.

### Ergebnis und Handarbeit

Der Bericht zählt vier Größen: **via SHA256** und **via Dateiname**
wiederhergestellt, **unverändert** (war schon richtig) und **extra Dateien** –
Dateien in der Dateiablage, zu denen keine Datenbankzeile gehört.

Bleiben ungematchte Einträge übrig, listet die Karte sie einzeln auf. Pro Zeile
gibt es drei Möglichkeiten: eine Datei **von Hand zuweisen**, die Zeile **ohne
Verknüpfung lassen** (die Metadaten bleiben, das Original fehlt) oder den
![Löschen-Symbol](icons/trash-2.svg) **Eintrag löschen**. Die Sitzung überlebt
einen Tab-Wechsel – die Handarbeit muss nicht in einem Zug erledigt werden.

---

## Grenzen

- Ein Datenbank-Backup ohne die dazugehörigen Dateien stellt Metadaten wieder
  her, keine Dokumente. Die Aufbewahrungszeiträume beider Teile sollten deshalb
  zusammenpassen.
- Ein Backup aus einer neueren App-Version wird zwar angezeigt und der Dialog
  warnt davor, aber er blockiert nicht. Vor dem Einspielen aktualisieren. Der
  umgekehrte Weg ist unkritisch: das Schema wird beim Start der App ohnehin auf
  den aktuellen Stand gebracht.
- Der Zwischenspeicher der Dokumentinhalte (`post_files`) ist absichtlich nicht
  im Dump. Er baut sich beim ersten Zugriff neu auf; der erste Aufruf eines
  Dokuments nach einem Restore dauert deshalb länger.
- Die Weboberfläche kennt keinen Zeitplan für den Fingerprint-Lauf und keinen
  Export der Dumps an einen zweiten Ort. Wer beides möchte, sichert den
  Backup-Ordner über den in Teil 2 beschriebenen Weg mit.
- Ein Passwortwechsel verschlüsselt bestehende Backup-Dateien nicht neu (siehe
  [Backup-Verschlüsselung](#backup-verschlüsselung)). Ohne Schlüsseldatei und
  ohne laufende Instanz braucht eine ältere Sicherung deshalb das Passwort, das
  beim Erstellen gültig war. Die Schlüsseldatei gehört also in jede Kopie des
  Backup-Ordners.
- Eine Instanz kennt nur die Schlüssel, die sie selbst erzeugt oder aus einem
  eingespielten Backup bzw. einer Schlüsseldatei übernommen hat. Ein Backup
  mit einem Schlüssel, der nirgends mehr verzeichnet ist, öffnet ausschließlich
  sein Passwort zum Erstellungszeitpunkt.

---

Weiter: [Sicherheit](sicherheit.md) · [Zurück zur Übersicht](README.md)
