# Dokumentation

Diese Dokumentation beschreibt **postbuch.net** aus Sicht der Person, die es
selbst betreibt und benutzt. Der Einstieg für alle, die das Projekt zum ersten
Mal sehen, ist das README im Wurzelverzeichnis.

## Einstieg

| Kapitel | Inhalt |
|---|---|
| [Überblick](ueberblick.md) | Was postbuch.net ist, welche Begriffe gelten, worauf man sich einlässt |
| [Voraussetzungen](voraussetzungen.md) | Server, Dateiablage, KI-Anbieter, optionale Hardware |
| [Installation](installation.md) | Installer, manuelle Alternative, Einrichtungsassistent, OAuth-Sonderfälle |

## Tägliche Arbeit

| Kapitel | Inhalt |
|---|---|
| [Die Oberfläche](oberflaeche.md) | Alle Module der Web-App im Überblick |
| [Dokumente importieren](dokumente-importieren.md) | Die sechs Eingangswege, Duplikate, Fehlerfälle |
| [Die Dokumentansicht](dokumentansicht.md) | Freigabe, Metadaten, Bestreiten, Erstattungen verknüpfen, Kürzungen, PDF-Betrachter |
| [Akten, Verbleib und Wiedervorlagen](akten-und-organisation.md) | Ordnung schaffen: Akten, Papieroriginale, Fristen |
| [Suche und Assistent](suche-und-assistent.md) | Suche nach Stichwort und Inhalt, Chat mit den eigenen Dokumenten |
| [PKV, Beihilfe und Abrechnung](abrechnung-pkv-beihilfe.md) | Arztrechnungen, Einreichungen, Erstattungen, Kürzungen |
| [Analyse](analyse.md) | Unbezahlte Rechnungen, Handwerkerkosten fürs Finanzamt, Fristenkalender, freie Salden |
| [Export und Import](export-import.md) | Akte für den Anwalt, Excel-Auswertung, Dokumentenübergabe zwischen Instanzen |
| [Mobil und PWA](mobil-und-pwa.md) | Mobilansicht, Desktop-Oberfläche auf Touch-Geräten, App-Installation |
| [Etiketten drucken](etiketten-drucken.md) | Niimbot D110, Etikettenaufbau, Browser-Voraussetzungen |
| [MCP-Zugriff](mcp.md) | postbuch.net als Datenquelle für Claude, ChatGPT und andere Tools |
| [Benachrichtigungen](benachrichtigungen.md) | PWA-/Browser-Push (empfohlen), Discord (experimentell), Ereigniskategorien |

## Betrieb

| Kapitel | Inhalt |
|---|---|
| [Dateiablage-Backends](storage-backends.md) | OneDrive und Nextcloud, Ordnerstruktur, Umzug |
| [OneDrive-App registrieren](onedrive-app-registrierung.md) | Gerätecode ohne Secret, Legacy-Redirect und Secret-Erneuerung |
| [KI-Anbieter](ki-provider.md) | Provider, Modellstufen, Embeddings, cloudfreier Betrieb |
| [Backup und Wiederherstellung](backup-wiederherstellung.md) | Datenbank **und** Dokumente sichern, Restore, Notfallwiederherstellung |
| [Sicherheit](sicherheit.md) | Rollenmodell, Zwei-Faktor-Anmeldung, Netzwerk, Secrets, Meldewege |
| [Zugriff von unterwegs](zugriff-von-unterwegs.md) | Per VPN ins Heimnetz (WireGuard über die FRITZ!Box oder Tailscale) oder als Ausnahme ohne VPN über einen Cloudflare Tunnel mit Einmal-Code und Anmeldung |
| [Architektur](architektur.md) | Dienste, Datenfluss, Datenmodell, Schema-Pflege |
| [Betrieb und Troubleshooting](betrieb-troubleshooting.md) | Updates, Neustart, Logs, häufige Fehlerbilder |
| [FAQ](faq.md) | Kurze Antworten auf wiederkehrende Fragen, Hilfe und Kontakt |

## Nachschlagen

| Kapitel | Inhalt |
|---|---|
| [Stichwortverzeichnis](stichwortverzeichnis.md) | Alphabetischer Index aller wichtigen Begriffe, verlinkt auf die Stellen, an denen sie behandelt werden |

---
