# Die Dokumentansicht

Alles, was an einem einzelnen Dokument getan werden kann, passiert auf seiner
Detailseite unter `/postbuch/<Postnummer>`. Dieses Kapitel geht sie von oben
nach unten durch: Kopfzeile, Freigabe, Aktionsleiste, Metadaten, die
dokumentartspezifischen Blöcke – und den PDF-Betrachter daneben.

![Dokumentdetailseite einer Arztrechnung mit PDF-Panel](screenshots/dokument-detail.jpg)

## Aufbau

Am Desktop liegt die Seitenleiste links, in der Mitte die Daten, **rechts** das
PDF-Panel. Es öffnet sich auf der Detailseite von selbst, wenn das Dokument eine
Datei hat, und kann nicht geschlossen werden.

In der Mobilansicht gibt es kein PDF-Panel. Dort wechselt der Umschalter
**Daten | Dokument** in der Kopfleiste zwischen Metadaten und PDF, siehe
[Mobil und PWA](mobil-und-pwa.md#die-mobilansicht).

In der Kopfzeile steht links der ![Pfeil-zurück-Symbol](icons/arrow-left.svg)
Rücksprung dorthin, wo man hergekommen ist („Dokumente", „Zurück zur Akte",
„Kalender", „Zurück zum Chat" …). Kam man aus einer Liste, stehen rechts daneben
![Zurück-Symbol](icons/chevron-left.svg) und
![Weiter-Symbol](icons/chevron-right.svg) **Vor- und Zurück-Knöpfe mit der
Position** („7 / 43"), die durch genau diese Liste blättern – die Filterung
bleibt dabei erhalten.

Fehlt einem Dokument das semantische Embedding, steht darüber ein gelber Hinweis
samt Knopf ![Wiederholen-Symbol](icons/refresh-cw.svg) **Embedding nachholen**;
solange es fehlt, findet die Suche dieses Dokument nur über den Wortlaut.

## Status und Freigabe

Jedes Dokument trägt genau einen von drei Status. Er ist eine reine
Bearbeitungs-Markierung – er schränkt nichts ein, sondern beantwortet die Frage
„habe ich da schon draufgeschaut?".

| Badge            | Bedeutung                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **AI ✓**         | Die KI hat sauber durchgearbeitet: Sicherheitsgrad mindestens 0,9 (in der Kopfzeile als **QdE** ≥ 90 % ausgewiesen) und keine Reparatur an ihrer Antwort nötig. Der Normalfall. |
| **Review nötig** | Die KI war sich unsicher (< 0,9), ihre Antwort musste maschinell repariert werden **oder** sie hat eine Person genannt, die keinem erfassten Menschen eindeutig zuzuordnen ist (das Feld bleibt dann leer). Bitte nachsehen. |
| **User ✓**       | Ein Mensch hat das Dokument angesehen und freigegeben.                                                                                                                          |

![Freigabe-Symbol](icons/check-check.svg) **Freigabe erteilen** ist der erste
Knopf der Aktionsleiste und setzt den Status auf **User ✓**. Er ist grün
gefüllt, solange „Review nötig" ansteht, sonst grün umrandet, und wird nach der
Freigabe zu einem ausgegrauten „Freigabe erteilt". Das ist die einzige Stelle in
der Oberfläche, an der ein Status von Hand geändert wird – den Weg zurück gibt
es nur über **Strg+Z**, denn auch die Freigabe landet im Rückgängig-Verlauf.
Eine Wiederverarbeitung setzt den Status neu, wie beim ersten Durchlauf.

Praktisch heißt das: Die Kachel **Reviews ausstehend** auf dem Dashboard und der
Statusfilter der Dokumentliste sind die Arbeitsvorräte. Wer sie leerräumt, hat
alles gesehen, was die KI selbst für wacklig hielt.

## Die Aktionsleiste

Sie steht direkt unter der Kopfzeile und ist in Gruppen sortiert: erst der
Arbeitsablauf, dann Besprechen, dann Archivieren, dann die technischen
Eingriffe, ganz rechts das Löschen.

| Knopf                                                                   | Wirkung                                                                                        |
| ----------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| ![Freigabe-Symbol](icons/check-check.svg) **Freigabe erteilen**         | Status → User ✓ (siehe oben)                                                                   |
| ![Bezahlt-Symbol](icons/banknote.svg) **Als bezahlt markieren**         | Nur bei Rechnungen. Verbucht den offenen Rest als heute gezahlt; danach steht dort „Bezahlt".  |
| ![Chat-Symbol](icons/message-circle.svg) **Im Chat besprechen**         | Springt in den Assistenten, mit `#<Postnummer>` schon im Eingabefeld                           |
| ![Archiv-Symbol](icons/archive.svg) **Archivieren** / **Historisch**    | Setzt bzw. entfernt die Historisch-Markierung                                                  |
| ![Wiederverarbeiten-Symbol](icons/refresh-cw.svg) **Wiederverarbeiten** | Lässt die KI das Dokument neu analysieren                                                      |
| ![PDF-ersetzen-Symbol](icons/file-up.svg) **PDF ersetzen** (bzw. **Fehlende PDF reimportieren**) | Tauscht die Datei aus bzw. reicht sie nach, behält alles andere |
| ![Löschen-Symbol](icons/trash-2.svg) **Löschen**                        | Löscht den Datenbankeintrag; verschiebt die PDF nach `<postbuch.net-Wurzelverzeichnis>/_trash` |

Wer nur **Lesezugriff** hat, sieht von dieser Leiste ausschließlich **Im Chat
besprechen** – der Chat funktioniert lesend. Alle anderen Knöpfe fehlen; das
Gleiche gilt für sämtliche Stift- und Papierkorb-Symbole weiter unten auf der
Seite. Ist der Lesezugriff auf die eigenen Dokumente beschränkt, fehlt auch
der Chat-Knopf, ebenso Akten, Wiedervorlagen und Anpinnen (siehe
[Sicherheit](sicherheit.md#lesezugriff-auf-die-eigenen-dokumente-beschränken)).

### Archivieren („Historisch")

Archivieren **löscht nichts, verschiebt nichts und ändert keine Daten**. Es
setzt eine einzige Markierung – „historisch" – die überall dort greift, wo
postbuch.net von sich aus eine Liste zusammenstellt.

**Wozu das gut ist.** Ein Postbuch wächst nur. Nach ein paar Jahren stehen Dinge
in den Listen, die niemanden mehr interessieren, aber jede Übersicht
verrauschen: der 2019 endabgerechnete Stromvertrag samt Schlussrechnung und
Kündigungsbestätigung, die Unterlagen des verkauften Autos, der abgelaufene
Handyvertrag, die Korrespondenz eines abgeschlossenen Schadensfalls. Diese
Dokumente will man nicht löschen – man braucht sie unter Umständen noch für
Steuer, Gewährleistung oder Nachweise –, aber man will sie auch nicht mehr
täglich sehen. Genau dafür ist die Markierung da: **abgeschlossener Vorgang,
aufbewahrt, aber weggeräumt.**

Die Faustregel: archivieren nur, wenn zu einem Vorgang _nichts mehr passieren
wird_. Solange noch eine Rechnung offen, eine Frist unbeantwortet oder eine
Erstattung unterwegs ist, bleibt das Dokument aktuell.

**Was sich dadurch ändert:**

| Ort                                                                             | Wirkung                                                                                                   |
| ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| ![Dokumente-Symbol](icons/file-text.svg) **Dokumentliste**                      | ausgeblendet, bis der Archiv-Schalter oben rechts eingeschaltet wird                                      |
| ![Suche-Symbol](icons/search.svg) **Suche**                                     | ausgeblendet, bis der Archiv-Schalter über der Trefferliste eingeschaltet wird                            |
| ![Dashboard-Symbol](icons/layout-dashboard.svg) **Dashboard**                   | zählt nicht mit – weder in „Dokumente gesamt" noch in den Verteilungen nach Lebensbereich und Dokumentart |
| **Offene Rechnungen**                                                           | bleiben im Fälligkeitskalender sichtbar                                                                   |
| ![Analyse-Symbol](icons/circle-alert.svg) **Analyse → Unbezahlt, Kürzungen**    | bleiben außen vor                                                                                         |
| ![Handwerker-Symbol](icons/wrench.svg) **Analyse → Handwerker**                 | **zählt weiter mit** – der Lohnanteil bleibt absetzbar; die Zeile wird als **Archiviert** gekennzeichnet; ebenso in **Analyse → Gesundheitskosten** |
| ![Abrechnungsperioden-Symbol](icons/calendar-range.svg) **Abrechnungsperioden** | **bleiben unberührt** – die Rechnung zählt weiter zur Periode und wird mit eingereicht                    |
| ![Kalender-Symbol](icons/calendar-clock.svg) **Kalender und Wiedervorlagen**    | Termine laufen unverändert weiter                                                                         |
| ![Assistent-Symbol](icons/message-circle.svg) **Assistent**                     | findet sie weiter, kennzeichnet sie aber in seinem Kontext ausdrücklich als **ARCHIVIERT**                |
| **Direkte Postnummer**                                                          | funktioniert unverändert – wer `P000123` eingibt oder den Link kennt, landet direkt dort                  |

Das Dokument selbst bleibt vollständig: Datei, Metadaten, Akten, Notiz,
Erstattungsbezüge, Verbleib. Nichts wird abgeschnitten.

Genau deshalb ist Archivieren **kein Ersatz für eine inhaltliche Klärung**: Eine
unbezahlte Rechnung bleibt eine unbezahlte Rechnung, sie ist nur ausgeblendet.
Wird sie später zurückgeholt, steht sie sofort wieder in „Unbezahlt". Wo eine
Forderung tatsächlich erloschen ist, gehört die Rechnung zusätzlich
[ersetzt](#sonderfall-korrekturrechnung) – der klassische Fall ist die
Korrekturrechnung – oder ihr Rechnungsblock [entfernt](#rechnung-invalidieren).

Umgekehrt gilt dasselbe: **Archivieren entwertet nichts.** Wo eine Zahl über das
Wegräumen hinaus gilt, zählt sie weiter – der Lohnanteil einer
Handwerkerrechnung nach § 35a EStG bleibt in **Analyse → Handwerker** in der
Jahressumme, und eine Arztrechnung bleibt in ihrer Abrechnungsperiode, bis diese
eingereicht ist. In beiden Ansichten sind archivierte Rechnungen ausdrücklich
als **Archiviert** gekennzeichnet, damit klar ist, woraus sich eine Summe
zusammensetzt. Soll eine Arztrechnung nicht mit eingereicht werden, setzt man
ihr **AP-Feld auf leer** statt sie zu archivieren; siehe
[PKV, Beihilfe und Abrechnung](abrechnung-pkv-beihilfe.md).

**Wie man wieder herankommt** – vier Wege, je nachdem, was man weiß:

1. **Postnummer eintippen.** In der Suche wird der Historisch-Filter bei einer
   Nummerneingabe grundsätzlich ignoriert.
2. ![Archiv-Symbol](icons/archive.svg) **Archiv-Schalter in der Dokumentliste.**
   Das Archiv-Symbol rechts über der Tabelle blendet die historischen Dokumente
   wieder ein („Historische Dokumente einblenden"). Ist er aktiv, erscheint
   zusätzlich das Kästchen **Nur historische** in der Filterleiste – damit sieht
   man ausschließlich das Archiv, was beim Aufräumen praktisch ist.
3. ![Archiv-Symbol](icons/archive.svg) **Archiv-Schalter in der Suche.**
   Dasselbe Symbol über der Trefferliste („Archivierte Einträge einblenden");
   archivierte Treffer erscheinen dann ausgegraut zwischen den übrigen.
4. **Über die Akte.** Eine Akte zeigt ihre Dokumente unabhängig von der
   Markierung.

![Archiv-Symbol](icons/archive.svg) **Zurückholen** geht genauso wie das
Archivieren: Detailseite öffnen, derselbe Knopf – er heißt dann
![Archiv-Symbol](icons/archive.svg) **Historisch** und ist hervorgehoben –
entfernt die Markierung wieder. Auch das steht im Rückgängig-Verlauf und ist mit
**Strg+Z** sofort zurücknehmbar.

**Ganze Akten** lassen sich in einem Zug archivieren, wahlweise samt aller
enthaltenen Dokumente; das ist der übliche Weg für einen abgeschlossenen Vorgang
und in [Akten, Verbleib und Wiedervorlagen](akten-und-organisation.md)
beschrieben. Auch der Assistent kann das auf Zuruf erledigen.

### Wiederverarbeiten

![Wiederverarbeiten-Symbol](icons/refresh-cw.svg) Öffnet einen Dialog mit drei
Stellschrauben:

1. **Freitext-Hinweis an die KI** – „Bitte die Einzelpositionen genauer
   extrahieren…". Optional, wirkt nur für diesen Lauf.
2. **KI-Modell** – _Auto_ (Standard, mit automatischer
   Schwierigkeitseinschätzung) oder eine feste Stufe: _Lang_, _Leicht_,
   _Mittel_, _Schwer_. Zu jeder Stufe stehen das konkrete Modell und der
   Anbieter; Stufen, deren Modell weder PDFs noch Bilder verarbeiten kann, sind
   mit **nur Text** gekennzeichnet. Bei jeder festen Stufe entfällt die
   Voranalyse – das gewählte Modell wird direkt verwendet. Die Stufen gibt es
   nur bei der Einzelwahl ([Modellwahl](ki-provider.md#modellwahl)); mit zwei
   Aufgabentypen steht hier nur _Auto_ mit dem Modell für **Anspruchsvoll &
   Komplex**.
3. **Eingescannten Text verwerfen (nur das Bild an die KI geben)** – erscheint
   nur, wenn das PDF überhaupt eine Textebene hat. postbuch.net kreuzt das
   Kästchen von sich aus an, wenn es eine automatisch erkannte OCR-Textebene
   erkennt, die die KI eher in die Irre führt. Bei einer „nur Text"-Stufe ist
   die Option gesperrt – ohne Textebene bliebe dort nichts übrig, was das Modell
   lesen könnte.
   Reine Scans, deren Text nur aus der unsichtbaren Texterkennung besteht,
   gehen ohnehin immer als Bild an die KI.

Die Wiederverarbeitung ist **nicht umkehrbar**: Sie ersetzt den Datensatz und
löscht dabei den gesamten Rückgängig-Verlauf. Der Dialog sagt das auch. Bei
einem **Erstattungsbescheid** steht zusätzlich der Warnhinweis, dass manuelle
Korrekturen an Zuordnungen und Kürzungen vollständig durch die KI überschrieben
werden.

Für Fälle, in denen die Pipeline einen Zustand gar nicht zuverlässig
zurückbauen könnte, gibt es zusätzlich einen serverseitigen Riegel. Ist die
Wiederverarbeitung für ein Dokument gesperrt, erscheint der
**Wiederverarbeiten**-Knopf von vornherein ausgegraut – ein Mouseover nennt
den Grund. Ohne diese Vorabprüfung würde der Knopf normal aussehen und erst
nach dem Klick mit einer Fehlermeldung ablehnen. Gesperrt ist die
Wiederverarbeitung in genau drei Fällen:

- die **Arztrechnung** ist mit einem Erstattungsbescheid verknüpft – hier
  bleibt sie komplett gesperrt, weil eine bereits abgerechnete Zuordnung sonst
  ins Leere liefe,
- der **Erstattungsbescheid** enthält eine PKV-Prüfvormerkung – die
  Vormerkung hängt fest an der Kürzungszeile und ließe sich sonst nicht
  sauber auflösen,
- das Dokument steckt in einer laufenden Dateiablage-Migration.

Alle anderen Zustände an einem Bescheid selbst – Rechnungs- und
Positionszuordnungen, eine Periodenbindung, eine als gesehen markierte
Kürzung, eine als „ohne Rechnungsbezug" bestätigte Position – blockieren die
Wiederverarbeitung **nicht**. Sie ist hier ein ausdrücklich vorgesehener
Korrekturweg: postbuch.net nimmt die Periodenwirkung des Bescheids vor dem
Neuaufbau automatisch zurück (siehe oben) und warnt lediglich, dass dabei
manuelle Korrekturen verloren gehen.

Die Meldung im gesperrten Fall nennt jeweils den Grund und die betroffenen
Bescheide. Bei einer Arztrechnung korrigiert man die Daten dann direkt statt
neu zu extrahieren.

Der Lauf selbst läuft im Hintergrund über dieselbe Warteschlange wie ein Import;
der Fortschritt erscheint in der Aufgabenleiste. Man kann die Seite verlassen.

### PDF ersetzen

![PDF-ersetzen-Symbol](icons/file-up.svg) Für den Fall, dass dieselbe Sache noch
einmal besser eingescannt wurde. Die Postnummer bleibt, ebenso Betreff,
Adressat, Detailtabellen, Aktenzuordnung und Notizen – ausgetauscht wird nur die
Datei, **ohne** KI-Lauf. Der ![PDF-ersetzen-Symbol](icons/file-up.svg) Knopf
führt in den Import, wo ein neuer Scan ausgelöst, die Seiten
[mit der Kamera](dokumente-importieren.md#mit-der-kamera-in-postbuchnet) neu
aufgenommen oder eine (auch mehrere, zusammenzuführende) PDF-Datei hochgeladen
wird. Die alte Datei wandert
in den Ordner **`<postbuch.net-Wurzelverzeichnis>/_trash`** der Dateiablage; die
Aktion ist mit **Strg+Z** rückgängig zu machen. Das ist der
[eigene Papierkorb von postbuch.net](storage-backends.md#der-postbuchnet-papierkorb),
nicht der Systempapierkorb von OneDrive oder Nextcloud. Ist die alte Datei dort
nicht mehr vorhanden, meldet postbuch.net das beim Rückgängigmachen und lässt
die aktuelle Datei an ihrem Platz.

Scheitert der Austausch, etwa weil die Dateiablage nicht erreichbar ist, behält
das Dokument seine bisherige Datei. Ein neuer Scan bleibt dann liegen und wird
automatisch erneut übergeben. Wird die Datei desselben Dokuments gerade schon
ersetzt oder gedreht, weist postbuch.net den zweiten Vorgang mit einer Meldung ab.

Fehlt die Datei in der Dateiablage bereits nachweislich (siehe
[Wenn eine Datei endgültig fehlt](storage-backends.md#wenn-eine-datei-endgültig-fehlt)),
heißt derselbe Knopf stattdessen **Fehlende PDF reimportieren**: Es gibt keine
alte Datei mehr zu verschieben, daher entfällt der Papierkorb-Schritt und die
Aktion lässt sich anschließend nicht rückgängig machen.

### Löschen

![Löschen-Symbol](icons/trash-2.svg) Löscht Datenbankeintrag und Datei. Der
Bestätigungsdialog nennt die Postnummer und weist darauf hin, dass die Aktion
nicht rückgängig zu machen ist und den Rückgängig-Verlauf leert.

Zwei Dinge sind dabei wichtig:

- **Reihenfolge und Fundort.** Erst wird die Datei nachweislich nach
  **`<postbuch.net-Wurzelverzeichnis>/_trash`** verschoben, danach die
  Datenbankzeile gelöscht. Scheitert der erste Schritt, bleibt das Dokument
  vollständig erhalten – es gibt keine verwaisten Dateien und keine
  vorgetäuschten Löschungen. `<postbuch.net-Wurzelverzeichnis>/_trash` ist der
  [eigene Papierkorb von postbuch.net](storage-backends.md#der-postbuchnet-papierkorb),
  **nicht** der Systempapierkorb von OneDrive oder Nextcloud. Keiner der beiden
  Anbieter leert diesen normalen Ordner automatisch; die Datei bleibt dort, bis
  du sie selbst verschiebst oder löschst. Der gelöschte Datenbankeintrag und
  seine Metadaten lassen sich dadurch allerdings nicht automatisch zurückholen.
- **Löschschutz.** Eine Arztrechnung, auf die ein Erstattungsbescheid verweist –
  über eine Position oder eine Kürzung –, lässt sich nicht löschen. Die Meldung
  nennt die betroffenen Bescheide; zuerst muss dort die Zuordnung gelöst oder
  der Bescheid selbst gelöscht werden. Dieser Schutz sitzt zusätzlich als Regel
  in der Datenbank und lässt sich auch über Import- oder Wartungswege nicht
  umgehen. Ebenso gesperrt sind ein Bescheid, an dessen Kürzungen noch eine
  PKV-Prüfvormerkung hängt, ein Dokument mit Dokument-Pins in einer
  Abrechnungsperiode und eine Rechnung, die mit einer Korrektur- bzw.
  Ursprungsrechnung verknüpft ist. In allen Fällen bleibt der
  Bestätigungsdialog offen und nennt den Grund samt dem nötigen ersten
  Schritt; der Rückgängig-Verlauf bleibt dabei erhalten.

## Metadaten und Verknüpfungen einsehen/verwalten

In der Mitte des Bildschirms liegt der **Metadatenbereich**. Dort finden sich
alle Daten, die postbuch.net aus dem Dokument selbst oder aus der KI-Analyse
extrahiert hat, die Felder, die du selbst eintragen kannst sowie hergestellte
Verknüpfungen mit Akten und Erstattungsbescheiden. Die Metadatenkarte ist in
zwei Abschnitte unterteilt: oben die **Abzeichenleiste** mit den wichtigsten
Kenndaten, darunter die **Felder** mit allen weiteren Informationen.

Die Metadaten können sehr umfassend sein. Im folgenden werden sie beispielhaft
an einer Arztrechnung dargestellt und in drei Spalten gruppiert. Tatsächlich
stehen alle diese Informationen untereinander und lassen sich durch Scrollen
erreichen:

![Metadaten und Fachblöcke einer Dokumentdetailseite](screenshots/dokument-detail-metadaten-cropped.jpg)

![Bearbeiten-Symbol](icons/pencil.svg) Die große Karte unter der Aktionsleiste
enthält die allgemeinen Daten jedes Dokuments. Ihre Kopfzeile beginnt mit der
**Postnummer**. Rechts daneben steht die Abzeichenleiste – thematisch gruppiert
und über die Breite verteilt, nach demselben Muster wie die Aktionsleiste
darüber. Bei Platzmangel bricht die Leiste um.

Vier Gruppen, von links nach rechts:

1. **Verbleib.** Ein ![Wolken-Symbol](icons/cloud.svg) **Wolkensymbol** öffnet
   die Originaldatei in der Dateiablage (OneDrive bzw. Nextcloud/ownCloud) in einem
   neuen Tab; fehlt der Link, fehlt auch das Symbol. Daneben der **Verbleib**
   des Papieroriginals – anklickbar, mit Etikettendruck; ist nichts eingetragen,
   steht dort „? Original". Siehe
   [Akten, Verbleib und Wiedervorlagen](akten-und-organisation.md) und
   [Etiketten drucken](etiketten-drucken.md).
2. **Einordnung.** **Lebensbereich × Dokumentart** als zwei Badges (siehe
   unten).
3. **KI-Analyse.** Das **KI-Modell**, das das Dokument zuletzt gelesen hat –
   bei einer Arztrechnung, die ein stärkeres Modell nachgelesen hat, also das
   Modell der Nachlese, bei einem Bescheid das des letzten Schritts der
   Kürzungszerlegung. Ein Klick klappt eine Tabelle auf, die jeden KI-Aufruf
   der letzten Verarbeitung einzeln zeigt (etwa Voranalyse, Klassifizierung,
   Einzelpositionen, Nachlese, Reparatur, bei Bescheiden zusätzlich
   Bescheid-Auswertung und Kürzungszerlegung) mit Modell, Input- und
   Output-Token und Kosten, darunter die Gesamtzeile. Ist für ein Modell kein
   Preis hinterlegt, steht bei den Kosten „–“ und die Gesamtzeile beginnt mit
   „mind.“.
   Daneben **QdE** in Prozent – die _Qualität der Extraktion_, also wie sicher
   sich die KI beim Auslesen war. Gab es Qualitätswarnungen, ist auch dieses
   Badge aufklappbar und zeigt sie im Klartext.
4. **Freigabe.** Der **Status** des Dokuments.

Darunter stehen die Felder. Jedes trägt neben der Überschrift ein
![Bearbeiten-Symbol](icons/pencil.svg) **Stiftsymbol**; ein Klick macht daraus
ein Eingabefeld mit ![Speichern-Symbol](icons/check.svg) **Speichern**,
![Abbrechen-Symbol](icons/x.svg) **Abbrechen** und einem
![Löschen-Symbol](icons/trash-2.svg) Papierkorb-Symbol zum **Leeren** des Feldes
(Rückfrage: „Wirklich entfernen?"). Bearbeitbar sind:

| Feld                 | Anmerkung                                                 |
| -------------------- | --------------------------------------------------------- |
| **Briefdatum**       | Datum auf dem Schreiben                                   |
| **Richtung**         | Eingangspost oder Ausgangspost                            |
| **Familienmitglied** | Adressat, bei Ausgangspost der Absender                   |
| **Kontakt**          | die Gegenseite (Absender bzw. Empfänger)                  |
| **Fremdes Zeichen**  | Aktenzeichen, Kundennummer, Vorgangsnummer der Gegenseite |
| **Betreff**          | einzeilig                                                 |
| **Zusammenfassung**  | mehrzeilig, **Strg+Enter** speichert, **Esc** bricht ab   |
| **Schlagwörter**     | einzeln entfernen, neue über ein Eingabefeld hinzufügen   |

**Jede** dieser Änderungen landet im Rückgängig-Verlauf, benannt nach dem Feld.
**Strg+Z** nimmt sie zurück, **Strg+Y** (oder **Strg+Umschalt+Z**) stellt sie
wieder her; der Verlauf fasst die letzten zehn Schreibaktionen und lebt nur im
aktuellen Browser-Tab.

### Dateiname in der Ablage

Klein und grau im Fuß der Metadatenkarte, neben **QR-Codes erneut suchen**,
steht hinter „Datei:“ der **Dateiname in der Ablage**. Er besteht aus einem frei
wählbaren Namen, der Kennung des Dokuments und der Endung, zum Beispiel
`Stromabrechnung P000123.pdf`. Beim Ablegen bildet postbuch.net ihn aus dem
Briefdatum und einem kurzen, sprechenden Namen, den die KI vorschlägt, etwa
`2026-03-01 Stadtwerke Stromabrechnung P000123.pdf`; ohne erkanntes Datum
beginnt er mit `[undatiert]`. Ein langer Name wird in der Zeile abgekürzt; der
volle Name erscheint beim Darüberfahren. Mit Schreibrecht öffnet der Stift das
Namensfeld; **Umbenennen** benennt die Datei in der Dateiablage um. Kennung und
Endung bleiben immer erhalten. Unzulässige Zeichen werden entfernt, ein sehr
langer Name wird gekürzt – die Zeile zeigt danach den tatsächlichen Namen.

### Erkannte QR-Codes

postbuch.net liest beim Einlesen jedes Dokuments automatisch bis zu 40 Seiten
lokal nach QR-Codes ab – ohne KI, rein bildbasiert. Typischer Fund bei
privatärztlichen Rechnungen: ein **GiroCode** (Überweisungs-QR nach
EPC-Standard) und ein Link, etwa ins Portal des Abrechners, beide auf dem
Deckblatt. Links heißen in der Liste neutral **Weblink**. Gefundene Codes stehen im Fuß der Metadatenkarte, sobald wenigstens
einer vorliegt – je Eintrag Name, Seitenzahl und Inhalt:

- Ist der Inhalt ein `http`/`https`-Link, steht er als anklickbarer Host (öffnet
  in einem neuen Tab); der volle Link erscheint bewusst nicht im Klartext,
  sondern nur als Ziel des Links.
- Ein GiroCode zeigt kurz **Empfänger · Betrag**, der volle EPC-Zahlungssatz
  lässt sich über **Details** ausklappen.
- Alles andere steht als Rohtext.

> [!WARNING]
>
> Ein Link aus einem eingescannten Dokument stammt aus einer fremden Quelle. Vor
> dem Anklicken den angezeigten Host prüfen.

Steht auf einer Rechnung genau ein GiroCode, übernimmt postbuch.net beim
Einlesen die Überweisungsdaten aus dem Code statt aus dem gedruckten Text: IBAN,
Kontoinhaber und Verwendungszweck. Der Code ist maschinenlesbar und trägt eine
Prüfziffer, das ist verlässlicher als die Lesung der KI. Den Rechnungsbetrag
ergänzt der Code nur, wenn die KI keinen gefunden hat – der Betrag im Code ist
der Zahlbetrag und kann nach Abschlag oder Gutschrift abweichen. Bei mehreren
verschiedenen GiroCodes bleibt es bei der Lesung der KI. Dasselbe gilt für
**QR-Codes erneut suchen**: Die Suche aktualisiert nur die Liste, nicht den
Rechnungsblock.

Liest die KI eine IBAN, deren Länge oder Prüfziffer nicht stimmt, bleibt das Feld
leer. Trage sie dann vom Dokument ab. Eine passende Prüfziffer schließt die
meisten, aber nicht alle Lesefehler aus.

Wurde ein Dokument vor Einführung dieser Funktion eingelesen, fehlt die QR-Liste
zunächst. Nutzer mit Schreibrecht sehen dann den Knopf
![QR-Code-Symbol](icons/qr-code.svg) **QR-Codes suchen**, der die Erkennung
einmalig für dieses eine Dokument nachholt. Ein automatischer Massen-Nachlauf
über den gesamten Bestand findet nicht statt. Sind bereits Codes gefunden, steht
stattdessen der unauffällige Text **QR-Codes erneut suchen** darunter.

### Lebensbereich und Dokumentart ändern

Ein Klick auf eines der beiden Badges öffnet **L×D-Einordnung ändern**. Beide
Werte werden gemeinsam gewählt und gemeinsam gespeichert – _Lebensbereich_ ist
„worum geht es inhaltlich?", _Dokumentart_ ist „welche Form hat das Dokument?".

Was danach passiert, entscheidet der Server:

- **Nichts geändert** → die Einordnung wird nur bestätigt und protokolliert.
- **Verträglicher Wechsel** (die neue Kombination nutzt dieselben Fachtabellen)
  → Datenbank und Dateiablageort werden direkt angepasst; die Datei wird in der
  Dateiablage in den passenden Ordner verschoben. Kein KI-Lauf, keine Kosten.
- **Unverträglicher Wechsel** (andere Fachtabellen, z. B. Bericht → Rechnung) →
  postbuch.net fragt nach: Die passenden Felder gibt es nur durch eine neue
  Extraktion. Nach der Bestätigung läuft eine Wiederverarbeitung im Hintergrund,
  mit einer Korrekturanweisung, die den gewünschten Zieltyp benennt. Der oben
  beschriebene Schutz gegen destruktive Wiederverarbeitung gilt hier genauso.
  Ist die Rechnung mit einer [Korrekturrechnung](#sonderfall-korrekturrechnung)
  verbunden und würde sie durch den Wechsel zu einer anderen Art (z. B.
  Arztrechnung → Arztbericht), lehnt postbuch.net den Wechsel sofort ab, statt
  erst die Wiederverarbeitung zu starten.

## Notiz

Unter der Metadatenkarte liegt die **Notiz** – ein freier, gelb hinterlegter
Text in Markdown, mit Überschriften, Listen, Tabellen und Links. Verweise der
Form `[[[P000123]]]` werden zu klickbaren Sprüngen auf andere Dokumente,
`[[[A000123]]]` auf eine Akte. Es gibt je Dokument genau eine Notiz;
![Speichern-Symbol](icons/check.svg) **Strg+Enter** speichert,
![Abbrechen-Symbol](icons/x.svg) **Esc** bricht ab, das
![Löschen-Symbol](icons/trash-2.svg) Papierkorb-Symbol löscht sie.

Die Notiz ist der richtige Ort für alles, was das Dokument selbst nicht hergibt:
worüber am Telefon gesprochen wurde, was als Nächstes zu tun ist, warum ein
Betrag abweicht.

## Wiedervorlagen

Darunter die Karte ![Wiedervorlage-Symbol](icons/calendar-clock.svg)
**Wiedervorlagen (n)** – n zählt die offenen. Jeder Eintrag besteht aus **Fällig
am** und **Aktion** („z. B. Vertrag kündigen"); überfällige Zeilen sind rot,
erledigte grün und durchgestrichen, und die Restzeit steht lesbar daneben („in 3
Wochen", „Heute fällig"). Je Zeile: ![Erledigt-Symbol](icons/check.svg) abhaken
bzw. ![Wieder öffnen-Symbol](icons/rotate-ccw.svg) wieder öffnen,
![Bearbeiten-Symbol](icons/pencil.svg) bearbeiten,
![Löschen-Symbol](icons/trash-2.svg) löschen – alles rückgängig zu machen. Wo
die Termine sonst noch auftauchen und wie erinnert wird, steht in
[Akten, Verbleib und Wiedervorlagen](akten-und-organisation.md).

## Akten

Der Block ![Akten-Symbol](icons/folder-open.svg) **Akten** listet die
elektronischen Akten, in denen das Dokument liegt, jeweils mit einem
![Löschen-Symbol](icons/trash-2.svg) Papierkorb zum Herauslösen (Rückfrage „Aus
Akte entfernen?"). Der ![Hinzufügen-Symbol](icons/plus.svg) Zuordnen-Knopf
öffnet ein Menü mit:

- ![KI-Vorschläge-Symbol](icons/sparkles.svg) **KI-Vorschlägen** – semantisch
  ähnliche Akten mit Trefferquote in Prozent,
- den **zuletzt benutzten** Akten,
- ![Akte-wählen-Symbol](icons/folder-open.svg) **Akte wählen…** – springt in das
  Aktenverzeichnis, wo die Zielakte gesucht wird; oben läuft dabei ein Banner
  mit „Zur Akte hinzufügen" mit,
- ![Neue-Akte-Symbol](icons/folder-plus.svg) **Neue Akte anlegen…** – Betreff
  eintippen, **Anlegen & öffnen**.

Existiert ein Embedding, steht daneben außerdem ein Knopf
![Suche-Symbol](icons/search.svg) **Ähnliche Dokumente**, der die semantische
Suche mit diesem Dokument als Anfrage öffnet.

Der Knopf ![Anheften-Symbol](icons/pin.svg) **„An PKV-/Beihilfeperiode
anheften"** erscheint, wenn eine Person eine offene PKV- oder Beihilfeperiode
hat. Er fügt jedes Dokument zusätzlich einer solchen Periode zu – für PKV,
Beihilfe oder beides. Im Dialog wählst du Person, Kostenträger und einen
**Grund**; der Grund ist Pflicht.

Das angeheftete Dokument läuft am Ende des Abrechnungspakets als zusätzliche
Unterlage zur Kenntnisnahme mit, nicht als Teil der regulären Einreichung.

Solange die Abrechnung noch nicht bestätigt ist, kannst du die Anheftung im
Bereich Akten bearbeiten oder wieder lösen. Nach der Bestätigung wird sie als
eingereicht geführt und kann nicht mehr zurückgenommen werden. Einzelheiten zum
Ablauf stehen unter
[Beliebige Dokumente anheften](abrechnung-pkv-beihilfe.md#beliebige-dokumente-anheften).

## Die Fachblöcke

Unterhalb der Metadaten folgen die **Fachblöcke**: Karten, die es nur bei
bestimmten Dokumenten gibt und die genau das zeigen, was diese Art von Schreiben
ausmacht. Welcher Block erscheint, entscheidet postbuch.net beim Verarbeiten
allein aus der Einordnung **Lebensbereich × Dokumentart** – nicht die KI wählt
ihn aus.

| Dokument                                                                             | Fachblock                                                                                           |
| ------------------------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------- |
| Arztrechnung, Laborrechnung, Hilfsmittelrechnung, Rezept in _Gesundheit_ oder _Tier_ | Rechnung, medizinisch – [Untertyp](#untertyp-arztrechnung-laborrechnung-hilfsmittelrechnung-rezept) |
| Handwerkerrechnung in _Wohnen_                                                       | Rechnung mit Lohnanteil – [Untertyp](#untertyp-handwerkerrechnung)                                  |
| jedes andere Dokument mit einer bezifferten Zahlungsforderung                        | Rechnung, allgemein – [Untertyp](#untertyp-sonstige-rechnung)                                       |
| Erstattungsbescheid in _Gesundheit_ oder _Tier_                                      | [Erstattungsbescheid](#obertyp-erstattungsbescheid)                                                 |
| Arzt-/Tierarztbericht in _Gesundheit_ oder _Tier_                                    | [Bericht](#arztbericht-und-tierarztbericht)                                                         |
| alles Übrige                                                                         | keiner – es bleibt bei den Metadaten                                                                |

Die ersten drei Zeilen sind Spielarten **derselben Sache** – eines
Rechnungsblocks. Was für alle drei gilt, steht einmal unter _Obertyp: Rechnung_;
was nur für eine Spielart gilt, im jeweiligen Untertyp darunter.

### Obertyp: Rechnung

> [!WARNING]
>
> Alle Zahlen und Daten in den Rechnungs-Fachblöcken hat eine KI aus dem PDF
> gelesen. Sie kann sich verlesen, Beträge verwechseln, Positionen überspringen
> oder Zeitangaben falsch zuordnen – auch dann, wenn die Anzeige völlig
> plausibel aussieht. **Prüfe jeden Wert gegen das Original, bevor du danach
> zahlst, etwas einreichst oder ihn in eine Steuererklärung übernimmst.** Das
> gilt besonders für Betrag, IBAN, Verwendungszweck und Lohnanteil. Der QdE-Wert
> in der Abzeichenleiste sagt nur, wie sicher sich die KI war – nicht, ob sie
> recht hatte. Jedes Feld ist von Hand überschreibbar; das ist ausdrücklich
> vorgesehen und kein Notbehelf.

Ein Rechnungsblock entsteht immer dann, wenn das Dokument eine **konkrete,
bezifferte Zahlungsforderung oder Abrechnung** enthält – die Handwerkerrechnung
genauso wie die Beitragsrechnung des Vereins oder der Kaufbeleg. Eine bloße
Mitteilung über künftige Kosten reicht nicht: Abschlagsankündigung,
Beitragsanpassung oder Preiserhöhung bekommen keinen Block, weil dort nichts
Fälliges steht.

Ein Dokument mit Rechnungsblock nimmt damit an allem teil, was postbuch.net über
offene Beträge weiß: Es taucht in ![Analyse-Symbol](icons/circle-alert.svg)
**Analyse → Unbezahlt** auf, zählt in die Summe offener Beträge auf dem
Dashboard und erscheint im Fälligkeitskalender.

#### Rechnungsblock manuell hinzufügen

Eine Arztrechnung hat einen eigenen Pflichtblock. Fehlt er in einem älteren
Eintrag, wähle **Arztrechnungsblock ergänzen**. Bei einem vorhandenen allgemeinen
Rechnungsblock überträgt **In Arztrechnungsblock übernehmen** die Rechnungsdaten
samt Zahlungen. Danach kannst du auch die Leistung und die Einzelpositionen
der Arztrechnung erfassen.

Bei einem allgemeinen Dokument ohne Rechnungsdaten wähle **Rechnungsblock
hinzufügen**. Die Felder bearbeitest du über das Stift-Symbol. Am Handy stehen
die Aktionen unter **Daten**. Du brauchst Schreibrechte.

#### Was im Rechnungsblock steht

![Rechnungsblock eines Rechnungsdokuments](screenshots/dokument-detail-rechnungsblock.jpg)

Die Kopfzeile des Blocks trägt seinen Namen, bei medizinischen Rechnungen
zusätzlich die Postnummer und das [SymLink](#symlinks)-
![Verknüpfen-Symbol](icons/link-2.svg) **Kettensymbol**. Rechts steht das Menü
![Rechnung-Symbol](icons/receipt.svg) **Rechnung** mit allem, was die Rechnung
als Ganzes betrifft:

- ![Bestreiten-Symbol](icons/alert-triangle.svg) **Rechnung bestreiten …**
  bzw. **Streitfall bearbeiten …** (siehe
  [Eine Rechnung bestreiten](#eine-rechnung-bestreiten)),
- ![Ersetzen-Symbol](icons/replace.svg) **Ersetzt eine frühere Rechnung …**
  und **Wird ersetzt durch …** (siehe
  [Sonderfall Korrekturrechnung](#sonderfall-korrekturrechnung)),
- bei Arzt-, Handwerker- und Pflichttyp-Rechnungen
  ![Invalidieren-Symbol](icons/ban.svg) **Rechnung invalidieren …**.

Bei einer sonstigen Rechnung steht daneben der Knopf
![Löschen-Symbol](icons/trash-2.svg) **Rechnungsblock löschen**. Bezahlen und
Teilzahlungen erfassen bleiben dort, wo sie hingehören: in der Aktionsleiste
bzw. am Feld „Bezahlt am“. Das Menü erscheint nur mit Schreibrecht.

Darunter das Datenraster. In jeder Spielart wiederkehrend:

| Feld                                                  | Bedeutung                                                          |
| ----------------------------------------------------- | ------------------------------------------------------------------ |
| **Absender** / **Arzt** / **Unternehmen**             | wer die Forderung stellt                                           |
| **Re-Nr.**                                            | Rechnungsnummer der Gegenseite                                     |
| **Rechnungsdatum**                                    | Datum auf der Rechnung                                             |
| **Fälligkeit**                                        | Zahlungstermin – er speist den Fälligkeitskalender                 |
| **Bezahlt am**                                        | leer heißt „Offen" (bernsteinfarben), gesetzt heißt bezahlt (grün) |
| **Zahlungen**                                         | nur bei Teilzahlung: Tabelle der Zahlungen samt offenem Rest       |
| **Streitfall**                                        | „Nicht bestritten" oder der bestrittene Anteil samt „Noch fällig"  |
| **Gesamtbetrag**                                      | hervorgehoben                                                      |
| **IBAN**, **Zahlungsempfänger**, **Verwendungszweck** | die Überweisungsdaten                                              |

Diese Felder sind genauso bearbeitbar wie die Metadaten:
![Bearbeiten-Symbol](icons/pencil.svg) **Stift** zum Ändern,
![Speichern-Symbol](icons/check.svg) **Speichern**,
![Abbrechen-Symbol](icons/x.svg) **Abbrechen**, Papierkorb zum **Leeren**. Leer
ist dabei eine gültige Aussage – sie heißt „unbekannt", nicht „null".

#### Bezahlt oder offen

Eine Rechnung als bezahlt zu kennzeichnen geht auf zwei Wegen, und beide
schreiben in dasselbe Feld:

- ![Bezahlt-Symbol](icons/banknote.svg) **Als bezahlt markieren** in der
  Aktionsleiste setzt das **heutige** Datum. Der Knopf steht nur bei Dokumenten
  mit Rechnungsblock; danach heißt er „Bezahlt" und ist ausgegraut. Die Aktion
  landet im Rückgängig-Verlauf.
- **Bezahlt am** im Rechnungsblock nimmt jedes beliebige Datum entgegen – der
  Weg für eine Rechnung, die vor drei Wochen überwiesen wurde. Im
  Bearbeitungsmodus setzt **Entfernen** die Rechnung wieder auf offen.

Hinter jedem Bezahldatum steht eine Zahlung mit Betrag: postbuch.net merkt
sich, dass der zu zahlende Betrag – Gesamtbetrag minus bestrittener Anteil – an
diesem Tag beglichen wurde. Solange es genau diese eine Zahlung ist, bleibt es
bei der schlichten Anzeige „Bezahlt am“.

Mit dem Bezahldatum verschwindet die Rechnung aus „Unbezahlt", aus der Summe
offener Beträge und aus dem Fälligkeitskalender – und der Zahlungsblock darunter
verschwindet gleich mit.

#### Teilzahlung

Wird eine Rechnung in Raten oder zunächst nur zum Teil beglichen, öffnet der
dezente Link **Teilzahlung erfassen** unter „Bezahlt am“ eine kleine Tabelle.
Teilzahlungen sind immer eine eigene Entscheidung: postbuch.net liest keine
Raten aus dem Dokument.

- Jede Zeile ist eine Zahlung mit **Datum** und **Betrag**.
  ![Hinzufügen-Symbol](icons/plus.svg) **Zahlung hinzufügen** schlägt das
  heutige Datum und den noch offenen Rest vor; der Papierkorb entfernt eine
  Zeile. Erst ![Speichern-Symbol](icons/check.svg) **Speichern** übernimmt die
  ganze Tabelle und landet im Rückgängig-Verlauf.
- Unter der Tabelle stehen **Gezahlt**, **Noch offen** bzw. **Ausgeglichen** und,
  falls zu viel eingetragen wurde, **Überzahlt um …**.
- Die Rechnung bleibt **offen**, bis die Zahlungen den zu zahlenden Betrag
  erreichen. Bis dahin steht sie in „Unbezahlt", in der Summe offener Beträge
  und im Fälligkeitskalender – jeweils mit dem **Rest**, nicht mit dem
  Rechnungsbetrag. Als Bezahldatum gilt der Tag der Zahlung, die den Betrag
  ausgleicht.
- Bleibt nur eine Zahlung über den vollen Betrag übrig, verschwindet die Tabelle
  wieder und es gilt die normale Anzeige „Bezahlt am“. Wer alle Zeilen löscht und
  speichert, setzt die Rechnung auf offen.
- ![Bezahlt-Symbol](icons/banknote.svg) **Als bezahlt markieren** verbucht bei
  einer Teilzahlung den offenen Rest als heute gezahlt.

Eine Teilzahlung braucht einen positiven Rechnungsbetrag. Bei Rechnungen ohne
Betrag, über 0 € und bei Gutschriften gibt es nur das schlichte „Bezahlt am“
als Erledigt-Vermerk.

Wer den **Gesamtbetrag** später korrigiert, verschiebt damit auch den Rest: Aus
einer Vollzahlung kann eine Teilzahlung mit offenem Rest werden. Solange
Zahlungen erfasst sind, lässt sich der Gesamtbetrag nicht leeren.

#### Zahlung und GiroCode

![Zahlungsblock eines Rechnungsdokuments](screenshots/dokument-detail-zahlungsblock.jpg)

Solange eine Rechnung **offen** ist und tatsächlich noch etwas zu zahlen bleibt,
zeigt postbuch.net einen eigenen Block **Zahlung**. Er erscheint nur unter zwei
Bedingungen: Nach Abzug des bestrittenen Anteils und erfasster Teilzahlungen
bleibt ein Rest, und es ist wenigstens eine Zahlungsangabe bekannt.

Links stehen **Zahlungsempfänger**, **IBAN**, **Betrag** und, falls vorhanden,
der **Verwendungszweck** – hervorgehoben und jeweils mit einem kleinen
![Kopieren-Symbol](icons/copy.svg) Kopiersymbol neben der Feldbezeichnung, das
den Wert in die Zwischenablage legt und das kurz mit einem grünen
![Bestätigen-Symbol](icons/check.svg) Haken quittiert. Die IBAN wird lesbar
gruppiert angezeigt, kopiert aber ohne Leerzeichen.

Rechts daneben steht der **GiroCode** – ein EPC-QR-Code nach dem Standard
EPC016-06, den jede gängige Banking-App als Überweisungsvorlage einliest. Er
erscheint nur, wenn IBAN, Empfänger und ein Betrag größer null vorliegen.

Wichtig ist der Betrag darin: Es ist der **offene** Betrag, also Gesamtbetrag
minus bestrittener Anteil minus bereits erfasste Teilzahlungen – nicht zwingend
die Summe, die auf dem Papier steht. Dasselbe gilt für das Feld **Betrag**
links.
Und auch hier gilt die Warnung von oben doppelt: IBAN und Betrag stammen aus der
KI-Auslesung. Ein Abgleich mit dem PDF daneben wird dringend empfohlen, bevor
der QR-Code fotografiert wird.

#### Eine Rechnung bestreiten

Ist eine Rechnung ganz oder teilweise strittig, wäre sie in der Liste
„Unbezahlt" ein Dauergast – obwohl gerade nichts zu zahlen ist. Dafür gibt es im
Menü ![Rechnung-Symbol](icons/receipt.svg) **Rechnung** jedes Rechnungsblocks
den Eintrag ![Bestreiten-Symbol](icons/alert-triangle.svg) **Rechnung
bestreiten …** (später **Streitfall bearbeiten …**).

Der Dialog fragt genau eine Zahl ab: den **bestrittenen Betrag**, höchstens den
Rechnungsbetrag. Vorbelegt ist der volle Betrag.

- **Teilbestritt** → nur der unbestrittene Rest gilt als fällig.
- **Voller Bestritt** → es ist vorerst nichts fällig.
- ![Aufheben-Symbol](icons/x.svg) **Streitfall aufheben** → alles ist wieder
  fällig.

Das Feld **Streitfall** im Datenraster zeigt danach „_X_ bestritten" bzw.
„Vollständig bestritten" und darunter „Noch fällig: …" – den Rest nach Abzug
erfasster Zahlungen. Der bestrittene Anteil ist überall abgezogen, wo Offenes
summiert wird: in der Liste „Unbezahlt", in den Dashboard-Kacheln und im
GiroCode.

Bestritt und Zahlungen werden getrennt geführt. Wurde der unbestrittene Teil
bezahlt und fällt der Streit später weg, wird aus der bisherigen Zahlung
automatisch eine Teilzahlung: Die Rechnung ist wieder offen, und zwar mit dem
bislang bestrittenen Betrag als Rest. War eine Rechnung vollständig bestritten
und trotzdem als bezahlt vermerkt, ist sie nach dem Aufheben mit dem vollen
Betrag wieder offen.

postbuch.net führt bewusst **keine strukturierte Streitakte**. Zahlungen des
unbestrittenen Teils gehören in „Bezahlt am“ bzw. die Teilzahlung; was
bestritten wird und wie die Klärung ausgeht, hält die Dokumentnotiz fest.

Das gilt für alle drei Spielarten des Rechnungsblocks gleichermaßen.

#### Sonderfall Korrekturrechnung

Häufig endet ein Streit damit, dass die Gegenseite eine **korrigierte Rechnung**
schickt – mit neuer Rechnungsnummer, neuem Betrag, oft mit Storno- oder
Gutschriftvermerk zur alten. Dann gibt es zwei Dokumente für einen Vorgang, und
die Frage ist, was mit dem alten passiert.

Fachlich ist die Lage eindeutig: Eine Rechnung, die durch eine andere Rechnung
ersetzt wurde, **fordert nichts mehr**. Sie ist nicht mehr fällig und kann nicht
mehr bezahlt werden; was auf sie schon gezahlt wurde, zählt für die neue.
Übrig bleibt ein Schriftstück, das dokumentiert, was zuerst behauptet wurde.
Genau das bildet postbuch.net mit der **Ersetzung** ab.

**Der empfohlene Weg:**

1. **Die Korrekturrechnung ganz normal importieren.** Sie ist ein eigenes
   Dokument mit eigener Postnummer – sie ersetzt das alte nicht, sie kommt dazu.
   („PDF ersetzen" ist hier **falsch**: das ist für einen besseren Scan
   desselben Schreibens gedacht, nicht für ein neues Schreiben mit anderem
   Inhalt.)
2. **Beide Rechnungen verbinden.** Im Menü
   ![Rechnung-Symbol](icons/receipt.svg) **Rechnung** der neuen Rechnung
   ![Ersetzen-Symbol](icons/replace.svg) **Ersetzt eine frühere Rechnung …**
   wählen – oder umgekehrt an der alten **Wird ersetzt durch …**. Das Menü
   schlägt bis zu vier passende Rechnungen vor: gleicher Absender, gleiche
   IBAN, ähnliche Rechnungsnummer, passende Reihenfolge der Rechnungsdaten,
   ähnlicher Betrag und inhaltliche Nähe. Bei der Suche nach der alten Rechnung
   rücken offene, bestrittene und teilbezahlte nach vorn. Steht die gesuchte
   nicht dabei, öffnet ![Suchen-Symbol](icons/search.svg) **Andere Rechnung
   suchen …** eine Suche nach Nummer, Betreff oder Absender; dort lässt sich
   auch ein [SymLink](#symlinks) einfügen.
3. **Bestätigen.** Der Dialog nennt, welche Rechnung welche ersetzt, wie viele
   Zahlungen umziehen und ob die neue Rechnung danach **überzahlt** wäre. Erst
   **Ersetzen** führt es aus; der Schritt landet im Rückgängig-Verlauf.
4. ![Archiv-Symbol](icons/archive.svg) **Optional: Die alte Rechnung
   archivieren.** Sie verschwindet aus den Listen, bleibt aber vollständig
   erhalten und auffindbar.

**Was die Ersetzung bewirkt:**

- Die alte Rechnung gilt als **erledigt**: Sie verschwindet aus „Unbezahlt",
  aus der Summe offener Beträge, aus den Dashboard-Kacheln, aus den
  Zahlungserinnerungen und aus dem Fälligkeitskalender – auch dann, wenn sie
  später aus dem Archiv zurückgeholt wird. Ihre Rechnungsdaten bleiben
  **unverändert** stehen; „Bezahlt am“ zeigt stattdessen **Erledigt – ersetzt
  durch …**, ein Zahlungsblock samt GiroCode erscheint nicht mehr.
- **Erfasste Zahlungen ziehen um** – Datum und Betrag wandern auf die neue
  Rechnung. Typischer Fall: Während des Streits wurde der unbestrittene Teil in
  Raten gezahlt; nach der Ersetzung stehen diese Raten als Teilzahlungen an der
  Korrekturrechnung, und offen ist nur noch deren Rest. Übersteigen sie deren
  Betrag, zeigt die Zahlungstabelle **Überzahlt um …** – eine Rückerstattung
  hält man in der Notiz fest.
- Ein **Streitfall der alten Rechnung endet**. Ist auch die Korrekturrechnung
  strittig, wird sie dort neu bestritten.
- Beide Dokumente tragen über dem Rechnungsblock einen **Hinweis** mit
  klickbarer Postnummer der jeweils anderen Rechnung: „ersetzt durch …“ bzw.
  „ersetzt die frühere Rechnung …“.
- An der alten Rechnung lassen sich danach weder Zahlungen erfassen noch
  bestreiten, und ihr Menü **Rechnung** entfällt.
- Auch der [Assistent](suche-und-assistent.md#assistent) und der
  [MCP-Zugriff](mcp.md) kennen die Ersetzung: Suchtreffer, Volltext und PDF der alten
  Rechnung tragen den Hinweis auf die Korrekturrechnung. Für Beträge, Summen
  und offene Posten zählt nur die Korrekturrechnung.

**Rückgängig:** ![Rückgängig-Symbol](icons/undo-2.svg) **Ersetzung aufheben**
im Hinweis – an einer der beiden Rechnungen – löst die Verbindung wieder. Die
umgezogenen Zahlungen kehren zur alten Rechnung zurück, und sie ist wieder
offen, soweit sie es vorher war; auch ein früherer Streitfall gilt wieder.
Wurden die umgezogenen Zahlungen an der neuen Rechnung
inzwischen geändert, lehnt postbuch.net das Aufheben ab, statt Zahlungen zu
raten; dann zuerst die Zahlungen wieder in den alten Stand bringen.

**Regeln und Sperren:**

- Jede Rechnung ersetzt **höchstens eine** und wird von **höchstens einer**
  ersetzt. Ketten sind möglich (die zweite Korrektur ersetzt die erste), eine
  bereits ersetzte Rechnung kann aber keine andere mehr ersetzen.
- Arztrechnungen werden nur durch Arztrechnungen ersetzt; Handwerker- und
  sonstige Rechnungen untereinander frei.
- Abgelehnt wird die Ersetzung, solange die alte Arztrechnung einer
  Abrechnungsperiode zugeordnet ist, einen eigenen PKV- oder Beihilfe-Satz
  trägt, ein Erstattungsbescheid auf sie verweist oder sie an einer Periode
  angeheftet ist. Erst dort auflösen, sonst zeigt der Bescheid später auf eine
  Rechnung, die es so nicht mehr gibt. Siehe
  [PKV, Beihilfe und Abrechnung](abrechnung-pkv-beihilfe.md).
- Tragen Zahlungen um, braucht die neue Rechnung einen Gesamtbetrag.
- Solange zwei Rechnungen verbunden sind, lassen sich beide weder invalidieren
  noch ihr Rechnungsblock löschen. Eine Wiederverarbeitung bleibt möglich,
  solange das Dokument eine Rechnung derselben Art bleibt. Gelöscht werden
  kann ein Dokument erst nach dem Aufheben der Ersetzung; danach lassen sich
  beide Rechnungen einzeln löschen.

#### Rechnung invalidieren

Die Ersetzung ist der Weg, wenn es eine **neue Rechnung** gibt. Ist ein
Dokument dagegen gar keine Forderung (mehr) – eine Stornierung ohne neue
Rechnung, ein zu Unrecht als Rechnung erkanntes Schreiben –, wird der
Rechnungsblock entfernt:

- **Sonstige Rechnung** (Block _Rechnungsdetails_) bei einer Dokumentart, die
  keine Rechnung sein muss – etwa _Mitteilung_ oder _Korrespondenz_: In der
  Kopfzeile des Blocks steht ![Löschen-Symbol](icons/trash-2.svg)
  **Rechnungsblock löschen**. Bestätige das Löschen im Dialog. Zahlungen,
  ein Bezahldatum, ein offener Streitfall oder die Verknüpfung mit einer
  Korrekturrechnung sperren das Löschen.
- **Arztrechnung, Handwerkerrechnung, Dokumentart _Rechnung_ oder _Kaufbeleg_:**
  Hier hängt der Block an der Einordnung – ein Fachblock ohne passende
  Dokumentart wäre ein Widerspruch. Deshalb steht im Menü
  ![Rechnung-Symbol](icons/receipt.svg) **Rechnung** der Eintrag
  ![Invalidieren-Symbol](icons/ban.svg) **Rechnung invalidieren …**. Der Dialog
  kündigt vorher an, was er auslöst, und wartet auf die Bestätigung:
  - Die Dokumentart wird automatisch auf **Korrespondenz** umgeschaltet, der
    Lebensbereich bleibt.
  - Das Dokument wird **neu durch die KI verarbeitet**. Die KI bekommt als
    Hinweis mit, dass die Rechnung invalidiert wurde, und stellt dem Betreff
    **[Invalidierte Rechnung]** voran – in jeder Liste sofort erkennbar. Ob die
    KI dem Hinweis folgt, entscheidet nicht über das Ergebnis: der
    Rechnungsblock entfällt in jedem Fall.
  - Die Datei zieht in den Korrespondenz-Ordner der Dateiablage um.
  - Der Lauf kostet einen KI-Durchgang und dauert einige Sekunden bis Minuten;
    der Fortschritt steht in der Aufgabenleiste unten.

  **Verloren gehen dabei die Rechnungsdaten** – Beträge, Fälligkeit,
  Einzelpositionen und Lohnanteil.
  **Erhalten bleiben** Postnummer, Notiz, Wiedervorlagen, Aktenzugehörigkeit,
  Originalverbleib und der Archivstatus.

  **Abgelehnt wird die Invalidierung**, solange am Dokument ein Bezahldatum,
  eine Zahlung oder ein Streitfall hängt, es mit
  einer anderen Rechnung durch eine Ersetzung verbunden ist, an einer
  Abrechnungsperiode bzw. einem Satz-Override klebt, ein Erstattungsbescheid
  darauf verweist oder gerade eine Dateiablage-Migration läuft. Die Meldung
  nennt den Grund. Das ist Absicht: Eine bereits bezahlte oder eingereichte
  Rechnung ist kein Fall für die Invalidierung – gibt es eine Korrekturrechnung,
  ist die Ersetzung der richtige Weg, denn sie nimmt die Zahlungen mit.

#### Warum nicht archivieren, löschen oder bestreiten?

**Warum Archivieren allein nicht genügt.** Archivieren setzt nur eine
Markierung. Ohne Ersetzung oder Invalidierung bleibt das Dokument eine
unbezahlte Rechnung – nur eine versteckte. Holt jemand es später aus dem Archiv
zurück (ein Klick, auch versehentlich beim Aufräumen), steht die längst
erledigte Forderung sofort wieder in „Unbezahlt" und in der Summe offener
Beträge. Im **Fälligkeitskalender** taucht sie sogar durchgehend auf: Der zeigt
offene Fälligkeiten unabhängig davon, ob ein Dokument archiviert ist.

**Warum nicht löschen?** Möglich, aber selten richtig. Der Beleg, dass zuerst
falsch abgerechnet wurde, ist genau das, was man bei einer erneuten Nachfrage
braucht – und die Datei landet nur im Papierkorb der Dateiablage, aus dem sie nach
dem Löschen des Dokuments noch von Hand geborgen werden kann. Dieser
[`<postbuch.net-Wurzelverzeichnis>/_trash`-Ordner](storage-backends.md#der-postbuchnet-papierkorb)
wird nicht automatisch geleert. Bei einer Arztrechnung, die schon eingereicht
wurde, verweigert postbuch.net das Löschen ohnehin.

**Warum nicht bloß „vollständig bestritten" lassen?** Weil das den falschen
Sachverhalt festhält. Bestreiten heißt „strittig, Ausgang offen"; nach der
Korrektur ist nichts mehr strittig, sondern erledigt. Rechnerisch käme man zum
selben Ergebnis, fachlich liest sich das Postbuch danach falsch.

**Sonderfall: Die alte Rechnung wurde voll bezahlt** und der Differenzbetrag
kommt zurück. Auch hier ersetzen: Die Zahlung zieht auf die Korrekturrechnung
um, deren Zahlungstabelle zeigt **Überzahlt um …** – genau den Betrag, der
zurückkommt. Die Gutschrift selbst ist ein eigenes Dokument.

### Untertyp: Arztrechnung, Laborrechnung, Hilfsmittelrechnung, Rezept

Diese vier Dokumentarten teilen sich denselben Fachblock – er heißt in der
Kopfzeile wie die jeweilige Dokumentart. Liegt das Dokument im Lebensbereich
**Tier**, wechseln die Beschriftungen mit: aus _Arzt_ wird _Tierarzt / Praxis_,
aus _Patient_ wird _Tier_, aus _Ziffer_ wird _GOT / PZN_, und der Block heißt
„Tierarztrechnung".

Zusätzlich zu den gemeinsamen Rechnungsfeldern stehen hier **Patient** (bzw.
**Tier**) sowie die Felder für die Erstattung. **Patient** ist eine
Auswahlliste aller erfassten Menschen und Tiere (Tiere mit dem Zusatz
„(Tier)"), unabhängig von einer Versicherung. **AP PKV** und **AP Beihilfe**
stehen für die Abrechnungsperioden; zuordnen lässt sich eine Periode nur, wenn
die gewählte Person beim jeweiligen Kostenträger versichert ist. Sobald eine
davon greift, erscheinen **PKV-Satz** und **Beihilfe-Satz**. Die Satzfelder zeigen grau den Satz, der an der Person
hinterlegt ist; wird einer überschrieben, gilt der Wert nur für diese eine
Rechnung. Bei Tieren entfällt die Beihilfe.

Hinter der Periodennummer steht der **Status der Periode** als farbiges
Kennzeichen: `SAMMELT`, `EINGEREICHT`, `ABGESCHLOSSEN` oder `AUSGELASSEN`. Die
Kopfzeile des Blocks wiederholt ihn je Kostenträger („PKV #3 SAMMELT"), damit
der Abrechnungsstand ohne Suchen sichtbar ist. Ist die Person beim
Kostenträger versichert, die Rechnung aber keiner Periode zugeordnet, lautet
das Kennzeichen rot gestrichelt „nicht zugeordnet".

Neben **AP PKV** bzw. **AP Beihilfe** steht ein
![Hinzufügen-Symbol](icons/plus.svg) **Plus**, solange es eine offene, sammelnde
Periode für diese Person und diesen Kostenträger gibt – ein Klick hängt die
Rechnung dort ein. Ist sie bereits einer noch sammelnden Periode zugeordnet,
steht dort stattdessen ein ![Löschen-Symbol](icons/trash-2.svg) **Papierkorb**
zum Lösen (mit Rückfrage). Bei einer bereits eingereichten Periode fehlen beide
Symbole; dort wird nichts mehr verschoben. Der ganze Ablauf steht in
[PKV, Beihilfe und Abrechnung](abrechnung-pkv-beihilfe.md).

#### Einreichungsseiten

Rechnungen privatärztlicher Verrechnungsstellen bestehen oft aus einem Deckblatt
mit Zahlungsdaten, dem eigentlichen Rechnungsoriginal und gelegentlich einem
Duplikat. Für den Kostenträger zählt nur das Original.

Das Feld **Einreichungsseiten** trägt zwei Zahlen, **von** und **bis**
(1-basiert, inklusive) – erkennt die KI-Analyse ein solches mehrteiliges
Dokument, sind sie bereits vorbelegt, ansonsten leer. Ein Klick auf das
![Bearbeiten-Symbol](icons/pencil.svg) Stiftsymbol öffnet zwei kleine
Zahlenfelder; ![Löschen-Symbol](icons/trash-2.svg) **Entfernen** setzt beide
wieder leer.

Leer bedeutet **ganzes Dokument** – das ist zugleich das Verhalten alter,
unmarkierter Dokumente. Ein gesetzter Bereich wirkt ausschließlich beim
**Zusammenstellen** einer Kostenträger-Einreichung (siehe
[PKV, Beihilfe und Abrechnung](abrechnung-pkv-beihilfe.md#4-periode-einreichen--der-abrechnungs-assistent)):
Das in der Dateiablage gespeicherte Original bleibt davon unberührt, auch die
PDF-Ansicht auf dieser Seite zeigt weiterhin alle Seiten. Passt der eingetragene
Bereich nicht zur tatsächlichen Seitenzahl des Dokuments, greift beim
Zusammenstellen automatisch der Fallback **ganzes Dokument**.

#### Einzelpositionen der Rechnung

![Einzelpositionen einer Arztrechnung](screenshots/dokument-detail-rechnungsblock-arzt-ep.jpg)

Hat die Rechnung Einzelpositionen, folgt darunter eine Tabelle mit Nummer,
Behandlungsdatum, Ziffer (GOÄ/GOZ bzw. GOT/PZN), Leistung, Faktor und Betrag.
Ist der Bereich dafür zu schmal, etwa neben der PDF-Vorschau oder auf dem
Smartphone, steht jede Position als eigene Zeile mit Leistung und Betrag oben
und den übrigen Angaben darunter.
Unter der Leistung stehen klein die **Weitere Angaben**. Steht bei einer
Position eine **Begründung** – bei Menschen üblicherweise für einen erhöhten
Faktor –, wird sie klein darunter als **Begründung erhöhter Faktor**
eingeblendet. Ohne Begründung entfällt die Zeile.
Verweist die Rechnung nur auf eine Begründung an anderer Stelle, etwa über eine
Nummer und eine Legende am Ende, steht hier der volle Text der Legende.

**Weitere Angaben** fasst zusammen, was die Rechnung sonst noch zu einer Position
führt, zum Beispiel Zahn oder Region und Anzahl, in der Form
„Region: 13; Anzahl: 2“. Die Bezeichnungen stammen aus den Spaltenüberschriften
der Rechnung.

Liegt der Rechnung ein **Beleg** bei, etwa eine Fremdlaborrechnung, ein
Praxislaborbeleg oder ein Materialbeleg, führt die Rechnung dessen Summe als
eine Position. Unter dieser Position klappt ein Klick auf den Belegnamen die
**Belegzeilen** auf: Nummer, Leistung, Menge mal Einzelpreis und Betrag, die
Mehrwertsteuer des Belegs als eigene Zeile. Übernommen werden die Belegzeilen
nur, wenn sie zusammen genau den Betrag der Position ergeben. Sie schlüsseln die
Position nur auf: Summe, Abweichung und Kürzungen rechnen weiter mit dem Betrag
der Position. Die Belegzeilen kannst du im Dialog der Position pflegen.

Bei Abweichungen liest ein [zweites Modell](ki-provider.md#arztrechnungen-und-nachlese)
nach. Offene Befunde stehen als Warnung am Dokument.

Positionen, die in einem Erstattungsbescheid **gekürzt** wurden, erscheinen
**rot**. Das ist der schnellste Weg zu sehen, woran eine Erstattung gescheitert
ist. Am rechten Rand jeder Zeile liegt das [SymLink](#symlinks)-Kettensymbol.
Die Zeile **Summe** addiert alle Positionen.

##### Positionen bearbeiten, hinzufügen und löschen

Hat die KI eine Position falsch oder gar nicht gelesen, lässt sich die Liste
von Hand richtigstellen (nicht mit Lesezugriff):

- **Bearbeiten** – das Stift-Symbol am Zeilenende öffnet einen Dialog mit
  Datum, Ziffer, Leistung, Weitere Angaben, Faktor, Betrag und Begründung.
  Klappe darin **Belegzeilen** auf, um Belegangaben zu ändern, hinzuzufügen
  oder zu entfernen. **Speichern** übernimmt Position und Belegzeilen gemeinsam.
- **Hinzufügen** – **Position hinzufügen** oben rechts in der Karte legt eine
  neue Position an. Sie bekommt die nächste freie Nummer; vorhandene Nummern
  ändern sich nie, weil Kürzungen und SymLinks auf sie verweisen.
- **Löschen** – das Papierkorb-Symbol entfernt eine Position nach Rückfrage.
  Ist eine Kürzung aus einem Erstattungsbescheid mit ihr verknüpft, ist das
  Symbol ausgegraut: erst die Kürzungszuordnung im Bescheid lösen.

Jede dieser Änderungen steht im Rückgängig-Verlauf. Eine gelöschte und per
**Strg+Z** zurückgeholte Position erhält dabei eine neue Nummer und enthält
wieder ihre Belegzeilen.

##### Abweichung zum Rechnungsbetrag

Ergibt die Summe der Positionen nicht den Rechnungsbetrag, steht unter der
Summe eine kursive Zeile **Abweichung zum Rechnungsbetrag**: Rechnungsbetrag
minus Summe. Typische Ursachen sind Mehrwertsteuer oder eine Minderung, die
auf der Rechnung nicht als eigene Position steht, aber auch eine falsch
gelesene Position oder ein falsch gelesener Gesamtbetrag. Ein negativer Betrag
bedeutet, dass die Positionen zusammen mehr ergeben als der Rechnungsbetrag.
Die Zeile ist keine Position: Sie wird bei jedem Öffnen neu berechnet, hat
keine Nummer und verschwindet, sobald die Summen übereinstimmen. Ohne
Einzelpositionen oder ohne Gesamtbetrag gibt es sie nicht.

Eine Position **Differenzbetrag zum Rechnungsbetrag (früher automatisch
ermittelt)** stammt aus Version 2.11, in der die Abweichung als eigene
Position gespeichert wurde. Erhalten geblieben sind nur solche, auf die eine
Kürzung verweist; sie sind gewöhnliche Positionen und lassen sich bearbeiten.

Eine [Wiederverarbeitung](#wiederverarbeiten) liest die Positionen neu aus und
ersetzt dabei auch die von Hand geänderten.

#### Erstattungen und Abrechnungsperioden

![Erstattungsbereich einer Arztrechnung](screenshots/dokument-detail-rechnungsblock-arzt-erstattung.jpg)

Die Karte **Erstattungen** listet, was zu dieser Rechnung schon zurückgeflossen
ist: je Eintrag die Postnummer des Bescheids (verlinkt, mit Positionsnummer),
den Kostenträger als Abzeichen, Bescheiddatum, erstatteten Betrag mit
Prozentanteil und die Kürzung. Darunter stehen **Gesamt erstattet** und die
**Differenz zur Rechnungssumme** – die Zahl, die am Ende auf dir sitzen bleibt.

Ist noch nichts zugeordnet, steht dort „Keine Erstattungen zugeordnet."; der
Knopf ![Hinzufügen-Symbol](icons/plus.svg) **+ Erstattung zuordnen** ist
trotzdem da.

#### Beitragsrückerstattung

Bei privat versicherten Menschen zeigt der Rechnungsblock die Zeile
**Beitragsrückerstattung**: das Behandlungsjahr der Rechnung (aus den
Behandlungsdaten der Positionen, sonst „(geschätzt)“ aus dem Rechnungsdatum,
ohne jedes Datum „Behandlungsjahr unbekannt“) und das Häkchen
**BRE-unbeachtlich (z. B. Vorsorge)**. Was beides
bewirkt, steht unter
[Beitragsrückerstattung überwachen](abrechnung-pkv-beihilfe.md#beitragsrückerstattung-überwachen).

#### Erstattungen von Hand verknüpfen

Beim Verarbeiten eines Erstattungsbescheids ordnet postbuch.net jede Position
selbsttätig der passenden eingereichten Rechnung zu – gleiche Person, Betrag auf
den Cent, noch nicht vergeben. Wo das nicht eindeutig geht, bleibt die Position
bewusst offen, statt zu raten (siehe
[PKV, Beihilfe und Abrechnung](abrechnung-pkv-beihilfe.md)). Diese Reste werden
von Hand nachgezogen – von beiden Seiten aus, mit demselben Ergebnis.

**Von der Rechnung aus.** In der Karte **Erstattungen** wählt
![Hinzufügen-Symbol](icons/plus.svg) **+ Erstattung zuordnen** in Schritt 1 den
Bescheid und in Schritt 2 die Position darin. Die Positionsliste ist beschriftet
– „bereits dieser Rechnung zugeordnet" (nicht wählbar) und „aktuell P000123
zugeordnet – wird umgehängt" (wählbar, aber gewarnt).

**Vom Bescheid aus.** Auf der Detailseite des Erstattungsbescheids trägt jede
Position rechts oben ihre Zuordnung:

- ohne Zuordnung: „Keine Rechnung zugeordnet" plus
  ![Hinzufügen-Symbol](icons/plus.svg) **+ Rechnung zuordnen**,
- mit Zuordnung: ein ![Verknüpfen-Symbol](icons/link-2.svg) Link auf die
  Rechnung, ein ![Bearbeiten-Symbol](icons/pencil.svg) **Stift** zum Wechseln
  und ein ![Löschen-Symbol](icons/trash-2.svg) **Papierkorb** zum Lösen.

Der Auswahldialog sucht über Nummer, Betreff oder Kontakt und beschränkt sich
auf Rechnungsarten (Arztrechnung, Laborrechnung, Rezept, Hilfsmittelrechnung).

Manche Positionen gehören gar keiner Rechnung – etwa ein pauschaler
Verwaltungskostenabzug im Bescheid. Für genau diesen Fall steht neben **+
Rechnung zuordnen** der Knopf **Keine Rechnungszuordnung erforderlich**: Er
bestätigt ausdrücklich, dass hier nichts zuzuordnen ist, und die Position zeigt
danach das Kästchen **Geprüft · ohne Rechnungsbezug**. **Prüfung zurücknehmen**
macht das rückgängig, **Doch Rechnung zuordnen** wechselt direkt in den normalen
Zuordnungsdialog. Ohne diese Bestätigung – und ohne Rechnungszuordnung –
markiert ![Kürzungen-Symbol](icons/scissors.svg) **Analyse → Kürzungen** die
betroffene Kürzung als „Zuordnung offen".

**Lösen** ist in beiden Richtungen eine Rückfrage wert, denn zugehörige
Kürzungen verlieren dabei ihren Positionsbezug – der Kürzungsbetrag bleibt, die
Angabe „welche GOÄ-Ziffer" geht verloren.

#### SymLinks

Neben Rechnungen und Positionen steht ein kleines
![Verknüpfen-Symbol](icons/link-2.svg) Kettensymbol, das ein **SymLink-Token**
in die Zwischenablage legt und kurz mit einem Häkchen bestätigt:

- `P000123` – die ganze Rechnung,
- `P000123-4` – Einzelposition 4 dieser Rechnung.

Dasselbe Token lässt sich in jedes Zuordnungsfeld einfügen, statt zu suchen. Das
ist der schnelle Weg, wenn man ohnehin gerade in der Rechnung steht: Token
kopieren, im Bescheid einfügen, fertig.

### Untertyp: Handwerkerrechnung

Der Block heißt **Handwerkerrechnung** und entsteht nur im Lebensbereich
_Wohnen_. Er hat keine Einzelpositionen und keine Erstattungen – dafür
eigene Felder:

- **Leistungsjahr** – die vierstellige Jahreszahl, in der die Leistung
  erbracht wurde. postbuch.net ermittelt sie automatisch bei der
  Klassifikation; wie jedes andere Feld lässt sie sich manuell ändern
  (inklusive Rückgängig machen). Auf der Seite
  ![Handwerker-Symbol](icons/wrench.svg) **Analyse → Handwerker** steht es
  zur Information in der Tabelle; gruppiert wird dort nach dem Jahr der
  Zahlung, denn das zählt für die Steuererklärung (siehe
  [Analyse](analyse.md)).
- **Leistungsdatum** als freier Text – der Original-Wortlaut von der
  Rechnung (z. B. „2025" oder „03/2025"), rein zur Information und
  unabhängig vom Leistungsjahr.
- **Lohnkosten** – der nach § 35a EStG begünstigte Anteil. Er wird auf der Seite
  **Analyse → Handwerker** je Zahljahr aufsummiert – **auch dann, wenn
  das Dokument archiviert ist.** Ein bezahlter Handwerkervorgang kann ins
  Archiv, bleibt aber absetzbar; die Seite weist archivierte Rechnungen
  deshalb eigens aus, statt sie stillschweigend wegzulassen (siehe
  [Archivieren](#archivieren-historisch)).
- **Für § 35a EStG nicht relevant** – ein Kästchen, das nur der Nutzer setzt;
  die KI lässt es immer leer. Angekreuzt fällt die Rechnung auf der Seite
  **Analyse → Handwerker** aus der Standardansicht und aus allen Summen
  heraus (siehe [Analyse](analyse.md)). Die Markierung bleibt beim
  Wiederverarbeiten erhalten und lässt sich rückgängig machen.

Auch **Leistung** (was gemacht wurde) steht hier als eigenes Feld.

#### Wie der Lohnanteil ermittelt wird

postbuch.net füllt das Feld **Lohnkosten** so:

- Weist die Rechnung einen Lohn-, Arbeits- oder §-35a-Anteil **selbst aus**,
  wird dieser übernommen. Das hat immer Vorrang.
- Sonst wird er aus den Positionen **selbst berechnet**: begünstigt ist alles
  außer Material – Arbeitszeit, Anfahrt und Fahrtkosten, Maschinen- und
  Gerätekosten sowie Verbrauchsmittel. Nicht begünstigt sind Materialkosten und
  gelieferte Waren wie Ersatzteile, Fliesen, Farbe oder Pflastersteine.
- Entsorgungskosten zählen nur mit, wenn sie **Nebenleistung** sind, etwa die
  Schuttabfuhr nach einer Renovierung. Steht die Entsorgung selbst im
  Vordergrund, bleibt sie außen vor.
- Der Wert ist immer ein **Bruttobetrag inklusive Umsatzsteuer**. Sind die
  Positionen netto ausgewiesen, wird der Steuersatz aufgeschlagen.
- Steckt Material untrennbar in einer Sammelposition, bleibt das Feld **leer** –
  nicht 0,00 €. Leer heißt „unbekannt" und ist die Aufforderung, selbst
  nachzusehen.

> [!WARNING]
>
> Die Zahl ist ein Vorschlag der KI, keine rechtssichere Ermittlung. Es obliegt
> dem Benutzer, den Wert vor jeder Steuererklärung gegen die Rechnung zu prüfen
> und bei Bedarf zu korrigieren – das Feld ist von Hand überschreibbar.

### Untertyp: Sonstige Rechnung

Alles, was eine bezifferte Forderung enthält, aber weder medizinisch noch
Handwerk ist, bekommt den allgemeinen Block **Rechnungsdetails**: Absender,
Re-Nr., Rechnungsdatum, Fälligkeit, Bezahlt am, Streitfall, Gesamtbetrag und die
Überweisungsdaten. Einzelpositionen gibt es hier nicht.

Bei Mitteilungen oder Korrespondenz kann ein optionaler Block entfallen,
etwa wenn das Schreiben nur Beträge referiert. Wähle in seiner Kopfzeile
![Löschen-Symbol](icons/trash-2.svg) **Rechnungsblock löschen**. Sind Zahlungen,
ein Bezahldatum, ein Streitfall oder eine Ersetzung hinterlegt, zeigt der Dialog
die Sperre an. Nach erfolgreichem Löschen kannst du einen leeren
[Rechnungsblock hinzufügen](#rechnungsblock-manuell-hinzufügen).

Der zweite Anwendungsfall ist eine [stornierte Forderung ohne neue
Rechnung](#rechnung-invalidieren): Ohne Block kann sie auch nach einem
versehentlichen Zurückholen aus dem Archiv nicht wieder als fällig auftauchen.
Gibt es eine Korrekturrechnung, ist stattdessen die
[Ersetzung](#sonderfall-korrekturrechnung) der richtige Weg.

Bei den Dokumentarten **Rechnung** und **Kaufbeleg** steht statt des Knopfs im
Menü ![Rechnung-Symbol](icons/receipt.svg) **Rechnung** der Eintrag
![Invalidieren-Symbol](icons/ban.svg) **Rechnung invalidieren …**:
Dort ist der Rechnungsblock zwingend, und der Server lehnt ein bloßes Löschen
auch dann ab, wenn es auf anderem Weg versucht wird – ein Dokument der Art
_Rechnung_ ohne Rechnungsdaten wäre ein Widerspruch. Der Invalidieren-Knopf löst
deshalb beides gemeinsam aus: Umstellung der Dokumentart auf _Korrespondenz_ und
Wiederverarbeitung ohne Rechnungsblock. Was der Dialog ankündigt und wann er
ablehnt, steht unter [Rechnung invalidieren](#rechnung-invalidieren).

### Obertyp: Erstattungsbescheid

Der Bescheid ist die Gegenrichtung zur Rechnung: Er sagt, was ein Kostenträger
tatsächlich zahlt. Er entsteht in _Gesundheit_ und _Tier_ und wird **nicht** in
der normalen Pipeline aufgebaut, sondern in einem eigenen Hintergrundjob. Ist
der noch nicht fertig, steht an der Stelle des Blocks ein blauer Hinweis mit
Ladekringel – „Positionen und Zuordnung erscheinen hier automatisch, sobald der
Abgleich fertig ist". Einfach stehen lassen; die Seite füllt sich von selbst.

Der Kopfblock zeigt **Kostenträger**, **Bescheiddatum** und den
**Erstattungsbetrag** (grün, hervorgehoben), dazu die **Hinweise** aus dem
Schreiben. Mit **Bearbeiten** kannst du diese Angaben korrigieren. Sobald der
Bescheid mit Rechnungen oder einer Abrechnungsperiode verbunden ist, ist der
Kostenträger gesperrt. Eine vorgemerkte oder eingereichte PKV-Prüfung schützt
auch das für das Vorblatt verwendete Bescheiddatum.
Die **Matching-Zusammenfassung** zeigt, wie viele Positionen eine Rechnung
haben. Sie folgt jeder späteren Zuordnung, ob von Hand oder per Vorschlag.

Wurde ein Bescheid ohne KI [manuell abgelegt](dokumente-importieren.md#manuell-ablegen),
steht an der Stelle des Blocks der gelbe Hinweis **Fachdaten fehlen**:
Mit Schreibrecht kannst du dort **Bescheiddaten erfassen** oder **Mit KI
auswerten** wählen.

#### Die Positionen des Bescheids

![Einzelpositionen eines Erstattungsbescheids](screenshots/dokument-detail-erstattungsbescheid-ep.jpg)

Darunter steht jede Bescheidposition als eigener Kasten: **Position _n_**, dazu
Person, Arzt, Rechnungsbetrag und der erstattete Betrag in Grün. Rechts oben
sitzt die Zuordnung zur Rechnung – siehe
[Erstattungen von Hand verknüpfen](#erstattungen-von-hand-verknüpfen).

Mit **Position hinzufügen** trägst du eine fehlende Position nach. Über den
Stift bearbeitest du Person, Kostenart, Bezugsdatum, Belegnummer und Beträge.
Bei einer vorgemerkten oder eingereichten PKV-Prüfung sind Person und
Belegnummer geschützt. Vor dem Löschen löst du die Rechnungszuordnung und
entfernst die zugehörigen Kürzungen.

Die Erfassung und Korrektur der Felder lässt die Abrechnungsperioden bestehen.
Erst wenn du eine Rechnung zuordnest oder ihre Zuordnung löst, prüft
postbuch.net die Perioden erneut.

#### Kürzungen bearbeiten

Unter jeder Bescheidposition steht der Kürzungsblock – rot abgesetzt, sobald es
etwas zu zeigen gibt. Die Überschrift rechnet mit:

> **Kürzungen (70,00 € effektiv = 100,00 € × 70 %)**

Der erste Betrag ist der, der real fehlt, der zweite die Basis auf dem Bescheid,
der Prozentsatz der Leistungssatz der Position. Bei Beihilfeberechtigten fallen
die beiden auseinander: Wird eine Leistung über 100 € nicht anerkannt und der
Beihilfesatz beträgt 70 %, fehlen 70 €. Bei ausschließlicher PKV-Versicherung
und einem Satz von 100 % sind beide Zahlen gleich.

![Hinzufügen-Symbol](icons/plus.svg) **+ Kürzung** legt eine neue an, der
![Bearbeiten-Symbol](icons/pencil.svg) **Stift** ändert eine bestehende, der
![Löschen-Symbol](icons/trash-2.svg) **Papierkorb** löscht sie. Der Dialog hat
drei Felder:

| Feld                          | Bedeutung                                                                    |
| ----------------------------- | ---------------------------------------------------------------------------- |
| **Kürzungsbetrag (€)**        | die **Basis** vor dem Leistungssatz – also das, was auf dem Bescheid steht   |
| **Begründung**                | im Klartext, z. B. „Höchstsatz überschritten"                                |
| **Betroffene Einzelposition** | die GOÄ-Position der verknüpften Rechnung, oder „– keine (ganze Rechnung) –" |

Die Auswahlliste zeigt Nummer, GOÄ-/GOZ-Ziffer, Leistung und Betrag der
Rechnungsposition. Sie erscheint nur, wenn die Bescheidposition bereits mit
einer Rechnung verknüpft ist – sonst steht dort „Erst eine Rechnung zuordnen,
dann kann eine Einzelposition gewählt werden". Die Reihenfolge ist also:
zuordnen, dann kürzen.

Begründet der Kostenträger einen einzigen Kürzungsbetrag mit vielen Gründen,
die verschiedene Positionen betreffen, zerlegt die KI ihn in mehrere Kürzungen:
je betroffener Position eine, mit dem Teil der Begründung, der sie trägt. Die
Teile sind ganze Sätze der Begründung, unverändert übernommen; eine Datumszeile
vor einem Absatz steht auch vor jedem daraus übernommenen Satz. Kürzungen
zahntechnischer oder ästhetischer Laborleistungen landen auf der Position des
Belegs, dessen Belegzeilen diese Leistungen enthalten. Was sich keiner Position
zuordnen lässt, bleibt eine Kürzung ohne Position mit nur den Sätzen, die keine
andere Kürzung trägt. Die Teile ergeben zusammen genau den Betrag auf dem
Bescheid. Gelingt die Zerlegung
nicht nachprüfbar, bleibt die Kürzung unzerlegt mit der vollen Begründung
stehen und lässt sich von Hand aufteilen.

Die Zerlegung läuft nach dem Abgleich im Hintergrund und kann bei langen
Rechnungen einige Minuten dauern. Solange zeigen Bescheid und betroffene
Rechnung den Hinweis, dass Kürzungen noch den Rechnungspositionen zugeordnet
werden; die Ansicht lädt sich selbst nach, sobald sie gespeichert sind.

Der Gesamt-Kürzungsbetrag der Position wird bei jedem Anlegen, Ändern und
Löschen serverseitig neu als Summe berechnet; von Hand gepflegt wird er nie. In
der Rechnung erscheinen betroffene Einzelpositionen rot markiert, und
![Kürzungen-Symbol](icons/scissors.svg) **Analyse → Kürzungen** listet alles
instanzweit auf.

**Jede Kürzung trägt darunter ihre eigene Statuszeile:**

- ![Auge-Symbol](icons/eye.svg) **Ungesehen**/**Gesehen** markiert, ob die
  Kürzung bereits durchgesehen wurde – rein informativ, siehe
  [Kürzungen ansehen](abrechnung-pkv-beihilfe.md#kürzungen-ansehen).
- Bei **Beihilfe**-Bescheiden kommt
  ![Lesezeichen-Symbol](icons/bookmark-plus.svg) **Für PKV-Prüfung vormerken**
  hinzu, solange die Kürzung noch nicht vorgemerkt ist; danach zeigt ein Badge
  **PKV-Prüfung vorgemerkt** und ![Lesezeichen-Symbol](icons/bookmark-x.svg)
  **Vormerkung entfernen** löst es wieder. Ist die Vormerkung bereits bei einer
  PKV-Periode eingereicht, steht dort nur noch das Badge **Bei PKV
  eingereicht**, keine Aktionen mehr. Details zum ganzen Prüfvormerkungs-Ablauf
  stehen unter
  [Beihilfe-Kürzung zur PKV-Prüfung vormerken](abrechnung-pkv-beihilfe.md#kürzungen-ansehen).

Der ![Löschen-Symbol](icons/trash-2.svg) **Papierkorb** löscht eine Kürzung nur,
wenn dabei kein fachlicher Zustand verloren geht: Eine **vorgemerkte** Kürzung
warnt vor dem Löschen und nimmt die Vormerkung automatisch mit; eine bereits
**eingereichte** Vormerkung blockiert das Löschen ganz – erst die zugehörige
PKV-Periode bearbeiten oder die Vormerkung dort zurücknehmen.

Und noch einmal, weil es die häufigste Falle ist: Eine **Wiederverarbeitung des
Bescheids überschreibt genau diese Handarbeit** – Zuordnungen, Kürzungen,
gesehen-Markierungen und Periodenbindung eingeschlossen. postbuch.net lehnt
die Wiederverarbeitung deshalb aber nur ab, wenn eine **PKV-Prüfvormerkung**
an einer Kürzung hängt; alle übrigen Zustände blockieren nicht, sondern lösen
nur den Warnhinweis im Wiederverarbeiten-Dialog aus (siehe
[Wiederverarbeiten](#wiederverarbeiten)).

### Arztbericht und Tierarztbericht

![Arztbericht-Fachblock](screenshots/dokument-detail-arztbericht.jpg)

Der einzige Fachblock, der **keine** Rechnung ist. Er zeigt die behandelte
Person (bei Tieren: das behandelte Tier), den **Anlass** und die **Befunde** in
zwei Spalten: **Normbefunde** links, **Pathologische Befunde** rechts und rot.
Ist eine Seite leer, steht dort „Keine Normbefunde erfasst" bzw. „Keine
pathologischen Befunde".

Alle vier Felder lassen sich mit Vollzugriff direkt bearbeiten: Der Stift neben
der Überschrift öffnet ein Eingabefeld, bei den Befunden ein mehrzeiliges
Textfeld; **Speichern** übernimmt den Text, ein geleertes Feld wird gelöscht.
Ändert sich die behandelte Person und bestimmt sie in der Ablagestruktur den
Personenordner, zieht postbuch.net die Datei in den neuen Ordner nach. Alternativ korrigiert eine
[Wiederverarbeitung](#wiederverarbeiten) den ganzen Block.

Hat die KI den Arztbericht-Block gar nicht geliefert, legt
postbuch.net ihn leer an, setzt das Dokument auf **Review nötig** und nennt
das in den Warnungen der Kopfzeile („… wurde leer angelegt – bitte
nachtragen“). Die Felder lassen sich dann wie oben beschrieben ausfüllen.

> [!CAUTION]
>
> Ein Befundtext ist eine KI-Zusammenfassung des PDFs, keine ärztliche Aussage.
> Für jede medizinische Entscheidung gilt ausschließlich das Originaldokument im
> Betrachter daneben.

## Der PDF-Betrachter

Das Panel rechts zeigt die Datei seitenweise. Es ist über den linken Rand
**breiter oder schmaler zu ziehen** (200 Pixel bis 80 % der Fensterbreite),
solange kein Dialog offen ist.
Ist das Panel zu schmal für die ganze Werkzeugleiste, rückt die
Seitennavigation aus der Kopfzeile in eine eigene Leiste unter dem Dokument.

![Der PDF-Betrachter mit Werkzeugleiste](screenshots/pdf-panel.jpg)

| Bedienelement                                                                                                                             | Wirkung                                                                                            |
| ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------- |
| ![Zurück-Symbol](icons/chevron-left.svg) / ![Weiter-Symbol](icons/chevron-right.svg) mit „3 / 12"                                         | eine Seite zurück / vor                                                                            |
| **Mausrad** über der Seite                                                                                                                | blättert ebenfalls, höchstens ein Sprung pro 0,4 Sekunden                                          |
| ![Drehen-links-Symbol](icons/rotate-ccw.svg) / ![Drehen-Symbol](icons/refresh-cw.svg) 180° / ![Drehen-rechts-Symbol](icons/rotate-cw.svg) | dreht das Dokument - dieser Zustand wird _dauerhaft_ in die Datei in der Dateiablage zurückgeschrieben. |
| ![Verkleinern-Symbol](icons/zoom-out.svg) / % / ![Vergrößern-Symbol](icons/zoom-in.svg)                                                   | Verkleinern, aktuelle Stufe, Vergrößern (10 % bis 300 %)                                           |
| ![In-neuem-Tab-Symbol](icons/external-link.svg) **In neuem Tab öffnen**                                                                   | Datei im Browser-Betrachter                                                                        |
| ![Herunterladen-Symbol](icons/download.svg) **Herunterladen**                                                                             | speichert als `2026-03-14 P000123 Betreff.pdf`                                                     |
| ![Drucken-Symbol](icons/printer.svg) **Drucken**                                                                                          | druckt das angezeigte Dokument                                                                     |
| ![Schließen-Symbol](icons/x.svg) **Schließen**                                                                                            | nur in der Vorschau aus Liste oder Akte                                                            |

Die Drehknöpfe sind kein Anzeigetrick: Sie schreiben die Drehung **dauerhaft in
die Datei in der Dateiablage** zurück, damit ein quer eingescanntes Dokument auch für
Export, Weitergabe und alle künftigen Aufrufe richtig herum liegt. Deshalb sind
sie bei Lesezugriff nicht vorhanden. Schlägt das Drehen fehl, erscheint eine
Fehlermeldung und die Datei bleibt unverändert.

Lädt ein großes PDF, zeigt der Betrachter nach drei Sekunden „Großes Dokument
wird verarbeitet…". Liegt die Datei nicht mehr im lokalen Zwischenspeicher, holt
postbuch.net sie **einmalig** aus der Dateiablage nach und blendet solange „Dokument
wird aus Archiv geladen (42 %)" ein. Scheitert auch das, bleibt es bei einer
Fehlermeldung statt eines zweiten Versuchs.

Auf dem Telefon gibt es keine Werkzeugleiste: Im
[PDF-Betrachter](mobil-und-pwa.md#bedienung-im-pdf-betrachter) sitzt unten mittig ein runder
Knopf mit ![Menü-Symbol](icons/sliders-horizontal.svg) Menü-Symbol, der auf
Tippen alle Werkzeuge – Drehen, Herunterladen, Teilen – als Halbkreis-Menü
aufklappt.

---

Weiter: [Akten, Verbleib und Wiedervorlagen](akten-und-organisation.md) ·
[Zurück zur Übersicht](README.md)
