#!/usr/bin/env bash
# Host-Agent nach einem Abbruch mitten im Auftrag (Rechner aus): Der Lauf darf
# nicht auf „läuft“ stehen bleiben, ein Modell-Download geht von selbst weiter.
# Alles in einem Wegwerfverzeichnis; docker und die Host-Konfiguration sind Attrappen.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
mkdir -p "$TMP/inst/data/update" "$TMP/lib/state" "$TMP/bin"
printf '#!/bin/sh\nexit 0\n' > "$TMP/bin/docker"; chmod +x "$TMP/bin/docker"
cat > "$TMP/lib/postbuch-hostconfig.sh" <<'A'
hostconfig_gpu_erkennen() { return 1; }
hostconfig_anwenden() { echo "$2 $3" >> "$TMP/auftraege"; return "$(cat "$TMP/rc")"; }
A
export TMP PATH="$TMP/bin:$PATH" POSTBUCH_AGENT_CONF="$TMP/fehlt" POSTBUCH_AGENT_LIB="$TMP/lib" POSTBUCH_INSTALL_DIR="$TMP/inst"
S="$TMP/inst/data/update/status.json"; ST="$TMP/lib/state"; OFFEN="$ST/lokalki-offen"
agent() { rm -f "$TMP/auftraege"; touch "$TMP/auftraege"; bash "$ROOT/scripts/postbuch-update-agent.sh" >/dev/null 2>&1 || true; }
laeuft() { printf '{\n  "nonce": "%032d",\n  "status": "laeuft",\n  "phase": "download",\n  "typ": "%s",\n  "begonnenAm": "2026-01-01T00:00:00Z"\n}\n' 7 "$1" > "$S"; }
hat() { grep -q "$1" "$S" || { echo "FEHLER: '$1' fehlt in status.json"; cat "$S"; exit 1; }; }
auftraege() { [[ "$(cat "$TMP/auftraege")" == "$1" ]] || { echo "FEHLER: Aufträge '$(cat "$TMP/auftraege")' statt '$1'"; exit 1; }; }
echo 0 > "$TMP/rc"

# Unterbrochenes Update und unterbrochener Dienst: beendet, nicht wiederholt.
laeuft update; agent; hat '"fehlgeschlagen"'; hat 'fehler-vor-start'; auftraege ''
laeuft module; agent; hat '"fehlgeschlagen"'; hat 'Bitte erneut starten'; auftraege ''
# Unterbrochener Modell-Download: geht sofort weiter und ist danach erledigt.
laeuft module; echo lokalki:glimmer > "$OFFEN"; agent
auftraege 'module lokalki:glimmer'; hat '"erfolgreich"'; [[ ! -e "$OFFEN" ]]
agent; auftraege ''
# Netz weg (Rückgabe 3): Pause von zehn Minuten, dann der nächste Anlauf.
echo 3 > "$TMP/rc"; echo lokalki:an > "$OFFEN"; agent
auftraege 'module lokalki:an'; hat 'automatisch fortgesetzt'; [[ -e "$OFFEN" ]]
agent; auftraege ''
touch -d '11 minutes ago' "$OFFEN.versuch"; agent; auftraege 'module lokalki:an'
# Jeder andere Fehler, ein zu alter und ein fremder Vermerk beenden es.
rm "$OFFEN.versuch"; echo 1 > "$TMP/rc"; agent; auftraege 'module lokalki:an'; [[ ! -e "$OFFEN" ]]
echo lokalki:an > "$OFFEN"; touch -d '8 days ago' "$OFFEN"; agent; auftraege ''; [[ ! -e "$OFFEN" ]]
echo 'lokalki:entfernen' > "$OFFEN"; agent; auftraege ''; [[ ! -e "$OFFEN" ]]
# Ein neuer Auftrag aus der Oberfläche ersetzt den Vermerk.
echo 0 > "$TMP/rc"; echo lokalki:an > "$OFFEN"
printf 'protokoll=2\ntyp=module\nnonce=%032d\nangefordertAm=%s\nangefordertVon=admin\nwert=lokalki:aus\n' 9 "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$TMP/inst/data/update/anforderung.kv"
agent; auftraege 'module lokalki:aus'; [[ ! -e "$OFFEN" ]]
echo "Unterbrochene Aufträge: bestanden"
