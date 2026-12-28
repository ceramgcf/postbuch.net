# Abrechnung: PKV, Beihilfe und offene Rechnungen

Dieses Kapitel beschreibt die Paradedisziplin von postbuch.net: die
Nachverfolgung von Arztrechnungen durch den Erstattungsprozess für
Privatversicherte. Es ist nur relevant, wenn mindestens ein Mensch als **privat
versichert** oder **beihilfeberechtigt** markiert ist – sonst blendet die
Oberfläche den ganzen Bereich aus.

## Das Problem

Bei privater Krankenversicherung zahlst du die Arztrechnung selbst und reichst
sie danach ein – bei der PKV, bei der Beihilfe, jede mit einem individuellen
Erstattungssatz. Wochen später kommt ein Erstattungsbescheid, der mehrere
Rechnungen auf einmal abrechnet, Positionen kürzt und selten eine direkt
nachvollziehbare Zuordnung vornimmt. Wer dabei nicht mitschreibt, verliert den
Überblick, welche Rechnung eingereicht, welche erstattet und welche
stillschweigend gekürzt wurde.

postbuch.net führt dafür ein Buch.

## Grundbegriffe

**Kostenträger** ist entweder `PKV` oder `Beihilfe`. Beide werden pro Mensch
getrennt aktiviert, jeweils mit einem **Satz** in Prozent (z. B. Beihilfe 70 %,
PKV 30 %).

Eine **Abrechnungsperiode** ist ein durchnummerierter Stapel: „alles, was ich
für Person X beim Kostenträger Y im Zug Nr. 3 eingereicht habe". Perioden sind
pro Mensch **und** pro Kostenträger getrennt – Beihilfe-Periode 3 hat nichts mit
PKV-Periode 3 zu tun.

Jede Periode hat genau einen von fünf Zuständen:

| Status          | Bedeutung                                                   |
| --------------- | ----------------------------------------------------------- |
| `SAMMELT`       | offener Sammelkorb – hier landen neue Rechnungen            |
| `EINGEREICHT`   | eingereicht, Bescheid steht aus                             |
| `ABGESCHLOSSEN` | ein Erstattungsbescheid ist eingetroffen und zugeordnet     |
| `AUSGELASSEN`   | bewusst nicht eingereicht (z. B. Betrag unter Selbstbehalt) |
| `ZURÜCKGEHALTEN` | nur PKV: für die [Beitragsrückerstattung](#beitragsrückerstattung-überwachen) eines Behandlungsjahres zurückgehalten |

Sobald du für einen Menschen PKV oder Beihilfe einschaltest, legt postbuch.net
automatisch Periode 1 im Status `SAMMELT` an. Gibt es schon frühere Perioden,
aber keine im Status `SAMMELT`, entsteht die nächste Nummer. Der bei
Periodenanlage gültige Satz wird **in der Periode gespeichert** – ändert sich
später der Beihilfesatz (etwa bei Renteneintritt), rechnen abgeschlossene
Perioden weiter mit dem alten Satz.

### PKV oder Beihilfe abwählen

Endet eine Versicherung oder die Beihilfeberechtigung, schaltest du den
Kostenträger beim Menschen unter **Einstellungen → Menschen** ab. Eingereichte,
abgeschlossene und ausgelassene Perioden bleiben dabei erhalten:

- Eine leere `SAMMELT`-Periode wird gelöscht – wer nicht mehr versichert ist,
  sammelt nichts mehr.
- Liegen in der `SAMMELT`-Periode schon Rechnungen oder Vormerkungen, fragt
  postbuch.net vor dem Speichern nach. Mit **Trotzdem speichern** wird
  abgewählt; die Periode bleibt bestehen und lässt sich weiterhin einreichen.
  Neue Rechnungen werden ihr aber nicht mehr automatisch zugeordnet.
- Nach dem Einreichen oder Auslassen entsteht keine neue `SAMMELT`-Periode
  mehr. Nur wenn beim Einreichen etwas umzubuchen ist (etwa eine bestrittene
  Rechnung), legt postbuch.net sie trotzdem an, damit nichts verloren geht.
- Ein Erstattungsbescheid zu einer noch `EINGEREICHT`en Periode wird weiterhin
  der Person zugeordnet – auch wenn er erst nach der Kündigung eintrifft.
- Einzelne Bescheidpositionen lassen sich jederzeit
  [von Hand mit einer Rechnung verknüpfen](dokumentansicht.md#erstattungen-von-hand-verknüpfen),
  auch mit Rechnungen aus `ABGESCHLOSSEN`en Perioden, etwa bei einer
  Nachzahlung.

Schaltest du den Kostenträger später wieder ein, sorgt postbuch.net dafür,
dass es eine `SAMMELT`-Periode gibt. Sie übernimmt immer den Satz, der beim
Einschalten eingetragen ist – auch wenn sie vorher einen anderen hatte.

Wird ein Mensch aus dem Haushalt entfernt (archiviert), bleiben seine Perioden
unverändert. Auf der Periodenseite lassen sie sich
[ausblenden](#inaktive-ausblenden).

## Der Durchlauf einer Rechnung

### 1. Rechnung kommt herein

Eine Arztrechnung durchläuft die Spezial-Pipeline `arztrechnung`: Die KI liest
Rechnungsnummer, Datum, Fälligkeit, Arzt, behandelte Person, Gesamtbetrag, IBAN
und Verwendungszweck aus.

![Fachblock Arztrechnung](screenshots/fachblock-arztrechnung.png)

Außerdem werden in einem eigenen Schritt alle **Einzelpositionen** mit
GOÄ-/GOZ-Ziffer, Faktor, Begründung, weiteren Angaben wie Region oder Anzahl
und Betrag erfasst und ausgewiesen. Sie lassen sich anschließend von
Hand korrigieren, ergänzen oder löschen; ergibt ihre Summe nicht den
Rechnungsbetrag, zeigt die Karte darunter die **Abweichung zum Rechnungsbetrag**
an ([Einzelpositionen der Rechnung](dokumentansicht.md#einzelpositionen-der-rechnung)).

![Fachblock Einzelpositionen Arztrechnung](screenshots/dokument-detail-rechnungsblock-arzt-ep.jpg)

### 2. Rechnung einer Periode zuordnen

Eine **Periode wird dabei ganz automatisch zugewiesen** – und zwar die höchste
`SAMMELT`-Periode, die zur behandelten Person und zum jeweiligen Kostenträger
gehört.

Auf der Detailseite der Rechnung stehen die Felder **AP PKV** und **AP
Beihilfe** (bei Tieren nur PKV). Neben der Periodennummer zeigt ein farbiges
Kennzeichen den Status dieser Periode. Dasselbe Kennzeichen steht auch oben in
der Kopfzeile des Rechnungsblocks, etwa „PKV #3 SAMMELT" oder „Beihilfe #2
EINGEREICHT". Ist die behandelte Person beim Kostenträger versichert, die
Rechnung aber noch keiner Periode zugeordnet, erscheint dort rot gestrichelt
„nicht zugeordnet". Daneben liegt der **Satz**: Voreingestellt ist
der Satz des Menschen, für diese eine Rechnung lässt er sich überschreiben
(`PKV-Satz` / `Beihilfe-Satz`) – nötig etwa bei Leistungen mit abweichendem
Erstattungssatz.

> [!CAUTION]
>
> Wurde keine behandelte Person erkannt, wird auch keine Periode zugewiesen.
> Als behandelte Person übernimmt postbuch.net jeden erfassten Menschen und
> jedes erfasste Tier – auch ohne Versicherung –, dessen Kurz- oder
> Anzeigename bis auf Groß-/Kleinschreibung, Akzente und Leerzeichen eindeutig
> passt. Einen anderen Namen der KI verwirft es und setzt das Dokument auf
> „Review nötig". Du musst dann zunächst die behandelte Person (`Patient`) per
> Hand in der Auswahlliste im Block "Arztrechnung" wählen. postbuch.net ordnet
> die Rechnung dann der höchsten Sammelperiode dieser Person zu; gibt es keine,
> bleibt das Feld AP leer. Nur Perioden im Status
> `SAMMELT` sind wählbar; solange die Periode offen ist, kannst du die
> Zuordnung auch wieder lösen. Eine Periode gibt es nur für Menschen und Tiere,
> die beim jeweiligen Kostenträger versichert sind; Rechnungen
> Nichtversicherter bekommen keine.

![Archiv-Symbol](icons/archive.svg) **Archivieren löst diese Zuordnung nicht.**
Eine Rechnung, die einer Periode zugeordnet ist, bleibt darin – auch als
„historisch" markiert. Sie zählt weiter in Anzahl und Summe der Periode, sie
steht weiter in der aufgeklappten Rechnungsliste (dort mit einem Kästchen
**Archiviert**), und sie wird beim Einreichen mit in das gemeinsame PDF gepackt.
Das ist Absicht: Eine noch nicht abgerechnete Rechnung soll nicht dadurch aus
der Einreichung fallen, dass jemand sie weggeräumt hat. Wer sie wirklich aus der
Periode nehmen will, **setzt das Feld AP auf leer** – solange die Periode
`SAMMELT` ist, geht das jederzeit.

#### Behandelte Person ändern

Wählst du bei einer Rechnung eine andere
behandelte Person, verlässt die Rechnung die Perioden der bisherigen Person und
kommt in die höchste `SAMMELT`-Periode der neuen, getrennt nach PKV und
Beihilfe. Gesperrt ist der Wechsel, solange die Rechnung auf einem
Erstattungsbescheid steht, in einer Periode liegt, die nicht mehr `SAMMELT`
ist, oder für die Periode gerade eine Abrechnung läuft.

#### Rechnung erneut einreichen

Ist eine Rechnung beim Kostenträger nicht
angekommen, steht sie in einer `EINGEREICHT`-Periode, ohne dass ein Bescheid sie
je abrechnet. Neben ihrem Feld AP liegt dann
![Rückgängig-Symbol](icons/undo-2.svg) **Erneut einreichen**: Die Rechnung
wandert in die aktuelle Sammelperiode und geht mit der nächsten Abrechnung noch
einmal hinaus. Bleibt die alte Periode danach ganz leer, entfernt postbuch.net
sie. Gesperrt ist der Schritt, solange die Rechnung auf einem Erstattungsbescheid
steht (zuerst dort die Zuordnung lösen), eine PKV-Prüfung zu ihr mit eingereicht
wurde oder für die Periode gerade eine Abrechnung läuft.

### 3. Bezahlen

Solange `bezahlt am` leer ist, steht die Rechnung unter
![Analyse-Symbol](icons/circle-alert.svg) **Analyse → Unbezahlt**. Dafür steht
der normale Zahlungsblock der Detailseite bereit: GiroCode zum Scannen,
Kopiersymbole für IBAN & Co. und im Menü **Rechnung** der Eintrag zum Bestreiten
strittiger Beträge –
Details siehe [Zahlung und GiroCode](dokumentansicht.md#zahlung-und-girocode)
und [Eine Rechnung bestreiten](dokumentansicht.md#eine-rechnung-bestreiten).
Eine bestrittene Rechnung wird zusätzlich beim Einreichen einer
Abrechnungsperiode übersprungen – siehe unten
[Bestrittene Rechnungen werden übersprungen](#bestrittene-rechnungen-werden-übersprungen).

### 4. Periode einreichen – der Abrechnungs-Assistent

Wenn der Sammelkorb voll genug ist:
![Abrechnung-Symbol](icons/calendar-range.svg) **Analyse →
Abrechnungsperioden**, dort die Periode über ![Einreichen-Symbol](icons/send.svg)
**Einreichen** einreichen:

![Start-Karte des Abrechnungsassistenten](screenshots/einreichungsassistent.png)

Der Abrechnungs-Assistent startet per Klick auf ![Start-Symbol](icons/play.svg)
**Starten**. Zur Auswahl stehen nur Personen und Kostenträger, in deren
Sammelperiode gerade etwas zum Einreichen liegt: Rechnungen, offene
Prüfvormerkungen oder angeheftete Dokumente. Eine Periode, die nur bestrittene
Rechnungen enthält, zählt nicht dazu. Eine leere Periode bleibt unverändert
offen, auch wenn sie gemeinsam mit anderen gewählt wurde. Der Assistent

1. lädt alle Rechnungen der gewählten Perioden. Trägt eine Rechnung
   [Einreichungsseiten](dokumentansicht.md#einreichungsseiten) ein, fließt nur
   dieser Seitenbereich ein – ohne dass die gespeicherte Originaldatei
   angetastet wird,
2. wandelt jedes PDF in **Graustufen** um (Rezepte auf A6, alles andere auf A4)
   – das spart drastisch Dateigröße beim Upload zum Kostenträger,
3. führt sie **pro Kostenträger** zu einem PDF zusammen,
4. teilt zu große Pakete an **Dokumentgrenzen** in Teile von je höchstens 3 MB
   (das übliche Upload-Limit der Portale) – nie mitten in einem Dokument und
5. legt die Ergebnisse in der Dateiablage unter
   `<postbuch.net-Wurzelverzeichnis>/_abrechnung_merged` ab.

> [!CAUTION]
>
> Haben Personen **nicht dieselbe PKV oder denselben Beihilfeträger** oder
> erwartet der Kostenträger, dass für jede Person separat eingereicht wird,
> müssen die Abrechnungsperioden **für jede Person separat** eingereicht und
> damit auch in postbuch.net separat zusammengestellt und abgeschlossen werden.
> postbuch.net erkennt das **nicht automatisch**.

#### Prüfen, bestätigen und einreichen

Den Fortschritt siehst du live. Danach kannst und solltest du jedes erzeugte PDF
im Browser öffnen und prüfen, **bevor** du bestätigst – das ist auch der Moment,
um einen gesetzten Seitenbereich noch einmal gegenzuprüfen.

- ![Bestätigen-Symbol](icons/check.svg) **Bestätigen** setzt die Perioden auf
  `EINGEREICHT`, legt für jede betroffene Person × Kostenträger automatisch die
  nächste `SAMMELT`-Periode an (Nummer + 1, mit dem heute gültigen Satz) und
  räumt die Zwischen-PDFs weg. Für die
  [Beitragsrückerstattung](#beitragsrückerstattung-überwachen) zurückgehaltene
  Rechnungen wandern dabei in `ZURÜCKGEHALTEN`-Perioden.
- ![Verwerfen-Symbol](icons/x.svg) **Verwerfen** löscht die Zwischen-PDFs und
  lässt die Perioden unangetastet.

Im Schritt **Einreichen** wählst du für jedes PDF einen von zwei Wegen:
![Herunterladen-Symbol](icons/download.svg) **Herunterladen** und im Portal des
Kostenträgers hochladen oder ![Teilen-Symbol](icons/share-2.svg) **Teilen** und
direkt an die App des Kostenträgers übergeben (siehe Tipp unten).

Solange noch kein PDF heruntergeladen oder geteilt wurde, läuft eine nicht
bestätigte Sitzung nach **zwei Stunden** ab und wird automatisch aufgeräumt (ein
Cron-Lauf prüft das alle 15 Minuten). Sobald ein PDF heruntergeladen oder geteilt
wurde, kann die Abrechnung schon beim Kostenträger liegen: Ab dann bleibt die
Sitzung offen, bis du sie **bestätigst** oder **abbrichst**. Offene Sitzungen
bietet die Oberfläche zur Wiederaufnahme an, auch ganz oben auf dem
[Dashboard](oberflaeche.md#dashboard). Solange eine Abrechnung offen ist, lässt
sich keine neue starten: Der Assistent zeigt dann nur **Offene Abrechnung
fortsetzen**, und auf der Periodenseite fehlt **Einreichen**.

> [!TIP]
>
> Ein Paket lässt sich bequem **am PC zusammenstellen und prüfen**. Anschließend
> kann die am PC geöffnete Abrechnungssession **nahtlos zum Smartphone**
> wechseln. Im Schritt **Einreichen** steht dort neben jedem Download
> ![Teilen-Symbol](icons/share-2.svg) **Teilen** bereit: Es öffnet das Teilen-Menü des Smartphones, über das das PDF
> direkt an die App des Kostenträgers geht – ohne Umweg über den Download-Ordner
> und ohne das PDF vorher vom PC auf das Smartphone zu kopieren. Teilen erscheint
> nur, wenn der Browser das Weitergeben von Dateien unterstützt. Meldet der Knopf
> „Bereit – nochmal tippen“, hat das Laden des PDFs zu lange gedauert; ein
> zweites Tippen öffnet das Teilen-Menü sofort.

> [!CAUTION]
>
> Das **Hochladen beim Kostenträger machst du selbst** – postbuch.net hat keine
> Schnittstelle zum Kostenträger, es liefert nur das fertige Paket: eine PDF mit
> allen Rechnungen drin.

#### Bestrittene Rechnungen werden übersprungen

Eine [bestrittene](dokumentansicht.md#eine-rechnung-bestreiten) Rechnung nimmt
der Assistent nie mit ins Paket – der endgültige Betrag steht erst fest, wenn
der Streitfall geklärt ist und sollte vorher auch nicht abgerechnet werden.
Enthält die Auswahl solche Rechnungen, zeigt schon Schritt 1 einen Hinweis mit
der Anzahl, den du per Häkchen bestätigen musst, bevor „Abrechnung starten"
wählbar wird.

Die betroffenen Rechnungen bleiben zunächst in ihrer Periode und werden erst bei
**Bestätigen** automatisch in die neu angelegte `SAMMELT`-Periode verschoben
– in der Hoffnung, dass sie bis zu deren Abschluss nicht mehr bestritten sind.
Ist eine Rechnung dann immer noch bestritten, wiederholt sich derselbe Ablauf
beim nächsten Einreichen.

#### Prüfblock für die PKV: Beihilfe-Kürzungen zur Prüfung

Hast du eine Beihilfe-Kürzung [zur PKV-Prüfung vorgemerkt](#kürzungen-ansehen),
nimmt der Assistent das automatisch mit: Sobald eine ausgewählte PKV-Zielperiode
offene Vormerkungen hat, zeigt Schritt 1 die Zahl als Badge „_n_ Prüffälle (PKV)
werden mit eingereicht" – die betroffenen Beihilfebescheide und Rechnungen
laufen zusätzlich zum eigentlichen PKV-Paket noch als eigener **Prüfblock** mit
ins fertige Paket.

Der Prüfblock beginnt mit einem eigenen Vorblatt „Prüfung eines ergänzenden
Erstattungsanspruches" mit einer Tabellenzeile je betroffener Bescheidposition:
Rechnungsdatum/-betrag, der Verweis auf die zugehörige Bescheidposition sowie
der zur Prüfung gestellte gekürzte Betrag. Der Kürzungsgrund steht bewusst nicht
drauf, der geht aus der Anlage selbst hervor; die Person steht ebenfalls nicht
als eigene Spalte drin.

Als Bescheidposition steht dort die reale Beleg-Nr. aus dem Beihilfebescheid,
sofern die KI beim Auslesen eine erkannt hat – sonst „nicht erfasst". Zu jeder
Vormerkung lässt sich außerdem eine freie **Erläuterung** hinterlegen (siehe
unten); ist eine gesetzt, erscheint sie unterhalb der Tabelle als eigene Zeile
„zu &lt;Bescheidposition&gt;: …".

Jede angehängte Seite – Beihilfebescheid oder Rechnung – trägt oben einen gelben
Balken mit dem Hinweis „Anlage zur Prüfung eines ergänzenden
Erstattungsanspruchs / Nur als Prüfanlage beigefügt – keine erneute reguläre
Einreichung", damit beim Kostenträger nichts als doppelte reguläre Einreichung
missverstanden wird. Der Balken erweitert die Seite nicht, sondern verkleinert
den Originalinhalt geringfügig – die Anlage bleibt dadurch genauso groß
formatiert (A4 bzw. A6) wie regulär eingereichte Dokumente.

Liegt eine betroffene Rechnung in derselben Einreichung schon vorne im
PKV-Paket, hängt sie im Prüfblock nicht noch einmal an. Die Fußzeile des
Vorblatts nennt die Rechnungen dann nur „soweit nicht bereits vorne in dieser
Einreichung enthalten“. Nach dem Bestätigen
der Session gehen die vorgemerkten Kürzungen automatisch auf „eingereicht" über,
siehe [Kürzungen ansehen](#kürzungen-ansehen).

#### Beliebige Dokumente anheften

Anders als der Prüfblock ist das **Anheften** nicht auf Beihilfe-Kürzungen
beschränkt: Jedes Dokument – ein Kostenvoranschlag, ein Krankenschein, ein
Arztbericht – lässt sich über den Knopf ![Anheften-Symbol](icons/pin.svg) **„An
PKV-/Beihilfeperiode anheften"** im Bereich Akten der Dokument-Detailseite einer
Person und einer offenen `SAMMELT`-Periode zuordnen, PKV **und/oder**
Beihilfe. Der Knopf erscheint nur, wenn überhaupt jemand bei PKV oder Beihilfe
versichert ist; hat eine Person keine Beihilfe, steht Beihilfe für sie im Dialog
erst gar nicht zur Auswahl. Ein **Grund** ist dabei Pflichtfeld – ohne Angabe,
warum das Dokument beigefügt wird, lässt sich nicht anheften.

Angeheftete Dokumente laufen automatisch mit ins Abrechnungspaket der jeweiligen
Zielperiode, **ganz am Ende**, nach dem eigentlichen Paket und nach einem
eventuellen PKV-Prüfblock. Sie beginnen mit einem eigenen Vorblatt „Beigefügte
Unterlagen zur Kenntnisnahme":

> Die folgenden Unterlagen werden zusätzlich beigefügt, ohne Teil der regulären
> Einreichung zu sein:

Für jedes angeheftete Dokument stehen Person, Betreff, Briefdatum und der
angegebene Grund. Jede angehängte Seite trägt außerdem, wie beim Prüfblock,
einen gelben Hinweisbalken „Beigefügte Unterlage – keine reguläre Einreichung /
Nur zur Kenntnisnahme beigefügt".

> [!WARNING]
>
> Beihilfestellen lehnen einen **formalen Widerspruch**, der auf diesem
> informellen Weg beigefügt wird, erfahrungsgemäß ab. Für einen Widerspruch
> gegen einen Bescheid ist ein eigenständiges, an die Beihilfestelle
> adressiertes Schreiben nötig – das Anheften eignet sich für Belege,
> Kostenvoranschläge oder sonstige Unterlagen zur Kenntnisnahme, nicht als
> Ersatz für den formalen Widerspruchsweg.

Solange eine Anheftung noch nicht eingereicht ist, lässt sie sich in der
Anheftungsliste im Bereich Akten jederzeit bearbeiten (Grund ändern) oder wieder
lösen. Nach dem Bestätigen der Abrechnungssession wechselt sie – wie die
PKV-Prüfvormerkung – automatisch auf „eingereicht" und lässt sich nicht mehr
zurücknehmen.

Auf der Periodenseite (![Abrechnung-Symbol](icons/calendar-range.svg) **Analyse
→ Abrechnungsperioden**) trägt jede Periode mit Anheftungen das Badge
„_n_ angepinnt". Aufgeklappt zeigt sie einen blau hinterlegten Kasten
![Anheften-Symbol](icons/pin.svg) **Angepinnte Dokumente** mit Postnummer,
Betreff, Briefdatum und Grund jedes Dokuments; ein Klick öffnet das Dokument.
Noch nicht eingereichte Anheftungen lassen sich dort direkt lösen, eingereichte
tragen das Badge „Eingereicht".

#### Korrekten Abschluss der Periode nicht vergessen

![Abschlussansicht Abrechnungsassistent](screenshots/einreichungsassistent-abschluss.png)

Erst nachdem du die Abrechnungssession **bestätigt** hast, wird die
Abrechnungsperiode auf `EINGEREICHT` gesetzt. Das ist der Moment, in dem die
Rechnungen offiziell beim Kostenträger eingereicht sind. Da postbuch.net das
nicht für dich erledigen kann, musst du im allerletzten Schritt per Häkchen
bestätigen, dass du die Abrechnung tatsächlich **hochgeladen** hast – erst dann
kannst du die Abrechnungssession **abschließen**, indem du auf
![Check-Icon](icons/check.svg)`Jetzt bestätigen` klickst.

### 5. Der Erstattungsbescheid kommt

Ein Dokument der Art Erstattungsbescheid läuft in die Spezial-Pipeline
`erstattungsbescheid` und wird deutlich aufwendiger verarbeitet als andere
Dokumente:

1. **Auslesen.** Die KI bekommt einen Prompt, in dem alle versicherten Menschen
   dieser Instanz mit Kurzname, Sätzen und Kostenträgern aufgeführt sind, und
   liefert Kostenträger, Bescheiddatum, Gesamterstattung und die
   Einzelpositionen (Belegnummer, Person, Kostenart, Bezugsdatum,
   Rechnungsbetrag, Erstattungsbetrag, Kürzungsbetrag). Kennt postbuch.net das
   Layout des Kostenträgers zusätzlich, liest sie zuverlässiger – siehe
   [Kostenträger-Profile](ki-provider.md#kostenträger-profile).
2. **Zuordnen.** Jede Position wird gegen die **eingereichten** Rechnungen –
   also solche, die in einer `EINGEREICHT`-Periode stehen – gematcht: gleiche
   Person, Rechnungsbetrag auf den Cent genau, noch nicht vergeben,
   Rechnungsdatum nicht nach dem Bescheiddatum. Gibt es mehrere Kandidaten,
   entscheidet die Nähe des Rechnungsdatums zum Bezugsdatum.
   Liefert das kein eindeutiges Ergebnis – Bezugsdatum fehlt, ein Kandidat hat
   kein Rechnungsdatum, oder mehrere liegen gleich nah – greift als letzte
   Instanz die Reihenfolge der Erfassung (älteste Rechnung zuerst). Gelingt das
   Matching nicht zweifelsfrei, bleiben betroffene Positionen bewusst
   unzugeordnet – sie können später manuell zugeordnet werden.
3. **Kürzungen erkennen.** Wo der erstattete Betrag kleiner ist als der
   eingereichte, werden die Kürzungen erfasst und per KI auf die einzelnen
   Positionen der Rechnung zerlegt – samt dem jeweils zutreffenden Teil der
   Begründung des Kostenträgers. Eine Sammelkürzung mit vielen Gründen wird so
   zu mehreren Kürzungen, die zusammen den Betrag des Bescheids ergeben.
   Bis die Zerlegung fertig ist, zeigen Bescheid und Rechnung einen Hinweis
   darauf; bei langen Rechnungen dauert das einige Minuten.
4. **Perioden bewerten.** Für jede eingereichte Periode, aus der Rechnungen im
   Bescheid auftauchen, wird anhand der Zuordnungen entschieden:
   - **vollständig abgerechnet** – alle Rechnungen der Periode stehen im
     Bescheid: die Periode geht auf `ABGESCHLOSSEN` und merkt sich die PostID des
     Bescheids.
   - **teilweise abgerechnet** – die abgerechneten Rechnungen bleiben in der
     jetzt abgeschlossenen Periode, die übrigen wandern automatisch in eine neue
     [Restperiode](#restperioden--wenn-ein-bescheid-nur-einen-teil-abrechnet).
   - **kein Treffer** – die Periode bleibt unverändert.

   Ein Bescheid darf mehrere Perioden abschließen; eine Periode hat aber immer
   höchstens einen Abschlussbescheid.

5. **Benachrichtigen.** PWA-/Browser-Push und, falls bewusst eingerichtet, die
   experimentelle Discord-Anbindung.

Tiere werden strikt getrennt: Ein Tier-Bescheid wird nie gegen menschliche
Rechnungen gematcht und umgekehrt; Beihilfe gibt es für Tiere nicht.

Die Zuordnungsquote steht danach am Bescheid („7/8 Positionen zugeordnet") und
zählt spätere Zuordnungen mit.
Bleibt eine Position übrig, ordnest du sie auf der Detailseite der Rechnung
unter ![Hinzufügen-Symbol](icons/plus.svg) **Erstattungen → Erstattung
zuordnen** von Hand zu – oder löst eine falsche Zuordnung wieder. Das geht auch
andersherum, vom Bescheid aus, und lässt sich mit SymLink-Kürzeln abkürzen;
Schritt für Schritt beschreibt das
[Die Dokumentansicht](dokumentansicht.md#erstattungen-von-hand-verknüpfen).

### Vorschläge für offene Positionen

Bleibt eine Position ohne Rechnung, sucht postbuch.net beim Öffnen des Bescheids
noch einmal nach einem Treffer – mit denselben Regeln wie beim Zuordnen, aber
nur als **Vorschlag**, der nie von selbst übernommen wird. Zuerst unter den
inzwischen eingereichten Rechnungen, dann unter denen, die noch in einer
`SAMMELT`-Periode liegen. Das hilft in zwei Fällen:

- Die Rechnung wurde **nach dem Bescheid** eingereicht.
- Die Rechnung wurde **außerhalb von postbuch.net** eingereicht, etwa direkt in
  der App des Kostenträgers, und liegt noch in der Sammelperiode.

Die Position zeigt dann eine gelbe Zeile mit dem Vorschlag und den Knöpfen
**Übernehmen** und **Ablehnen**. Beide wirken sofort und lassen sich über die
Verlaufsleiste rückgängig machen. Für mehrere Positionen auf einmal steht über
den Positionen ein Hinweis mit **Vorschläge prüfen**: Im Dialog wählst du je
Vorschlag **Übernehmen**, **Ablehnen** oder **Offen lassen** und bestätigst mit
**Anwenden**. Ist eine Position inzwischen anders zugeordnet, etwa aus einem
zweiten Fenster heraus, übernimmt postbuch.net nichts und bittet darum, die
Seite neu zu laden.

Eine übernommene Rechnung aus einer Sammelperiode gilt als außerhalb
eingereicht: Sie wandert in eine neue `EINGEREICHT`-Periode, die der Bescheid
gleich abschließt, und geht nicht mit der nächsten Abrechnung ein zweites Mal
hinaus. Die Übernahme lässt sich rückgängig machen, solange diese neue Periode
unverändert ist. Die Meldung nach dem Auswerten nennt die Zahl der Vorschläge,
und solange Vorschläge offen sind, erinnert die Karte **Rechnungsvorschläge
prüfen** auf dem Dashboard daran.

Eine abgelehnte Rechnung schlägt postbuch.net dieser Position nicht mehr vor.
Sind für einen Bescheid keine Vorschläge mehr offen, verschwindet er von der
Dashboard-Karte. Die Position zeigt den abgelehnten Vorschlag weiter dezent an;
**Wieder vorschlagen** hebt die Ablehnung auf.

Ordnest du einer Position von Hand eine Rechnung zu, die noch in einer
Sammelperiode liegt, weist ein blauer Hinweis darauf hin und bietet dieselbe
Übernahme für diese eine Rechnung an.

Liegt die Rechnung in einer Periode, für die eine Abrechnung **noch nicht
bestätigt** ist, gibt es keine Übernahme, sondern genau diesen Hinweis; einen
Vorschlag kannst du trotzdem ablehnen. Bestätigst du die Abrechnung, sucht postbuch.net bei den Bescheiden, die seit ihrem Start
eingegangen sind, automatisch die passenden Rechnungen aus dem eingereichten
Paket und schließt die Perioden ab – teilweise abgerechnete wie gewohnt mit einer
Restperiode.

### Restperioden – wenn ein Bescheid nur einen Teil abrechnet

Es kommt vor, dass ein Bescheid nur einen Teil der eingereichten Rechnungen
abrechnet – etwa weil Belege noch geprüft werden. Damit die übrigen Rechnungen
nicht in einer abgeschlossenen Periode verschwinden, legt postbuch.net dafür
automatisch eine **Restperiode** an:

- Sie bekommt die nächste freie Periodennummer und startet im Status `EINGEREICHT`
  – die Rechnungen gelten weiterhin als eingereicht.
- Sie übernimmt den gespeicherten Satz der Ursprungsperiode, dazu angeheftete
  Dokumente und PKV-Prüfvormerkungen der mitgenommenen Rechnungen.
- Sie merkt sich ihre **Ursprungsperiode**, also die Periode, aus der sie
  hervorgegangen ist.

Auf der Periodenseite steht diese Herkunft an beiden beteiligten Perioden: die
Restperiode trägt das Kennzeichen „aus #5", die Ursprungsperiode das Kennzeichen
„Rest → #8". Aufgeklappt zeigen beide dieselbe Kette untereinander, auch über
mehrere Stufen hinweg:

```
Periode 8 aus 5
Periode 5 aus 2
```

Was du mit einer Restperiode machst, entscheidest du selbst – automatisch
passiert nichts weiter, d. h. die Restperiode wartet weiter auf den nächsten
Bescheid. Du kannst sie aber auch:

- **erneut einreichen**: mit ![Zurück-Symbol](icons/rotate-ccw.svg)
  **Zurückstufen** auf `SAMMELT` setzen und über den
  [Abrechnungs-Assistenten](#4-periode-einreichen--der-abrechnungs-assistent)
  neu einreichen – etwa weil du davon ausgehst, dass ein Beleg übersehen wurde
  –,
- **einzelne Rechnung erneut einreichen**: auf der Detailseite der Rechnung mit
  [Erneut einreichen](#2-rechnung-einer-periode-zuordnen); die leere
  Restperiode verschwindet danach,
- **zusammenlegen**: nach dem Zurückstufen mit einer anderen `SAMMELT`-Periode
  ![Zusammenführen-Symbol](icons/combine.svg) **zusammenführen**,
- **aufgeben**: nach dem Zurückstufen
  ![Überspringen-Symbol](icons/skip-forward.svg) **verzichten**, dann steht sie
  auf `AUSGELASSEN`.

Sobald eine Restperiode in eine andere Periode zusammengeführt oder gelöscht
wird, entfällt die Herkunftsangabe – die zusammengelegten Rechnungen stammen
dann aus zwei Quellen, und eine einzelne Ursprungsnummer wäre schlicht falsch.
Der Vorgang steht weiterhin im Anwendungsprotokoll.

**Nachzahlungen** brauchen keine eigene Periode. Trifft ein zweiter Bescheid
eine Rechnung, deren Periode bereits abgeschlossen ist, bleibt diese Periode
unverändert – du ordnest die Position auf der Dokumentseite einfach derselben
Rechnung zu. Das geht nicht automatisch, sondern nur manuell.

> [!NOTE]
>
> Wird ein Erstattungsbescheid **neu verarbeitet** (auch mit
> Korrekturanweisung), eine Zuordnung **von Hand geändert** oder der Bescheid
> **gelöscht**, bewertet postbuch.net die betroffenen Perioden neu: zuvor
> angelegte Restperioden werden wieder aufgelöst und ihre Rechnungen
> zurückgebucht, abgeschlossene Perioden gehen zurück auf `EINGEREICHT`. Eine
> Restperiode, an der du inzwischen weitergearbeitet hast – zurückgestuft,
> selbst abgerechnet oder erneut geteilt –, bleibt dabei unangetastet; das
> vermerkt das Anwendungsprotokoll.

## Beitragsrückerstattung überwachen

Viele PKV-Tarife zahlen eine **Beitragsrückerstattung** (BRE), wenn in einem
Kalenderjahr keine Rechnung eingereicht wird. Ob sich das Einreichen lohnt,
hängt davon ab, wie viel Erstattung im Jahr zusammenkommt. postbuch.net kann das
je Behandlungsjahr mitrechnen und Rechnungen so lange zurückhalten, bis sich
das Einreichen lohnt.

### Einschalten

Unter ![Einstellungen-Symbol](icons/settings.svg) **Einstellungen → Personen &
Zugänge** bei einem privat versicherten Menschen (nicht bei Tieren) das Häkchen
**Beitragsrückerstattung überwachen** setzen und eintragen:

- **Erwartete BRE (€)** – die erwartete Beitragsrückerstattung; Pflicht,
  sobald die Überwachung an ist,
- **Sicherheitsabschlag (%)** – zur Berücksichtigung von steuerlichen Effekten.

Eine BRE ist netto weniger wert als ihr Betrag: Sie mindert im Jahr der
Auszahlung die Krankenversicherungsbeiträge, die du als Sonderausgaben absetzen
kannst, und damit deine Steuererstattung. Deshalb ist es in der Regel günstiger,
schon deutlich unterhalb der BRE einzureichen. Der Abschlag zieht diesen Effekt
ab; als Anhaltspunkt dient dein persönlicher Grenzsteuersatz.

Daraus ergibt sich die **Schwelle** = BRE × (1 − Abschlag/100), die der Dialog
direkt anzeigt – bei 650 € BRE und 40 % Abschlag also 390 €. Sie gilt für
neue Zurückhalte-Perioden; bestehende behalten ihre beim Anlegen gespeicherte
Schwelle. Überwachte Menschen tragen in der Liste das Kennzeichen **BRE**.

### Behandlungsjahr und „BRE-unbeachtlich“

Maßgeblich ist das **Behandlungsjahr**, nicht das Rechnungsdatum: postbuch.net
nimmt die Behandlungsdaten der Einzelpositionen. Fehlen sie, gilt das Jahr des
Rechnungsdatums, die Rechnung zeigt dann „(geschätzt)“. Eine Rechnung mit
Positionen aus zwei Jahren gehört zu beiden. Ohne jedes Datum steht dort
„Behandlungsjahr unbekannt“, und die Rechnung wird immer eingereicht.

Im Rechnungsblock einer PKV-Arztrechnung steht dazu das Häkchen
**BRE-unbeachtlich (z. B. Vorsorge)**. Solche Rechnungen
gefährden die BRE nicht und werden immer eingereicht. Das Häkchen lässt sich
auch an bereits eingereichten Rechnungen setzen – etwa wenn die PKV eine
Rechnung aus Kulanz nicht auf die BRE anrechnet. Setzt du es an einer
zurückgehaltenen Rechnung, wandert sie sofort in die aktuelle
PKV-Sammelperiode. Bei Menschen ohne Überwachung steht daneben der Hinweis „Die
Beitragsrückerstattung dieser Person wird nicht überwacht.“

### Zurückhalten beim Einreichen

Der [Abrechnungs-Assistent](#4-periode-einreichen--der-abrechnungs-assistent)
zeigt für jede überwachte Person einen Kasten **Beitragsrückerstattung**:

- Ein Jahr gilt als **verwirkt**, sobald eine nicht BRE-unbeachtliche Rechnung
  dieses Jahres bei der PKV eingereicht ist. Rechnungen verwirkter Jahre gehen
  immer mit.
- Rechnungen offener Jahre hält der Assistent zurück. Infozeilen nennen je
  Jahr, wie viele Rechnungen zurückgehalten werden und wie viel erwartete
  Erstattung von der Schwelle schon erreicht ist.
- **BRE _Jahr_ aufgeben** schlägt der Assistent vor, sobald die erwartete
  Erstattung aller dann einreichbaren Rechnungen die Schwelle übersteigt. Der
  Vorschlag ist vorausgewählt und nennt den Vorteil in Euro. Unter **Details**
  lässt sich jedes offene Jahr frei an- und abwählen, mit Schwelle und
  Rechenweg der gewählten Kombination.

Beim **Bestätigen** landen die zurückgehaltenen Rechnungen je Jahr in einer
eigenen PKV-Periode im Status `ZURÜCKGEHALTEN` mit dem Kennzeichen **BRE
_Jahr_** – je Person und Jahr höchstens eine. Bleibt in der Sammelperiode nach
dem Zurückhalten nichts zum Einreichen übrig, wird sie nicht eingereicht; ist
gar nichts einzureichen, lehnt der Assistent den Start mit einem Hinweis ab.
Hängt an einer zurückgehaltenen Rechnung eine
[PKV-Prüfvormerkung](#beihilfe-kürzung-zur-pkv-prüfung-vormerken), zieht sie
mit um. Die Beihilfe ist davon nicht berührt: Dort wird jede Rechnung normal
eingereicht.

### Zurückgehaltene Perioden

Auf der Periodenseite zeigt jede `ZURÜCKGEHALTEN`-Periode einen **Ring**: die
erwartete Erstattung im Verhältnis zur Schwelle (orange darunter, grün
erreicht, grau verwirkt). Schraffiert dargestellt ist der Anteil von
Rechnungen über mehrere Behandlungsjahre – er zählt nur, wenn alle ihre Jahre
aufgegeben werden. Aufgeklappt steht daneben der Betrag, etwa „450 / 480 €“.
Verbindlich ist der Vorschlag im Assistenten.

Auslassen, Zusammenführen, Löschen und Statuswechsel von Hand sind an diesen
Perioden gesperrt, und eine Rechnung lässt sich nicht von Hand hineinlegen.
Stattdessen gibt es:

- ![Einreichen-Symbol](icons/send.svg) **Einreichen** – öffnet den
  Assistenten mit dieser Periode und dem Jahr vorausgewählt,
- ![Bearbeiten-Symbol](icons/pencil.svg) **Bearbeiten** – Erstattungssatz und
  **BRE-Schwelle (€)** dieser Periode ändern; **Aus BRE berechnen** rechnet
  einen BRE-Betrag mit dem Sicherheitsabschlag der Person in die Schwelle um.

Schaltest du die Überwachung aus, hält der Assistent nichts Neues zurück;
bestehende `ZURÜCKGEHALTEN`-Perioden lassen sich weiter mit einreichen.

## Kürzungen ansehen

![Kürzungen-Symbol](icons/scissors.svg) **Analyse → Kürzungen** listet alles,
was ein Kostenträger nicht erstattet hat: Bescheid, Arztrechnung, Patient,
betroffene Leistung bzw. GOÄ-Ziffer, Kürzungsbetrag und Begründung. Das ist die
Grundlage für einen Widerspruch – und die Antwort auf die Frage „warum ist da
weniger gekommen als erwartet?".

Bei jedem Kostenträger wird die Kürzung mit dem dort versicherten Satz
umgerechnet: Wenn eine Position über 100 € gekürzt wird und der Satz 70 %
beträgt, fehlen dir real 70 €. Die Liste zeigt direkt diesen umgerechneten
Betrag; die Aufschlüsselung „70,00 € (100,00 € × 70 %)" steht an der
zugrundeliegenden Rechnung selbst (siehe
[Kürzungen bearbeiten](dokumentansicht.md#kürzungen-bearbeiten)).

Die Liste ist nach Bescheiden gruppiert; die Summe oben rechts gilt für die
gerade angezeigte Auswahl. Alle Filter liegen hinter dem Knopf
![Filter-Symbol](icons/sliders-horizontal.svg) **Filter**, daneben stehen die
aktiven Filter und der Excel-Knopf. Ein Klick auf einen aktiven Filter öffnet
die Auswahl, das ✕ an einem Filter setzt ihn zurück:

- **Status** – **Offen (ungesehen)** (Standard), **Gesehen** oder **Alle**,
  siehe [Kürzungen als gesehen markieren](#kürzungen-als-gesehen-markieren).
- **Person** – behandelte Personen in Mehrfachauswahl, dazu **Ohne Person**
  für Kürzungen ohne zugeordneten Patienten. Erscheint ab zwei Auswahlwerten.
- **Kostenträger** – PKV, Beihilfe oder beide.
- **Bescheidjahr** – Jahr des Bescheiddatums in Mehrfachauswahl.

Kommst du vom Dashboard mit aktivem
[Personenfilter](oberflaeche.md#dashboard) oder über eine Prüfvormerkung der
Periodenseite hierher, sind die passenden Personen bzw. **PKV-Prüfung
Periode #…** bereits als Filter gesetzt.

Der Knopf ![Excel-Symbol](icons/file-spreadsheet.svg) **Excel** lädt genau die
angezeigte Auswahl als Excel-Datei herunter: ein Blatt mit allen Kürzungen
einzeln (Bescheid, Kostenträger, Arztrechnung, Patient, Leistung, gekürzter
Betrag, umgerechneter Kürzungsbetrag, Begründung, Status) und ein Blatt
**Summen** je Person und Kostenträger.

Kürzungen, die die KI nicht gefunden oder falsch zugeordnet hat, werden am
Bescheid selbst nachgetragen und korrigiert – siehe
[Kürzungen bearbeiten](dokumentansicht.md#kürzungen-bearbeiten). Wichtig dabei:
Eine Wiederverarbeitung des Bescheids überschreibt diese Handarbeit wieder –
postbuch.net warnt davor im Dialog, verweigert die Wiederverarbeitung deshalb
aber nur, wenn eine PKV-Prüfvormerkung an einer Kürzung hängt (siehe
[Wiederverarbeiten](dokumentansicht.md#wiederverarbeiten)).

### Kürzungen als gesehen markieren

Jede Kürzung lässt sich einzeln als **gesehen** markieren – am Bescheid selbst
(siehe [Kürzungen bearbeiten](dokumentansicht.md#kürzungen-bearbeiten)) oder
direkt in der Kürzungenliste. Das ist reine Buchführung ohne fachliche Wirkung:
eine gesehene Kürzung sperrt nichts und löst nichts aus, auch nicht die
Wiederverarbeitung ihres Bescheids – sie hilft nur dabei, bereits durchgesehene
von noch offenen Kürzungen zu unterscheiden, die du noch prüfen möchtest. Auf
dem Dashboard werden nur ungesehene Kürzungen aufsummiert.

### Beihilfe-Kürzung zur PKV-Prüfung vormerken

Viele private Zusatzversicherungen erstatten über einen
**Beihilfeergänzungstarif** auch Positionen, die die Beihilfe gekürzt hat. Für
genau diesen Fall lässt sich eine Beihilfe-Kürzung mit
![Lesezeichen-Symbol](icons/bookmark-plus.svg) **Für PKV-Prüfung vormerken**
kennzeichnen (nur bei Kostenträger Beihilfe verfügbar). Die Vormerkung hängt an
der nächsten `SAMMELT`-PKV-Periode derselben Person und läuft automatisch mit
ins Abrechnungspaket, sobald diese Periode eingereicht wird – siehe
[Prüfblock für die PKV](#4-periode-einreichen--der-abrechnungs-assistent).
Solange sie offen ist, zeigt die Kürzung das Badge **PKV-Prüfung vorgemerkt**;
![Lesezeichen-Symbol](icons/bookmark-x.svg) **Vormerkung entfernen** nimmt sie
zurück. Nach der Einreichung wechselt sie automatisch auf **Bei PKV
eingereicht** und lässt sich nicht mehr zurücknehmen – dafür zuerst die
zugehörige PKV-Periode [zurückstufen](#perioden-von-hand-korrigieren). Eine
vorgemerkte oder eingereichte Vormerkung schützt außerdem ihren Bescheid und
ihre Kürzung vor dem Löschen bzw. der Wiederverarbeitung, siehe
[Kürzungen bearbeiten](dokumentansicht.md#kürzungen-bearbeiten).

Beim Vormerken lässt sich optional eine freie **Erläuterung** eintragen – etwa
ein Hinweis, warum konkret ein ergänzender Anspruch besteht. Sie steht über
![Bearbeiten-Symbol](icons/pencil.svg) **Erläuterung** jederzeit offen, solange
die Vormerkung noch nicht eingereicht ist, und landet beim Einreichen im
Vorblatt des Prüfblocks (siehe oben).

Auf der Periodenseite (![Abrechnung-Symbol](icons/calendar-range.svg) **Analyse
→ Abrechnungsperioden**) trägt jede PKV-Periode mit Vormerkungen das Badge
„_n_ zur Prüfung" und zeigt aufgeklappt einen gelb hinterlegten Kasten
**Prüffälle**: eine kompakte Liste der
vorgemerkten und bereits eingereichten Kürzungen dieser Periode, mit direktem
Link zur Kürzungsübersicht und – solange noch vorgemerkt – demselben
![Lesezeichen-Symbol](icons/bookmark-x.svg)-Knopf zum Entfernen.

> [!NOTE]
> 
> **Erstattet die PKV** die vorgemerkte Kürzung, erfolgt **keine automatische Zuordnung** zur Rechnung, sie muss manuell erfolgen.

## Inaktive ausblenden

Auf der Periodenseite (![Abrechnung-Symbol](icons/calendar-range.svg) **Analyse
→ Abrechnungsperioden**) blendet der Schalter **Inaktive ausblenden** die
Perioden von Menschen aus, die aus dem Haushalt entfernt sind oder den
jeweiligen Kostenträger nicht mehr haben. Er ist anfangs eingeschaltet, merkt
sich deine Wahl und erscheint nur, wenn es solche Perioden gibt.

Was noch zu tun ist, bleibt trotzdem sichtbar: eine `EINGEREICHT`e oder
`ZURÜCKGEHALTEN`e Periode und eine `SAMMELT`-Periode mit Rechnungen,
Anpinnungen oder Prüffällen.

## Perioden von Hand korrigieren

Die Periodenseite zeigt je Person und Kostenträger alle Perioden mit Status,
Anzahl Rechnungen, Summe, erwarteter und tatsächlicher Erstattung. Für den Fall,
dass etwas schiefging, gibt es manuelle Eingriffe:

In der eingeklappten Zeile stehen nur die Symbole; klappst du eine Periode auf,
tragen sie zusätzlich ihre Beschriftung. Ist eine Spalte schmal – etwa neben einer aufgeklappten
Periode oder auf dem Smartphone –, zeigen zugeklappte Zeilen nur Nummer, Status
und Beträge.

| Aktion                                                                  | Wirkung                                                               |
| ----------------------------------------------------------------------- | --------------------------------------------------------------------- |
| ![Einreichen-Symbol](icons/send.svg) **Einreichen**                     | springt direkt in den [Abrechnungs-Assistenten](#4-periode-einreichen--der-abrechnungs-assistent), um eine SAMMELT-Periode einzureichen |
| ![Zurück-Symbol](icons/rotate-ccw.svg) **Zurückstufen**                 | `EINGEREICHT` → `SAMMELT`, falls du doch nicht eingereicht oder die Einreichung zurückgezogen hast |
| ![Abschließen-Symbol](icons/check-check.svg) **Abschließen**            | `EINGEREICHT` → `ABGESCHLOSSEN` ohne Bescheid, nur für Perioden ohne Rechnungen (etwa nur mit angehefteten Dokumenten); Anzeige „Manuell abgeschlossen“ |
| ![Zurück-Symbol](icons/rotate-ccw.svg) **Wieder öffnen**                | manuell abgeschlossene Periode zurück auf `EINGEREICHT`               |
| ![Überspringen-Symbol](icons/skip-forward.svg) **Verzichten (AUSGELASSEN)** | Periode wird nicht eingereicht; eine neue Sammelperiode entsteht      |
| ![Wiederholen-Symbol](icons/rotate-ccw.svg) **Verzicht aufheben**       | `AUSGELASSEN` → `SAMMELT`                                              |
| ![Löschen-Symbol](icons/trash-2.svg) **Höchste Sammelperiode löschen**  | Rechnungen wandern in die nächstniedrigere offene Sammelperiode       |
| ![Zusammenführen-Symbol](icons/combine.svg) **Zusammenführen**          | eine Sammelperiode in eine andere schieben                            |
| ![Löschen-Symbol](icons/trash-2.svg) **Zuordnung nullen**               | Periode löschen und die Periodenzuordnung ihrer Rechnungen leeren     |

Perioden, die aus einer
[Teilabrechnung](#restperioden--wenn-ein-bescheid-nur-einen-teil-abrechnet)
stammen, zeigen zusätzlich ihre Herkunft an. Beim Zusammenführen, beim Löschen
der höchsten Sammelperiode und beim Nullen der Zuordnung entfällt diese
Herkunftsangabe.

An die Periode angeheftete Dokumente ziehen beim Zusammenführen und beim Löschen
der höchsten Sammelperiode mit um. **Zuordnung nullen** ist gesperrt, solange
noch Dokumente angeheftet sind. Beim Rückgängigmachen kehren Rechnungen,
angeheftete Dokumente und Erstattungssatz zurück; was inzwischen eingereicht
wurde, bleibt dort.

Die Dialoge erklären jeweils, was mit den enthaltenen Rechnungen passiert, und
die kritischen Schritte sind rückgängig zu machen. Perioden werden **nie**
automatisch weggeräumt.

Hängt an einer PKV-Periode eine offene [PKV-Prüfvormerkung](#kürzungen-ansehen),
wirkt sich das auf diese Aktionen aus: **Verzichten** sowie ein direkter
Statuswechsel auf `EINGEREICHT` außerhalb des Abrechnungs-Assistenten – etwa
**Wiederholen** nach einem **Zurückstufen** – lehnt postbuch.net ab, solange
die Vormerkung offen ist; erst verschieben oder entfernen. Die reguläre
Einreichung über den
[Abrechnungs-Assistenten](#4-periode-einreichen--der-abrechnungs-assistent)
ist davon nicht betroffen und nimmt die Vormerkung automatisch mit ins
Abrechnungspaket. **Zusammenführen** und **Höchste Sammelperiode löschen** nehmen
offene wie bereits eingereichte Vormerkungen automatisch mit auf die
Zielperiode; **Zuordnung nullen** lehnt ab, wenn die Periode dadurch ihren
notwendigen Periodenbezug verlieren würde.

![Ansicht Abrechnungsperioden](screenshots/perioden.jpg)

---

Weiter: [Analyse](analyse.md) ·
[Zurück zur Übersicht](README.md)
