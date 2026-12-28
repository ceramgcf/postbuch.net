#!/usr/bin/env bash
# Lokale KI im Host-Agenten: Modellwahl, Wechsel, Rücktausch und das Löschen
# des Vorgängers nach einem Tag. Docker, Download und Grafikkarte sind Attrappen.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d); trap 'rm -rf "$TMP"' EXIT
I="$TMP/inst"; K="$I/app/src/lib/llm"; M="$I/data/modelle"
mkdir -p "$K" "$M"
printf 'COMPOSE_PROFILES=embedding\nPOSTBUCH_CUDA_ZUSTIMMUNG=nvidia-cuda-12.8.1\n' > "$I/.env"
# shellcheck source=postbuch-hostconfig.sh
source "$ROOT/scripts/postbuch-hostconfig.sh"

# Die ausgelieferten Manifeste sind lesbar.
mkdir -p "$TMP/echt/app/src/lib/llm"
cp "$ROOT"/app/src/lib/llm/lokal-modelle*.kv "$TMP/echt/app/src/lib/llm/"
for w in $HOSTCONFIG_LOKALKI_MODELLE; do hostconfig_lokalki_manifest "$TMP/echt" "$w"; hostconfig_lokalki_stufe 12282; done
hostconfig_lokalki_manifest "$TMP/echt" glimmer
if hostconfig_lokalki_stufe 10240 || hostconfig_lokalki_stufe ''; then echo "Glimmer ohne passende Karte"; exit 1; fi

manifest() { # $1 Datei $2 Schlüssel $3 Anzeige; Inhalt der Modelldateien = Dateiname
    local r d b sha
    printf 'modell|%s|%s|Apache-2.0\n' "$2" "$3"
    for r in modell mmproj; do
        d="$2-$r.gguf"; b=${#d}; sha=$(printf '%s' "$d" | sha256sum | cut -c1-64)
        printf 'datei|%s|%s|%s|%s|https://huggingface.co/unsloth/x/resolve/abc/%s\n' "$r" "$d" "$sha" "$b" "$d"
    done
}
{ manifest g gem 'Gemma 4 12B'; echo 'stufe|gpu-voll|11500|ja|65536|all|nein|nein|1|x'; echo 'stufe|cpu|0|nein|32768|0|nein|ja|1|x'; } > "$K/lokal-modelle.kv"
{ manifest g gli 'Glimmer 1.5'; echo 'start|bild_token|2048'; echo 'stufe|gpu-12|11500|ja|49152|42|nein|nein|1|x'; } > "$K/lokal-modelle-glimmer.kv"

GPU='12288|Testkarte|true'; START_FEHLER=false; LOG="$TMP/log"; : > "$LOG"
hostconfig_gpu_erkennen() { [[ -n "$GPU" ]] && printf '%s\n' "$GPU"; }
hostconfig_compose() { echo "compose $*" >> "$LOG"; }
hostconfig_compose_bis_stillstand() { shift; echo "compose $*" >> "$LOG"; }
hostconfig_docker() { echo "docker $*" >> "$LOG"; }
hostconfig_service_bereit_warten() { ! $START_FEHLER; }
df() { printf 'Avail\n999999999999\n'; }
sleep() { :; }
curl() { local ziel='' url="${*: -1}"; while (( $# )); do [[ "$1" == -o ]] && ziel="$2"; shift; done
         echo "laden ${url##*/}" >> "$LOG"; printf '%s' "${url##*/}" > "$ziel"; }
ist() { [[ "$(hostconfig_env_lesen "$1" "$2")" == "$3" ]] || { echo "FEHLER: $2 ist nicht '$3'"; exit 1; }; }
da() { [[ -f "$M/$1" ]] || { echo "FEHLER: $1 fehlt"; exit 1; }; }
weg() { [[ ! -e "$M/$1" && ! -e "$M/.$1.geprueft" ]] || { echo "FEHLER: $1 noch da"; exit 1; }; }

# Bestand ohne Wahl: Es bleibt bei Gemma, die .env bekommt keinen Eintrag.
hostconfig_anwenden "$I" module lokalki:an
ist "$I/data/lokalki.env" POSTBUCH_LOKALKI_MODELL gem
ist "$I/.env" POSTBUCH_LOKALKI_WAHL ''
[[ ! -e "$I/data/lokalki-alt.kv" ]]

# Gescheiterter Start: Gemma und die Wahl bleiben, Glimmer ist schon geladen.
START_FEHLER=true
if hostconfig_anwenden "$I" module lokalki:glimmer; then exit 1; fi
ist "$I/data/lokalki.env" POSTBUCH_LOKALKI_MODELL gem
ist "$I/.env" POSTBUCH_LOKALKI_WAHL ''
da gem-modell.gguf; [[ ! -e "$I/data/lokalki-alt.kv" ]]
START_FEHLER=false

# Wechsel: ohne zweiten Download, Gemma bleibt einen Tag liegen.
: > "$LOG"
hostconfig_anwenden "$I" module lokalki:glimmer
if grep -q '^laden' "$LOG"; then echo "FEHLER: erneut geladen"; exit 1; fi
ist "$I/data/lokalki.env" POSTBUCH_LOKALKI_MODELL gli
ist "$I/data/lokalki.env" LLAMA_ARG_IMAGE_MAX_TOKENS 2048
ist "$I/data/lokalki.env" LLAMA_ARG_N_GPU_LAYERS 42
ist "$I/.env" POSTBUCH_LOKALKI_WAHL glimmer
da gem-modell.gguf; [[ $(wc -l < "$I/data/lokalki-alt.kv") == 2 ]]
if hostconfig_lokalki_alt_aufraeumen "$I"; then echo "FEHLER: zu früh gelöscht"; exit 1; fi
da gem-modell.gguf

# Zurück am selben Tag: kein Download, jetzt ist Glimmer vorgemerkt.
: > "$LOG"
hostconfig_anwenden "$I" module lokalki:gemma
if grep -q '^laden' "$LOG"; then echo "FEHLER: erneut geladen"; exit 1; fi
ist "$I/.env" POSTBUCH_LOKALKI_WAHL gemma
grep -q '|gli-modell.gguf$' "$I/data/lokalki-alt.kv"
if grep -q '|gem-' "$I/data/lokalki-alt.kv"; then echo "FEHLER: laufendes Modell vorgemerkt"; exit 1; fi

# Rechner war zur Fälligkeit aus: Der erste Takt Tage später holt es nach.
# Pfade und Fremdnamen in der Datei werden übergangen, das laufende Modell bleibt.
sed -i -E 's/^[0-9]+/1000/' "$I/data/lokalki-alt.kv"
printf '1000|../../.env\n1000|fremd.txt\n1000|gem-modell.gguf\n' >> "$I/data/lokalki-alt.kv"
touch "$M/fremd.txt" "$M/fremd.gguf"
hostconfig_lokalki_alt_aufraeumen "$I"
weg gli-modell.gguf; weg gli-mmproj.gguf; da gem-modell.gguf; da fremd.txt; da fremd.gguf
[[ -f "$I/.env" && ! -e "$I/data/lokalki-alt.kv" ]]

# Karte zu klein oder nicht erkannt: klare Absage, nichts geändert.
GPU='8192|Klein|true'; rc=0
hostconfig_anwenden "$I" module lokalki:glimmer || rc=$?
[[ $rc == 6 && "$HOSTCONFIG_GRUND" == *'mindestens 12 GB'* ]]
ist "$I/.env" POSTBUCH_LOKALKI_WAHL gemma
GPU='12288|Testkarte|true'

# Entfernen löscht beide Modelle samt Vormerkung, Fremdes bleibt.
hostconfig_anwenden "$I" module lokalki:glimmer
hostconfig_anwenden "$I" module lokalki:entfernen
weg gem-modell.gguf; weg gli-modell.gguf; da fremd.gguf; [[ ! -e "$I/data/lokalki-alt.kv" ]]

if hostconfig_anwenden "$I" module lokalki:quatsch; then exit 1; fi
# Freier Platz unter WSL: das kleinere von virtueller Platte und Windows-Laufwerk.
(
    hostconfig_ist_wsl() { return 0; }
    mountpoint() { return 0; }
    df() { case "${*: -1}" in /mnt/c) printf 'Avail\n30000\n' ;; /mnt/d/*) printf 'Avail\n70000\n' ;; *) printf 'Avail\n990000\n' ;; esac; }
    hostconfig_wsl_platte_rest() { printf 0; }
    [[ "$(hostconfig_frei_bytes /root/postbuch)" == 30000 && "$(hostconfig_frei_bytes /mnt/d/modelle)" == 70000 ]] || exit 1
    # Innen freier Teil der virtuellen Platte zählt zu neun Zehnteln.
    hostconfig_wsl_platte_rest() { printf 10000; }
    [[ "$(hostconfig_frei_bytes /root/postbuch)" == 39000 && "$(hostconfig_frei_bytes /mnt/d/modelle)" == 70000 ]]
) || { echo "FEHLER: freier Platz unter WSL" >&2; exit 1; }
# Langsame und wacklige Leitungen: Jeder Anlauf setzt am Teilstand an, egal wie
# viele es braucht. Aufgegeben wird erst nach einer halben Stunde ohne Zuwachs.
(
    P="$TMP/laden"; mkdir "$P"; UHR="$TMP/uhr"; echo 1000000 > "$UHR"
    inhalt=$(printf 'x%.0s' $(seq 40)); SOLL=$(printf '%s' "$inhalt" | sha256sum | cut -c1-64)
    hostconfig_lokalki_stufe_dateien() { printf 'modell|gross.gguf|%s|40|https://huggingface.co/x\n' "$SOLL"; }
    date() { if [[ "$*" == +%s ]]; then cat "$UHR"; else command date "$@"; fi; }
    vor() { echo $(( $(cat "$UHR") + $1 )) > "$UHR"; }
    curl() { local ziel=''; while (( $# )); do [[ "$1" == -o ]] && ziel="$2"; [[ "$1" == --retry ]] && exit 99; shift; done
             echo lauf >> "$TMP/laeufe"; vor "$DAUER"; printf '%s' "$STUECK" >> "$ziel"
             [[ $(stat -c %s "$ziel") -ge 40 ]] || return "$ENDE"; }
    # Zwanzig Abrisse über mehr als 13 Stunden: trotzdem fertig.
    DAUER=2400; STUECK=xx; ENDE=56; hostconfig_lokalki_laden "$P"
    [[ -f "$P/gross.gguf" && $(wc -l < "$TMP/laeufe") == 20 ]] || { echo "FEHLER: Download nicht fortgesetzt"; exit 1; }
    # Keine Verbindung: Rückgabe 3, der Teilstand bleibt.
    rm "$P/gross.gguf"; printf 'xxxx' > "$P/gross.gguf.part"
    DAUER=400; STUECK=''; ENDE=7; rc=0; hostconfig_lokalki_laden "$P" || rc=$?
    [[ $rc == 3 && $(stat -c %s "$P/gross.gguf.part") == 4 ]] || { echo "FEHLER: Stillstand rc=$rc"; exit 1; }
    # Der Server lehnt ab: nach fünf Anläufen Schluss.
    : > "$TMP/laeufe"; DAUER=1; ENDE=22; rc=0; hostconfig_lokalki_laden "$P" || rc=$?
    [[ $rc == 1 && $(wc -l < "$TMP/laeufe") == 5 ]] || { echo "FEHLER: Ablehnung rc=$rc"; exit 1; }
)
# Downloads und Builds über docker: Mit Datenverkehr ohne Ende, sonst Abbruch.
(
    unset -f hostconfig_compose_bis_stillstand sleep
    source "$ROOT/scripts/postbuch-hostconfig.sh"
    UHR="$TMP/uhr2"; echo 1000 > "$UHR"; echo 0 > "$TMP/netz"
    date() { cat "$UHR"; }
    sleep() { echo $(( $(cat "$UHR") + 60 )) > "$UHR"; echo $(( $(cat "$TMP/netz") + ZUWACHS )) > "$TMP/netz"; command sleep 0.01; }
    hostconfig_netz_bytes() { cat "$TMP/netz"; }
    docker() { exec -a pull sleep "$LAUF"; }
    ZUWACHS=700000 LAUF=2; hostconfig_compose_bis_stillstand 900 pull || { echo "FEHLER: trotz Verkehr beendet"; exit 1; }
    (( $(cat "$UHR") > 1000 + 1800 )) || { echo "FEHLER: Lauf zu kurz für die Prüfung"; exit 1; }
    ZUWACHS=1000 LAUF=60; rc=0; hostconfig_compose_bis_stillstand 900 pull || rc=$?
    [[ $rc == 3 ]] || { echo "FEHLER: Stillstand nicht erkannt rc=$rc"; exit 1; }
    docker() { return 3; }; rc=0; hostconfig_compose_bis_stillstand 900 pull || rc=$?
    [[ $rc == 1 ]] || { echo "FEHLER: Exit 3 von docker verwechselt"; exit 1; }
)
[[ "$(hostconfig_netz_bytes)" =~ ^[0-9]+$ ]]
echo "Lokale KI: bestanden"
