# Die Oberfläche

Ab 1024 px Bildschirmbreite besteht die Web-App aus einer Seitenleiste links
und dem Inhaltsbereich rechts. Schmalere Bildschirme wie Smartphones und kleine
Tablets zeigen automatisch die [Mobilansicht](mobil-und-pwa.md#die-mobilansicht)
mit Kopfleiste und Burgermenü. Die Seitenleiste ist ab Werk dauerhaft ausgeklappt. Über das ![Anheften-Symbol](icons/pin.svg) Pinnadel-Symbol
wechselt sie zum dynamischen Modus, in dem sie nur beim Überfahren mit der Maus
bzw. Antippen ausklappt. Für kleine Bildschirme wird der dynamische Modus
empfohlen.

![Dashboard mit angehefteter, ausgeklappter Seitenleiste](screenshots/oberflaeche-sidebar.jpg)

## Navigation

| Eintrag         | Inhalt                                                        |
| --------------- | ------------------------------------------------------------- |
| ![Dashboard-Symbol](icons/layout-dashboard.svg) **Dashboard**   | Kennzahlen, offene Entscheidungen, Wiedervorlagen, Warnbanner |
| ![Import-Symbol](icons/upload.svg) **Importieren** | Scannen, hochladen, offene Eingänge behandeln                 |
| ![Dokumente-Symbol](icons/file-text.svg) **Dokumente**   | Die Liste aller Dokumente mit Filtern, Sortierung und Export  |
| ![Akten-Symbol](icons/folder-open.svg) **Akten**       | Elektronische Akten und die Verwaltung der Sammelmappen       |
| ![Suche-Symbol](icons/search.svg) **Suche**       | Suche nach Stichwort und Inhalt über Dokumente und Akten      |
| ![Assistent-Symbol](icons/message-circle.svg) **Assistent**   | Chat mit den eigenen Dokumenten                               |
| ![Logs-Symbol](icons/scroll-text.svg) **Logs**        | Systemprotokolle (für Nicht-Admins ausblendbar)               |

Darunter zwei Gruppen:

**Krankenversicherung** – erscheint nur, wenn mindestens ein Mensch als PKV-
oder Beihilfe-versichert eingetragen ist: ![Kürzungen-Symbol](icons/scissors.svg) Kürzungen · ![Abrechnungsperioden-Symbol](icons/calendar-range.svg) Abrechnungsperioden

**Analyse:** ![Unbezahlt-Symbol](icons/circle-alert.svg) Unbezahlt · ![Handwerker-Symbol](icons/wrench.svg) Handwerker · ![Gesundheitskosten-Symbol](icons/heart-pulse.svg) Gesundheitskosten · ![Kalender-Symbol](icons/calendar-clock.svg) Kalender · ![Salden-Symbol](icons/scale.svg) Salden _(für Nicht-Admins
ausblendbar)_

Ganz unten stehen ![Hilfe-Symbol](icons/book-open.svg) **Hilfe**, ![Einstellungen-Symbol](icons/settings.svg) **Einstellungen** und der ![Abmelden-Symbol](icons/log-out.svg) Abmelden-Knopf. Ein
kleiner Punkt am Zahnrad zeigt Admins an, dass ein Update bereitliegt.

**Hilfe** öffnet genau diese Dokumentation innerhalb der Anwendung. Sie wird mit
dem Web-Container ausgeliefert und kommt vom eigenen Server – es wird nichts
nachgeladen, kein Internetzugang nötig. Querverweise zwischen den Kapiteln, die
Sprungmarken und das [Stichwortverzeichnis](stichwortverzeichnis.md)
funktionieren dort genauso wie in der Textfassung; lange Kapitel bekommen auf
breiten Bildschirmen rechts ein Inhaltsverzeichnis. Oben führt **Zurück zu …**
auf die Seite, von der aus du die Hilfe geöffnet hast, auch nach dem Blättern
durch mehrere Kapitel.

### Undo/Redo

Über der Fußzeile der Seitenleiste erscheint eine
**Rückgängig/Wiederholen**-Leiste, sobald es etwas rückgängig zu machen gibt.
In der Mobilansicht stehen die beiden Knöpfe in der Kopfleiste. Die Leiste merkt sich die letzten **10** schreibenden Aktionen, lebt nur im Browser-Tab
und ist nach einem Neuladen der Seite wieder leer.

### Aufgabenanzeige

Laufende Hintergrundarbeiten – Import, KI-Wiederverarbeitung,
Embedding-Neuberechnung – melden ihren Fortschritt in einer Statusleiste am
unteren Rand; die Oberfläche fragt den Serverstand dafür in kurzen Abständen ab.
Man kann die Seite verlassen, die Arbeit läuft auf dem Server weiter.
Abgeschlossene Aufgaben verschwinden nach fünf Minuten von selbst; die Liste
lebt im aktuellen Browser-Tab.

## Dashboard

Liegt eine nicht bestätigte Sitzung des
[Abrechnungs-Assistenten](abrechnung-pkv-beihilfe.md#4-periode-einreichen--der-abrechnungs-assistent)
vor, steht ganz oben der Hinweis **Offene Abrechnung** mit Kostenträger und
Personen. **Fortsetzen** öffnet die Sitzung im Assistenten wieder. Den Hinweis
sehen nur Benutzer mit Schreibrecht.

Gibt es mehr als eine Person, folgt der der **Personenfilter**: je Person
ein Knopf in ihrer Farbe, dazu **ohne Zuordnung** und **Alle**. Mehrere
Personen lassen sich gleichzeitig wählen; **Alle** hebt die Auswahl auf. Der
Filter wirkt nur auf das Dashboard. Dokumente, Rechnungen, Wiedervorlagen und
Verteilungen zählen über die Person des Dokuments, die Kürzungen über die
behandelte Person; eine Akte gehört zu einer Person, sobald sie ein Dokument
dieser Person enthält. Salden und Banner bleiben ungefiltert. Ein Klick in die
Dokumentliste oder zu den Kürzungen nimmt die Auswahl als dortigen
Personenfilter mit. Der Browser merkt sich die Auswahl je Benutzer. Wer nur die
eigenen Dokumente sieht, bekommt keinen Personenfilter.

Darunter stehen **Banner**, die nur bei Bedarf erscheinen und jeweils direkt zur
Lösung verlinken:

- kein Backup aktiv oder seit mindestens 24 Stunden keine fällige automatische
  Sicherung gelungen
- KI-Konfiguration fehlerhaft: Provider nicht erreichbar oder ein eingestelltes
  Modell wird vom Provider nicht mehr gelistet (der Link führt Admins in die
  KI-Einstellungen)
- Update verfügbar (nur Admins)
- fehlgeschlagene Dokumente, wenn das Guthaben beim KI-Anbieter aufgebraucht scheint (führt in den
  [Eingang](dokumente-importieren.md#der-eingang-offene-dokumente))
- fehlende Embeddings
- Dateiablage (OneDrive/Nextcloud) nicht verbunden
- Dateiablage-Umzug begonnen, aber nicht abgeschlossen (Mischbestand)
- **Offene Eingänge**: Anzahl der angenommenen PDFs, die noch kein Dokument sind, je Gruppe – auch Scans, deren Upload wiederholt wird oder gescheitert ist
  (Handlung nötig, Duplikatverdacht, Wartet, In Verarbeitung) mit Sprung in den
  [Eingang](dokumente-importieren.md#der-eingang-offene-dokumente)
- **Rechnungsvorschläge prüfen**: Erstattungsbescheide, für deren offene
  Positionen passende Rechnungen gefunden wurden, mit Sprung zum Bescheid; nur
  für admin und Personen mit Vollzugriff
  ([Vorschläge für offene Positionen](abrechnung-pkv-beihilfe.md#vorschläge-für-offene-positionen))

Darunter die Kennzahlen-Kacheln: **Dokumente gesamt**, **Unbezahlte Rechnungen**
(mit Summe und nächster Fälligkeit), **Kürzungen gesamt** (nur bei versicherten
Personen) und **Reviews ausstehend**. Jede Kachel ist ein Sprung in die
zugehörige Liste.

Es folgen die **Wiedervorlagen** der nächsten sieben Tage samt überfälliger, die
**letzten Einträge** sowie zwei Verteilungen: **nach Lebensbereich** und **nach
Dokumentart**. Ein Klick auf ein Segment filtert die Dokumentliste entsprechend.

## Dokumente

Die zentrale Liste. Über die
![Spalten-Symbol](icons/columns-3.svg) **Spaltenauswahl** lassen sich Spalten
ein- und ausblenden, die Breite der Spalten kann durch Ziehen an den Grenzen der Spaltenköpfe geändert werden; die Konfiguration bleibt gespeichert.

![Filter-Symbol](icons/sliders-horizontal.svg) **Filterleiste** – filtern nach Volltext, Person (wahlweise als _Adressat_
und/oder als _behandelte Person_; „(ohne)“ zeigt Dokumente ohne Personenzuordnung), Lebensbereich, Dokumentart, Status, Zeitraum,
Schlagwörtern sowie danach, ob in der Dateiablage die Datei zu einem Dokument fehlt
(siehe [Wenn eine Datei endgültig fehlt](storage-backends.md#wenn-eine-datei-endgültig-fehlt)).
Die aktiven Filter bestimmen auch, was ein Export mit dem
Umfang „Alle Dokumente" umfasst – siehe [Export und Import](export-import.md).

Bei den filterbaren Spalten (ID, Datum, Kontakt, Betreff und Betrag) öffnet ein
Klick auf das kleine ![Trichter-Symbol](icons/filter.svg) im Spaltenkopf ein
Eingabefeld. Ein beliebiger Wort- oder Zahlenbestandteil genügt; die Liste wird
sofort auf passende Einträge eingeschränkt.

Die Spalten **ID**, **Datum**, **Kontakt** und **Betrag** lassen sich durch Klick
auf den jeweiligen Spaltennamen auf- und absteigend sortieren. Ein weiterer
Klick wechselt die Richtung; ![Aufwärts-Symbol](icons/arrow-up.svg) bzw. ![Abwärts-Symbol](icons/arrow-down.svg) im Spaltenkopf zeigen die aktuelle
Sortierung an.

Ein Klick auf das ![Auge-Symbol](icons/eye.svg) am rechten Rand einer Zeile
öffnet die zugehörige PDF direkt in einem Viewer am rechten Bildschirmrand.
Die Zeile des angezeigten Dokuments ist farbig hervorgehoben, ihr Auge wird zum
![Durchgestrichenes-Auge-Symbol](icons/eye-off.svg) durchgestrichenen Auge. Ein
Klick darauf schließt den Viewer wieder; ein Klick auf das Auge einer anderen
Zeile wechselt das angezeigte Dokument.

**Karten statt Tabelle.** Reicht die Breite nicht für alle eingeblendeten
Spalten und einen gut lesbaren Betreff – etwa bei einem kleineren Fenster, auf
einem Tablet oder bei geöffnetem PDF-Viewer –, zeigt die Liste die Dokumente
als Karten: Kontakt fett, darunter der Betreff, Typ und Status als Abzeichen.
Alle Karten sind gleich hoch, lange Texte werden einzeilig gekürzt.
Das ![Auge-Symbol](icons/eye.svg) sitzt dann unten rechts in der Karte, die Karte
des angezeigten Dokuments ist hervorgehoben. Ändert sich durch den Viewer die
Darstellung oder die Zahl der Einträge pro Seite, blättert die Liste auf die
Seite, die das angezeigte Dokument enthält, und holt es in den sichtbaren
Bereich. Dasselbe gilt beim Schließen des Viewers, auch wenn zwischendurch
weitergeblättert wurde. Wer Spalten ausblendet, gewinnt Platz; die Tabelle
kommt zurück, sobald die Breite wieder reicht.

**Blätterleiste unter der Liste.** Die Leiste mit Bereichsangabe, Blättern und
der Auswahl „pro Seite“ bleibt immer einzeilig. Wird sie zu schmal, entfällt
zuerst die Auswahl – die Liste stellt dann fest auf **Auto**, also so viele
Einträge, wie auf den Bildschirm passen –, bei noch weniger Platz auch die
Bereichsangabe „1–20 von 543“. Das Blättern bleibt immer erhalten.

![Archiv-Symbol](icons/archive.svg) **Historisch** – abgeschlossene Vorgänge bzw. überholte Dokumente (z. B. ein alter, gekündigter Stromliefervertrag) lassen sich als _historisch_ markieren.
Sie verschwinden aus den Standardansichten, bleiben aber auffindbar.

![Dokumentliste mit geöffneter Filterleiste, Personenfilter und Exportmöglichkeit](screenshots/dokumente-liste.jpg)

### Dokumentdetailansicht

Durch Anklicken eines Dokumentes in der Liste gelangt man auf die Dokumentendetailansicht. Sie zeigt in der Mitte die Metadaten und **rechts** das PDF. Über Vor-
und Zurück-Knöpfe in der Kopfzeile blättert man durch die Liste, aus der man
gekommen ist: ![Zurück-Symbol](icons/chevron-left.svg) und
![Weiter-Symbol](icons/chevron-right.svg). Mit
![Pfeil-zurück-Symbol](icons/arrow-left.svg) gelangt man wieder zur vorherigen
Ansicht.

> Dieser Abschnitt ist eine Übersicht. Das eigene Kapitel
> [Die Dokumentansicht](dokumentansicht.md) beschreibt alle Bedienelemente der
> Detailseite – Freigabe, Metadaten bearbeiten, Bestreiten, Erstattungen von
> Hand verknüpfen, Kürzungen, PDF-Betrachter.

Die Datenblöcke richten sich nach der Dokumentart: eine Arztrechnung zeigt
Einzelpositionen mit GOÄ-Ziffern und Erstattungsstand, eine Handwerkerrechnung
den steuerlich relevanten Lohnanteil, ein Erstattungsbescheid die Erstattungs-
und Kürzungspositionen.

Immer vorhanden:


- ![Bearbeiten-Symbol](icons/pencil.svg) **Basisdaten**: Lebensbereich,
  Dokumentart, Briefdatum, Betreff, Zusammenfassung, Schlagwörter – alles nachträglich änderbar
- ![Notiz-Symbol](icons/notebook-pen.svg) **Notiz** – freier Text
- ![Wiedervorlage-Symbol](icons/calendar-clock.svg) **Wiedervorlage** – Datum plus Anlass
- **Verbleib** – wo das Papieroriginal liegt, mit Etikettendruck
  ![Drucker-Symbol](icons/printer.svg). Das Symbol des Verbleibs richtet sich
  nach der Kategorie, in der das Original liegt.
- ![Akten-Symbol](icons/folder-open.svg) **Akten** – Zugehörigkeit anlegen oder lösen

In der Aktionsleiste:

| Aktion                           | Wirkung                                                                                                                                        |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Freigabe-Symbol](icons/check-check.svg) **Freigabe erteilen** | Setzt den Status auf „User ✓" – gesehen und in Ordnung |
| ![Bezahlt-Symbol](icons/banknote.svg) **Als bezahlt markieren** | Markiert Rechnungen als heute gezahlt |
| ![Chat-Symbol](icons/message-circle.svg) **Im Chat besprechen** | Öffnet den Assistenten mit einer Referenz auf dieses Dokument |
| ![Archiv-Symbol](icons/archive.svg) **Archivieren** / **Historisch** | Markierung setzen bzw. entfernen |
| ![Wiederverarbeiten-Symbol](icons/refresh-cw.svg) **Wiederverarbeiten** | KI-Analyse wiederholen, mit Wahl der Modellstufe und Korrekturanweisungen  |
| ![PDF-ersetzen-Symbol](icons/file-up.svg) **PDF ersetzen** (bzw. **Fehlende PDF reimportieren**) | Neue PDF-Datei, gleiche Postnummer, ohne KI-Lauf |
| ![Löschen-Symbol](icons/trash-2.svg) **Löschen** | Datenbankeintrag löschen; PDF nach `<postbuch.net-Wurzelverzeichnis>/_trash` verschieben ([Einzelheiten](storage-backends.md#der-postbuchnet-papierkorb)) |

Bei offenen Rechnungen mit IBAN erzeugt postbuch.net zusätzlich einen
**GiroCode** (EPC-QR-Code), den Banking-Apps direkt einlesen.

## Akten

Zwei Registerkarten:

![Akten-Symbol](icons/folder-open.svg) **Elektronisch** – die Akten mit ID, Betreff, Dokumentanzahl, Schlagwörtern und
Änderungsdatum. In der Akte lassen sich Dokumente frei sortieren, entfernen und
hinzufügen; die ganze Akte lässt sich als PDF, ZIP, Excel-Tabelle oder
Dokumentenübergabe exportieren.

![Originale-Symbol](icons/archive.svg) **Originale** – die Verwaltung der Papierablage: Obergruppen (Kategorien)
und die Sammelmappen darin, jeweils mit Mappennummer und der Zahl der
zugeordneten Dokumente. Sammelmappen lassen sich archivieren oder _auflösen_,
wobei ihre Dokumente in eine andere Sammelmappe umziehen; je Sammelmappe
lassen sich Etiketten für den Ordnerrücken drucken.

Details in [Akten, Verbleib und Wiedervorlagen](akten-und-organisation.md).

## Krankenversicherung

| Seite                   | Inhalt                                                                                           |
| ----------------------- | ------------------------------------------------------------------------------------------------- |
| ![Kürzungen-Symbol](icons/scissors.svg) **Kürzungen**           | Alle Erstattungskürzungen, nach Bescheid gruppiert, mit Gesamtsumme                            |
| ![Abrechnungsperioden-Symbol](icons/calendar-range.svg) **Abrechnungsperioden** | Sammel- und Einreichungsstand je Person und Kostenträger                  |

Die beiden Seiten erscheinen nur bei versicherten Personen. Siehe
[PKV, Beihilfe und Abrechnung](abrechnung-pkv-beihilfe.md).

## Analyse

| Seite                   | Inhalt                                                                                                                                                                                                    |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| ![Unbezahlt-Symbol](icons/circle-alert.svg) **Unbezahlt**           | Alle offenen Rechnungen mit Fälligkeit und Summe                                                                                                                                                          |
| ![Handwerker-Symbol](icons/wrench.svg) **Handwerker**          | Handwerkerrechnungen nach Zahljahr gruppiert, mit dem steuerlich absetzbaren Lohnanteil – standardmäßig die letzten zwei Jahre und nur die für § 35a EStG relevanten Rechnungen; archivierte Rechnungen zählen mit und sind als solche gekennzeichnet; Excel-Export der Auswahl |
| ![Gesundheitskosten-Symbol](icons/heart-pulse.svg) **Gesundheitskosten** | Gesundheitskosten (standardmäßig nur nicht vollständig erstattete) nach Zahljahr und behandelter Person, mit Rechnungssumme, Erstattung und Eigenbehalt; Excel-Export der Auswahl |
| ![Kalender-Symbol](icons/calendar-clock.svg) **Kalender**            | Monatsansicht aller Wiedervorlagen und (Zahlungs-)Fristen                                                                                                                                                            |
| ![Salden-Symbol](icons/scale.svg) **Salden**              | Frei definierbare Konten mit manuellen Buchungen, optional zusätzlich aus einer hinterlegten SQL-Abfrage                                                                                                  |

## Einstellungen

Elf Registerkarten. Für **Admins** sind alle sichtbar. Nicht-Admins sehen nur
![Persönlich-Symbol](icons/user-round.svg) **Persönlich** und ![Benachrichtigungen-Symbol](icons/bell.svg) **Benachrichtigungen**, Schreibberechtigte zusätzlich
![MCP-Symbol](icons/plug.svg) **MCP-Zugriff**.

| Tab                    | Inhalt                                                                                                                       | Kapitel                                     |
| ---------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------- |
| ![Persönlich-Symbol](icons/user-round.svg) **Persönlich**     | Eigenes Passwort ändern, Zwei-Faktor-Anmeldung, automatisch folgen beim Import                                                                    | [Sicherheit](sicherheit.md#zwei-faktor-anmeldung) · [Importieren](dokumente-importieren.md#automatisch-folgen) |
| ![Allgemein-Symbol](icons/globe.svg) **Allgemein**          | Instanzname, Basis-URL, Sichtbarkeit einzelner Menüpunkte, Parallelität der Verarbeitungs-Pipeline, Debug-Modus, Cloud-frei-Check, Update | [Betrieb](betrieb-troubleshooting.md)       |
| ![KI-Symbol](icons/bot.svg) **KI**                 | Anbieter, Modellwahl (zwei Aufgabentypen oder jede Aufgabe einzeln), Empfehlungen, Embedding-Modell                                                            | [KI-Anbieter](ki-provider.md)               |
| ![Scanner-Symbol](icons/scan-line.svg) **Scanner**            | Scanner suchen und einbinden, Auflösung, Farbmodus                                                                           | [Importieren](dokumente-importieren.md)     |
| ![Ablage-Symbol](icons/hard-drive.svg) **Dateiablage**             | OneDrive/Nextcloud verbinden, Ordner, Umzug                                                                                  | [Dateiablage-Backends](storage-backends.md)      |
| ![Personen-Symbol](icons/users.svg) **Personen & Zugänge** | Menschen anlegen, Rollen, PKV-/Beihilfe-Sätze, Zwei-Faktor-Pflicht und -Reset                                                | [Sicherheit](sicherheit.md)                 |
| ![Verbleib-Symbol](icons/folder.svg) **Verbleib**           | Kategorien für Papierablagen                                                                                                 | [Akten](akten-und-organisation.md)          |
| ![Drucker-Symbol](icons/printer.svg) **Drucker**            | Niimbot D110 verbinden, Etiketten-Adressen für den Kamerascan                                                                | [Etiketten drucken](etiketten-drucken.md)   |
| ![MCP-Symbol](icons/plug.svg) **MCP-Zugriff**        | Tokens für externe Tools                                                                                                     | [MCP](mcp.md)                               |
| ![Backup-Symbol](icons/archive.svg) **Backup**             | Zeitplan, Aufbewahrung, Wiederherstellung                                                                                    | [Backup](backup-wiederherstellung.md)       |
| ![Benachrichtigungen-Symbol](icons/bell.svg) **Benachrichtigungen** | PWA-/Browser-Push (empfohlen), Discord (experimentell)                                                                       | [Benachrichtigungen](benachrichtigungen.md) |

### Ungespeicherte Änderungen

Was in einer Karte geändert, aber noch nicht gespeichert ist, meldet eine fest am
unteren Rand stehende Statuszeile **Ungespeicherte Änderungen** mit den betroffenen Karten sowie den
Knöpfen **Verwerfen** und **Speichern**. Wer dann eine andere Seite anklickt
oder die Registerkarte wechselt, bekommt die Rückfrage **Änderungen speichern?**
mit **Abbrechen**, **Verwerfen** und **Speichern**. Beim Neuladen oder Schließen
des Browser-Tabs fragt der Browser selbst nach.

Einige Änderungen speichert die Statuszeile nicht im Vorbeigehen, weil sie eine
eigene Bestätigung brauchen: Backups abschalten, eine neue Ablagestruktur
(zieht Dateien um), ein Wechsel des Embedding-Modells (berechnet alles neu) und
ein neues MCP-Token (wird nur einmal angezeigt) und Discord ohne bestätigten Risikohinweis. Dann nennt die Statuszeile die
Karte, in der die Bestätigung erfolgt.

---

Weiter: [Dokumente importieren](dokumente-importieren.md) ·
[Zurück zur Übersicht](README.md)
