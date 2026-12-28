#!/usr/bin/env bash
set -euo pipefail

# ── Bezugsquelle ─────────────────────────────────────────────────────────────
# Die Quelle ist Instanzkonfiguration: Sie steht in der .env der Installation
# und wird von keinem späteren Release überschrieben. Reihenfolge: --quelle,
# Prozessumgebung, .env der vorhandenen Installation, sonst die öffentlichen
# GitHub Releases des Projekts. Interaktiv gefragt wird nicht; wer eine andere
# Quelle braucht, setzt --quelle=<https-url>.
QUELLE_STANDARD="https://github.com/ceramgcf/postbuch.net/releases"
# Der fruehere Testkanal endet mit 2.9.0. Instanzen, deren .env noch auf ihn
# zeigt, gehen still auf den Standard ueber; nur --quelle erreicht ihn noch.
QUELLE_TESTKANAL_ALT="https://test.postbuch.net"
POSTBUCH_FEED_BASE_URL="${POSTBUCH_FEED_BASE_URL:-}"
BASE_URL=""
MANIFEST_URL=""
# GitHub-Quelle (https://github.com/<owner>/<repo>/releases): Assets liegen je
# Release unter download/v<version>/, das neueste stabile Manifest unter
# latest/download/. Downloads werden auf einen Asset-Host weitergeleitet.
QUELLE_GITHUB=false
# Der Tarball heisst pro Release anders (postbuch-<version>.tar.gz). Dadurch ist
# jede Release-URL neu und darf beliebig lange gecacht werden — ein Edge-Cache
# kann nie eine alte Datei zu einem neuen Manifest ausliefern. RELEASE_URL wird
# deshalb erst zur Laufzeit aus der Manifest-Version gebildet, siehe
# release_url_aktualisieren().
RELEASE_URL=""
INSTALLER_URL=""

# systemd startet den Update-Agenten mit einer bewusst kleinen Umgebung; HOME
# kann dort fehlen. Der Installer darf deshalb unter `set -u` nicht schon vor
# dem Auswerten von --install-dir abbrechen. Für interaktive Läufe bleibt das
# echte HOME maßgeblich, für root-Dienste ist /root der sichere Standard.
LAUFZEIT_HOME="${HOME:-/root}"
DEFAULT_INSTALL_DIR="$LAUFZEIT_HOME/postbuch"
SCRIPT_DIR="$(cd "$(dirname "$0")" && pwd)"
LOCAL_TARBALL="$SCRIPT_DIR/postbuch-latest.tar.gz"

# ── Betriebsart (wird von parse_args gesetzt) ────────────────────────────────
OPT_UPDATE=false            # --update            nicht-interaktiver Update-Modus
OPT_YES=false               # --yes               keine Rueckfragen
OPT_NON_INTERACTIVE=false   # --non-interactive   kein einziger /dev/tty-Zugriff
OPT_DRY_RUN=false           # --dry-run           bis inkl. Backup, dann sauber raus
OPT_ROLLBACK=false          # --rollback          auf ein Backup zurueck
OPT_POSTGRES_UMZUG=false    # --postgres-umzug    Datenbank von PostgreSQL 16 auf 18 umziehen
OPT_POSTGRES_IMAGE=false    # --postgres-image    PostgreSQL-Image derselben Hauptversion tauschen
OPT_SHA256=""               # --erwarte-sha256=   Pruefsumme des Tarballs
OPT_INSTALL_DIR=""          # --install-dir=      abweichendes Zielverzeichnis
OPT_FEED_BASE_URL=""        # --quelle=           Bezugsquelle dieser Instanz
OPT_ZIELVERSION=""          # --zielversion=      genau diese Version installieren
OPT_DEINSTALLIEREN=false    # --deinstallieren    direkt zur Deinstallation (install.ps1)
OPT_WEB_PORT=""             # --web-port=         Host-Port der Weboberfläche (Standard 3420)
OPT_HTTP_PORT=""            # --http-port=        Host-Port von Caddy für HTTP (Standard 80)
OPT_HTTPS_PORT=""           # --https-port=       Host-Port von Caddy für HTTPS (Standard 443)
# Die beiden folgenden Notausgaenge setzt der Update-Agent NIE. Sie sind fuer
# den Admin an der Konsole gedacht, der weiss, warum er sie braucht — etwa nach
# einem Schluesselverlust auf Herausgeberseite.
OPT_OHNE_SIGNATUR=false     # --ohne-signatur-fortfahren   trotz Vertrauensanker weiter
OPT_ERLAUBE_RUECKSCHRITT=false  # --erlaube-rueckschritt   aeltere Version zulassen

# ── Installationsprotokoll ───────────────────────────────────────────────────
# Das Protokoll ist bewusst ausserhalb der Installation abgelegt: Updates und
# eine Deinstallation duerfen einen fuer die Diagnose benoetigten Lauf nicht
# selbst loeschen. Es enthält normales stdout/stderr (einschliesslich
# Docker-/npm-Buildausgaben), aber bewusst KEIN Shell-Xtrace, keine Umgebungs-
# oder Compose-Dumps und keine Container-Runtime-Logs — diese koennen Secrets
# bzw. personenbezogene Daten enthalten.
INSTALL_LOG_FILE=""

installer_log_abschluss() {
    local status=$?
    trap - EXIT
    # Fällt das Terminal weg, bekommt die ganze Prozessgruppe SIGHUP – auch das
    # rm unten, das sonst mitten im Löschen abbricht. Ignorierte Signale erbt rm.
    trap '' HUP INT TERM
    # Eine Stage braucht nach dem Lauf niemand mehr (die Promotion kopiert sie).
    # Endet der Lauf vorzeitig, etwa ohne Terminal mitten im Update, bliebe sie
    # sonst als <Installation>.stage.XXXXXX liegen. Ohne Rückfrage: Das
    # Terminal kann hier schon fehlen.
    if [[ -n "${RELEASE_STAGE:-}" && -d "$RELEASE_STAGE" \
          && "$RELEASE_STAGE" == "${INSTALL_DIR:-/nie}.stage."* ]]; then
        rm -rf "$RELEASE_STAGE" 2>/dev/null || sudo -n rm -rf "$RELEASE_STAGE" 2>/dev/null || true
    fi
    # Der Download der Erstinstallation (fester Name in /tmp) ist nach dem Lauf
    # überflüssig, auch wenn er mitten in den Fragen abgebrochen wurde. Ein
    # selbst abgelegtes Archiv neben dem Skript bleibt.
    if [[ "${TARBALL:-}" == /tmp/postbuch-latest.tar.gz && "$TARBALL" != "$LOCAL_TARBALL" ]]; then
        rm -f -- "$TARBALL" 2>/dev/null || true
    fi
    # Nach einer Übergabe (an_neuen_installer_uebergeben) liegt dieses Skript
    # samt geprüftem Archiv in einem privaten Ordner, den sonst niemand mehr
    # wegräumt. Gelöscht wird nur, was der Marker als solchen ausweist.
    if [[ "${POSTBUCH_UEBERGABE:-}" == 1 && "$(basename "$SCRIPT_DIR")" == postbuch-uebergabe.* \
          && -f "$SCRIPT_DIR/.postbuch-uebergabe" ]]; then
        rm -rf -- "$SCRIPT_DIR" 2>/dev/null || true
    fi
    if [[ -n "$INSTALL_LOG_FILE" ]]; then
        printf '\n## Installer beendet: %s (Exit-Code %s)\n' \
            "$(date '+%Y-%m-%d %H:%M:%S %Z')" "$status"
        printf '## Vollstaendiges Protokoll: %s\n' "$(log_anzeigepfad "$INSTALL_LOG_FILE")"
    fi
    exit "$status"
}

# Unter Windows liegt das Protokoll in der WSL-Instanz. Der Explorer erreicht
# es über \\wsl.localhost\<Instanz>\…; diesen Pfad zeigt der Abschluss an.
log_anzeigepfad() {
    local p="$1"
    if [[ -n "${WSL_DISTRO_NAME:-}" && "$p" == /* && "$p" != /mnt/[a-z]/* ]]; then
        printf '\\\\wsl.localhost\\%s%s' "$WSL_DISTRO_NAME" "${p//\//\\}"
    else
        printf '%s' "$p"
    fi
}

installer_log_starten() {
    local state_dir log_dir
    # Übernommener Lauf: stdout läuft bereits durch das tee des abgebenden
    # Installers in dessen Protokoll. Ein zweites tee schriebe alles doppelt.
    if [[ "${POSTBUCH_UEBERGABE:-}" == 1 && -n "${POSTBUCH_UEBERGABE_LOG:-}" \
          && -f "$POSTBUCH_UEBERGABE_LOG" && -w "$POSTBUCH_UEBERGABE_LOG" ]]; then
        INSTALL_LOG_FILE="$POSTBUCH_UEBERGABE_LOG"
        trap installer_log_abschluss EXIT
        trap 'exit 129' HUP
        trap 'exit 130' INT
        trap 'exit 143' TERM
        export BUILDKIT_PROGRESS=plain
        printf '\n## Weiter mit dem Installer der neuen Version (%s)\n' "$0"
        return 0
    fi
    state_dir="${XDG_STATE_HOME:-$LAUFZEIT_HOME/.local/state}"
    log_dir="${POSTBUCH_INSTALL_LOG_DIR:-$state_dir/postbuch/logs}"

    # Das Protokoll enthält unter Umständen Diagnoseausgaben zu einer Instanz
    # und bleibt daher privat. Die restriktive umask gilt ABSICHTLICH nur in
    # dieser Subshell: Eine globale umask 077 würde später Release-Dateien als
    # 0600/0700 entpacken und damit den nginx-Worker aussperren.
    if ! INSTALL_LOG_FILE=$( (
        umask 077
        mkdir -p "$log_dir" && chmod 700 "$log_dir" \
            && mktemp "$log_dir/install-$(date '+%Y%m%d-%H%M%S')-XXXXXX.log"
    ) ); then
        echo "FEHLER: Protokollverzeichnis konnte nicht sicher angelegt werden: $log_dir" >&2
        exit 1
    fi
    chmod 600 "$INSTALL_LOG_FILE"

    # tee sichert die vollstaendige Ausgabe und laesst sie gleichzeitig an der
    # Konsole sichtbar. Kein `set -x`: Passwoerter und Tokens duerfen nie in
    # einem Support-Log landen.
    exec > >(tee -a "$INSTALL_LOG_FILE") 2>&1
    trap installer_log_abschluss EXIT
    # Ohne eigene Handler meldete ein per Signal beendeter Lauf „Exit-Code 0“.
    trap 'exit 129' HUP
    trap 'exit 130' INT
    trap 'exit 143' TERM
    # Docker BuildKit gibt im plain-Modus jede Paketwarnung zeilenweise aus;
    # genau diese Information wird fuer die Diagnose einer Fremdinstallation
    # gebraucht. Das ist kein Shell-Debugging und gibt keine ENV-Werte aus.
    export BUILDKIT_PROGRESS=plain

    printf '\n## postbuch.net-Installer-Protokoll\n'
    printf '## Start: %s\n' "$(date '+%Y-%m-%d %H:%M:%S %Z')"
    printf '## System: %s\n' "$(uname -srm)"
    printf '## Protokoll: %s\n' "$INSTALL_LOG_FILE"
    command -v docker >/dev/null 2>&1 && docker --version || true
    docker compose version 2>/dev/null || true
}

# Maschinenlesbare Phasenmarker fuer den Update-Agenten. Er spiegelt sie nach
# status.json, damit das GUI echte Phasen zeigt statt eines Balkens, der nichts
# weiss. Auf stdout, damit sie im Log stehen.
phase() { printf '##PHASE:%s\n' "$1"; }

if [[ -t 1 ]]; then
    C_RESET=$'\033[0m'
    C_DIM=$'\033[2m'
    C_BOLD=$'\033[1m'
    C_CYAN=$'\033[38;5;45m'
    C_BLUE=$'\033[38;5;39m'
    C_GREEN=$'\033[38;5;42m'
    C_AMBER=$'\033[38;5;214m'
    C_RED=$'\033[38;5;203m'
    C_PINK=$'\033[38;5;205m'
else
    C_RESET=""
    C_DIM=""
    C_BOLD=""
    C_CYAN=""
    C_BLUE=""
    C_GREEN=""
    C_AMBER=""
    C_RED=""
    C_PINK=""
fi

# ── Hilfsfunktionen ────────────────────────────────────────────────────────────
info()    { echo "" >&2; printf "  ${C_CYAN}%s${C_RESET}\n" "$*" >&2; }
success() { echo "" >&2; printf "  ${C_GREEN}✓ %s${C_RESET}\n" "$*" >&2; }
warn()    { echo "" >&2; printf "  ${C_AMBER}⚠ %s${C_RESET}\n" "$*" >&2; }
error()   { echo "" >&2; printf "  ${C_RED}✗ %s${C_RESET}\n\n" "$*" >&2; exit 1; }
hr()      { echo "" >&2; printf "  ${C_DIM}━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━${C_RESET}\n" >&2; }

panel() {
    local title="$1"
    local body="$2"
    echo ""
    printf "  ${C_BOLD}${C_BLUE}╭─ %s ${C_DIM}%s${C_RESET}\n" "$title" "────────────────────────────────────────────────────"
    while IFS= read -r line; do
        printf "  ${C_BLUE}│${C_RESET} %s\n" "$line"
    done <<< "$body"
    printf "  ${C_BLUE}╰${C_DIM}──────────────────────────────────────────────────────────────────${C_RESET}\n"
}

highlight() {
    printf "${C_BOLD}%s${C_RESET}" "$1"
}

safe_rm_rf() {
    local target="$1"
    [[ ! -e "$target" ]] && return 0
    if rm -rf "$target" 2>/dev/null; then
        return 0
    fi
    if command -v sudo &>/dev/null; then
        # Ein UI-/Agentenupdate darf unter keinen Umständen an einem verdeckten
        # Passwortprompt hängen. Interaktiv bleibt der bisherige Fallback
        # erlaubt; headless ausschließlich mit bereits autorisiertem sudo.
        if $OPT_NON_INTERACTIVE; then
            sudo -n rm -rf "$target"
        else
            sudo rm -rf "$target"
        fi
    else
        return 1
    fi
}

# data/lokalki.env ist env_file des Dienstes llm. Compose vor 2.24 kennt kein
# optionales env_file und bricht schon beim Lesen der Compose-Datei ab, wenn
# sie fehlt. Sie existiert deshalb immer, leer solange die lokale KI aus ist.
# Der Build-Stage bekommt eine Kopie; release_stage_promoten entfernt sie
# wieder, bevor der Stage übernommen wird.
lokalki_env_bereitstellen() { # $1=Verzeichnis mit docker-compose.yml
    local ziel="$1/data/lokalki.env" quelle="${INSTALL_DIR:-/nie}/data/lokalki.env"
    local -a su=(sudo)
    if [[ ! -e "$ziel" ]]; then
        # data/ gehört nach der ersten Einrichtung oft root (Postgres, Agent).
        ${OPT_NON_INTERACTIVE:-false} && su=(sudo -n)
        mkdir -p "$1/data" 2>/dev/null || "${su[@]}" mkdir -p "$1/data" 2>/dev/null || return 0
        if [[ "$1" != "${INSTALL_DIR:-}" && -f "$quelle" ]]; then
            cp "$quelle" "$ziel" 2>/dev/null || "${su[@]}" cp "$quelle" "$ziel" 2>/dev/null || true
        else
            { : > "$ziel"; } 2>/dev/null || "${su[@]}" install -m 644 /dev/null "$ziel" 2>/dev/null || true
        fi
    fi
    [[ "$1" == "${INSTALL_DIR:-}" ]] && datenpfade_besitz_angleichen "$1"
    return 0
}

# Quellen von Bind-Mounts, die Docker beim Start sonst selbst als root anlegt.
# Alle Dienste, die hineinschreiben, laufen im Container als root; auf dem Host
# gehören sie dem Besitzer der Installation, damit er sie ohne sudo lesen,
# ändern und löschen kann. Bewusst nicht: data/postgres (Postgres-Nutzer des
# Containers), data/caddy (TLS-Schlüssel) und data/update (eigene Regel beim
# Einrichten des Agenten). Nur der Eintrag selbst, nie rekursiv; nur als root
# und nur, wenn er root gehört. Ohne root legt mkdir ohnehin richtig an.
DATENPFADE_BESITZER=(scan_buffer scanner_test scans_pending migration lokalki.env)
datenpfade_besitz_angleichen() { # $1=Installationsverzeichnis
    local d="$1" besitzer name pfad ablage
    [[ $(id -u) -eq 0 && -d "$d/data" ]] || return 0
    besitzer=$(stat -c '%u:%g' -- "$d" 2>/dev/null) || return 0
    [[ "$besitzer" == 0:* ]] && return 0
    local -a pfade=()
    for name in "${DATENPFADE_BESITZER[@]}"; do pfade+=("$d/data/$name"); done
    # Platzhalter der lokalen Ablage, solange kein eigener Ordner gesetzt ist.
    # Fehlt die Zeile (Ablage OneDrive/Nextcloud), endet grep mit 1; ohne
    # `|| true` beendete set -e/pipefail hier den ganzen Installer.
    ablage=$(grep -m1 '^POSTBUCH_ABLAGE_DIR=' "$d/.env" 2>/dev/null | cut -d= -f2- || true)
    [[ -z "$ablage" ]] && pfade+=("$d/data/ablage")
    for pfad in "${pfade[@]}"; do
        [[ -L "$pfad" ]] && continue
        [[ -e "$pfad" ]] || [[ "$pfad" == *.env ]] || mkdir -p -- "$pfad" 2>/dev/null || continue
        [[ -e "$pfad" && "$(stat -c %u -- "$pfad" 2>/dev/null)" == 0 ]] || continue
        chown -h -- "$besitzer" "$pfad" 2>/dev/null || true
    done
    return 0
}

# Alle Docker-Einzelbefehle müssen dieselbe Rechteart benutzen wie Compose.
# Sonst wird z. B. ein vorhandenes Caddy-Image bei fehlendem Docker-Gruppenrecht
# als „nicht vorhanden" missverstanden und der teure xcaddy-Build wiederholt.
docker_runtime() {
    if [[ "${DOCKER_COMPOSE:-docker compose}" == sudo\ * ]]; then
        if $OPT_NON_INTERACTIVE; then
            sudo -n docker "$@"
        else
            sudo docker "$@"
        fi
    else
        docker "$@"
    fi
}

upsert_env_value() {
    local file="$1"
    local key="$2"
    local value="$3"
    local escaped
    escaped=${value//\\/\\\\}
    escaped=${escaped//&/\\&}
    escaped=${escaped//|/\\|}
    if grep -q "^${key}=" "$file"; then
        sed -i "s|^${key}=.*|${key}=${escaped}|" "$file"
    else
        echo "${key}=${value}" >> "$file"
    fi
}

# ── Subnetz des Docker-Netzes `tunnel` ──────────────────────────────────────
# web und cloudflared teilen ein eigenes Netz mit festem Subnetz, das die App
# als Absender prüft (POSTBUCH_TUNNEL_NETZ). Es wird einmal gewählt und in der
# .env festgehalten: ein schon vorhandenes eigenes Netz behält sein Subnetz,
# sonst das erste /28 ab 10.213.47.0, das kein anderes Docker-Netz und keine
# Route des Rechners berührt. Danach ändert es sich nie mehr.
ipv4_zahl() { # $1 = a.b.c.d
    local IFS=.
    # shellcheck disable=SC2086
    set -- $1
    echo $(( ($1 << 24) + ($2 << 16) + ($3 << 8) + $4 ))
}

tunnel_netz_belegt() { # stdout: belegte Netze als a.b.c.d/n, je Zeile eins
    local ids
    ids=$(docker_runtime network ls -q 2>/dev/null || true)
    {
        # shellcheck disable=SC2086
        [[ -n "$ids" ]] && docker_runtime network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' $ids 2>/dev/null
        ip -4 route show 2>/dev/null | awk '{print $1}'
    } | tr ' ' '\n' | sed -E 's#^([0-9]+\.[0-9]+\.[0-9]+\.[0-9]+)$#\1/32#' \
      | grep -E '^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/[0-9]+$' || true
}

tunnel_netz_waehlen() { # stdout: erstes freies /28
    local belegt c d start netz basis laenge bs be frei
    belegt=$(tunnel_netz_belegt)
    for c in $(seq 47 254); do
        for d in $(seq 0 16 240); do
            start=$(ipv4_zahl "10.213.$c.$d")
            frei=true
            while read -r netz; do
                [[ -n "$netz" ]] || continue
                basis=${netz%/*}; laenge=${netz#*/}
                (( laenge >= 0 && laenge <= 32 )) || continue
                bs=$(( $(ipv4_zahl "$basis") & ((0xffffffff << (32 - laenge)) & 0xffffffff) ))
                be=$(( bs + (1 << (32 - laenge)) ))
                if (( start < be && bs < start + 16 )); then frei=false; break; fi
            done <<< "$belegt"
            if $frei; then echo "10.213.$c.$d/28"; return 0; fi
        done
    done
    return 1
}

tunnel_netz_sicherstellen() { # Rest = .env-Dateien, die den Wert tragen sollen
    local datei wert="" projekt netz_id
    for datei in "$@"; do
        [[ -f "$datei" ]] || continue
        wert=$(grep -E '^POSTBUCH_TUNNEL_NETZ=' "$datei" | tail -n1 | cut -d= -f2- | tr -d "\"' " || true)
        [[ -n "$wert" ]] && break
    done
    if [[ -z "$wert" ]]; then
        projekt=$(basename "$INSTALL_DIR" | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9_-')
        netz_id=$(docker_runtime network ls -q --filter "label=com.docker.compose.project=$projekt" \
            --filter "label=com.docker.compose.network=tunnel" 2>/dev/null | head -n1 || true)
        if [[ -n "$netz_id" ]]; then
            wert=$(docker_runtime network inspect -f '{{range .IPAM.Config}}{{.Subnet}} {{end}}' "$netz_id" 2>/dev/null | awk '{print $1}' || true)
        fi
        [[ "$wert" =~ ^[0-9]+\.[0-9]+\.[0-9]+\.[0-9]+/[0-9]+$ ]] || wert=$(tunnel_netz_waehlen) || {
            warn "Kein freies Subnetz für das Tunnel-Netz gefunden; nutze 10.213.47.0/28."
            wert=10.213.47.0/28
        }
    fi
    for datei in "$@"; do
        [[ -f "$datei" ]] || continue
        grep -q "^POSTBUCH_TUNNEL_NETZ=${wert}\$" "$datei" || upsert_env_value "$datei" POSTBUCH_TUNNEL_NETZ "$wert"
    done
}

# Ein gefuehrter Lauf ohne erreichbares Terminal (Pipe, abgerissene SSH-Sitzung)
# darf nicht weiterlaufen: Rueckfragen in Schleifen bekaemen nie eine Antwort und
# schrieben das Protokoll endlos voll. kill auf $$ beendet den Lauf auch aus $(...).
tty_weg() {
    echo "" >&2
    echo "  Keine Eingabe moeglich (kein Terminal mehr). Installer wird beendet." >&2
    echo "  Fuer Laeufe ohne Rueckfragen: install.sh --non-interactive" >&2
    kill -TERM "$$" 2>/dev/null
    exit 1
}

prompt() {
    local msg="$1"
    local default="${2:-}"
    if [[ -n "$default" ]]; then
        read -rp "  $msg [$default]: " val </dev/tty || tty_weg
        echo "${val:-$default}"
    else
        read -rp "  $msg: " val </dev/tty || tty_weg
        echo "$val"
    fi
}

prompt_secret() {
    local msg="$1"
    read -rsp "  $msg: " val </dev/tty || tty_weg
    echo "" >/dev/tty
    echo "$val"
}

# ── DuckDNS-Domain vorab pruefen ──────────────────────────────────────────────
# Eingabe tolerant annehmen: Schema, Pfad und Schlusspunkt weg, klein, und ein
# nackter Subdomain-Name ("musterpostbuch") wird zu "musterpostbuch.duckdns.org".
duckdns_domain_normalisieren() {
    local d="${1,,}"
    d="${d//[[:space:]]/}"
    d="${d#http://}"
    d="${d#https://}"
    d="${d%%/*}"
    d="${d%.}"
    [[ -n "$d" && "$d" != *.* ]] && d="$d.duckdns.org"
    printf '%s' "$d"
}

domain_gueltig() {
    [[ "$1" =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]
}

# IPv4-Adressen dieses Hosts ohne Docker-Bridges, eine je Zeile.
host_ipv4_adressen() {
    {
        if command -v ip &>/dev/null; then
            ip -4 -o addr show scope global 2>/dev/null \
                | awk '$2 !~ /^(docker|br-|veth|virbr)/ {print $4}' | cut -d/ -f1
        else
            hostname -I 2>/dev/null | tr ' ' '\n'
        fi
    } | { grep -E '^[0-9]+(\.[0-9]+){3}$' || true; } | sort -u
}

ipv4_privat() {
    [[ "$1" =~ ^(10\.|192\.168\.|172\.(1[6-9]|2[0-9]|3[01])\.|100\.(6[4-9]|[7-9][0-9]|1[01][0-9]|12[0-7])\.) ]]
}

# A-Records ueber oeffentliches DNS-over-HTTPS. Der lokale Resolver taugt als
# Referenz nicht: Ein Router mit DNS-Rebind-Schutz verwirft genau die gewollte
# Antwort (oeffentlicher Name → private Adresse). Rueckgabe 1 = nicht abfragbar.
dns_a_oeffentlich() {
    local name="$1" antwort
    antwort=$(curl -fsS --max-time 8 -H 'accept: application/dns-json' \
        "https://cloudflare-dns.com/dns-query?name=${name}&type=A" 2>/dev/null) \
        || antwort=$(curl -fsS --max-time 8 \
            "https://dns.google/resolve?name=${name}&type=A" 2>/dev/null) \
        || return 1
    printf '%s' "$antwort" \
        | grep -oE '"data": ?"[0-9]{1,3}(\.[0-9]{1,3}){3}"' \
        | grep -oE '[0-9]{1,3}(\.[0-9]{1,3}){3}' | sort -u
    return 0
}

ipv4_gueltig() {
    local o='(25[0-5]|2[0-4][0-9]|1[0-9][0-9]|[1-9]?[0-9])'
    [[ "$1" =~ ^$o\.$o\.$o\.$o$ ]]
}

# Traegt die IP-Adresse ueber die DuckDNS-API ein. Das Token geht nur ueber stdin
# an curl und taucht so nicht in der Prozessliste auf. Rueckgabe 0 = angenommen.
duckdns_ip_eintragen() { # $1 Domain (*.duckdns.org) $2 Token $3 IPv4
    local antwort
    [[ "$2" =~ ^[A-Za-z0-9._-]{8,256}$ ]] || return 1
    antwort=$(printf 'url = "https://www.duckdns.org/update?domains=%s&token=%s&ip=%s"\n' \
        "${1%.duckdns.org}" "$2" "$3" | curl -fsS --max-time 15 -K - 2>/dev/null) || return 1
    [[ "$antwort" == OK* ]]
}

# Wartet bis zu einer Minute, bis das oeffentliche DNS die neue Adresse liefert.
duckdns_ip_abwarten() { # $1 Domain $2 IPv4
    local i
    for i in $(seq 1 12); do
        dns_a_oeffentlich "$1" 2>/dev/null | grep -qxF "$2" && return 0
        sleep 5
    done
    return 1
}

# Fragt die Heimnetz-Adresse dieses Rechners ab (vorbelegt mit der ermittelten)
# und traegt sie bei DuckDNS ein. Nutzt DUCKDNS_DOMAIN, DUCKDNS_API_TOKEN und
# _LAN_IP des DuckDNS-Schritts. Rueckgabe 1 = Domain neu eingeben.
duckdns_ip_abfragen_und_eintragen() {
    local vorschlag="" ip wahl neu
    ipv4_gueltig "$_LAN_IP" && vorschlag="$_LAN_IP"
    while true; do
        ip=$(prompt "IP-Adresse dieses Rechners im Heimnetz" "$vorschlag")
        ip="${ip//[[:space:]]/}"
        if ! ipv4_gueltig "$ip"; then
            warn "'$ip' ist keine IPv4-Adresse (Beispiel: 192.168.178.20)."
            continue
        fi
        vorschlag="$ip"
        ipv4_privat "$ip" || warn "$ip ist keine Adresse aus dem Heimnetz. Ueber sie ist postbuch.net nur mit einer Portweiterleitung im Router erreichbar."
        info "Trage $ip fuer $DUCKDNS_DOMAIN bei DuckDNS ein..."
        if duckdns_ip_eintragen "$DUCKDNS_DOMAIN" "$DUCKDNS_API_TOKEN" "$ip"; then
            _LAN_IP="$ip"
            success "DuckDNS hat $ip fuer $DUCKDNS_DOMAIN angenommen."
            duckdns_ip_abwarten "$DUCKDNS_DOMAIN" "$ip" \
                || warn "Das oeffentliche DNS liefert die neue Adresse noch nicht. Die Pruefung gleich meldet das womoeglich; dann kurz warten und erneut pruefen."
            return 0
        fi
        warn "DuckDNS hat die Adresse nicht angenommen. Meist passt das Token nicht, oder die Domain gehoert nicht zu diesem DuckDNS-Konto."
        read -rp "  [w] erneut versuchen · [t] Token neu eingeben · [n] Domain neu eingeben · [f] ohne Eintrag fortfahren – Auswahl [w]: " wahl </dev/tty || tty_weg
        case "${wahl,,}" in
            t) neu=$(prompt_secret "DuckDNS API-Token"); [[ -n "$neu" ]] && DUCKDNS_API_TOKEN="$neu" ;;
            n) return 1 ;;
            f) return 0 ;;
            *) ;;
        esac
    done
}

dns_a_lokal() {
    { timeout 6 getent ahostsv4 "$1" 2>/dev/null || true; } | awk '{print $1}' | sort -u
}

# Prueft, ob die Domain auf diesen Host zeigt und ob der Router sie hier auch
# aufloest. Rueckgabe: 0 = passt · 1 = korrigierbarer Fehler (IP falsch, kein
# Eintrag, Rebind-Schutz) · 2 = Pruefung nicht moeglich.
duckdns_aufloesung_pruefen() {
    local domain="$1" oeffentlich lokal host_ips ip treffer=""
    host_ips=$(host_ipv4_adressen)
    if ! oeffentlich=$(dns_a_oeffentlich "$domain"); then
        warn "DNS-Pruefung nicht moeglich (kein Zugriff auf oeffentliches DNS). Bitte bei DuckDNS selbst kontrollieren."
        return 2
    fi
    if [[ -z "$oeffentlich" ]]; then
        panel "Domain nicht gefunden" "Zu $domain gibt es keinen DNS-Eintrag.
• Tippfehler im Namen?
• Oder die Subdomain wurde auf duckdns.org noch nicht mit 'add domain' angelegt.
Danach hier erneut pruefen oder die Domain neu eingeben."
        return 1
    fi
    for ip in $oeffentlich; do
        grep -qxF "$ip" <<< "$host_ips" && treffer="$ip"
    done
    if [[ -z "$treffer" ]]; then
        local hinweis=""
        ipv4_privat "$(head -n1 <<< "$oeffentlich")" \
            || hinweis="
Das ist vermutlich deine oeffentliche Internet-Adresse, die DuckDNS beim Anlegen
automatisch eintraegt. postbuch.net braucht aber die Adresse im Heimnetz."
        panel "Domain zeigt auf eine andere Adresse" "$domain zeigt auf:      $(tr '\n' ' ' <<< "$oeffentlich")
Dieser Server hat:     $(tr '\n' ' ' <<< "$host_ips")$hinweis

So korrigierst du es: die Domain neu eingeben und dabei die richtige
IP-Adresse waehlen, oder auf duckdns.org bei $domain die IP $_LAN_IP
eintragen und 'update ip' klicken. Die Aenderung ist meist nach
spaetestens einer Minute sichtbar, dann hier erneut pruefen."
        return 1
    fi
    lokal=$(dns_a_lokal "$domain")
    if ! grep -qxF "$treffer" <<< "$lokal"; then
        panel "DNS-Rebind-Schutz blockiert die Domain" "$domain zeigt korrekt auf $treffer – dein Router gibt diese Antwort
aber nicht weiter (DNS-Rebind-Schutz). Dann klappt der Zugriff ueber die
Domain im Heimnetz nicht, auch HTTPS und Push nicht.

Trage $domain im Router als Ausnahme ein (den Schutz nicht komplett abschalten).
Fritz!Box: http://fritz.box → Heimnetz → Netzwerk → Netzwerkeinstellungen →
DNS-Rebind-Schutz. Andere Router nennen es aehnlich ('DNS Rebind Protection').
Danach hier erneut pruefen."
        return 1
    fi
    success "$domain zeigt auf $treffer (dieser Server), auch der Router loest sie auf."
    return 0
}

# ── .env-Werte gegen Compose-Interpolation schuetzen ──────────────────────────
# docker compose interpoliert UNGEQUOTETE Werte aus der .env. Ein Passwort
# "Sommer$urlaub!" wird damit still zu "Sommer!", weil $urlaub nicht gesetzt ist
# — der Nutzer sperrt sich aus und merkt nicht, warum. Einfache
# Anfuehrungszeichen schalten die Interpolation ab.
# Ein einfaches Anfuehrungszeichen IM Wert laesst sich dabei nicht escapen:
# weder \' noch die POSIX-Form '\'' werden vom Compose-Parser korrekt gelesen
# (docker/compose#11276). Es wird deshalb schon bei der Eingabe abgelehnt,
# statt hier still den Wert zu zerstoeren.
env_single_quote() {
    printf "'%s'" "$1"
}

# Passwortabfrage mit genau dieser Pruefung. Wiederholt, bis der Wert nicht leer
# und ohne einfaches Anfuehrungszeichen ist.
prompt_password() {
    local msg="$1"
    local val=""
    while true; do
        val=$(prompt_secret "$msg")
        if [[ -z "$val" ]]; then
            warn "Passwort darf nicht leer sein."
        elif [[ "$val" == *"'"* ]]; then
            warn "Das Passwort darf kein einfaches Anfuehrungszeichen ( ' ) enthalten – Docker kann es in der Konfigurationsdatei nicht zuverlaessig lesen. Bitte ein anderes Sonderzeichen waehlen."
        else
            break
        fi
    done
    echo "$val"
}

# ── Bezugsquelle der Instanz ─────────────────────────────────────────────────
# Die URL ist nicht geheim, wird aber mit derselben Sorgfalt wie andere
# Konfigurationswerte behandelt: eine Zeile in .env darf weder curl-Optionen
# noch weitere Compose-Variablen einschleusen. Ein Pfad ist erlaubt, damit
# künftige Provider ihre Assets unter einer festen Unterroute bereitstellen
# können. HTTP ist verboten, weil an dieser Adresse ggf. Basic Auth gesendet
# wird.
quelle_setzen() {
    local roh="${1:-}"
    roh="${roh%/}"
    if [[ ! "$roh" =~ ^https://[^/?#@[:space:]]+(/[^?#@[:space:]]*)?$ ]] \
        || [[ "$roh" == *$'\n'* || "$roh" == *$'\r'* || "$roh" == *$'\t'* ]]; then
        return 1
    fi
    BASE_URL="$roh"
    if [[ "$BASE_URL" =~ ^https://github\.com/[A-Za-z0-9][A-Za-z0-9-]{0,38}/[A-Za-z0-9._-]{1,100}/releases$ ]]; then
        QUELLE_GITHUB=true
        # Mit --zielversion das Manifest genau dieses Releases (auch einer
        # Vorabversion), sonst GitHubs Verweis auf das neueste stabile.
        if [[ -n "$OPT_ZIELVERSION" ]]; then
            MANIFEST_URL="$BASE_URL/download/v$OPT_ZIELVERSION/latest.json"
        else
            MANIFEST_URL="$BASE_URL/latest/download/latest.json"
        fi
        INSTALLER_URL="$BASE_URL/latest/download/install.sh"
    else
        QUELLE_GITHUB=false
        MANIFEST_URL="$BASE_URL/latest.json"
        INSTALLER_URL="$BASE_URL/install.sh"
    fi
    RELEASE_URL=""
    return 0
}

# Liest die Quelle aus einer vorhandenen Compose-.env. Die Variable ist bewusst
# nicht per `source` eingelesen: eine .env ist Konfigurationsdatei, kein Shell-
# Programm. Einfache Anführungszeichen stammen von env_single_quote().
quelle_aus_env() {
    local envdatei="${1:-}" zeile=""
    [[ -f "$envdatei" ]] || return 1
    zeile=$(grep -m1 '^POSTBUCH_FEED_BASE_URL=' "$envdatei" 2>/dev/null || true)
    [[ -n "$zeile" ]] || return 1
    zeile="${zeile#POSTBUCH_FEED_BASE_URL=}"
    zeile="${zeile#\'}"; zeile="${zeile%\'}"
    quelle_setzen "$zeile"
}

# Steht in der .env eine bewusst geleerte Quelle? Dann hat ein Admin Updates
# abgeschaltet, und der Installer setzt nicht still den Standard ein.
quelle_in_env_geleert() {
    local envdatei="${1:-}"
    [[ -f "$envdatei" ]] || return 1
    grep -Eq "^POSTBUCH_FEED_BASE_URL=('')?[[:space:]]*$" "$envdatei" 2>/dev/null
}

# Eine aus ENV oder .env stammende Quelle auf den alten Testkanal wird durch
# den Standard ersetzt. Die Aufrufer persistieren das Ergebnis in die .env.
testkanal_abloesen() {
    [[ "$BASE_URL" == "$QUELLE_TESTKANAL_ALT" ]] || return 0
    quelle_setzen "$QUELLE_STANDARD"
    POSTBUCH_FEED_AUTH=""; FEED_AUTH_B64=""
}

bezugsquelle_sicherstellen() {
    local envdatei="${1:-}"

    if [[ -n "$OPT_FEED_BASE_URL" ]] && quelle_setzen "$OPT_FEED_BASE_URL"; then
        POSTBUCH_FEED_BASE_URL="$BASE_URL"
        return 0
    fi
    if [[ -n "$POSTBUCH_FEED_BASE_URL" ]] && quelle_setzen "$POSTBUCH_FEED_BASE_URL"; then
        testkanal_abloesen
        POSTBUCH_FEED_BASE_URL="$BASE_URL"
        return 0
    fi
    if quelle_aus_env "$envdatei"; then
        testkanal_abloesen
        POSTBUCH_FEED_BASE_URL="$BASE_URL"
        return 0
    fi

    if quelle_in_env_geleert "$envdatei"; then
        echo "FEHLER: POSTBUCH_FEED_BASE_URL ist in $envdatei leer gesetzt; Updates sind abgeschaltet." >&2
        echo "  Wieder einschalten: Quelle in der .env eintragen oder einmalig mit" >&2
        echo "  --quelle=$QUELLE_STANDARD aufrufen." >&2
        return 1
    fi
    if [[ -f "$envdatei" ]] && grep -q '^POSTBUCH_FEED_BASE_URL=' "$envdatei" 2>/dev/null; then
        echo "FEHLER: POSTBUCH_FEED_BASE_URL in $envdatei ist keine gueltige HTTPS-URL." >&2
        return 1
    fi

    # Neue Installation (oder .env ganz ohne Eintrag): öffentlicher Standard.
    quelle_setzen "$QUELLE_STANDARD"
    POSTBUCH_FEED_BASE_URL="$BASE_URL"
    return 0
}

# ── Zugangsdaten der Bezugsquelle (HTTP Basic Auth) ──────────────────────────
# Eine geschützte Bezugsquelle liefert ohne Zugangsdaten 401 — Manifest,
# Tarball und dieses Skript selbst sind dann nicht lesbar.
#
# Der Wert hat die Form "benutzer:passwort" und lebt an genau zwei Orten:
# in der .env der Instanz und in der Pages-Umgebung des Herausgebers. Er steht
# NIE in diesem Skript — waere er einkompiliert, stuende das gemeinsame
# Geheimnis in jedem Release-Tarball und liesse sich nie wieder wechseln.
#
# ACHTUNG beim Uebergeben an curl: `-u benutzer:passwort` und
# `-H "Authorization: ..."` landen beide in der Kommandozeile und sind damit
# fuer jeden anderen Nutzer des Rechners in `ps` sichtbar. Deshalb geht der
# Header ueber eine curl-Konfigurationsdatei, die als Prozess-Substitution
# gereicht wird: sie existiert nur als Dateideskriptor, nie auf der Platte und
# nie in argv.
POSTBUCH_FEED_AUTH="${POSTBUCH_FEED_AUTH:-}"
FEED_AUTH_B64=""

feed_auth_uebernehmen() {
    if [[ -n "$POSTBUCH_FEED_AUTH" && "$POSTBUCH_FEED_AUTH" == *:* ]]; then
        FEED_AUTH_B64=$(printf '%s' "$POSTBUCH_FEED_AUTH" | base64 | tr -d '\n')
    else
        FEED_AUTH_B64=""
    fi
}

# Liest die Zugangsdaten aus der .env einer bestehenden Installation.
feed_auth_aus_env() {
    local envdatei="${1:-}"
    [[ -n "$POSTBUCH_FEED_AUTH" ]] && return 0
    [[ -f "$envdatei" ]] || return 1
    local zeile
    zeile=$(grep -m1 '^POSTBUCH_FEED_AUTH=' "$envdatei" 2>/dev/null || true)
    [[ -n "$zeile" ]] || return 1
    zeile="${zeile#POSTBUCH_FEED_AUTH=}"
    # Fuehrende/abschliessende einfache Anfuehrungszeichen entfernen (die .env
    # wird gequotet geschrieben, siehe env_single_quote).
    zeile="${zeile#\'}"; zeile="${zeile%\'}"
    [[ "$zeile" == *:* ]] || return 1
    POSTBUCH_FEED_AUTH="$zeile"
    feed_auth_uebernehmen
    return 0
}

# curl mit Zugangsdaten. Ersetzt jeden direkten curl-Aufruf gegen $BASE_URL.
# Ohne bekannte Zugangsdaten laeuft der Aufruf unauthentifiziert durch — der
# Server antwortet dann mit 401 und der Aufrufer meldet den Fehler regulaer.
feed_curl() {
    if $QUELLE_GITHUB; then
        # GitHub leitet jeden Asset-Download auf einen eigenen Host weiter.
        # Folgen nur über HTTPS und höchstens fünfmal; Zugangsdaten gehen an
        # GitHub nie mit, die Integrität sichern Signatur und SHA-256.
        curl -L --max-redirs 5 --proto =https --proto-redir =https "$@"
    elif [[ -n "$FEED_AUTH_B64" ]]; then
        # Nie einem Redirect mit manuell gesetztem Authorization-Header folgen:
        # curl würde ihn sonst an dessen Ziel weiterreichen. Der Feed muss
        # direkt erreichbar sein; ein separater Release-Template-Host bekommt
        # weiter unten bewusst einen auth-freien Curl-Pfad.
        curl --max-redirs 0 -K <(printf 'header = "Authorization: Basic %s"\n' "$FEED_AUTH_B64") "$@"
    else
        curl --max-redirs 0 "$@"
    fi
}

# Antwortet die Bezugsquelle auf die aktuellen Zugangsdaten? 0 = ja.
feed_auth_probe() {
    local code
    code=$(feed_curl -s -o /dev/null -w '%{http_code}' --max-time 20 "$MANIFEST_URL" 2>/dev/null || echo "000")
    [[ "$code" == "200" ]]
}

# Stellt sicher, dass Zugangsdaten vorliegen und funktionieren.
#
# Reihenfolge: bereits gesetzte ENV → .env der Installation → interaktive
# Abfrage. Die Abfrage MUSS vor dem Versionsvergleich stehen, denn schon das
# Manifest ist ohne Zugangsdaten nicht lesbar.
feed_auth_sicherstellen() {
    local envdatei="${1:-}"
    # GitHub ist öffentlich; Zugangsdaten gehören nur zu einer flachen Quelle.
    if $QUELLE_GITHUB; then
        FEED_AUTH_B64=""
        feed_auth_probe && return 0
        echo "FEHLER: Das Release-Manifest ist nicht erreichbar: $MANIFEST_URL" >&2
        return 1
    fi
    feed_auth_aus_env "$envdatei" || true
    feed_auth_uebernehmen

    # Auch öffentliche Quellen sind gültig. Erst ein nicht erfolgreicher
    # Probe verlangt Zugangsdaten; so bleibt die Auth optional und ein späterer
    # direkter Feed-Host funktioniert ohne Sonderpfad.
    if feed_auth_probe; then
        return 0
    fi

    if $OPT_NON_INTERACTIVE; then
        if [[ -z "$FEED_AUTH_B64" ]]; then
            echo "FEHLER: Die Bezugsquelle verlangt eine Anmeldung, es sind aber keine" >&2
            echo "  Zugangsdaten hinterlegt. POSTBUCH_FEED_AUTH in $envdatei eintragen" >&2
            echo "  (Form: benutzer:passwort) und den Lauf wiederholen." >&2
        else
            echo "FEHLER: Die hinterlegten Zugangsdaten wurden abgelehnt (HTTP 401)." >&2
            echo "  POSTBUCH_FEED_AUTH in $envdatei pruefen." >&2
        fi
        return 1
    fi

    if [[ -n "$FEED_AUTH_B64" ]]; then
        warn "Die hinterlegten Zugangsdaten wurden abgelehnt — bitte neu eingeben."
    fi

    panel "Zugang zur Bezugsquelle" "Diese Bezugsquelle antwortet nicht ohne
Anmeldung. Benutzername und Passwort bekommst du vom Betreiber.

Bei einer oeffentlichen Bezugsquelle ist dieser Schritt nicht noetig. Die
Angaben werden in der .env deiner Installation abgelegt, damit kuenftige
Updates nicht erneut danach fragen."

    local benutzer passwort
    while true; do
        benutzer=$(prompt "Benutzername" "x")
        passwort=$(prompt_password "Passwort")
        POSTBUCH_FEED_AUTH="${benutzer}:${passwort}"
        feed_auth_uebernehmen
        if feed_auth_probe; then
            info "Zugang bestaetigt."
            return 0
        fi
        warn "Benutzername oder Passwort falsch (oder die Quelle ist nicht erreichbar)."
        local nochmal
        read -rp "  Erneut versuchen? [J/n]: " nochmal </dev/tty || tty_weg
        if [[ "$nochmal" =~ ^[nN] ]]; then
            POSTBUCH_FEED_AUTH=""; FEED_AUTH_B64=""
            return 1
        fi
    done
}

# ── Safe-Mode bei wenig RAM ──────────────────────────────────────────────────
# Auf Geraeten mit < 2 GB RAM bricht der vite-Frontend-Build oft mit OOM ab,
# weil Docker alle Images parallel baut. Safe-Mode baut die Images seriell und
# begrenzt den Node-Heap des Frontend-Builds. Setzt die Globals SAFE_MODE und
# WEB_BUILD_NODE_OPTIONS.
SAFE_MODE=false
WEB_BUILD_NODE_OPTIONS=""

detect_and_offer_safe_mode() {
    local mem_kb mem_mb
    mem_kb=$(grep -m1 '^MemTotal:' /proc/meminfo 2>/dev/null | awk '{print $2}' || echo 0)
    mem_mb=$(( mem_kb / 1024 ))
    # Erkennung fehlgeschlagen oder genug RAM → normaler (paralleler) Build
    [[ "$mem_mb" -le 0 ]] && return 0
    [[ "$mem_mb" -ge 2048 ]] && return 0

    # Heap-Deckel aus RAM ableiten: ~70 %, geklammert auf [512, 1536] MB.
    local cap=$(( mem_mb * 70 / 100 ))
    [[ "$cap" -lt 512  ]] && cap=512
    [[ "$cap" -gt 1536 ]] && cap=1536

    local swap_kb swap_mb
    swap_kb=$(grep -m1 '^SwapTotal:' /proc/meminfo 2>/dev/null | awk '{print $2}' || echo 0)
    swap_mb=$(( swap_kb / 1024 ))

    panel "Wenig Arbeitsspeicher erkannt (${mem_mb} MB)" "Der Frontend-Build (vite) ist speicherhungrig. Auf Geraeten mit weniger als
2 GB RAM bricht er oft mit 'Out of memory' ab, weil Docker normalerweise alle
Images gleichzeitig baut.

Safe-Mode dagegen:
• baut die Images nacheinander statt parallel (geringerer Spitzenbedarf)
• begrenzt den Node-Heap des Frontend-Builds auf ${cap} MB
Der Build dauert dadurch laenger, ist aber deutlich stabiler."

    if [[ "$swap_mb" -lt 1024 ]]; then
        warn "Aktueller Swap: ${swap_mb} MB. Bei wenig RAM ist Swap der zuverlaessigste Schutz gegen Build-Abbrueche."
        info "Empfehlung: vorher 1-2 GB Swap einrichten, z.B.:"
        printf "      sudo fallocate -l 2G /swapfile && sudo chmod 600 /swapfile\n" >&2
        printf "      sudo mkswap /swapfile && sudo swapon /swapfile\n" >&2
        printf "      (dauerhaft: '/swapfile none swap sw 0 0' in /etc/fstab eintragen)\n" >&2
    fi

    echo ""
    local ans=""
    while [[ "$ans" != "j" && "$ans" != "J" && "$ans" != "n" && "$ans" != "N" ]]; do
        read -rp "  Safe-Mode aktivieren? [J/n]: " ans </dev/tty || tty_weg
        [[ -z "$ans" ]] && ans="j"
    done
    if [[ "$ans" == "j" || "$ans" == "J" ]]; then
        SAFE_MODE=true
        WEB_BUILD_NODE_OPTIONS="--max-old-space-size=${cap}"
        success "Safe-Mode aktiv: serieller Build, Node-Heap-Limit ${cap} MB."
    else
        info "Safe-Mode uebersprungen – normaler paralleler Build."
    fi
}

# ── Stack bauen & starten ────────────────────────────────────────────────────
# Build und Containerwechsel sind getrennt: Bis `compose_recreate` bleibt der
# bisherige Stack unangetastet. Das erlaubt einen sicheren Fallback, falls ein
# Build etwa wegen einer temporaer nicht erreichbaren Paketquelle scheitert.
# $1 == "caddy" aktiviert das caddy-Profil, sonst leer.
scanner_profil_aktiv() {
    local profile="${COMPOSE_PROFILES:-}"
    if [[ -f .env ]]; then
        profile=$(grep '^COMPOSE_PROFILES=' .env 2>/dev/null | tail -n1 | cut -d= -f2- || true)
    fi
    [[ ",${profile}," == *,scanner,* ]] && return 0
    docker_runtime inspect postbuch-scanner --format '{{.State.Running}}' 2>/dev/null | grep -q '^true$'
}

profil_zustand_sichern() {
    # Altinstallationen kannten COMPOSE_PROFILES noch nicht. Ein laufender
    # Scanner wird vor der ersten Profil-Compose-Aktion explizit konserviert.
    if scanner_profil_aktiv && [[ -f .env ]]; then
        local profile
        profile=$(grep '^COMPOSE_PROFILES=' .env 2>/dev/null | tail -n1 | cut -d= -f2- || true)
        if [[ ",${profile}," != *,scanner,* ]]; then
            profile="${profile:+$profile,}scanner"
            upsert_env_value .env COMPOSE_PROFILES "$profile"
        fi
    fi
    return 0
}

# Der eingebaute Embedding-Dienst ist ein eigenes Profil: Er laeuft nur, wo er
# gewaehlt ist. Neue Installationen schalten es in der .env ein, bestehende
# ueber Einstellungen -> KI -> Embeddings (Host-Agent).
embedding_profil_aktiv() {
    local profile="${COMPOSE_PROFILES:-}"
    if [[ -f .env ]]; then
        profile=$(grep '^COMPOSE_PROFILES=' .env 2>/dev/null | tail -n1 | cut -d= -f2- || true)
    fi
    [[ ",${profile}," == *,embedding,* ]]
}

aktive_code_services() {
    AKTIVE_CODE_SERVICES=(app web)
    scanner_profil_aktiv && AKTIVE_CODE_SERVICES+=(scanner cleaner)
    return 0
}

# Docker/Registry-Aufrufe koennen trotz intakter Konfiguration kurzzeitig an
# DNS, CDN oder Docker Hub scheitern. Solche Fehler duerfen eine lange
# Erstinstallation nicht sofort abbrechen. Echte Fehler (ungueltiges Compose,
# unbekanntes Image, Buildfehler usw.) werden dagegen unveraendert sofort
# weitergereicht. Die Ausgabe bleibt live sichtbar und landet weiterhin im
# normalen Installer-Protokoll; die temporaere Kopie dient nur der Erkennung.
docker_fehler_ist_transient() { # $1 = Datei mit stderr/stdout des Docker-Aufrufs
    grep -Eiq \
        'i/o timeout|TLS handshake timeout|temporary failure in name resolution|server misbehaving|no such host|connection reset by peer|connection timed out|network is unreachable|no route to host|context deadline exceeded|unexpected EOF|http2: server sent GOAWAY|too many requests|toomanyrequests|(unexpected HTTP status|unexpected status|status code).*(502|503|504)|502 Bad Gateway|503 Service Unavailable|504 Gateway Timeout' \
        "$1"
}

docker_mit_netzwerk_retry() { # $1 = Beschreibung; Rest = auszufuehrender Befehl
    local beschreibung="$1"
    shift
    local max_versuche=5 versuch=1 pause status ausgabe
    ausgabe=$(mktemp "${TMPDIR:-/tmp}/postbuch-docker-retry.XXXXXX") || return 1

    while true; do
        : > "$ausgabe"
        if "$@" 2>&1 | tee "$ausgabe"; then
            rm -f "$ausgabe"
            return 0
        else
            # pipefail ist global aktiv; fuer die Rueckgabe brauchen wir den
            # Status des Docker-Befehls, nicht den des protokollierenden tee.
            status=${PIPESTATUS[0]}
        fi

        if ! docker_fehler_ist_transient "$ausgabe"; then
            rm -f "$ausgabe"
            return "$status"
        fi
        if [[ "$versuch" -ge "$max_versuche" ]]; then
            warn "${beschreibung}: temporaerer Netzwerkfehler auch nach ${max_versuche} Versuchen."
            rm -f "$ausgabe"
            return "$status"
        fi

        pause=$((5 * (1 << (versuch - 1))))
        [[ "$pause" -gt 40 ]] && pause=40
        warn "${beschreibung}: temporaerer Docker-/Netzwerkfehler (Versuch ${versuch}/${max_versuche}) – neuer Versuch in ${pause} Sekunden."
        sleep "$pause"
        versuch=$((versuch + 1))
    done
}

# Lange Docker-Builds (besonders xcaddy/go build) koennen minutenlang keine
# Ausgabe erzeugen. Ein Lebenszeichen haelt die SSH-Verbindung waehrenddessen
# aktiv, ohne den Build in den Hintergrund oder von seinem Terminal zu loesen.
build_mit_lebenszeichen() { # $1 = Bezeichnung, $2 = Sekunden, Rest = Build-Befehl
    local bezeichnung="$1" intervall="$2" status=0 lebenszeichen_pid
    shift 2
    (
        local start=$SECONDS schlaf_pid=""
        trap '[[ -z "$schlaf_pid" ]] || kill "$schlaf_pid" 2>/dev/null || true; exit 0' TERM
        while true; do
            sleep "$intervall" &
            schlaf_pid=$!
            wait "$schlaf_pid" || exit 0
            printf '  %s: Build läuft noch (%s Sekunden).\n' "$bezeichnung" "$((SECONDS - start))"
        done
    ) &
    lebenszeichen_pid=$!
    "$@" || status=$?
    kill "$lebenszeichen_pid" 2>/dev/null || true
    wait "$lebenszeichen_pid" 2>/dev/null || true
    return "$status"
}

# Fester caddy-Tag wie in docker-compose.yml. Jede Aenderung an caddy/ zieht
# ihn dort und hier hoch; sonst fehlt das Image erst beim Containerstart, und
# Compose baut es dann mitten in der Startphase bei angehaltener Anwendung.
CADDY_IMAGE=postbuch-caddy:local4

# Der eingebaute Embedding-Dienst ist release-unabhaengig wie caddy: Das Image
# haengt nur an embedding/ (Modell mit gepinnter Pruefsumme), nicht am App-Code.
# Gebaut wird es nur bei aktivem Profil und nur, wenn es fehlt; jede Aenderung
# in embedding/ zieht den Tag in docker-compose.yml und hier hoch.
EMBEDDING_IMAGE=postbuch-embedding:local7

embedding_image_bauen() {
    embedding_profil_aktiv || return 0
    if docker_runtime image inspect "$EMBEDDING_IMAGE" >/dev/null 2>&1; then
        info "Embedding-Image vorhanden – Build uebersprungen."
        return 0
    fi
    local versuch pause
    for versuch in 1 2 3; do
        info "Baue den eingebauten Embedding-Dienst (laedt das Modell, rund 300 MB)..."
        if build_mit_lebenszeichen "Embedding" 30 env COMPOSE_BAKE=false \
            $DOCKER_COMPOSE --profile embedding build embedding; then
            return 0
        fi
        if [[ "$versuch" -lt 3 ]]; then
            pause=$((versuch * 5))
            warn "Embedding-Build fehlgeschlagen – neuer Versuch in ${pause} Sekunden."
            sleep "$pause"
        fi
    done
    return 1
}

# ── Image-Tags nach einem abgebrochenen Update-Build ─────────────────────────
# Compose legt jeden fertig gebauten Dienst sofort unter dem Tag ab, den auch
# der laufende Stack nutzt. Bricht der Build erst bei einem späteren Dienst ab,
# laufen die Container weiter mit dem alten Image, der Tag zeigt aber schon auf
# den neuen Code. Jedes spätere `up -d` ohne Build (Host-Aufträge wie Port-,
# Netzwerk- oder Ablagewechsel) startete ihn gegen den alten Quellbaum. Deshalb
# bekommen die Images der laufenden Container vor dem Build ein Sicherungs-Tag
# und nach einem Abbruch ihren alten Tag zurück. Über die Image-ID allein geht
# das nicht: Der containerd-Image-Speicher (Standard ab Docker 29) löscht ein
# Image samt ID, sobald sein letzter Tag umgehängt ist.
UPDATE_IMAGE_STAND=()
update_images_merken() {   # $@ = Dienste, die gleich gebaut werden
    UPDATE_IMAGE_STAND=()
    local svc name id repo
    for svc in "$@"; do
        read -r name id < <(docker_runtime inspect "postbuch-$svc" \
            --format '{{.Config.Image}} {{.Image}}' 2>/dev/null) || continue
        [[ "$name" =~ ^[A-Za-z0-9._/:-]+$ && "$id" =~ ^sha256:[0-9a-f]{64}$ ]] || continue
        repo="$name"
        [[ "${repo##*/}" == *:* ]] && repo="${repo%:*}"
        docker_runtime tag "$id" "$repo:vor-update" >/dev/null 2>&1 || continue
        UPDATE_IMAGE_STAND+=("$name $repo:vor-update")
    done
    return 0
}

update_images_zuruecklegen() {
    local eintrag
    for eintrag in "${UPDATE_IMAGE_STAND[@]}"; do
        if docker_runtime tag "${eintrag#* }" "${eintrag%% *}" >/dev/null 2>&1; then
            docker_runtime rmi "${eintrag#* }" >/dev/null 2>&1 || true
        else
            warn "Image-Tag ${eintrag%% *} konnte nicht zurückgesetzt werden."
        fi
    done
    UPDATE_IMAGE_STAND=()
    return 0
}

# Nach dem Containerwechsel braucht niemand die Sicherungs-Tags mehr.
update_images_vergessen() {
    local eintrag
    for eintrag in "${UPDATE_IMAGE_STAND[@]}"; do
        docker_runtime rmi "${eintrag#* }" >/dev/null 2>&1 || true
    done
    UPDATE_IMAGE_STAND=()
    return 0
}

# Im Safe-Mode darf der Embedding-Dienst waehrend der Builds kein Modell in den
# Speicher holen: Auf einem Geraet mit 1 GB reicht der Platz sonst nicht fuer
# Frontend-Build und Modell zugleich. Der Dienst wird deshalb fuer die Dauer
# der Builds angehalten und danach wieder gestartet, auch wenn ein Build
# scheitert und der bisherige Stack weiterlaeuft.
compose_build() {
    local pausiert=false status=0
    if [[ "$SAFE_MODE" == "true" ]] \
        && docker_runtime inspect postbuch-embedding --format '{{.State.Running}}' 2>/dev/null | grep -q '^true$'; then
        info "Safe-Mode: Embedding-Dienst waehrend der Builds angehalten."
        $DOCKER_COMPOSE stop embedding >/dev/null 2>&1 && pausiert=true
    fi
    compose_build_intern "$@" || status=$?
    if $pausiert; then
        $DOCKER_COMPOSE start embedding >/dev/null 2>&1 \
            || warn "Embedding-Dienst konnte nicht wieder gestartet werden."
    fi
    return "$status"
}

compose_build_intern() {
    profil_zustand_sichern
    aktive_code_services
    local with_caddy=false
    if [[ "${1:-}" == "caddy" ]]; then
        with_caddy=true
        shift
    fi
    local profile_args=()
    $with_caddy && profile_args=(--profile caddy)

    # Ohne explizite Liste (Erstinstallation, Clean-Reinstall, Rollback) bleibt
    # der bewährte Full-Build bestehen. Nur Updates reichen eine impact-geprüfte
    # Teilmenge ein.
    local code_services=("$@")
    if [[ ${#code_services[@]} -eq 0 ]]; then
        code_services=("${AKTIVE_CODE_SERVICES[@]}")
    fi

    # caddy ist release-unabhaengig (Image haengt nur am caddy/Dockerfile, nicht
    # am App-Code) und der xcaddy-Build dauert auf schwacher Hardware ~20 Min.
    # Daher nur bauen, wenn das Image noch fehlt – sonst wiederverwenden.
    if $with_caddy; then
        if docker_runtime image inspect "$CADDY_IMAGE" >/dev/null 2>&1; then
            info "caddy-Image vorhanden – Build uebersprungen."
        else
            # Eigener Retry (statt im Code-Service-Loop unten): xcaddy laedt sehr
            # viele Go-Module aus dem oeffentlichen Modul-Proxy, das ist der mit
            # Abstand laengste Build-Schritt und damit auch der anfaelligste fuer
            # einen transienten Netzwerk-Haenger. Ohne Cache-Mount im Dockerfile
            # startet ein Retry zwar komplett neu, das ist aber immer noch
            # guenstiger als der gesamte Update-Lauf (Download+Verifikation+
            # Backup) von vorn.
            local caddy_versuch caddy_pause
            local caddy_gebaut=false
            for caddy_versuch in 1 2 3; do
                info "Baue caddy (gepinntes Image local3, kann auf schwacher Hardware lange dauern)..."
                if build_mit_lebenszeichen "Caddy" 30 \
                    $DOCKER_COMPOSE "${profile_args[@]}" build caddy; then
                    caddy_gebaut=true
                    break
                fi
                if [[ "$caddy_versuch" -lt 3 ]]; then
                    caddy_pause=$((caddy_versuch * 5))
                    warn "caddy-Build fehlgeschlagen – neuer Versuch in ${caddy_pause} Sekunden."
                    sleep "$caddy_pause"
                fi
            done
            $caddy_gebaut || return 1
        fi
    fi

    embedding_image_bauen || return 1

    # Code-Services bauen: app, web, scanner, cleaner. Ein Wiederholungsversuch
    # ist vor dem Containerwechsel gefahrlos und faengt transiente DNS-Fehler ab.
    # Eine leere explizite Update-Liste wird als Sentinel "kein-code-build"
    # übergeben. Caddy wurde oben ggf. trotzdem geprüft/gebaut.
    if [[ ${#code_services[@]} -eq 1 && "${code_services[0]}" == "kein-code-build" ]]; then
        info "Keine geänderten Code-Services – Image-Build übersprungen."
        return 0
    fi

    local versuch svc gebaut pause
    for versuch in 1 2 3; do
        if [[ "$SAFE_MODE" == "true" ]]; then
            gebaut=true
            for svc in "${code_services[@]}"; do
                info "Baue $svc..."
                if [[ "$svc" == "web" ]]; then
                    build_mit_lebenszeichen "Web" 30 env COMPOSE_BAKE=false \
                        $DOCKER_COMPOSE build \
                        --build-arg "WEB_BUILD_NODE_OPTIONS=$WEB_BUILD_NODE_OPTIONS" web || gebaut=false
                else
                    build_mit_lebenszeichen "$svc" 30 env COMPOSE_BAKE=false \
                        $DOCKER_COMPOSE build "$svc" || gebaut=false
                fi
                $gebaut || break
            done
            $gebaut && return 0
        else
            info "Baue: ${code_services[*]}"
            if build_mit_lebenszeichen "Container" 30 \
                $DOCKER_COMPOSE build "${code_services[@]}"; then
                return 0
            fi
        fi
        if [[ "$versuch" -lt 3 ]]; then
            pause=$((versuch * 5))
            warn "Container-Build fehlgeschlagen – neuer Versuch in ${pause} Sekunden."
            sleep "$pause"
        fi
    done
    return 1
}

pfad_geaendert() { # $1=alter Baum $2=neuer Stage $3=relativer Pfad
    local alt="$1/$3" neu="$2/$3"
    [[ -e "$alt" || -e "$neu" ]] || return 1
    [[ -e "$alt" && -e "$neu" ]] || return 0
    if [[ -d "$alt" && -d "$neu" ]]; then
        ! diff -qr -- "$alt" "$neu" >/dev/null 2>&1
    elif [[ -f "$alt" && -f "$neu" ]]; then
        ! cmp -s -- "$alt" "$neu"
    else
        return 0
    fi
}

compose_service_image_vorhanden() { # $1=Service; im Stage + COMPOSE_PROJECT_NAME aufrufen
    local image_id
    image_id=$($DOCKER_COMPOSE images -q "$1" 2>/dev/null | head -n1 || true)
    [[ -n "$image_id" ]] && docker_runtime image inspect "$image_id" >/dev/null 2>&1
}

# Ermittelt ausschließlich für reguläre Updates, welche lokalen Images wirklich
# neu gebaut werden müssen. Bei unklarer/änderter Compose-Builddefinition wird
# fail-safe alles gebaut. Container-Recreate bleibt davon bewusst unberührt.
update_build_services_bestimmen() { # $1=installierter Baum $2=verifizierter Stage
    local alt="$1" neu="$2" svc
    UPDATE_BUILD_SERVICES=()

    if pfad_geaendert "$alt" "$neu" docker-compose.yml; then
        aktive_code_services
        UPDATE_BUILD_SERVICES=("${AKTIVE_CODE_SERVICES[@]}")
        info "Compose-Definition geändert – baue alle Code-Services fail-safe."
        return 0
    fi

    # VERSION wird in BEIDE Images kopiert. Nur web neu zu bauen erzeugt sonst
    # ein 2.6.3-Frontend vor einem Backend, das sich weiterhin als 2.6.2 meldet
    # und dadurch ein Update auf sich selbst anbietet.
    if pfad_geaendert "$alt" "$neu" app \
        || pfad_geaendert "$alt" "$neu" VERSION \
        || pfad_geaendert "$alt" "$neu" .dockerignore; then
        UPDATE_BUILD_SERVICES+=(app)
    fi
    if pfad_geaendert "$alt" "$neu" web \
        || pfad_geaendert "$alt" "$neu" VERSION \
        || pfad_geaendert "$alt" "$neu" .dockerignore; then
        UPDATE_BUILD_SERVICES+=(web)
    fi
    pfad_geaendert "$alt" "$neu" scanner && UPDATE_BUILD_SERVICES+=(scanner)
    pfad_geaendert "$alt" "$neu" cleaner && UPDATE_BUILD_SERVICES+=(cleaner)

    if ! scanner_profil_aktiv; then
        local gefiltert=()
        for svc in "${UPDATE_BUILD_SERVICES[@]}"; do
            [[ "$svc" == scanner || "$svc" == cleaner ]] || gefiltert+=("$svc")
        done
        UPDATE_BUILD_SERVICES=("${gefiltert[@]}")
    fi

    # Ein fehlendes Zielimage erzwingt den Build auch bei identischem Quellpfad.
    aktive_code_services
    for svc in "${AKTIVE_CODE_SERVICES[@]}"; do
        if ! compose_service_image_vorhanden "$svc"; then
            if [[ " ${UPDATE_BUILD_SERVICES[*]} " != *" $svc "* ]]; then
                UPDATE_BUILD_SERVICES+=("$svc")
            fi
        fi
    done

    if [[ ${#UPDATE_BUILD_SERVICES[@]} -eq 0 ]]; then
        UPDATE_BUILD_SERVICES=(kein-code-build)
    else
        info "Update-Buildauswahl: ${UPDATE_BUILD_SERVICES[*]}"
    fi
}

# ── PostgreSQL-Hauptversionsumzug ────────────────────────────────────────────
# Seit 2.12 läuft PostgreSQL 18. Ein Bestand von PostgreSQL 16 zieht per Dump
# und Restore um (scripts/postgres-umzug.sh aus dem aktuellen Quellbaum).
# Installer bis 2.11 kennen den Schritt nicht: Nach ihrem Update auf 2.12 läuft
# PostgreSQL 16 dank --no-recreate weiter, und das PostgreSQL-18-Image verweigert
# einen leeren Start neben dem Altbestand. Umgezogen wird dann vom aktualisierten
# Update-Agenten (install.sh --postgres-umzug), sonst beim nächsten Update.
# Voraussetzung ist immer ein frisches Backup mit db.sql.gz.
POSTGRES_UMZUG_BACKUP=""

postgres_umzug_skript() {
    local docker_cmd=docker
    if [[ "${DOCKER_COMPOSE:-docker compose}" == sudo\ * ]]; then
        if $OPT_NON_INTERACTIVE; then docker_cmd="sudo -n docker"; else docker_cmd="sudo docker"; fi
    fi
    POSTBUCH_DOCKER="$docker_cmd" COMPOSE_PROJECT_NAME="$(basename "$INSTALL_DIR")" \
        "$INSTALL_DIR/scripts/postgres-umzug.sh" "$@" --install-dir="$INSTALL_DIR"
}

postgres_umzug_zustand() {
    if [[ -d "$INSTALL_DIR/data/postgres" && -x "$INSTALL_DIR/scripts/postgres-umzug.sh" ]]; then
        postgres_umzug_skript status 2>/dev/null || echo unbekannt
    else
        echo keiner
    fi
}

# Vor jedem Backup: Ein PostgreSQL-16-Bestand, dessen Container fehlt oder
# schon auf das neue Image umgestellt wurde (z. B. nach einem manuellen
# `docker compose up --force-recreate postgres`), läuft danach wieder mit dem
# bisherigen Image. Sonst schlüge das Backup und damit der Umzug fehl.
postgres_altbestand_sicherstellen() {
    case "$(postgres_umzug_zustand)" in ausstehend|abgebrochen) ;; *) return 0 ;; esac
    postgres_umzug_skript altbestand \
        || warn "PostgreSQL 16 konnte nicht mit dem vorhandenen Bestand gestartet werden."
}

# Vor dem Containerwechsel. Scheitert der Umzug vor seinem Marker, bleibt
# PostgreSQL 16 der unveränderte Bestand und das Update läuft ohne Umzug weiter.
postgres_umzug_vor_containerwechsel() {
    local st
    st=$(postgres_umzug_zustand)
    case "$st" in ausstehend|abgebrochen|umgestellt) ;; *) return 0 ;; esac
    if [[ -z "$POSTGRES_UMZUG_BACKUP" || ! -s "$POSTGRES_UMZUG_BACKUP/db.sql.gz" ]]; then
        warn "PostgreSQL-Umzug steht aus, aber ohne frisches Datenbank-Backup – PostgreSQL 16 läuft weiter."
        return 0
    fi
    phase datenbank
    info "Ziehe die Datenbank auf PostgreSQL 18 um (Backup: $POSTGRES_UMZUG_BACKUP)..."
    if postgres_umzug_skript ausfuehren --ohne-start; then
        success "Datenbank auf PostgreSQL 18 umgezogen."
        phase up
        return 0
    fi
    st=$(postgres_umzug_zustand)
    if [[ "$st" == ausstehend || "$st" == abgebrochen ]]; then
        warn "PostgreSQL-Umzug fehlgeschlagen – PostgreSQL 16 bleibt unverändert in Betrieb."
        warn "Neuer Versuch später mit: $INSTALL_DIR/deploy-pages/install.sh --postgres-umzug"
        return 0
    fi
    echo "FEHLER: PostgreSQL-Umzug nach der geprüften Übernahme nicht abgeschlossen (Zustand: $st)." >&2
    echo "  Altbestand und Dump liegen unter data/postgres/umzug. Erneut: install.sh --postgres-umzug" >&2
    return 1
}

# Nach erfolgreichem App-Healthcheck: Altbestand und Umzugs-Dump löschen.
postgres_umzug_aufraeumen() {
    [[ "$(postgres_umzug_zustand)" == aufraeumen ]] || return 0
    postgres_umzug_skript aufraeumen \
        || warn "Altbestand unter data/postgres/umzug konnte nicht gelöscht werden."
}

postgres_umzug_modus() {
    INSTALL_DIR="${OPT_INSTALL_DIR:-$DEFAULT_INSTALL_DIR}"
    if [[ ! -f "$INSTALL_DIR/docker-compose.yml" ]]; then
        echo "FEHLER: Keine Installation unter $INSTALL_DIR gefunden." >&2
        return 1
    fi
    docker_headless_pruefen || return 1
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    export COMPOSE_PROJECT_NAME="$(basename "$INSTALL_DIR")"
    echo "postbuch.net: Datenbank auf PostgreSQL 18 umziehen"
    echo "  Verzeichnis: $INSTALL_DIR"
    local st
    st=$(postgres_umzug_zustand)
    case "$st" in
        ausstehend|abgebrochen|umgestellt) ;;
        aufraeumen) postgres_umzug_aufraeumen; echo "  Umzug war bereits abgeschlossen."; return 0 ;;
        keiner) echo "  Kein PostgreSQL-16-Bestand vorhanden – nichts zu tun."; return 0 ;;
        *) echo "FEHLER: Zustand von data/postgres unklar ($st) – nichts verändert." >&2; return 1 ;;
    esac
    phase backup
    backup_altbestand_besitz_sicherstellen || return 1
    postgres_altbestand_sicherstellen
    local backup
    backup=$(backup_current_installation) || true
    if [[ -z "$backup" || ! -s "$backup/db.sql.gz" ]]; then
        echo "FEHLER: Backup mit Datenbank fehlgeschlagen – kein Umzug." >&2
        return 1
    fi
    echo "  Backup: $backup"
    POSTGRES_UMZUG_BACKUP="$backup"
    phase up
    if grep -q '^DUCKDNS_API_TOKEN=.' .env 2>/dev/null; then
        compose_recreate caddy || return 1
    else
        compose_recreate || return 1
    fi
    if ! warte_auf_app_gesund; then
        echo "FEHLER: Die App antwortet nach dem Umzug nicht auf /api/health. Bitte 'docker compose logs app' prüfen." >&2
        return 1
    fi
    st=$(postgres_umzug_zustand)
    if [[ "$st" != aufraeumen ]]; then
        echo "FEHLER: Umzug nicht abgeschlossen (Zustand: $st). PostgreSQL 16 läuft weiter." >&2
        return 1
    fi
    postgres_umzug_aufraeumen
    phase fertig
    echo "  Datenbank läuft auf PostgreSQL 18."
}

# Ein Release kann den Digest des PostgreSQL-Images anheben (Sicherheits-
# korrekturen derselben Hauptversion). Der laufende Container wird dann gegen
# das neue Image getauscht, aber nur unter drei Bedingungen: Das Update hat
# ein frisches Datenbank-Backup, die Hauptversion von Image und Datenbestand
# stimmt überein, und das neue Image liegt vollständig lokal vor. Fehlt eine
# davon, läuft der bisherige Container weiter. Ein Hauptversionswechsel ist
# nie Sache dieser Funktion, sondern des Umzugs (scripts/postgres-umzug.sh).
# Massgeblich ist das Image aus `docker compose config`, also einschliesslich
# einer docker-compose.override.yml des Betreibers.
# Setzt PG_IMAGE_SOLL/PG_IMAGE_IST/PG_IMAGE_IST_ID und meldet 0, wenn ein
# Tausch in Frage kommt. Ein unveränderter Digest ist unveränderlich; ein Tag
# ohne Digest (nur per Override möglich) kommt immer in Frage und wird nach
# dem Laden über die Image-ID verglichen.
postgres_image_pruefen() {
    PG_IMAGE_IST=$(docker_runtime inspect postbuch-postgres --format '{{.Config.Image}}' 2>/dev/null || true)
    PG_IMAGE_IST_ID=$(docker_runtime inspect postbuch-postgres --format '{{.Image}}' 2>/dev/null || true)
    [[ -n "$PG_IMAGE_IST" && -n "$PG_IMAGE_IST_ID" ]] || return 1
    PG_IMAGE_SOLL=$($DOCKER_COMPOSE config --images postgres 2>/dev/null | head -n 1 || true)
    if [[ -z "$PG_IMAGE_SOLL" ]]; then
        warn "PostgreSQL-Image aus der Compose-Konfiguration nicht lesbar – der Datenbankcontainer bleibt unverändert."
        return 1
    fi
    [[ "$PG_IMAGE_SOLL" == "$PG_IMAGE_IST" && "$PG_IMAGE_SOLL" == *@sha256:* ]] && return 1
    return 0
}

postgres_image_angleichen() {
    local soll soll_id release soll_major daten_major
    postgres_image_pruefen || return 0
    soll="$PG_IMAGE_SOLL"
    release=$(grep -oE 'pgvector/pgvector:pg[^[:space:]"]+' "$INSTALL_DIR/docker-compose.yml" 2>/dev/null | head -n 1 || true)
    if [[ "$soll" != "$release" ]]; then
        warn "PostgreSQL-Image weicht vom Release ab (Override aktiv): $soll statt $release"
    fi
    soll_major=$(printf '%s\n' "$soll" | compose_postgres_major)
    daten_major=$(postgres_daten_major)
    if [[ -z "$soll_major" || "$soll_major" != "$daten_major" ]]; then
        warn "PostgreSQL-Image $soll passt nicht zum Datenbestand (Version ${daten_major:-unbekannt}) – der Datenbankcontainer bleibt unverändert."
        return 0
    fi
    if [[ -z "$POSTGRES_UMZUG_BACKUP" || ! -s "$POSTGRES_UMZUG_BACKUP/db.sql.gz" ]]; then
        warn "Neues PostgreSQL-Image, aber ohne frisches Datenbank-Backup – der Datenbankcontainer bleibt unverändert."
        return 0
    fi
    info "Lade PostgreSQL-Image ($soll)..."
    if ! docker_mit_netzwerk_retry "PostgreSQL-Image" $DOCKER_COMPOSE pull postgres; then
        warn "PostgreSQL-Image nicht ladbar – der bisherige Datenbankcontainer läuft weiter."
        return 0
    fi
    soll_id=$(docker_runtime image inspect "$soll" --format '{{.Id}}' 2>/dev/null || true)
    [[ -n "$soll_id" && "$soll_id" != "$PG_IMAGE_IST_ID" ]] || return 0
    info "Tausche den Datenbankcontainer gegen das neue Image (Backup: $POSTGRES_UMZUG_BACKUP)..."
    if ! $DOCKER_COMPOSE up -d --no-deps --force-recreate postgres; then
        warn "Datenbankcontainer mit neuem Image nicht startbar. Die Daten in data/postgres sind unverändert; Backup: $POSTGRES_UMZUG_BACKUP"
        return 1
    fi
    success "Datenbankcontainer läuft mit dem neuen Image."
}

# Holt den Image-Tausch außerhalb eines Updates nach. Der Update-Agent ruft
# das einmal je installierter Version auf, denn beim Update selbst läuft noch
# der Installer der Vorversion, der PostgreSQL nie ersetzt.
postgres_image_modus() {
    INSTALL_DIR="${OPT_INSTALL_DIR:-$DEFAULT_INSTALL_DIR}"
    if [[ ! -f "$INSTALL_DIR/docker-compose.yml" ]]; then
        echo "FEHLER: Keine Installation unter $INSTALL_DIR gefunden." >&2
        return 1
    fi
    docker_headless_pruefen || return 1
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    export COMPOSE_PROJECT_NAME="$(basename "$INSTALL_DIR")"
    if ! postgres_image_pruefen; then
        echo "  PostgreSQL-Image ist aktuell – nichts zu tun."
        return 0
    fi
    case "$(postgres_umzug_zustand)" in
        keiner|aufraeumen) ;;
        *) echo "  PostgreSQL-Umzug steht aus – das Image wechselt mit dem Umzug."; return 0 ;;
    esac
    echo "postbuch.net: PostgreSQL-Image aktualisieren"
    echo "  Verzeichnis: $INSTALL_DIR"
    phase backup
    backup_altbestand_besitz_sicherstellen || return 1
    local backup
    backup=$(backup_current_installation) || true
    if [[ -z "$backup" || ! -s "$backup/db.sql.gz" ]]; then
        echo "FEHLER: Backup mit Datenbank fehlgeschlagen – das Image bleibt unverändert." >&2
        return 1
    fi
    echo "  Backup: $backup"
    POSTGRES_UMZUG_BACKUP="$backup"
    phase up
    if grep -q '^DUCKDNS_API_TOKEN=.' .env 2>/dev/null; then
        compose_recreate caddy || return 1
    else
        compose_recreate || return 1
    fi
    if ! warte_auf_app_gesund; then
        echo "FEHLER: Die App antwortet nach dem Image-Wechsel nicht auf /api/health. Bitte 'docker compose logs app' prüfen." >&2
        return 1
    fi
    phase fertig
    echo "  PostgreSQL läuft mit $(docker_runtime inspect postbuch-postgres --format '{{.Config.Image}}' 2>/dev/null)."
}

compose_recreate() {
    cuda_bestand_absichern || return 1
    tunnel_netz_sicherstellen "$PWD/.env" "$INSTALL_DIR/.env"
    # Erst die aktiven Dienste bestimmen: Der Umzug stoppt die Code-Container.
    profil_zustand_sichern
    aktive_code_services
    postgres_umzug_vor_containerwechsel || return 1
    local with_caddy=false
    [[ "${1:-}" == "caddy" ]] && with_caddy=true
    local profile_args=()
    $with_caddy && profile_args=(--profile caddy)

    # Recreate nur fuer die Code-Services (+caddy). postgres laeuft als
    # Dependency unveraendert weiter (gepinntes Image, Daten im Volume) – kein
    # unnoetiger DB-Neustart.
    local recreate=("${AKTIVE_CODE_SERVICES[@]}")
    $with_caddy && recreate+=(caddy)
    # Ein normal gestoppter DB-Container wird wieder gestartet. Ersetzt wird
    # er nur über postgres_image_angleichen, also mit frischem Backup und
    # gleicher Hauptversion. Neue Codecontainer gehen erst online, wenn
    # PostgreSQL tatsächlich Verbindungen annimmt.
    postgres_image_angleichen || return 1
    docker_mit_netzwerk_retry "PostgreSQL-Start" \
        $DOCKER_COMPOSE up -d --no-deps --no-recreate postgres || return 1
    local waited=0
    until $DOCKER_COMPOSE exec -T postgres pg_isready -q 2>/dev/null; do
        if [[ "$waited" -ge 60 ]]; then
            error "PostgreSQL ist nicht bereit; Code-Container werden nicht ersetzt."
            return 1
        fi
        sleep 2
        waited=$((waited + 2))
    done
    info "Starte Container neu..."
    docker_mit_netzwerk_retry "Containerstart" \
        $DOCKER_COMPOSE "${profile_args[@]}" up -d --force-recreate --no-deps "${recreate[@]}" || return 1
    # Der Embedding-Dienst wird nur angelegt oder gestartet, nie ohne Grund
    # ersetzt: Sein Image aendert sich mit einem Release nicht. Ein neuer Tag
    # in docker-compose.yml ersetzt ihn trotzdem, weil Compose die geaenderte
    # Definition erkennt. Ohne Profil bleibt er aus, auch wenn ihn ein
    # ausdruecklich genannter Dienstname sonst starten wuerde.
    embedding_profil_aktiv || return 0
    docker_mit_netzwerk_retry "Embedding-Dienst" \
        $DOCKER_COMPOSE --profile embedding up -d --no-deps embedding
}

# ── Warten, bis die App nach einem Containerwechsel wirklich antwortet ────────
# `docker compose up -d` meldet schon Erfolg, sobald der Container GESTARTET
# ist – nicht wenn der App-Prozess laeuft. Schlaegt die Schema-Migration in
# app/docker-entrypoint.sh fehl (`set -e` + `ON_ERROR_STOP=1`, lang VOR
# `exec node`), stirbt der Container, ohne dass `up -d` das je gemeldet haette.
# Ohne diesen Check wuerde ein Migrationsfehler still als "Update erfolgreich"
# durchgehen.
warte_auf_app_gesund() {   # $1 = Timeout Sekunden (Default 90)
    local timeout="${1:-90}"
    local web_port
    web_port=$(grep '^WEB_PORT=' "$INSTALL_DIR/.env" 2>/dev/null | cut -d'=' -f2-)
    [[ -z "$web_port" ]] && web_port=3420
    local waited=0
    until curl -sf "http://localhost:${web_port}/api/health" >/dev/null 2>&1; do
        if [[ "$waited" -ge "$timeout" ]]; then
            return 1
        fi
        sleep 2
        waited=$((waited + 2))
    done
    return 0
}

compose_up_build() {
    if [[ "${1:-}" == "caddy" ]]; then
        compose_build caddy && compose_recreate caddy
    else
        compose_build && compose_recreate
    fi
}

# Nur fuer Erstinstallation, Clean-Neuinstallation oder Rollback nach einem
# vorherigen `compose down`: Hier muss PostgreSQL absichtlich mit gestartet
# werden. Reguläre Updates und restart.sh verwenden dagegen --no-deps.
compose_up_build_all() {
    cuda_bestand_absichern || return 1
    tunnel_netz_sicherstellen "$PWD/.env" "$INSTALL_DIR/.env"
    wsl_loopback_dienst_einrichten
    profil_zustand_sichern
    aktive_code_services
    local with_caddy=false
    [[ "${1:-}" == "caddy" ]] && with_caddy=true
    local profile_args=()
    $with_caddy && profile_args=(--profile caddy)
    local services=(postgres "${AKTIVE_CODE_SERVICES[@]}")
    $with_caddy && services+=(caddy)
    if embedding_profil_aktiv; then
        services+=(embedding)
        profile_args+=(--profile embedding)
    fi

    if $with_caddy; then
        compose_build caddy || return 1
    else
        compose_build || return 1
    fi
    info "Starte vollständigen Stack..."
    docker_mit_netzwerk_retry "Vollstaendiger Stack-Start" \
        $DOCKER_COMPOSE "${profile_args[@]}" up -d --force-recreate "${services[@]}" || return 1
    # Ohne DuckDNS gibt es keinen TLS-Endpunkt. Ein Caddy-Container aus einer
    # früheren Konfiguration liefe sonst mit leerem Caddyfile weiter.
    if ! $with_caddy; then
        $DOCKER_COMPOSE --profile caddy rm -sf caddy >/dev/null 2>&1 || true
    fi
}

# ── restart.sh generieren ────────────────────────────────────────────────────
# Im Safe-Mode wird der serielle Build samt Heap-Limit fest eingebacken, damit
# auch ein spaeterer Neustart auf dem schwachen Geraet nicht in OOM laeuft.
write_restart_script() {
    local RESTART_SCRIPT="$INSTALL_DIR/restart.sh"
    if [[ "$SAFE_MODE" == "true" ]]; then
        cat > "$RESTART_SCRIPT" <<RESTARTEOF
#!/usr/bin/env bash
# Postbuch neu starten und neu bauen (Safe-Mode: serieller Build, Heap-Limit).
# Auf diesem Geraet wurde wenig RAM erkannt – Builds laufen daher nacheinander.
# Ausfuehren nach .env-Aenderungen oder wenn die App haengt.
set -euo pipefail
cd "\$(dirname "\$0")"
DUCKDNS_TOKEN=\$(grep '^DUCKDNS_API_TOKEN=' .env 2>/dev/null | cut -d'=' -f2- || true)
COMPOSE_PROFILES_WERT=\$(grep '^COMPOSE_PROFILES=' .env 2>/dev/null | cut -d'=' -f2- || true)
PROFILE_ARGS=()
[[ -n "\$DUCKDNS_TOKEN" ]] && PROFILE_ARGS=(--profile caddy)
CODE_SERVICES=(app web)
if [[ ",\$COMPOSE_PROFILES_WERT," == *,scanner,* ]]; then
    PROFILE_ARGS+=(--profile scanner)
    CODE_SERVICES+=(scanner cleaner)
fi
# caddy nur einmalig bauen (release-unabhaengig, teurer xcaddy-Build);
# vorhandenes Image umtaggen statt neu zu bauen
if [[ -n "\$DUCKDNS_TOKEN" ]] && ! docker image inspect $CADDY_IMAGE >/dev/null 2>&1; then
    for caddy_versuch in 1 2 3; do
        echo "Baue caddy (gepinntes Image $CADDY_IMAGE)..."
        docker compose "\${PROFILE_ARGS[@]}" build caddy && break
        if [[ "\$caddy_versuch" -lt 3 ]]; then
            caddy_pause=\$((caddy_versuch * 5))
            echo "caddy-Build fehlgeschlagen – neuer Versuch in \${caddy_pause} Sekunden."
            sleep "\$caddy_pause"
        else
            echo "FEHLER: caddy-Build nach 3 Versuchen fehlgeschlagen." >&2
            exit 1
        fi
    done
fi
# Eingebauter Embedding-Dienst: nur mit Profil, release-unabhaengig, nur bauen,
# wenn das Image fehlt.
EMBEDDING_AKTIV=false
[[ ",\$COMPOSE_PROFILES_WERT," == *,embedding,* ]] && EMBEDDING_AKTIV=true
if \$EMBEDDING_AKTIV && ! docker image inspect $EMBEDDING_IMAGE >/dev/null 2>&1; then
    echo "Baue den eingebauten Embedding-Dienst..."
    COMPOSE_BAKE=false docker compose --profile embedding build embedding
fi
# Waehrend der Builds kein Modell im Speicher (wenig RAM).
EMBEDDING_PAUSIERT=false
if docker inspect postbuch-embedding --format '{{.State.Running}}' 2>/dev/null | grep -q '^true\$'; then
    docker compose stop embedding >/dev/null && EMBEDDING_PAUSIERT=true
fi
trap '\$EMBEDDING_PAUSIERT && docker compose start embedding >/dev/null 2>&1 || true' EXIT
echo "Baue \${CODE_SERVICES[*]} (Safe-Mode, seriell)..."
for svc in "\${CODE_SERVICES[@]}"; do
    echo "  Baue \$svc..."
    if [[ "\$svc" == "web" ]]; then
        COMPOSE_BAKE=false docker compose build --build-arg "WEB_BUILD_NODE_OPTIONS=$WEB_BUILD_NODE_OPTIONS" web
    else
        COMPOSE_BAKE=false docker compose build "\$svc"
    fi
done
RECREATE=("\${CODE_SERVICES[@]}")
[[ -n "\$DUCKDNS_TOKEN" ]] && RECREATE+=(caddy)
# Nur die Code-Services ersetzen; PostgreSQL bleibt ohne Grund online.
docker compose up -d --no-deps --no-recreate postgres
waited=0
until docker compose exec -T postgres pg_isready -q 2>/dev/null; do
    if [[ "\$waited" -ge 60 ]]; then
        echo "FEHLER: PostgreSQL ist nicht bereit; Code-Container werden nicht ersetzt." >&2
        exit 1
    fi
    sleep 2; waited=\$((waited + 2))
done
docker compose "\${PROFILE_ARGS[@]}" up -d --force-recreate --no-deps "\${RECREATE[@]}"
\$EMBEDDING_AKTIV && docker compose --profile embedding up -d --no-deps embedding
EMBEDDING_PAUSIERT=false
echo ""
echo "Fertig! postbuch.net laeuft wieder."
RESTARTEOF
    else
        cat > "$RESTART_SCRIPT" <<'RESTARTEOF'
#!/usr/bin/env bash
# Postbuch neu starten und ggf. neu bauen.
# Ausführen nach .env-Änderungen oder wenn die App hängt.
set -euo pipefail
cd "$(dirname "$0")"
DUCKDNS_TOKEN=$(grep '^DUCKDNS_API_TOKEN=' .env 2>/dev/null | cut -d'=' -f2- || true)
COMPOSE_PROFILES_WERT=$(grep '^COMPOSE_PROFILES=' .env 2>/dev/null | cut -d'=' -f2- || true)
PROFILE_ARGS=()
[[ -n "$DUCKDNS_TOKEN" ]] && PROFILE_ARGS=(--profile caddy)
CODE_SERVICES=(app web)
if [[ ",$COMPOSE_PROFILES_WERT," == *,scanner,* ]]; then
    PROFILE_ARGS+=(--profile scanner)
    CODE_SERVICES+=(scanner cleaner)
fi
# caddy nur einmalig bauen (release-unabhaengig, teurer xcaddy-Build);
# vorhandenes Image umtaggen statt neu zu bauen
if [[ -n "$DUCKDNS_TOKEN" ]] && ! docker image inspect @CADDY_IMAGE@ >/dev/null 2>&1; then
    for caddy_versuch in 1 2 3; do
        echo "Baue caddy (gepinntes Image @CADDY_IMAGE@)..."
        docker compose "${PROFILE_ARGS[@]}" build caddy && break
        if [[ "$caddy_versuch" -lt 3 ]]; then
            caddy_pause=$((caddy_versuch * 5))
            echo "caddy-Build fehlgeschlagen – neuer Versuch in ${caddy_pause} Sekunden."
            sleep "$caddy_pause"
        else
            echo "FEHLER: caddy-Build nach 3 Versuchen fehlgeschlagen." >&2
            exit 1
        fi
    done
fi
# Eingebauter Embedding-Dienst: nur mit Profil, release-unabhaengig, nur bauen,
# wenn das Image fehlt.
EMBEDDING_AKTIV=false
[[ ",$COMPOSE_PROFILES_WERT," == *,embedding,* ]] && EMBEDDING_AKTIV=true
if $EMBEDDING_AKTIV && ! docker image inspect @EMBEDDING_IMAGE@ >/dev/null 2>&1; then
    echo "Baue den eingebauten Embedding-Dienst..."
    docker compose --profile embedding build embedding
fi
echo "Baue ${CODE_SERVICES[*]}..."
docker compose build "${CODE_SERVICES[@]}"
RECREATE=("${CODE_SERVICES[@]}")
[[ -n "$DUCKDNS_TOKEN" ]] && RECREATE+=(caddy)
# Nur die Code-Services ersetzen; PostgreSQL bleibt ohne Grund online.
docker compose up -d --no-deps --no-recreate postgres
waited=0
until docker compose exec -T postgres pg_isready -q 2>/dev/null; do
    if [[ "$waited" -ge 60 ]]; then
        echo "FEHLER: PostgreSQL ist nicht bereit; Code-Container werden nicht ersetzt." >&2
        exit 1
    fi
    sleep 2; waited=$((waited + 2))
done
docker compose "${PROFILE_ARGS[@]}" up -d --force-recreate --no-deps "${RECREATE[@]}"
$EMBEDDING_AKTIV && docker compose --profile embedding up -d --no-deps embedding
echo ""
echo "Fertig! postbuch.net läuft wieder."
RESTARTEOF
        sed -i "s|@EMBEDDING_IMAGE@|$EMBEDDING_IMAGE|; s|@CADDY_IMAGE@|$CADDY_IMAGE|" "$RESTART_SCRIPT" || return 1
    fi
    chmod +x "$RESTART_SCRIPT"
    if [[ $(id -u) -eq 0 ]]; then
        chown "$(installations_besitzer_bestimmen "$INSTALL_DIR")" "$RESTART_SCRIPT" || return 1
    fi
}

# ── Lokale Installer-Kopie ────────────────────────────────────────────────────
# Deinstallation, Rollback, Adminpasswort und Stack-Steuerung brauchen kein
# Netz: SCHRITT 2 ueberspringt die Bezugsquelle fuer sie. Ohne lokale Kopie
# muesste der Nutzer den Installer trotzdem erst herunterladen. Der Release-
# Baum bringt ihn unter deploy-pages/ ohnehin mit — hier landet er zusaetzlich
# sichtbar im Wurzelverzeichnis der Installation, also genau unter dem Pfad,
# den die Hinweistexte nennen ("./install.sh --rollback").
#
# Geschrieben wird ueber mktemp + mv, nie mit "cp -f" direkt aufs Ziel: Laeuft
# dieses Skript gerade aus genau dieser Datei, wuerde ein Ueberschreiben sie
# unter dem noch lesenden bash-Prozess abschneiden. Ein mv ersetzt statt-
# dessen nur den Verzeichniseintrag; der alte Inode bleibt bis zum Ende des
# Laufs geoeffnet und gueltig.
#
# Die Kopie wird nach jeder Promotion neu gezogen — rsync --delete raeumt sie
# beim Update ab, und sie soll immer die des installierten Releases sein.
write_lokale_installerkopie() {
    local quelle="$INSTALL_DIR/deploy-pages/install.sh"
    local ziel="$INSTALL_DIR/install.sh" tmp
    # Eine fehlende Kopie ist ein Komfortverlust, kein Installationsfehler:
    # niemals den laufenden Vorgang daran scheitern lassen.
    if [[ ! -f "$quelle" ]]; then
        warn "Installer-Kopie nicht gefunden ($quelle) – $ziel wurde nicht angelegt."
        return 0
    fi
    tmp=$(mktemp "$INSTALL_DIR/.install.sh.XXXXXX") || { warn "Installer-Kopie fehlgeschlagen."; return 0; }
    if ! cp -f "$quelle" "$tmp"; then
        rm -f "$tmp"
        warn "Installer-Kopie nach $ziel fehlgeschlagen."
        return 0
    fi
    chmod 755 "$tmp" || true
    if [[ $(id -u) -eq 0 ]]; then
        chown "$(installations_besitzer_bestimmen "$INSTALL_DIR")" "$tmp" || true
    fi
    if ! mv -f "$tmp" "$ziel"; then
        rm -f "$tmp"
        warn "Installer-Kopie nach $ziel fehlgeschlagen."
    fi
    return 0
}

# ── Vor-Update-Backup ──────────────────────────────────────────────────────────
# Sichert den laufenden Quellcode + DB (ohne post_files-Tabelleninhalt) in
# $INSTALL_DIR/backups/backup_YYYYMMDD_HHMMSS/. Gibt den Backup-Pfad aus.
# Hält maximal 3 Backups vor.
backup_altbestand_besitz_sicherstellen() {
    local basis="$INSTALL_DIR/backups" erwartet pfad ist
    [[ -d "$basis" ]] || return 0
    erwartet=$(installations_besitzer_bestimmen "$INSTALL_DIR") || return 1
    if [[ $(id -u) -eq 0 ]]; then
        # Selbstheilung für Sicherungen alter Agent-Versionen. Modi bleiben
        # 700/600; nur uid/gid werden auf den Installationsbesitzer korrigiert.
        chown -R "$erwartet" "$basis" || return 1
        return 0
    fi
    for pfad in "$basis" "$basis"/backup_*; do
        [[ -e "$pfad" ]] || continue
        ist=$(stat -c '%u:%g' "$pfad" 2>/dev/null || true)
        if [[ "$ist" != "$erwartet" ]]; then
            warn "Alte Sicherungen gehören nicht dem Installationsnutzer und können weder geprüft noch rotiert werden."
            printf "  Einmalig reparieren: sudo chown -R %q:%q %q\n" \
                "$(id -un)" "$(id -gn)" "$basis"
            return 1
        fi
    done
}

backup_current_installation() {
    local BACKUP_TS BACKUP_BESITZER
    backup_altbestand_besitz_sicherstellen || return 1
    BACKUP_TS=$(date '+%Y%m%d_%H%M%S')
    local BACKUP_DIR="$INSTALL_DIR/backups/backup_$BACKUP_TS"
    BACKUP_BESITZER=$(installations_besitzer_bestimmen "$INSTALL_DIR") || return 1
    mkdir -p "$BACKUP_DIR"

    local VER
    VER=$(cat "$INSTALL_DIR/VERSION" 2>/dev/null | tr -d '[:space:]' || echo "unbekannt")
    printf "version=%s\ntimestamp=%s\n" "$VER" "$(date '+%Y-%m-%d %H:%M:%S')" \
        > "$BACKUP_DIR/metadata.txt"

    # Backup-Verzeichnis abschotten: db.sql.gz enthaelt _settings im Klartext,
    # also OneDrive-Refresh-Token, Nextcloud-App-Passwort, alle KI-Schluessel
    # und session_secret; Altstaende ggf. auch app_password. Ein 644-Archiv
    # daneben entwertet das
    # chmod 600 auf der .env vollstaendig.
    chmod 700 "$INSTALL_DIR/backups" 2>/dev/null || true
    chmod 700 "$BACKUP_DIR"

    info "  Sichere Quellcode..."
    # .env ausgeschlossen: sie wird unten separat mit 600 abgelegt und von
    # do_rollback auch von dort wiederhergestellt (nach dem Entpacken). Im
    # Tarball lag sie bisher zusaetzlich, aber ungeschuetzt.
    tar -czf "$BACKUP_DIR/source.tar.gz" \
        -C "$INSTALL_DIR" \
        --exclude="./data" \
        --exclude="./backups" \
        --exclude="./.git" \
        --exclude="./.env" \
        . 2>/dev/null
    chmod 600 "$BACKUP_DIR/source.tar.gz"
    success "  Quellcode gesichert."

    cp "$INSTALL_DIR/.env" "$BACKUP_DIR/.env"
    chmod 600 "$BACKUP_DIR/.env"

    local DB_USER DB_PW DB_NAME
    DB_USER=$(grep '^POSTGRES_USER='     "$INSTALL_DIR/.env" | cut -d'=' -f2- || echo "postbuch")
    DB_PW=$(grep  '^POSTGRES_PASSWORD=' "$INSTALL_DIR/.env" | cut -d'=' -f2-)
    DB_NAME=$(grep '^POSTGRES_DB='      "$INSTALL_DIR/.env" | cut -d'=' -f2- || echo "postbuch")

    if docker_runtime inspect postbuch-postgres \
            --format '{{.State.Running}}' 2>/dev/null | grep -q "true"; then
        info "  Sichere Datenbank (ohne regenerierbare Cache-Inhalte)..."
        if docker_runtime exec postbuch-postgres \
                env PGPASSWORD="$DB_PW" \
                pg_dump \
                    -U "$DB_USER" -d "$DB_NAME" \
                    --format=plain \
                    --clean --if-exists \
                    --exclude-table-data='postbuch.post_files' \
                    --exclude-table-data='postbuch._hilfe_abschnitt' \
                    --exclude-table-data='postbuch._hilfe_korpus' \
            2>/dev/null \
            | gzip > "$BACKUP_DIR/db.sql.gz"; then
            chmod 600 "$BACKUP_DIR/db.sql.gz"
            # Hauptversion des Servers: Ein Dump lässt sich nur in dieselbe
            # oder eine neuere PostgreSQL-Version einspielen (do_rollback).
            printf "postgres_major=%s\n" \
                "$(docker_runtime exec postbuch-postgres printenv PG_MAJOR 2>/dev/null || true)" \
                >> "$BACKUP_DIR/metadata.txt"
            success "  Datenbank gesichert."
        else
            warn "  pg_dump fehlgeschlagen – Datenbank nicht im Backup enthalten."
            rm -f "$BACKUP_DIR/db.sql.gz"
        fi
    else
        warn "  PostgreSQL-Container läuft nicht – Datenbank nicht gesichert."
    fi

    local old_backups
    mapfile -t old_backups < <(
        ls -dt "$INSTALL_DIR/backups"/backup_* 2>/dev/null | tail -n +4
    )
    for old in "${old_backups[@]}"; do
        rm -rf "$old"
    done

    # Der systemd-Update-Agent läuft für Docker bewusst als root. Alles im
    # benutzereigenen Installationsbaum muss trotzdem dem Installationsnutzer
    # gehören, sonst kann dieser seine Sicherungen weder prüfen noch ohne sudo
    # zurückrollen. Die restriktiven Modi bleiben dabei unverändert.
    if [[ $(id -u) -eq 0 ]]; then
        chown -R "$BACKUP_BESITZER" "$BACKUP_DIR" || return 1
        chown "$BACKUP_BESITZER" "$INSTALL_DIR/backups" || return 1
    fi

    echo "$BACKUP_DIR"
}

# ── Sicherer Vor-Containerwechsel-Fallback ───────────────────────────────────
# Ausschliesslich fuer den nicht-interaktiven Agenten. Nach einem fehlgeschlagenen
# Build wurden noch keine Container ersetzt und keine DB-Migration ausgefuehrt.
# Deshalb wird nur Quellbaum und .env zurueckgesetzt; data/ und backups/ bleiben
# unangetastet. Ein DB-Restore waere hier Datenverlust ohne Nutzen.
source_aus_backup_wiederherstellen() {   # $1 = Backup-Verzeichnis
    local backup="$1" quelle="$1/source.tar.gz" env="$1/.env" tmp
    if [[ ! -f "$quelle" || ! -f "$env" ]]; then
        error "Automatischer Fallback nicht moeglich: Quellcode- oder .env-Sicherung fehlt."
        return 1
    fi
    tmp=$(mktemp -d) || { error "Automatischer Fallback nicht moeglich: temporaeres Verzeichnis fehlt."; return 1; }
    if ! tar -xzf "$quelle" -C "$tmp"; then
        rm -rf "$tmp"
        error "Automatischer Fallback nicht moeglich: Quellcode-Sicherung ist nicht lesbar."
        return 1
    fi
    if command -v rsync >/dev/null 2>&1; then
        if ! rsync -a --delete \
                --exclude='/data/' --exclude='/backups/' --exclude='/.env' \
                "$tmp/" "$INSTALL_DIR/"; then
            rm -rf "$tmp"
            error "Automatischer Fallback nicht moeglich: Quellcode konnte nicht zurueckgeschrieben werden."
            return 1
        fi
    else
        # rsync gehoert nicht zu den harten Installer-Voraussetzungen. Der
        # Overlay-Fallback stellt alle Dateien des alten Stands wieder her;
        # lediglich neue, harmlose Dateien des fehlgeschlagenen Releases koennen
        # liegen bleiben. Datenverzeichnisse werden auch hier nicht beruehrt.
        warn "rsync fehlt – stelle den gesicherten Quellcode als sicheren Overlay-Fallback wieder her."
        if ! tar -xzf "$quelle" -C "$INSTALL_DIR"; then
            rm -rf "$tmp"
            error "Automatischer Fallback nicht moeglich: Quellcode konnte nicht zurueckgeschrieben werden."
            return 1
        fi
    fi
    rm -rf "$tmp"
    cp "$env" "$INSTALL_DIR/.env" && chmod 600 "$INSTALL_DIR/.env"
}

# ── Rollback auf Backup ────────────────────────────────────────────────────────
# Ein Service Worker lebt im Browser unabhängig vom Server-Quellbaum weiter.
# Alte Releases enthielten einen fetch-Handler, der Netzwerkfehler als
# synthetischen HTTP 503 maskierte. Auch ein alter Rollback-Quellbaum erhält
# deshalb vor dem Build einen kompatiblen Push-Worker ohne Fetch-Interception.
rollback_service_worker_absichern() {
    local ziel="$INSTALL_DIR/web/public/service-worker.js"
    [[ -d "$INSTALL_DIR/web/public" ]] || return 0
    cat > "$ziel" <<'SWEOF'
/* Postbuch rollback-safe service worker: Push ja, Fetch-Interception nein. */
const ICON = '/Postbuch-Logo192.png';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('push', (event) => {
  if (!event.data) return;
  let data = {};
  try { data = event.data.json(); } catch { data = { title: 'postbuch.net', body: event.data.text() }; }
  const tag = data.tag || '';
  const duplicate = tag.startsWith('dup-') && !tag.startsWith('dup-resolved');
  event.waitUntil(self.registration.showNotification(data.title || 'postbuch.net', {
    body: data.body || '', icon: ICON, badge: ICON, tag,
    requireInteraction: !!data.requireInteraction || duplicate,
    vibrate: duplicate ? [200, 100, 200, 100, 400] : [200],
    data: { url: data.url || '/' },
  }));
});
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || '/', self.location.origin).href;
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((windows) => {
    if (!windows.length) return self.clients.openWindow(target);
    const windowClient = windows[0];
    if ('navigate' in windowClient) return windowClient.navigate(target).then((client) => (client || windowClient).focus());
    windowClient.postMessage({ type: 'SW_NAVIGATE', url: target });
    return windowClient.focus();
  }));
});
SWEOF
    chmod 644 "$ziel"
    if [[ $(id -u) -eq 0 ]]; then
        chown "$(installations_besitzer_bestimmen "$INSTALL_DIR")" "$ziel" || return 1
    fi
}

# PostgreSQL-Hauptversion, auf die eine docker-compose.yml (stdin) festlegt.
compose_postgres_major() {
    grep -oE 'pgvector/pgvector:pg[0-9]+' | head -n 1 | sed 's/.*:pg//' || true
}

# Hauptversion des Datenbestands in data/postgres, leer ohne Bestand. Liest
# über das vorhandene PostgreSQL-Image, weil das Verzeichnis dem Container-
# Nutzer gehört. Ein Bestand bis 16 liegt direkt im Verzeichnis, ab 18
# versioniert unter <major>/docker.
postgres_daten_major() {
    local img
    [[ -d "$INSTALL_DIR/data/postgres" ]] || return 0
    img=$(docker_runtime inspect postbuch-postgres --format '{{.Config.Image}}' 2>/dev/null || true)
    [[ -n "$img" ]] || img=$(grep -oE 'pgvector/pgvector:pg[^[:space:]"]+' "$INSTALL_DIR/docker-compose.yml" 2>/dev/null | head -n 1 || true)
    [[ -n "$img" ]] || return 0
    docker_runtime run --rm --entrypoint sh -v "$INSTALL_DIR/data/postgres:/d:ro" "$img" -c '
        if [ -f /d/PG_VERSION ]; then cat /d/PG_VERSION
        else for f in /d/*/docker/PG_VERSION; do [ -f "$f" ] && cat "$f"; done | sort -n | tail -n 1
        fi' 2>/dev/null | tr -d '[:space:]' || true
}

do_rollback() {
    local BACKUP_BASE="$INSTALL_DIR/backups"

    local backup_dirs=()
    mapfile -t backup_dirs < <(
        ls -dt "$BACKUP_BASE"/backup_* 2>/dev/null
    )
    if [[ ${#backup_dirs[@]} -eq 0 ]]; then
        warn "Keine Backups vorhanden."
        return 0
    fi

    # Nicht lesbar ist nicht dasselbe wie "ohne DB-Dump". Der alte Dialog
    # konnte root-eigene Agent-Backups dadurch gefährlich falsch darstellen.
    if [[ $(id -u) -ne 0 ]]; then
        local unlesbar=false backup_pruef
        for backup_pruef in "${backup_dirs[@]}"; do
            if [[ ! -x "$backup_pruef" || ! -r "$backup_pruef/metadata.txt" ]]; then
                unlesbar=true
                break
            fi
        done
        if $unlesbar; then
            warn "Mindestens eine Sicherung ist wegen falscher Eigentümerschaft nicht lesbar."
            printf "  Einmalig reparieren: sudo chown -R %q:%q %q\n" \
                "$(id -un)" "$(id -gn)" "$BACKUP_BASE"
            warn "Rollback wurde vor der Backup-Auswahl abgebrochen."
            return 1
        fi
    fi

    hr
    echo ""
    echo "  Verfügbare Backups:"
    echo ""
    local i
    for i in "${!backup_dirs[@]}"; do
        local meta="${backup_dirs[$i]}/metadata.txt"
        local ver ts db_ok
        ver=$(grep '^version='   "$meta" 2>/dev/null | cut -d'=' -f2- || echo "?")
        ts=$(grep  '^timestamp=' "$meta" 2>/dev/null | cut -d'=' -f2- || echo "?")
        if [[ -f "${backup_dirs[$i]}/db.sql.gz" ]]; then
            db_ok="(inkl. DB)"
        else
            db_ok="(OHNE DB-Dump!)"
        fi
        printf "    [%d]  %s  Version %s  %s\n" "$((i+1))" "$ts" "$ver" "$db_ok"
    done
    echo ""

    local SEL=""
    while true; do
        read -rp "  Welches Backup? [1-${#backup_dirs[@]}] (Abbruch: Enter): " SEL </dev/tty || tty_weg
        if [[ -z "$SEL" ]]; then
            echo "  Abgebrochen."
            return 0
        fi
        if [[ "$SEL" =~ ^[0-9]+$ ]] && \
           [[ "$SEL" -ge 1 ]] && \
           [[ "$SEL" -le "${#backup_dirs[@]}" ]]; then
            break
        fi
        warn "Ungültige Auswahl."
    done

    local SELECTED="${backup_dirs[$((SEL-1))]}"
    local SEL_VER SEL_TS
    SEL_VER=$(grep '^version='   "$SELECTED/metadata.txt" 2>/dev/null | cut -d'=' -f2- || echo "?")
    SEL_TS=$(grep  '^timestamp=' "$SELECTED/metadata.txt" 2>/dev/null | cut -d'=' -f2- || echo "?")

    # Vor dem ersten Eingriff: ohne Quellcode und .env bliebe ein halber Stand zurück.
    [[ -f "$SELECTED/source.tar.gz" && -f "$SELECTED/.env" ]] \
        || error "Das Backup ist unvollständig (source.tar.gz oder .env fehlt) – Rollback nicht möglich."

    local HAT_DB_DUMP=false
    [[ -f "$SELECTED/db.sql.gz" ]] && HAT_DB_DUMP=true

    local AKTUELLE_VERSION="?"
    [[ -f "$INSTALL_DIR/VERSION" ]] && AKTUELLE_VERSION=$(tr -d '[:space:]' < "$INSTALL_DIR/VERSION")

    # Docker Compose ermitteln (do_rollback läuft vor SCHRITT 3)
    local DC="docker compose"
    if ! docker info &>/dev/null 2>&1; then
        DC="sudo docker compose"
    fi
    # compose_up_build nutzt die globale Variable DOCKER_COMPOSE.
    DOCKER_COMPOSE="$DC"

    # Wechsel der PostgreSQL-Hauptversion (z. B. Rollback hinter den Umzug auf
    # 18): Die ältere Version kann den neueren Datenbestand nicht öffnen. Der
    # Bestand wird beiseitegelegt und die Datenbank aus dem Dump neu aufgebaut.
    local PG_ZIEL PG_DATEN PG_WECHSEL=false
    PG_ZIEL=$( { tar -xzOf "$SELECTED/source.tar.gz" ./docker-compose.yml 2>/dev/null \
                 || tar -xzOf "$SELECTED/source.tar.gz" docker-compose.yml 2>/dev/null; } | compose_postgres_major)
    PG_DATEN=$(postgres_daten_major)
    if [[ -n "$PG_ZIEL" && -n "$PG_DATEN" && "$PG_ZIEL" != "$PG_DATEN" ]]; then
        PG_WECHSEL=true
        hr
        echo ""
        printf "  Das Backup nutzt PostgreSQL %s, der Datenbestand liegt in Version %s vor.\n" "$PG_ZIEL" "$PG_DATEN"
        if ! $HAT_DB_DUMP; then
            warn "Dieses Backup enthält keinen Datenbank-Dump – ein Rollback über den Versionswechsel ist damit nicht möglich."
            return 1
        fi
        local DUMP_MAJOR
        DUMP_MAJOR=$(gunzip -c "$SELECTED/db.sql.gz" 2>/dev/null | head -n 40 \
            | grep -oE 'Dumped by pg_dump version [0-9]+' | grep -oE '[0-9]+$' | head -n 1 || true)
        if [[ ! "$DUMP_MAJOR" =~ ^[0-9]+$ ]] || (( DUMP_MAJOR > PG_ZIEL )); then
            warn "Der Datenbank-Dump stammt von pg_dump ${DUMP_MAJOR:-unbekannt} und lässt sich nicht in PostgreSQL $PG_ZIEL einspielen."
            return 1
        fi
        echo "  Die Datenbank wird deshalb zwingend mit zurückgerollt. Der jetzige Bestand"
        printf "  bleibt unverändert unter data/postgres.pg%s-<Zeitpunkt> liegen.\n" "$PG_DATEN"
    fi

    # DB-Restore ist eine eigene Entscheidung, getrennt von der finalen
    # 'ROLLBACK'-Tippbestätigung weiter unten: die Frage sammelt den Intent
    # (Code+DB oder nur Code), die Tippbestätigung bleibt die einzige harte
    # Ausführungssperre.
    local DB_ROLLBACK="n"
    if $PG_WECHSEL; then
        DB_ROLLBACK="j"
    elif $HAT_DB_DUMP; then
        hr
        echo ""
        echo "  Dieses Backup enthält auch einen Datenbank-Dump vom Backup-Zeitpunkt."
        echo "  Standardmäßig wird die Datenbank MIT zurückgerollt, damit Code und Datenbank"
        echo "  zueinander passen – siehe die ausführliche Warnung weiter unten dazu, warum"
        echo "  Code ohne passende DB dauerhaft inkonsistente Daten erzeugen kann."
        echo "    • Ja (Standard): Alle Daten, die seit dem Backup (${SEL_TS}) angelegt wurden, gehen verloren."
        printf "    • Nein:          Datenbank bleibt auf dem aktuellen (neueren) Stand – Risiko für Code Version %s.\n" "$SEL_VER"
        echo ""
        local DB_CHOICE=""
        while [[ "$DB_CHOICE" != "j" && "$DB_CHOICE" != "J" && "$DB_CHOICE" != "n" && "$DB_CHOICE" != "N" ]]; do
            DB_CHOICE=$(prompt "Datenbank ebenfalls zurückrollen? [J/n]" "J")
        done
        if [[ "$DB_CHOICE" == "j" || "$DB_CHOICE" == "J" ]]; then
            DB_ROLLBACK="j"
        else
            # Abweichung vom sicheren Standard braucht eine zweite, bewusste
            # Bestätigung. Ohne sie faellt die Entscheidung auf den DB-Rollback
            # zurueck statt stillschweigend beim riskanteren Pfad zu bleiben.
            warn "Ohne DB-Rollback kann die Datenbank dauerhaft inkonsistent werden (Backfill-Lücken,"
            warn "künftige Updates können daran scheitern – Details in der Warnung weiter unten)."
            echo ""
            local DB_CHOICE2=""
            while [[ "$DB_CHOICE2" != "j" && "$DB_CHOICE2" != "J" && "$DB_CHOICE2" != "n" && "$DB_CHOICE2" != "N" ]]; do
                DB_CHOICE2=$(prompt "Wirklich OHNE Datenbank-Rollback fortfahren? [j/N]" "N")
            done
            if [[ "$DB_CHOICE2" == "j" || "$DB_CHOICE2" == "J" ]]; then
                DB_ROLLBACK="n"
            else
                DB_ROLLBACK="j"
                info "Datenbank wird doch mitgerollt."
            fi
        fi
    fi

    hr
    echo ""
    printf "  ${C_RED}${C_BOLD}WARNUNG: DATENVERLUST${C_RESET}\n"
    echo ""
    echo "  Folgendes wird unwiderruflich gelöscht / überschrieben:"
    echo "    • Der gesamte Quellcode der aktuell installierten Version"
    if [[ "$DB_ROLLBACK" == "j" ]]; then
        echo "    • Die gesamte aktuelle Datenbank (alle Einträge seit dem Backup!)"
        echo "    • Alle Dokumente, Einstellungen und Nutzerhistorie, die nach dem"
        printf "      Backup-Zeitpunkt (%s) angelegt wurden\n" "$SEL_TS"
    fi
    echo ""
    echo "  Wiederhergestellt wird:"
    printf "    • Quellcode und Konfiguration aus dem Backup (Version %s)\n" "$SEL_VER"
    if [[ "$DB_ROLLBACK" == "j" ]]; then
        echo "    • Datenbank wie zum Backup-Zeitpunkt"
    elif $HAT_DB_DUMP; then
        echo ""
        warn "    Datenbank bleibt UNVERÄNDERT auf dem aktuellen (neueren) Stand."
        local SCHEMA_HINWEIS=""
        if [[ "$AKTUELLE_VERSION" =~ ^[0-9]+\.[0-9]+\. && "$SEL_VER" =~ ^[0-9]+\.[0-9]+\. ]]; then
            local akt_mm="${AKTUELLE_VERSION%.*}" sel_mm="${SEL_VER%.*}"
            if [[ "$akt_mm" != "$sel_mm" ]]; then
                SCHEMA_HINWEIS=" (${AKTUELLE_VERSION} → ${SEL_VER}, unterschiedliche Minor-Version – Schema-Änderung wahrscheinlich)"
            fi
        fi
        warn "    GEFAHR FÜR DIE DATENINTEGRITÄT, nicht nur Kompatibilität: Neue Spalten werden bei ihrer"
        warn "    Einführung oft aus bestehenden Daten befüllt (Backfill). Der wiederhergestellte, ältere"
        warn "    Code (${SEL_VER}) kennt diese Spalten nicht und befüllt sie bei NEU angelegten Datensätzen"
        warn "    nicht mit – diese bleiben leer/inkonsistent und werden bei einem späteren erneuten Update"
        warn "    NICHT automatisch nachgeholt, wenn das Backfill nur einmalig lief. Schlimmstenfalls"
        warn "    verhindert das künftige Updates dauerhaft (z. B. wenn eine spätere Migration eine"
        warn "    NOT-NULL-Regel auf genau diese Spalte setzen will und an den Lücken scheitert)."
        warn "    DB-Stand: Version ${AKTUELLE_VERSION}${SCHEMA_HINWEIS}. Im Zweifel lieber 'Ja' bei der DB-Frage wählen."
    else
        warn "    Dieses Backup enthält KEINEN DB-Dump – Datenbank wird NICHT wiederhergestellt!"
    fi
    echo ""
    warn "Diese Aktion kann nicht rückgängig gemacht werden!"
    echo ""
    local CONFIRM=""
    read -rp "  Zur Bestätigung 'ROLLBACK' eingeben (Abbruch: Enter): " CONFIRM </dev/tty || tty_weg
    if [[ "$CONFIRM" != "ROLLBACK" ]]; then
        echo ""
        echo "  Abgebrochen."
        return 0
    fi

    hr
    echo ""
    info "Stoppe Docker-Stack..."
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    $DC down 2>/dev/null || true

    if $PG_WECHSEL; then
        local PG_ABLAGE
        PG_ABLAGE="$INSTALL_DIR/data/postgres.pg${PG_DATEN}-$(date '+%Y%m%d_%H%M%S')"
        info "Lege den Datenbestand von PostgreSQL $PG_DATEN beiseite: $PG_ABLAGE"
        if ! mv "$INSTALL_DIR/data/postgres" "$PG_ABLAGE" 2>/dev/null; then
            sudo mv "$INSTALL_DIR/data/postgres" "$PG_ABLAGE" \
                || error "data/postgres konnte nicht beiseitegelegt werden – Rollback gestoppt, Quellcode unverändert."
        fi
        # data/ gehört oft root. Fehlt das Verzeichnis trotzdem, legt Docker
        # es beim Start des Bind-Mounts selbst an.
        mkdir -p "$INSTALL_DIR/data/postgres" 2>/dev/null \
            || sudo mkdir -p "$INSTALL_DIR/data/postgres" 2>/dev/null || true
    fi

    info "Stelle Quellcode wieder her..."
    tar -xzf "$SELECTED/source.tar.gz" -C "$INSTALL_DIR"
    rollback_service_worker_absichern \
        || error "Rollback-sicherer Service Worker konnte nicht geschrieben werden."

    info "Stelle .env wieder her..."
    cp "$SELECTED/.env" "$INSTALL_DIR/.env"
    chmod 600 "$INSTALL_DIR/.env"

    if [[ "$DB_ROLLBACK" == "j" ]]; then
        local DB_USER DB_PW DB_NAME
        DB_USER=$(grep '^POSTGRES_USER='     "$INSTALL_DIR/.env" | cut -d'=' -f2- || echo "postbuch")
        DB_PW=$(grep  '^POSTGRES_PASSWORD=' "$INSTALL_DIR/.env" | cut -d'=' -f2-)
        DB_NAME=$(grep '^POSTGRES_DB='      "$INSTALL_DIR/.env" | cut -d'=' -f2- || echo "postbuch")
        [[ "$DB_USER" =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ ]] \
            || error "Ungültiger PostgreSQL-Nutzer in .env – DB-Rollback abgebrochen."
        [[ "$DB_NAME" =~ ^[A-Za-z_][A-Za-z0-9_]{0,62}$ \
           && "$DB_NAME" != "postgres" && "$DB_NAME" != "template0" && "$DB_NAME" != "template1" ]] \
            || error "Ungültiger/geschützter PostgreSQL-Datenbankname in .env – DB-Rollback abgebrochen."

        info "Starte PostgreSQL..."
        $DC up -d postgres

        info "Warte auf PostgreSQL..."
        # Über TCP: Ein frisch angelegter Cluster (Rollback über einen
        # PostgreSQL-Versionswechsel) läuft zuerst mit einem Init-Server, der nur
        # auf dem Socket lauscht und danach neu startet.
        local waited=0
        until docker_runtime exec postbuch-postgres \
                pg_isready -h 127.0.0.1 -U "$DB_USER" -q 2>/dev/null \
              || [[ $waited -ge 60 ]]; do
            sleep 2; waited=$((waited+2))
        done
        if [[ $waited -ge 60 ]]; then
            error "PostgreSQL nicht bereit – Rollback abgebrochen. Bitte $INSTALL_DIR manuell prüfen."
        fi

        info "Prüfe Datenbank-Dump..."
        gzip -t "$SELECTED/db.sql.gz" \
            || error "Datenbank-Dump ist beschädigt – bestehende Datenbank bleibt unverändert."

        # Ein Plain-SQL-Dump mit --clean kennt nur Objekte seines eigenen
        # Zeitpunkts. Neuere Tabellen/FKs können alte DROPs blockieren; psql
        # lief früher trotzdem bis zum Ende und meldete Exit 0. Für einen
        # echten Versionsrollback deshalb die Zieldatenbank vollständig neu
        # anlegen und den Dump atomar mit ON_ERROR_STOP importieren.
        info "Lege Zieldatenbank für den alten Stand frisch an..."
        docker_runtime exec postbuch-postgres env PGPASSWORD="$DB_PW" \
            dropdb -U "$DB_USER" --if-exists --force "$DB_NAME" \
            || error "Aktuelle Datenbank konnte nicht entfernt werden – Rollback gestoppt."
        docker_runtime exec postbuch-postgres env PGPASSWORD="$DB_PW" \
            createdb -U "$DB_USER" -O "$DB_USER" "$DB_NAME" \
            || error "Leere Zieldatenbank konnte nicht angelegt werden – Rollback gestoppt."

        if $PG_WECHSEL; then
            # Frischer Cluster: Der Dump vergibt Leserechte an die Backup-Rolle,
            # die sonst erst das Schema der App beim Start anlegt.
            docker_runtime exec postbuch-postgres env PGPASSWORD="$DB_PW" \
                psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" -q -c \
                "DO \$\$ BEGIN CREATE ROLE postbuch_backup NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END \$\$" \
                || error "Rolle postbuch_backup konnte nicht angelegt werden – Rollback gestoppt."
        fi

        info "Stelle Datenbank atomar wieder her..."
        if ! gunzip -c "$SELECTED/db.sql.gz" | \
            docker_runtime exec -i postbuch-postgres \
            env PGPASSWORD="$DB_PW" \
            psql -v ON_ERROR_STOP=1 --single-transaction \
                -U "$DB_USER" -d "$DB_NAME" -q; then
            error "Datenbank-Restore fehlgeschlagen; der Stack wird nicht mit gemischtem Schema gestartet."
        fi
        success "Datenbank wiederhergestellt."
    elif $HAT_DB_DUMP; then
        info "Datenbank bleibt auf Wunsch unverändert (DB-Dump im Backup vorhanden, aber nicht eingespielt)."
    else
        warn "Kein DB-Dump im Backup – Datenbank wird nicht verändert."
    fi

    # Safe-Mode auch beim Rollback anbieten (baut den wiederhergestellten
    # Quellcode neu – auf schwacher Hardware sonst OOM-gefaehrdet).
    detect_and_offer_safe_mode

    info "Starte Stack..."
    local ROLLBACK_DUCKDNS
    ROLLBACK_DUCKDNS=$(grep '^DUCKDNS_API_TOKEN=' "$INSTALL_DIR/.env" | cut -d'=' -f2- || true)
    if [[ -n "$ROLLBACK_DUCKDNS" ]]; then
        compose_up_build_all caddy
    else
        compose_up_build_all
    fi

    info "Warte, bis die App wieder antwortet..."
    if warte_auf_app_gesund; then
        success "App antwortet wieder."
    else
        warn "App antwortet nach dem Rollback nicht auf /api/health. Bitte 'docker compose logs app' pruefen –"
        warn "moeglicherweise passt der wiederhergestellte Code nicht zur aktuellen Datenbank (siehe Warnung oben)."
    fi

    hr
    echo ""
    printf "  ${C_GREEN}✓ Rollback abgeschlossen – Version %s wiederhergestellt.${C_RESET}\n" "$SEL_VER"
    echo ""
    hr
    echo ""
    exit 0
}

# ── Stack steuern: Start / Restart / Stop / Autostart (ohne Update) ──────────
# Laeuft, wie do_rollback und change_admin_password, bewusst vor SCHRITT 3:
# braucht kein Release, keinen Versionscheck — nur eine eigene
# Docker-Compose-Ermittlung (siehe do_rollback).
#
# "Autostart beim Boot" ist bewusst kein eigenes Config-Flag, sondern die
# native Docker-Restart-Policy (docker-compose.yml setzt ueberall
# "restart: unless-stopped"). "AUS" heisst technisch "no" und wird per
# "docker update --restart" live umgeschaltet, ohne docker-compose.yml
# anzufassen. Jedes Update ruft compose_recreate/compose_up_build_all auf,
# was Container aus docker-compose.yml neu erzeugt und die Policy dabei auf
# den Default "unless-stopped" (Autostart AN) zuruecksetzt — genau das ist
# der gewuenschte sichere Default.
stack_profile_args_ermitteln() {
    STACK_PROFILE_ARGS=()
    local duckdns_token=""
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        duckdns_token=$(grep '^DUCKDNS_API_TOKEN=' "$INSTALL_DIR/.env" 2>/dev/null | cut -d'=' -f2- || true)
    fi
    [[ -n "$duckdns_token" ]] && STACK_PROFILE_ARGS=(--profile caddy)
    # Ein --profile auf der Kommandozeile ersetzt COMPOSE_PROFILES aus der
    # .env. Die dort eingeschalteten Module (Scanner, Embedding, lokale KI)
    # müssen deshalb ausdrücklich mitgegeben werden, sonst blieben sie beim
    # Anhalten und Neustarten außen vor.
    if (( ${#STACK_PROFILE_ARGS[@]} )) && [[ -f "$INSTALL_DIR/.env" ]]; then
        local profile p
        profile=$(grep '^COMPOSE_PROFILES=' "$INSTALL_DIR/.env" 2>/dev/null | tail -n1 | cut -d'=' -f2- | tr -d "\"'" || true)
        for p in ${profile//,/ }; do
            [[ "$p" =~ ^[A-Za-z0-9_-]+$ && "$p" != caddy ]] && STACK_PROFILE_ARGS+=(--profile "$p")
        done
    fi
    return 0
}

stack_autostart_status() {
    docker_runtime inspect postbuch-app --format '{{.HostConfig.RestartPolicy.Name}}' 2>/dev/null || true
}

stack_autostart_umschalten() {
    local aktuell neu ids
    aktuell=$(stack_autostart_status)
    if [[ -z "$aktuell" ]]; then
        warn "Stack laeuft nicht – Autostart kann erst nach dem naechsten Start umgeschaltet werden."
        return 1
    fi
    if [[ "$aktuell" == "unless-stopped" ]]; then
        neu="no"
    else
        neu="unless-stopped"
    fi
    ids=$($DOCKER_COMPOSE "${STACK_PROFILE_ARGS[@]}" ps -q 2>/dev/null)
    if [[ -z "$ids" ]]; then
        warn "Kein laufender Container gefunden."
        return 1
    fi
    docker_runtime update --restart="$neu" $ids >/dev/null
    if [[ "$neu" == "unless-stopped" ]]; then
        success "Autostart beim Boot ist jetzt AN."
    else
        success "Autostart beim Boot ist jetzt AUS (gilt bis zum naechsten Update/Neu-Erstellen der Container)."
    fi
}

stack_steuerung_menu() {
    local DC="docker compose"
    if ! docker info &>/dev/null 2>&1; then
        DC="sudo docker compose"
    fi
    # compose_up_build_all/docker_runtime nutzen die globale Variable DOCKER_COMPOSE.
    DOCKER_COMPOSE="$DC"
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    stack_profile_args_ermitteln

    while true; do
        local status_autostart
        case "$(stack_autostart_status)" in
            unless-stopped) status_autostart="AN" ;;
            no)              status_autostart="AUS" ;;
            *)               status_autostart="unbekannt (Stack laeuft nicht)" ;;
        esac

        hr
        echo ""
        echo "  Docker-Stack steuern – $INSTALL_DIR"
        echo ""
        echo "    [1]  Start    – gesamten Stack starten"
        echo "    [2]  Restart  – gesamten Stack neu starten"
        echo "    [3]  Stop     – gesamten Stack anhalten"
        echo "    [4]  Autostart beim Boot umschalten (aktuell: $status_autostart)"
        echo "    [0]  Zurück"
        echo ""
        local WAHL=""
        read -rp "  Auswahl [0-4]: " WAHL </dev/tty || tty_weg
        echo ""
        case "$WAHL" in
            1)
                cuda_bestand_absichern || return 1
                stack_profile_args_ermitteln
                info "Starte den gesamten Docker-Stack..."
                # Vorhandene Container nur starten, nie ersetzen: PostgreSQL
                # wechselt Image und Datenbestand nur über install.sh-Updates.
                $DC "${STACK_PROFILE_ARGS[@]}" up -d --no-recreate
                ;;
            2)
                cuda_bestand_absichern || return 1
                stack_profile_args_ermitteln
                info "Starte den gesamten Docker-Stack neu..."
                $DC "${STACK_PROFILE_ARGS[@]}" restart
                ;;
            3)
                warn "Der Stack wird angehalten – die Web-Oberfläche ist danach nicht erreichbar."
                local BESTAETIGUNG=""
                read -rp "  Zur Bestätigung 'STOP' eingeben (Abbruch: Enter): " BESTAETIGUNG </dev/tty || tty_weg
                if [[ "$BESTAETIGUNG" == "STOP" ]]; then
                    info "Halte den gesamten Docker-Stack an..."
                    $DC "${STACK_PROFILE_ARGS[@]}" stop
                else
                    echo "  Abgebrochen."
                fi
                ;;
            4)
                stack_autostart_umschalten || true
                ;;
            0)
                return 0
                ;;
            *)
                warn "Ungültige Auswahl."
                ;;
        esac
        echo ""
    done
}

# ── Adminpasswort ändern (ohne Update) ────────────────────────────────────────
# Laeuft bewusst vor SCHRITT 3 (Docker-Compose-Ermittlung, Manifest/Download):
# braucht weder Release noch Versionscheck, nur den .env-Wert und einen
# Neustart des app-Containers, der APP_PASSWORD beim Start aus der .env liest.
change_admin_password() {
    hr
    echo ""
    echo "  ADMINPASSWORT ÄNDERN"
    echo ""
    echo "  Gilt für den Account 'admin'. Alle bestehenden Admin-Sitzungen werden"
    echo "  beim Neustart des app-Containers ungültig."
    echo ""
    local NEW_PW
    NEW_PW=$(prompt_password "Neues Admin-Passwort")

    upsert_env_value "$INSTALL_DIR/.env" "APP_PASSWORD" "$(env_single_quote "$NEW_PW")"

    local DC="docker compose"
    if ! docker info &>/dev/null 2>&1; then
        DC="sudo docker compose"
    fi

    hr
    echo ""
    info "Starte app-Container neu, damit das neue Passwort greift..."
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    $DC up -d --no-deps --force-recreate app

    hr
    echo ""
    success "Adminpasswort geändert."
    echo ""
    hr
    echo ""
}

# Caddyfile der Installation: „an“ = DuckDNS-TLS, „aus“ = kein TLS-Endpunkt.
# Die Ports kommen zur Laufzeit aus CADDY_HTTP_PORT/CADDY_HTTPS_PORT. Die
# Weiterleitung von HTTP steht ausdrücklich da: Caddys eigene lässt einen
# abweichenden HTTPS-Port weg, weil https_port nur den internen Port meint.
caddyfile_schreiben() { # $1 an|aus
    mkdir -p "$INSTALL_DIR/caddy"
    if [[ "$1" == an ]]; then
        cat > "$INSTALL_DIR/caddy/Caddyfile" <<'CADDYEOF'
{
    http_port {$CADDY_HTTP_PORT:80}
    https_port {$CADDY_HTTPS_PORT:443}
}
{env.DUCKDNS_DOMAIN} {
    tls {
        dns duckdns {env.DUCKDNS_API_TOKEN}
        resolvers 8.8.8.8 1.1.1.1
    }
    reverse_proxy web:80
}
http://{env.DUCKDNS_DOMAIN} {
    redir https://{host}:{$CADDY_HTTPS_PORT:443}{uri} 308
}
CADDYEOF
    else
        cat > "$INSTALL_DIR/caddy/Caddyfile" <<'CADDYEOF'
# Kein DuckDNS konfiguriert – kein TLS-Endpunkt aktiv.
# postbuch.net ist über http://localhost:<WEB_PORT aus der .env> erreichbar.
# Trage DUCKDNS_API_TOKEN und DUCKDNS_DOMAIN in die .env ein und starte neu,
# um automatisches HTTPS zu aktivieren.
CADDYEOF
    fi
    chmod 600 "$INSTALL_DIR/caddy/Caddyfile"
}

# Stellt die Ports einer bestehenden Installation um: .env, Caddyfile, die
# Basisadresse (wenn sie den bisherigen Port enthält) und die betroffenen
# Container. Ohne Schalter fragt es jeden Port mit dem bisherigen Wert ab.
ports_umstellen() {
    local env="$INSTALL_DIR/.env" mit_caddy=false alt_web alt_http alt_https url neu_url=""
    grep -q '^DUCKDNS_API_TOKEN=.' "$env" 2>/dev/null && mit_caddy=true
    alt_web=$(web_port)
    alt_http=$(env_port CADDY_HTTP_PORT 80)
    alt_https=$(env_port CADDY_HTTPS_PORT 443)
    WEB_PORT_WAHL="${OPT_WEB_PORT:-$alt_web}"
    HTTP_PORT_WAHL="${OPT_HTTP_PORT:-$alt_http}"
    HTTPS_PORT_WAHL="${OPT_HTTPS_PORT:-$alt_https}"

    hr
    echo ""
    echo "  PORTS ÄNDERN"
    echo ""
    if [[ -z "$OPT_WEB_PORT$OPT_HTTP_PORT$OPT_HTTPS_PORT" ]] && ! $OPT_NON_INTERACTIVE; then
        local eingabe
        while true; do
            eingabe=$(prompt "Port der Weboberfläche" "$WEB_PORT_WAHL")
            port_gueltig "$eingabe" && break
            warn "Bitte eine Zahl von 1 bis 65535 eingeben."
        done
        WEB_PORT_WAHL="$eingabe"
        if $mit_caddy; then
            while true; do
                eingabe=$(prompt "Port für HTTPS" "$HTTPS_PORT_WAHL")
                port_gueltig "$eingabe" && break
                warn "Bitte eine Zahl von 1 bis 65535 eingeben."
            done
            HTTPS_PORT_WAHL="$eingabe"
            while true; do
                eingabe=$(prompt "Port für HTTP (leitet auf HTTPS weiter)" "$HTTP_PORT_WAHL")
                port_gueltig "$eingabe" && break
                warn "Bitte eine Zahl von 1 bis 65535 eingeben."
            done
            HTTP_PORT_WAHL="$eingabe"
        fi
    fi
    if $mit_caddy; then
        waehle_port HTTPS_PORT_WAHL "HTTPS" --https-port 8443
        waehle_port HTTP_PORT_WAHL "HTTP" --http-port 8080 "$HTTPS_PORT_WAHL"
        waehle_port WEB_PORT_WAHL "die Weboberfläche" --web-port 3421 "$HTTPS_PORT_WAHL" "$HTTP_PORT_WAHL"
    else
        waehle_port WEB_PORT_WAHL "die Weboberfläche" --web-port 3421
    fi
    if [[ "$WEB_PORT_WAHL" == "$alt_web" && "$HTTP_PORT_WAHL" == "$alt_http" && "$HTTPS_PORT_WAHL" == "$alt_https" ]]; then
        info "Die Ports bleiben unverändert."
        return 0
    fi

    upsert_env_value "$env" WEB_PORT "$WEB_PORT_WAHL"
    upsert_env_value "$env" CADDY_HTTP_PORT "$HTTP_PORT_WAHL"
    upsert_env_value "$env" CADDY_HTTPS_PORT "$HTTPS_PORT_WAHL"

    # Die Basisadresse folgt dem Port nur, wenn sie ihn selbst trägt: eine
    # eigene Adresse (Reverse-Proxy, anderer Name) bleibt unangetastet.
    url=$(grep '^APP_BASE_URL=' "$env" | tail -n1 | cut -d= -f2- || true)
    if [[ "$url" =~ ^http://([A-Za-z0-9.-]+):${alt_web}/?$ ]]; then
        neu_url="http://${BASH_REMATCH[1]}:$WEB_PORT_WAHL"
    elif $mit_caddy && [[ "$url" =~ ^https://([A-Za-z0-9.-]+)(:${alt_https})?/?$ ]]; then
        [[ "$alt_https" == 443 || -n "${BASH_REMATCH[2]}" ]] \
            && neu_url="https://${BASH_REMATCH[1]}$(port_suffix "$HTTPS_PORT_WAHL" 443)"
    fi

    local DC="docker compose"
    docker info &>/dev/null 2>&1 || DC="sudo docker compose"
    DOCKER_COMPOSE="$DC"
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    if [[ -n "$neu_url" && "$neu_url" != "$url" ]]; then
        upsert_env_value "$env" APP_BASE_URL "$neu_url"
        grep -q '^ONEDRIVE_REDIRECT_URI=' "$env" \
            && upsert_env_value "$env" ONEDRIVE_REDIRECT_URI "$neu_url/api/onedrive-auth/callback"
        local db_user db_name
        db_user=$(grep '^POSTGRES_USER=' "$env" | tail -n1 | cut -d= -f2- || true)
        db_name=$(grep '^POSTGRES_DB=' "$env" | tail -n1 | cut -d= -f2- || true)
        $DC exec -T postgres psql -U "${db_user:-postbuch}" -d "${db_name:-postbuch}" -v ON_ERROR_STOP=1 -q \
            -c "INSERT INTO postbuch._settings (key,value) VALUES ('app_host',to_jsonb('$neu_url'::text)) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value,updated_at=now()" \
            </dev/null >/dev/null || warn "Basisadresse in der Datenbank nicht umgestellt – bitte in den Einstellungen prüfen."
        info "Basisadresse: $neu_url"
    fi
    $mit_caddy && caddyfile_schreiben an

    info "Starte die betroffenen Container neu..."
    $DC up -d --no-deps --force-recreate app web
    if $mit_caddy; then
        $DC --profile caddy up -d --no-deps --force-recreate caddy
    fi
    echo ""
    success "Ports umgestellt: Weboberfläche $WEB_PORT_WAHL$($mit_caddy && echo ", HTTP $HTTP_PORT_WAHL, HTTPS $HTTPS_PORT_WAHL")."
    echo "  Zugriff von diesem Gerät:   http://localhost:$WEB_PORT_WAHL"
    [[ -n "$neu_url" ]] && echo "  Deine Adresse:              $neu_url"
    if ist_wsl 2>/dev/null; then
        echo ""
        echo "  Windows: Die Freigabe für andere Geräte im Heimnetz passt der Installationsbefehl"
        echo "  in PowerShell an – gestartet von dort geschieht das gleich im Anschluss."
    fi
    echo ""
}

# ── Backup-Rückfrage ───────────────────────────────────────────────────────────
ask_restore_backup() {
    echo "" >&2
    echo "  ┌─ Backup einspielen (optional) ─────────────────────────────────────┐" >&2
    echo "  │ Falls du Daten aus einer bestehenden Instanz übernehmen möchtest,  │" >&2
    echo "  │ kannst du ein Backup (.pgdump.gz) über die Web-UI einspielen.      │" >&2
    echo "  └────────────────────────────────────────────────────────────────────┘" >&2
    local answer=""
    while [[ "$answer" != "j" && "$answer" != "J" && "$answer" != "n" && "$answer" != "N" ]]; do
        read -rp "  Backup einspielen? [j/n]: " answer </dev/tty || tty_weg
    done
    [[ "$answer" == "j" || "$answer" == "J" ]] && echo "true" || echo "false"
}

# Erstinstallation: Datei und Backup-Passwort gleich im Fragenblock, damit
# das Einspielen nach dem Start ohne Rückfrage läuft. Ohne Datei oder bei
# einem Fehler übernimmt wie bisher die Seite /setup/restore im Browser.
# Andere Pfade (Clean-Neuinstallation) fragen weiter erst nach dem Start.
RESTORE_VORAB_ERLAUBT=false
RESTORE_VORAB=false
RESTORE_PFAD=""
RESTORE_PW=""
RESTORE_VERSCHLUESSELT=false
RESTORE_BROWSER=false
restore_vorab_erfragen() {
    $RESTORE_VORAB_ERLAUBT || return 0
    [[ -r /dev/tty ]] || return 0
    RESTORE_VORAB=true; RESTORE_PFAD=""; RESTORE_PW=""; RESTORE_VERSCHLUESSELT=false
    RESTORE_BROWSER=false
    local datei=""
    if [[ -n "$LOKAL_ABLAGE_SICHERUNG" ]]; then
        # Die Sicherung aus dem weiterverwendeten Ablageordner bietet der
        # Server nach dem Start selbst an; hier nur ihr Passwort.
        datei="$LOKAL_ABLAGE_SICHERUNG"
    else
        echo ""
        echo "  Die Sicherung wird nach dem Start gleich vom Installer eingespielt."
        echo "  Pfad zur Datei (.pgdump.gz), unter Windows z. B. C:\\Users\\…\\postbuch_….pgdump.gz."
        while true; do
            datei=$(prompt "Pfad (leer = später im Browser hochladen)" "")
            datei=$(pfad_eingabe_bereinigen "$datei")
            [[ -z "$datei" ]] && { RESTORE_BROWSER=true; return 0; }
            if ist_wsl 2>/dev/null && [[ "$datei" =~ ^[A-Za-z]:\\ ]]; then
                datei=$(wslpath -u "$datei" 2>/dev/null || printf '%s' "$datei")
            fi
            [[ -f "$datei" && -r "$datei" ]] && break
            warn "Datei nicht gefunden oder nicht lesbar: $datei"
        done
        RESTORE_PFAD="$datei"
    fi
    if [[ "$(od -An -tx1 -N2 "$datei" 2>/dev/null | tr -d ' \n')" != 1f8b ]]; then
        RESTORE_VERSCHLUESSELT=true
        RESTORE_PW=$(prompt_secret "Backup-Passwort (leer = später im Browser)")
        [[ -z "$RESTORE_PW" ]] && RESTORE_BROWSER=true
    fi
    return 0
}

# Eingegebenen Pfad bereinigen: Leerraum außen und ein umschließendes Paar
# Anführungszeichen weg. Der Windows-Explorer („Als Pfad kopieren“) liefert
# Pfade in "…"; erst danach erkennt die Prüfung auf C:\ den Windows-Pfad.
pfad_eingabe_bereinigen() {
    local p="$1"
    p="${p#"${p%%[![:space:]]*}"}"; p="${p%"${p##*[![:space:]]}"}"
    if [[ ${#p} -ge 2 && ( ( "${p:0:1}" == '"' && "${p: -1}" == '"' ) || ( "${p:0:1}" == "'" && "${p: -1}" == "'" ) ) ]]; then
        p="${p:1:${#p}-2}"
    fi
    printf '%s' "$p"
}

# Markierung für den Setup-Restore. Stammt die Sicherung aus einem
# weiterverwendeten Ablageordner, steht ihr Pfad relativ zum Ordner darin;
# /setup/restore bietet sie dann direkt zum Einspielen an.
restore_markierung_schreiben() {
    local datei="$INSTALL_DIR/data/scan_buffer/.setup_restore_pending" rel=""
    if [[ -n "$LOKAL_ABLAGE_SICHERUNG" && -n "$LOKAL_ABLAGE_DIR" \
          && "$LOKAL_ABLAGE_SICHERUNG" == "${LOKAL_ABLAGE_DIR%/}/"* ]]; then
        rel="${LOKAL_ABLAGE_SICHERUNG#"${LOKAL_ABLAGE_DIR%/}/"}"
    fi
    if [[ -n "$rel" ]]; then
        printf 'sicherung=%s\n' "$rel" > "$datei"
    else
        : > "$datei"
    fi
}

# ── Sicherung gleich im Installer einspielen ──────────────────────────────────
# Benutzt dieselben Endpunkte wie die Seite /setup/restore (Adminpasswort aus
# der .env, Backup-Passwort per verdeckter Eingabe). Passwörter gehen nur über
# eine curl-Konfiguration auf stdin, nie über die Befehlszeile. Rückgabe 0 =
# eingespielt, 1 = der Browser übernimmt (leere Eingabe, Fehler, kein Terminal).
url_kodieren() {
    local s="$1" i c aus=""
    local LC_ALL=C
    for ((i = 0; i < ${#s}; i++)); do
        c="${s:i:1}"
        case "$c" in
            [A-Za-z0-9.~_-]) aus+="$c" ;;
            *) aus+=$(printf '%%%02X' "'$c") ;;
        esac
    done
    printf '%s' "$aus"
}

curl_cfg_wert() { # Wert für eine curl-Konfigurationszeile in Anführungszeichen
    local v="${1//\\/\\\\}"
    printf '"%s"' "${v//\"/\\\"}"
}

json_feld() { # $1 JSON-Text $2 Feldname (nur einfache Werte)
    printf '%s' "$1" | sed -n "s/.*\"$2\":\(\"\([^\"]*\)\"\|\([a-z0-9.]*\)\).*/\2\3/p" | head -n1
}

restore_im_installer() {
    local flag="$INSTALL_DIR/data/scan_buffer/.setup_restore_pending"
    [[ -f "$flag" ]] || return 1
    # Vorab erfragt: keine Rückfrage mehr, jeder Fehler führt in den Browser.
    if $RESTORE_VORAB; then
        $RESTORE_BROWSER && return 1
    else
        [[ -r /dev/tty ]] || return 1
    fi
    local basis="http://localhost:$(web_port)" admin_pw vorschlag="" pfad="" ziel antwort code fehler
    local bpw="" verschluesselt=false tmp
    admin_pw=$(grep -m1 '^APP_PASSWORD=' "$INSTALL_DIR/.env" 2>/dev/null | cut -d= -f2-)
    admin_pw="${admin_pw#\'}"; admin_pw="${admin_pw%\'}"
    [[ -n "$admin_pw" ]] || return 1

    echo ""
    if $RESTORE_VORAB && [[ -n "$RESTORE_PFAD" ]]; then
        vorschlag=""
    elif vorschlag=$(curl -sf --max-time 20 "$basis/setup/restore/vorschlag" 2>/dev/null) && [[ -n "$vorschlag" ]]; then
        echo "  Gefundene Sicherung: $(json_feld "$vorschlag" name)"
        echo "  Stand: $(json_feld "$vorschlag" geaendertAm | sed 's/T/ /; s/\..*//') (UTC)"
        if ! $RESTORE_VORAB; then
            local wahl
            wahl=$(prompt "Diese Sicherung einspielen? (n = andere Datei angeben) [J/n]" "J")
            [[ "${wahl,,}" == n* ]] && vorschlag=""
        fi
    fi
    if [[ -n "$vorschlag" ]]; then
        ziel="$basis/setup/restore/vorschlag"
        [[ "$(json_feld "$vorschlag" verschluesselt)" == true ]] && verschluesselt=true
    elif $RESTORE_VORAB; then
        pfad="$RESTORE_PFAD"
        [[ -n "$pfad" && -f "$pfad" && -r "$pfad" ]] || return 1
        ziel="$basis/setup/restore"
        $RESTORE_VERSCHLUESSELT && verschluesselt=true
    else
        echo "  Die Sicherung kann gleich hier eingespielt werden."
        echo "  Pfad zur Datei (.pgdump.gz), unter Windows z. B. C:\\Users\\…\\postbuch_….pgdump.gz."
        while true; do
            pfad=$(prompt "Pfad (leer = später im Browser hochladen)" "")
            pfad=$(pfad_eingabe_bereinigen "$pfad")
            [[ -z "$pfad" ]] && return 1
            if ist_wsl 2>/dev/null && [[ "$pfad" =~ ^[A-Za-z]:\\ ]]; then
                pfad=$(wslpath -u "$pfad" 2>/dev/null || printf '%s' "$pfad")
            fi
            [[ -f "$pfad" && -r "$pfad" ]] && break
            warn "Datei nicht gefunden oder nicht lesbar: $pfad"
        done
        ziel="$basis/setup/restore"
        [[ "$(od -An -tx1 -N2 "$pfad" 2>/dev/null | tr -d ' \n')" != 1f8b ]] && verschluesselt=true
    fi

    tmp=$(mktemp) || return 1
    # Beliebig viele Versuche; abbrechen lässt sich mit einer leeren Eingabe.
    # Die Bremse gegen Durchprobieren sitzt im Server (429).
    while true; do
        if $RESTORE_VORAB; then
            # Genau ein Versuch mit dem vorab genannten Passwort.
            if $verschluesselt; then
                [[ -n "$bpw" ]] && { rm -f "$tmp"; return 1; }
                bpw="$RESTORE_PW"
                [[ -z "$bpw" ]] && { rm -f "$tmp"; return 1; }
            fi
        elif $verschluesselt; then
            bpw=$(prompt_secret "Backup-Passwort (leer = später im Browser)")
            [[ -z "$bpw" ]] && { rm -f "$tmp"; return 1; }
        fi
        info "Spiele die Sicherung ein, das dauert je nach Größe bis zu einigen Minuten ..."
        code=$( {
            printf 'header = %s\n' "$(curl_cfg_wert "X-Admin-Password: $admin_pw")"
            # Als if, nicht als &&: Ohne Passwort endete der Block sonst mit 1,
            # und pipefail machte aus einer erfolgreichen 200 ein „HTTP 000“.
            if [[ -n "$bpw" ]]; then
                printf 'header = %s\n' "$(curl_cfg_wert "X-Backup-Passwort: $(url_kodieren "$bpw")")"
            fi
          } | if [[ -n "$pfad" ]]; then
                curl -s --max-time 1800 -K - -o "$tmp" -w '%{http_code}' -X POST \
                    -H 'Content-Type: application/octet-stream' \
                    -H "X-Filename: $(url_kodieren "$(basename "$pfad")")" \
                    --data-binary "@$pfad" "$ziel"
              else
                curl -s --max-time 1800 -K - -o "$tmp" -w '%{http_code}' -X POST "$ziel"
              fi ) || code=000
        antwort=$(cat "$tmp" 2>/dev/null)
        fehler=$(json_feld "$antwort" error)
        case "$code:$(json_feld "$antwort" code)" in
            200:*)
                rm -f "$tmp"
                info "Sicherung eingespielt. postbuch.net startet neu ..."
                local i=0
                sleep 3
                while (( i < 180 )); do
                    curl -sf --max-time 5 "$basis/api/health" >/dev/null 2>&1 && break
                    sleep 3; i=$((i + 3))
                done
                success "Die Sicherung ist eingespielt. Anmelden mit deinem Adminpasswort."
                return 0 ;;
            409:PASSWORT_ERFORDERLICH)
                verschluesselt=true; continue ;;
            401:BACKUP_PASSWORT_FALSCH)
                warn "${fehler:-Backup-Passwort ist falsch.}"
                $RESTORE_VORAB && { warn "Weiter im Browser."; rm -f "$tmp"; return 1; }
                continue ;;
            429:*)
                $RESTORE_VORAB && { warn "${fehler:-Zu viele Versuche.} Weiter im Browser."; rm -f "$tmp"; return 1; }
                warn "${fehler:-Zu viele Versuche.} Kurz warten, dann erneut eingeben."
                continue ;;
            *)
                warn "Einspielen hier nicht möglich (${fehler:-HTTP $code}). Weiter im Browser."
                rm -f "$tmp"
                return 1 ;;
        esac
    done
}

# ── Warten bis App bereit, dann Restore-URL anzeigen ──────────────────────────
wait_and_show_restore_url() {
    local lan_ip="$1"
    local basis_url="${2:-}"
    info "Warte auf App-Start..."
    local i=0
    while [[ $i -lt 120 ]]; do
        if curl -sf "http://localhost:$(web_port)/api/health" > /dev/null 2>&1; then
            break
        fi
        sleep 2
        i=$((i + 2))
    done
    if restore_im_installer; then
        echo ""
        return 0
    fi
    echo ""
    # Unter Windows öffnet install.ps1 die Seite gleich im Browser; dort gilt
    # localhost. Ein Server ohne Bildschirm braucht die Heimnetz-Adresse.
    if [[ -n "$lan_ip" ]] && ! ist_wsl 2>/dev/null && ! web_nur_lokal; then
        printf "  ${C_BOLD}${C_CYAN}➜  Backup einspielen:${C_RESET}  http://$lan_ip:$(web_port)/setup/restore\n"
    else
        printf "  ${C_BOLD}${C_CYAN}➜  Backup einspielen:${C_RESET}  http://localhost:$(web_port)/setup/restore\n"
    fi
    # Die Domain kommt zusaetzlich, nicht anstelle der lokalen Adresse: Das
    # Zertifikat ueber DuckDNS steht direkt nach dem Start evtl. noch nicht.
    if [[ "$basis_url" == https://* ]]; then
        printf "  ${C_BOLD}${C_CYAN}➜  Ueber deine Domain:${C_RESET}   $basis_url/setup/restore\n"
    fi
    echo ""
    if ist_wsl 2>/dev/null; then
        echo "  Die Seite öffnet sich gleich im Browser und führt durch das Einspielen."
    else
        echo "  Öffne den Link im Browser. Das Script beendet sich jetzt."
        echo "  Die Seite führt dich durch den Backup-Upload."
    fi
    if [[ -n "$LOKAL_ABLAGE_SICHERUNG" ]]; then
        local datei="$LOKAL_ABLAGE_SICHERUNG"
        ist_wsl && [[ "$datei" == /mnt/[a-z]/* ]] && datei=$(wslpath -w "$datei" 2>/dev/null || printf '%s' "$datei")
        echo ""
        echo "  Die Seite bietet die Sicherung aus deinem Ablageordner direkt an:"
        echo "  $datei"
    fi
}

# ══════════════════════════════════════════════════════════════════════════════
# KOMPLETT LOKAL (Ablage und KI auf diesem Rechner)
# ══════════════════════════════════════════════════════════════════════════════
# Die Prüfungen (Pfadregeln, GPU-Erkennung, Modellstufen) kommen aus
# scripts/postbuch-hostconfig.sh – derselben Bibliothek, die der Host-Agent
# später für Umzüge und das Einschalten der lokalen KI benutzt. So gelten im
# Installer und in der Oberfläche dieselben Regeln.
LOKAL_ABLAGE=false
LOKAL_KI=false
LOKAL_CUDA_ZUSTIMMUNG=""
LOKAL_ABLAGE_DIR=""
LOKAL_ABLAGE_ANZEIGE=""
LOKAL_ABLAGE_SICHERUNG=""   # Sicherung aus einer weiterverwendeten Ablage
LOKAL_ABLAGE_HOCHLADEN=false # weiterverwendete Ablage, Sicherung kommt per Upload
LOKAL_ABLAGE_NEU=""          # oberster noch anzulegender Teil des Ablagepfads

# $1 optional: Verzeichnis mit dem Release (vor dem Kopieren die Stage).
lokal_bibliothek() {
    local quelle="${1:-$INSTALL_DIR}"
    [[ "${DOCKER_COMPOSE:-}" == sudo\ * ]] && DOCKER_ART=sudo
    declare -F hostconfig_ablage_syntax >/dev/null && return 0
    [[ -r "$quelle/scripts/postbuch-hostconfig.sh" ]] || return 1
    # shellcheck source=../scripts/postbuch-hostconfig.sh
    source "$quelle/scripts/postbuch-hostconfig.sh"
}

# Eigene Prüfung statt der aus der Bibliothek: Beim Entfernen ist sie nicht geladen.
ist_wsl() { grep -qi microsoft /proc/sys/kernel/osrelease 2>/dev/null; }

# Frühere Installationen konnten das CUDA-Image ohne Zustimmungsvermerk nutzen.
# Modell und Einstellungen bleiben für das Wiedereinschalten erhalten.
cuda_bestand_absichern() {
    lokal_bibliothek || return 0
    declare -F hostconfig_cuda_konfiguriert >/dev/null || return 0
    hostconfig_cuda_konfiguriert "$INSTALL_DIR" || return 0
    hostconfig_cuda_akzeptiert "$INSTALL_DIR" && return 0
    local cf profile
    cf=":$(hostconfig_env_lesen "$INSTALL_DIR/.env" COMPOSE_FILE):"
    profile=",$(hostconfig_profile_lesen "$INSTALL_DIR/.env"),"
    $DOCKER_COMPOSE --profile lokalki stop llm || return 1
    profile="${profile/,lokalki,/,}"
    profile="${profile#,}"; profile="${profile%,}"
    upsert_env_value "$INSTALL_DIR/.env" COMPOSE_PROFILES "$profile" || return 1
    cf="${cf/:docker-compose.gpu.yml:/:}"
    cf="${cf#:}"; cf="${cf%:}"
    upsert_env_value "$INSTALL_DIR/.env" COMPOSE_FILE "$cf" || return 1
    warn "CUDA wartet auf Zustimmung. Wähle im Installer „NVIDIA-Grafikkarte einrichten“."
}

cuda_zustimmung_einholen() {
    local antwort
    panel "NVIDIA CUDA für die lokale KI" "Für die Grafikkarte lädt postbuch.net ein llama.cpp-Image mit NVIDIA CUDA 12.8.1.
Für Download und Nutzung gelten die Bedingungen von NVIDIA:
  https://developer.download.nvidia.com/licenses/NVIDIA_Deep_Learning_Container_License.pdf
  https://docs.nvidia.com/cuda/archive/12.8.1/eula/index.html
Mit ‚ja‘ akzeptierst du diese Bedingungen und erlaubst den Download und die
Nutzung von CUDA. Bei Bedarf installiert postbuch.net das NVIDIA Container Toolkit."
    antwort=$(prompt "NVIDIA-Bedingungen akzeptieren und CUDA nutzen? 'ja' eingeben" "nein")
    [[ "${antwort,,}" == ja ]]
}

# Adresse dieses Rechners im Heimnetz oder nichts. Unter WSL nur im
# gespiegelten Netz (install.ps1 stellt es ein): Im NAT-Modus wäre die erste
# Adresse die interne der WSL-VM, die kein anderes Gerät erreicht.
heimnetz_ip() {
    if ist_wsl 2>/dev/null && [[ "$(wslinfo --networking-mode 2>/dev/null)" != mirrored ]]; then
        return 0
    fi
    hostname -I 2>/dev/null | awk '{print $1}'
}

# ── Ports ────────────────────────────────────────────────────────────────────
# Drei Host-Ports gehören zu einer Instanz: Weboberfläche (WEB_PORT) und, mit
# DuckDNS, Caddy für HTTP und HTTPS (CADDY_HTTP_PORT, CADDY_HTTPS_PORT). Jede
# freie, paarweise verschiedene Kombination ist zulässig.
WEB_PORT_WAHL=3420
HTTP_PORT_WAHL=80
HTTPS_PORT_WAHL=443

port_gueltig() { [[ "$1" =~ ^[0-9]{1,5}$ ]] && (( 10#$1 >= 1 && 10#$1 <= 65535 )); }

# Wert aus der .env der Installation, sonst der Standard.
env_port() { # $1 Schlüssel $2 Standard
    local v
    v=$(grep "^$1=" "$INSTALL_DIR/.env" 2>/dev/null | tail -n1 | cut -d= -f2- || true)
    if port_gueltig "$v"; then echo "$v"; else echo "$2"; fi
}
web_port() { env_port WEB_PORT 3420; }

# 0, wenn die Weboberfläche nur an diesen Rechner gebunden ist („nur noch über
# HTTPS erreichbar“). Dann gibt es keine Heimnetz-Adresse auf dem Web-Port.
web_nur_lokal() {
    [[ -f "$INSTALL_DIR/.env" ]] || return 1
    grep -Eq "^WEB_BIND=[\"']?127\.0\.0\.1[\"']?[[:space:]]*$" "$INSTALL_DIR/.env"
}

# Sicherheitsnetz für „nur über HTTPS“: Antwortet die HTTPS-Adresse am Ende
# der Installation nicht (Zertifikat nicht geholt, Port belegt, DuckDNS
# falsch), wäre die Oberfläche im Heimnetz gar nicht erreichbar. Dann öffnet
# der Installer Port 3420 wieder und sagt das. Geprüft wird über den Rechner
# selbst (--resolve), damit Router-Eigenheiten wie DNS-Rebind-Schutz das
# Ergebnis nicht verfälschen; das Zertifikat muss gültig sein.
https_zugang_absichern() {
    web_nur_lokal || return 0
    local url domain port i=0
    url=$(grep '^APP_BASE_URL=' "$INSTALL_DIR/.env" 2>/dev/null | cut -d'=' -f2- | tr -d "\"'")
    [[ "$url" == https://* ]] || return 0
    domain=${url#https://}; domain=${domain%%/*}; domain=${domain%%:*}
    port=$(env_port CADDY_HTTPS_PORT 443)
    info "Pruefe, ob https://$domain antwortet (bis zu drei Minuten) ..."
    while (( i < 180 )); do
        if curl -s -o /dev/null --max-time 10 --resolve "$domain:$port:127.0.0.1" \
            "https://$domain:$port/" 2>/dev/null; then
            success "HTTPS antwortet. Die Oberflaeche bleibt nur ueber https://$domain erreichbar."
            return 0
        fi
        sleep 5
        i=$((i + 15))
    done
    warn "https://$domain antwortet nicht. Die Oberflaeche wird wieder im Heimnetz geoeffnet."
    if lokal_bibliothek && ( cd "$INSTALL_DIR" && hostconfig_env_setzen "$INSTALL_DIR/.env" WEB_BIND '' \
        && hostconfig_web_neu_erstellen ) >/dev/null 2>&1; then
        rm -f -- "$INSTALL_DIR/.env.hostconfig.bak"
        info "Sobald HTTPS laeuft, laesst es sich unter Einstellungen → Allgemein → Erreichbarkeit wieder schliessen."
    else
        warn "Wiederoeffnen fehlgeschlagen. Notausgang: $INSTALL_DIR/scripts/zugang-heimnetz-oeffnen.sh"
    fi
}

# „:8443“ für einen abweichenden Port, leer für den Standard des Schemas.
port_suffix() { [[ "$1" == "$2" ]] || echo ":$1"; }

# 0, wenn ein fremder Prozess auf dem Port lauscht. Ports, die der eigene Stack
# schon veröffentlicht, gelten als frei: eine Neuinstallation über eine
# laufende Instanz gibt sie beim Neustart selbst frei.
port_belegt() { # $1 Port
    local p="$1" hex
    if docker_runtime ps --format '{{.Names}} {{.Ports}}' 2>/dev/null \
        | grep -E '^postbuch-(web|caddy) ' | grep -qF ":$p->"; then
        return 1
    fi
    if command -v ss >/dev/null 2>&1; then
        [[ -n "$(ss -Hltnu "sport = :$p" 2>/dev/null)" ]]
        return
    fi
    hex=$(printf ':%04X' "$p")
    awk -v h="$hex" '$2 ~ h"$" && ($4 == "0A" || $4 == "07") { f = 1 } END { exit !f }' \
        /proc/net/tcp /proc/net/tcp6 /proc/net/udp /proc/net/udp6 2>/dev/null
}

# Nächster freier Port ab $1, der keinem der übrigen Argumente gleicht.
freier_port() { # $1 Start, $2… vergebene Ports
    local p="$1"; shift
    while (( p <= 65535 )); do
        if ! port_belegt "$p" && [[ " $* " != *" $p "* ]]; then echo "$p"; return 0; fi
        p=$((p + 1))
    done
    return 1
}

# Wählt einen Port für $1 (Variablenname): Vorgabe prüfen, bei Belegung oder
# Doppelung nachfragen. Ohne Rückfragen endet der Lauf mit einem Hinweis auf
# den Schalter.
waehle_port() { # $1 Variable $2 Zweck $3 Schalter $4 Startwert für Vorschläge, $5… übrige Ports
    local var="$1" zweck="$2" schalter="$3" start="$4"; shift 4
    local p="${!var}" grund vorschlag
    while true; do
        grund=""
        if [[ " $* " == *" $p "* ]]; then
            grund="ist schon für einen anderen Dienst dieser Installation vorgesehen"
        elif port_belegt "$p"; then
            grund="ist auf diesem Rechner schon belegt"
        fi
        [[ -z "$grund" ]] && break
        vorschlag=$(freier_port "$start" "$@") || vorschlag=""
        if $OPT_NON_INTERACTIVE; then
            error "Port $p ($zweck) $grund. Anderen Port mit $schalter=<n> angeben${vorschlag:+, z. B. $schalter=$vorschlag}."
        fi
        warn "Port $p ($zweck) $grund."
        p=$(prompt "Anderer Port für $zweck" "$vorschlag")
        port_gueltig "$p" || { warn "Bitte eine Zahl von 1 bis 65535 eingeben."; p="${!var}"; }
    done
    printf -v "$var" '%s' "$p"
}

# Legt die Ports einer neuen Installation fest: Schalter, sonst Standard; mit
# Caddy ($1 = true) auch HTTP und HTTPS.
ports_festlegen() { # $1 true|false
    WEB_PORT_WAHL="${OPT_WEB_PORT:-3420}"
    HTTP_PORT_WAHL="${OPT_HTTP_PORT:-80}"
    HTTPS_PORT_WAHL="${OPT_HTTPS_PORT:-443}"
    if [[ "$1" == true ]]; then
        waehle_port HTTPS_PORT_WAHL "HTTPS" --https-port 8443
        waehle_port HTTP_PORT_WAHL "HTTP" --http-port 8080 "$HTTPS_PORT_WAHL"
        waehle_port WEB_PORT_WAHL "die Weboberfläche" --web-port 3421 "$HTTPS_PORT_WAHL" "$HTTP_PORT_WAHL"
        info "Ports: Weboberfläche $WEB_PORT_WAHL, HTTP $HTTP_PORT_WAHL, HTTPS $HTTPS_PORT_WAHL"
    else
        waehle_port WEB_PORT_WAHL "die Weboberfläche" --web-port 3421
        info "Port der Weboberfläche: $WEB_PORT_WAHL"
    fi
}

# Unter WSL im gespiegelten Netz kommen Aufrufe von http://localhost:<WEB_PORT> am
# Windows-PC mit Absender 127.0.0.1 an. Docker leitet sie per DNAT an den
# Container weiter, dessen Antwort ginge an seinen eigenen Loopback. Wie Docker
# selbst ohne Userland-Proxy maskiert der Dienst Verkehr mit lokaler
# Absenderadresse zu den Docker-Brücken und erlaubt dort route_localnet, damit
# die zurückübersetzte Antwort an 127.0.0.1 nicht als ungültig verworfen wird
# (auch für Brücken, die später entstehen: default). Als Dienst, weil WSL
# Regeln und Kernel-Einstellungen bei jedem Start verliert.
WSL_LOOPBACK_DIENST=/etc/systemd/system/postbuch-wsl-loopback.service
wsl_loopback_dienst_einrichten() {
    ist_wsl 2>/dev/null || return 0
    command -v systemctl >/dev/null 2>&1 || return 0
    local SUDO="" ipt
    [[ $(id -u) -ne 0 ]] && SUDO="sudo"
    ipt=$(command -v iptables) || { warn "iptables fehlt – Zugriff über localhost am PC ggf. eingeschränkt."; return 0; }
    local regel="POSTROUTING -o br-+ -m addrtype --src-type LOCAL -j MASQUERADE"
    local inhalt="[Unit]
Description=postbuch.net: Zugriff über localhost am Windows-PC (WSL, gespiegeltes Netz)
After=docker.service
PartOf=docker.service

[Service]
Type=oneshot
RemainAfterExit=yes
ExecStart=/bin/sh -c 'sysctl -qw net.ipv4.conf.default.route_localnet=1; echo 1 | tee /proc/sys/net/ipv4/conf/br-*/route_localnet >/dev/null 2>&1; $ipt -t nat -C $regel 2>/dev/null || $ipt -t nat -I $regel'
ExecStop=-/bin/sh -c 'sysctl -qw net.ipv4.conf.default.route_localnet=0; $ipt -t nat -D $regel'

[Install]
WantedBy=docker.service"
    if [[ "$($SUDO cat "$WSL_LOOPBACK_DIENST" 2>/dev/null)" != "$inhalt" ]]; then
        printf '%s\n' "$inhalt" | $SUDO tee "$WSL_LOOPBACK_DIENST" >/dev/null
        $SUDO systemctl daemon-reload >/dev/null 2>&1 || true
    fi
    $SUDO systemctl enable postbuch-wsl-loopback.service >/dev/null 2>&1 || true
    $SUDO systemctl restart postbuch-wsl-loopback.service >/dev/null 2>&1 \
        || warn "Regel für den Zugriff über localhost am PC ließ sich nicht setzen."
}

wsl_loopback_dienst_entfernen() {
    [[ -f "$WSL_LOOPBACK_DIENST" ]] || return 0
    local SUDO=""
    [[ $(id -u) -ne 0 ]] && SUDO="sudo"
    $SUDO systemctl disable --now postbuch-wsl-loopback.service >/dev/null 2>&1 || true
    $SUDO rm -f "$WSL_LOOPBACK_DIENST"
    $SUDO systemctl daemon-reload >/dev/null 2>&1 || true
}

# install.ps1 ermittelt den Ordner unter Windows und reicht ihn per WSLENV
# als Datenwert weiter. wslpath ist ein Linux-Werkzeug und braucht kein Interop.
windows_dokumente_ordner() {
    local win="${POSTBUCH_WINDOWS_DOKUMENTE:-}"
    [[ "$win" =~ ^[A-Za-z]:\\ ]] || return 1
    wslpath -u "$win" 2>/dev/null
}

# Freier Platz in Bytes am (nächsten vorhandenen) Ort eines Pfades.
freier_platz_bytes() {
    local p="$1"
    while [[ ! -d "$p" && "$p" != / ]]; do p=$(dirname -- "$p"); done
    df -PB1 -- "$p" 2>/dev/null | awk 'NR==2 {print $4}'
}

nvidia_toolkit_installieren() {
    command -v apt-get >/dev/null 2>&1 || { warn "Automatisch geht das nur mit apt. Anleitung: https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html"; return 1; }
    local SUDO=""
    [[ $(id -u) -ne 0 ]] && SUDO="sudo"
    info "Installiere das NVIDIA Container Toolkit aus dem signierten Paket-Repository von NVIDIA..."
    $SUDO apt-get update && $SUDO apt-get install -y --no-install-recommends ca-certificates curl gnupg2 || return 1
    curl -fsSL https://nvidia.github.io/libnvidia-container/gpgkey \
        | $SUDO gpg --batch --yes --dearmor -o /usr/share/keyrings/nvidia-container-toolkit-keyring.gpg || return 1
    curl -fsSL https://nvidia.github.io/libnvidia-container/stable/deb/nvidia-container-toolkit.list \
        | sed 's#deb https://#deb [signed-by=/usr/share/keyrings/nvidia-container-toolkit-keyring.gpg] https://#g' \
        | $SUDO tee /etc/apt/sources.list.d/nvidia-container-toolkit.list >/dev/null || return 1
    $SUDO apt-get update && $SUDO apt-get install -y nvidia-container-toolkit || return 1
    $SUDO nvidia-ctk runtime configure --runtime=docker || return 1
    $SUDO systemctl restart docker || return 1
    success "NVIDIA Container Toolkit eingerichtet."
}

cuda_nachruesten() {
    local gpu
    if ! lokal_bibliothek || ! declare -F hostconfig_cuda_akzeptiert >/dev/null; then
        error "Aktualisiere zuerst postbuch.net."
    fi
    if ! hostconfig_docker info >/dev/null 2>&1 && [[ "$(id -u)" != 0 ]]; then
        DOCKER_ART=sudo
    fi
    gpu=$(hostconfig_gpu_erkennen) || error "Keine NVIDIA-Grafikkarte erkannt."
    if ! hostconfig_cuda_akzeptiert "$INSTALL_DIR"; then
        cuda_zustimmung_einholen || return 0
        if ! upsert_env_value "$INSTALL_DIR/.env" POSTBUCH_CUDA_ZUSTIMMUNG "$HOSTCONFIG_CUDA_LIZENZ"; then
            error "Die CUDA-Zustimmung konnte nicht gespeichert werden."
        fi
    fi
    if [[ "${gpu##*|}" != true ]]; then
        nvidia_toolkit_installieren || error "Das NVIDIA Container Toolkit konnte nicht eingerichtet werden."
    fi
    success "CUDA ist freigegeben. Schalte die lokale KI unter Einstellungen → KI → Lokale KI ein."
    info "Läuft die lokale KI bereits auf dem Prozessor, schalte sie unter Einstellungen → Stack aus und wieder ein."
}

# Liegt ein (Linux-)Pfad in einem OneDrive-Ordner („OneDrive“ bzw.
# „OneDrive - <Organisation>“)? Dann synchronisiert Windows ihn in die Cloud.
ist_onedrive_pfad() {
    [[ "$1/" =~ /OneDrive(\ -\ [^/]+)?/ ]]
}

# Neueste Sicherung (.pgdump.gz) einer früheren Ablage: automatische direkt in
# `_backup`, selbst ausgelöste in `_backup/user` (auch die vor einer
# Deinstallation) – direkt im Ablageordner oder unter einem Wurzelordner
# darin (z. B. „postbuch“). Die Dateinamen tragen einen sortierbaren Zeitstempel.
lokal_ablage_neueste_sicherung() {
    local d="$1" f name beste="" bester=""
    for f in "$d"/_backup/postbuch_*.pgdump.gz "$d"/_backup/user/postbuch_*.pgdump.gz \
             "$d"/*/_backup/postbuch_*.pgdump.gz "$d"/*/_backup/user/postbuch_*.pgdump.gz; do
        [[ -f "$f" && ! -L "$f" ]] || continue
        name=$(basename -- "$f")
        [[ "$name" > "$bester" ]] && { bester="$name"; beste="$f"; }
    done
    printf '%s' "$beste"
}

# Erster freier Name „<eingabe> 1“, „<eingabe> 2“, … neben einem belegten
# Ordner (frei = nicht vorhanden oder leer). Ausgabe in der Schreibweise der Eingabe.
lokal_ablage_freier_name() {
    local eingabe="$1" pfad="$2" n=1
    eingabe="${eingabe%[/\\]}"; pfad="${pfad%/}"
    while [[ -L "$pfad $n" ]] || [[ -e "$pfad $n" && -n "$(ls -A -- "$pfad $n" 2>/dev/null)" ]]; do
        n=$((n + 1))
    done
    printf '%s %s' "$eingabe" "$n"
}

# Fragt den Ablageordner ab, prüft ihn mit den Regeln des Host-Agenten und legt
# ihn an. Setzt LOKAL_ABLAGE_DIR (Linux-Pfad) und LOKAL_ABLAGE_ANZEIGE.
lokal_ablage_dialog() {
    local vorschlag profil="" eingabe pfad neu ausweich="" sicherung antwort schreibprobe vorhanden
    local besitzer_uid
    LOKAL_ABLAGE_SICHERUNG=""
    LOKAL_ABLAGE_HOCHLADEN=false
    # Bei der Erstinstallation gibt es das Installationsverzeichnis noch nicht;
    # sein künftiger Besitzer steht aber schon fest.
    besitzer_uid=$(stat -c %u -- "$INSTALL_DIR" 2>/dev/null) || besitzer_uid="${INSTALL_BESITZER%%:*}"
    # Nie im Installationsverzeichnis: Eine Deinstallation löscht es ganz.
    # Vorschlag im Benutzerverzeichnis des Besitzers der Installation (wie die Regel).
    vorschlag=$(getent passwd "$besitzer_uid" 2>/dev/null | cut -d: -f6)
    if [[ "$vorschlag" == /?* && "$vorschlag" != /root ]]; then
        vorschlag="$vorschlag/postbuch.net-Ablage"
    else
        vorschlag=""
    fi
    # Unter WSL nur Windows-Ordner; ohne erkannten Dokumente-Ordner kein Vorschlag.
    ist_wsl && vorschlag=""
    if ist_wsl && profil=$(windows_dokumente_ordner); then
        vorschlag="$(wslpath -w "$profil" 2>/dev/null)\\postbuch.net"
        if ist_onedrive_pfad "$profil"; then
            # Gleichwertiger Ort außerhalb von OneDrive: das Benutzerprofil darüber.
            ausweich=$(wslpath -w "$(printf '%s/' "$profil" | sed -E 's#/OneDrive( - [^/]+)?/.*##')" 2>/dev/null)
            [[ -n "$ausweich" ]] && ausweich="$ausweich\\postbuch.net"
        fi
    fi
    echo ""
    echo "  Die Originale liegen als normale Dateien in einem Ordner auf diesem Rechner."
    ist_wsl && echo "  Ein Windows-Ordner (z. B. C:\\Users\\name\\…) ist im Explorer direkt sichtbar."
    echo "  Vorgeschlagen ist der Ordner unten; jeder andere geeignete Ordner geht genauso."
    if [[ -n "$profil" ]] && ist_onedrive_pfad "$profil"; then
        # shellcheck disable=SC1111  # deutsche Anführungszeichen
        panel "Dokumente liegt in OneDrive" "Dein Ordner „Dokumente“ wird mit OneDrive synchronisiert. Die Ablage
landet dann ebenfalls in der Microsoft-Cloud. Soll sie nur auf diesem
Rechner liegen, gib einen Ordner außerhalb von OneDrive an$( [[ -n "$ausweich" ]] && printf ',\nzum Beispiel %s' "$ausweich")."
    fi
    while true; do
        eingabe=$(prompt "Ablageordner" "$vorschlag")
        eingabe=$(pfad_eingabe_bereinigen "$eingabe")
        if ! pfad=$(hostconfig_ablage_pfad_lesen "$(printf '%s' "$eingabe" | base64 -w0)"); then
            warn "Ungültiger Pfad. Erlaubt sind absolute Pfade ohne \$ # \" ' \` und ohne versteckte Ordner."
            continue
        fi
        if ! hostconfig_ablage_erlaubt "$pfad" "$INSTALL_DIR" "$INSTALL_DIR/data/modelle" "$besitzer_uid"; then
            if ist_wsl; then
                warn "Dieser Ort ist nicht erlaubt. Geeignet sind Windows-Ordner unter C:\\Users\\<name> oder auf einem weiteren Laufwerk – ein Ordner in der Linux-Umgebung würde bei einer Deinstallation mitgelöscht."
            else
                warn "Dieser Ort ist nicht erlaubt. Geeignet sind Ordner im eigenen Benutzerverzeichnis oder auf einem weiteren Laufwerk, nicht aber im Installationsverzeichnis."
            fi
            continue
        fi
        if ist_wsl && ! mountpoint -q -- "${pfad:0:6}"; then
            warn "Das Windows-Laufwerk von $eingabe ist nicht eingebunden. Wähle einen Ordner auf einem verfügbaren Laufwerk."
            continue
        fi
        if [[ -e "$pfad" && ( ! -d "$pfad" || -L "$pfad" ) ]]; then
            warn "$eingabe ist kein Ordner."; continue
        fi
        if [[ -d "$pfad" ]] && [[ -n "$(ls -A -- "$pfad" 2>/dev/null)" ]]; then
            # Eine frühere Ablage (z. B. nach einer Deinstallation) lässt sich
            # nur zusammen mit ihrer Datenbank weiterverwenden: Die Ablage führt
            # ein Verzeichnis ihrer Dateien in der Datenbank. Deshalb mit der
            # neuesten Sicherung daraus – sonst ein neuer Ordner daneben.
            sicherung=$(lokal_ablage_neueste_sicherung "$pfad")
            antwort=""
            if [[ -n "$sicherung" ]]; then
                echo ""
                echo "  In $eingabe liegt eine frühere postbuch.net-Ablage."
                echo "  Neueste Sicherung darin: $(basename -- "$sicherung")"
                antwort=$(prompt "Diesen Ordner weiterverwenden und die neueste Sicherung daraus einspielen? [J/n]" "J")
                if [[ "${antwort,,}" != n* ]]; then
                    LOKAL_ABLAGE_SICHERUNG="$sicherung"
                else
                    sicherung=""
                fi
            fi
            # Ohne Sicherung darin: weiterverwenden geht nur zusammen mit einer
            # Sicherung derselben Ablage von anderswo (Upload im Browser).
            if [[ -z "$sicherung" && -z "$antwort" ]]; then
                echo ""
                echo "  In $eingabe liegen schon Dateien, aber keine postbuch.net-Sicherung."
                echo "  1) Neuen Ordner daneben anlegen"
                echo "  2) Diesen Ordner weiterverwenden – nach dem Start spiele ich im Browser"
                echo "     eine Sicherung ein, die zu dieser Ablage gehört"
                antwort=$(prompt "Auswahl [1/2]" "1")
                [[ "$antwort" == 2 ]] && { LOKAL_ABLAGE_HOCHLADEN=true; sicherung="hochladen"; }
            fi
            if [[ -z "$sicherung" ]]; then
                vorschlag=$(lokal_ablage_freier_name "$eingabe" "$pfad")
                warn "$eingabe ist nicht leer. Vorgeschlagen ist ein neuer Ordner daneben."
                echo "  Den alten Ordner bitte bei Bedarf selbst bereinigen – postbuch.net löscht ihn nicht."
                continue
            fi
        fi
        # Angelegt wird erst nach der Zusammenfassung (lokal_ablage_anlegen).
        # Hier nur prüfen, am vorhandenen Teil des Pfads: keine Verknüpfung,
        # und postbuch.net darf dort schreiben (Probe legt nichts dauerhaft an).
        neu=""
        [[ -e "$pfad" ]] || neu="$pfad"
        [[ -n "$neu" ]] && while [[ ! -e "$(dirname -- "$neu")" ]]; do neu=$(dirname -- "$neu"); done
        vorhanden="$pfad"
        [[ -n "$neu" ]] && vorhanden=$(dirname -- "$neu")
        if [[ ! -d "$vorhanden" ]] || ! hostconfig_ablage_kanonisch "$vorhanden"; then
            warn "$eingabe enthält eine Verknüpfung. Bitte den echten Ordner angeben."; continue
        fi
        if ! schreibprobe=$(mktemp -- "$vorhanden/.postbuch-schreibprobe.XXXXXX" 2>/dev/null) ||
           ! rm -- "$schreibprobe" 2>/dev/null; then
            warn "In $eingabe kann postbuch.net nicht schreiben. Bitte einen anderen Ordner wählen."; continue
        fi
        break
    done
    LOKAL_ABLAGE_NEU="$neu"
    ist_onedrive_pfad "$pfad" && warn "Dieser Ordner liegt in OneDrive und wird in die Cloud synchronisiert."
    LOKAL_ABLAGE_DIR="$pfad"
    LOKAL_ABLAGE_ANZEIGE="$pfad"
    ist_wsl && [[ "$pfad" == /mnt/[a-z]/* ]] && LOKAL_ABLAGE_ANZEIGE=$(wslpath -w "$pfad" 2>/dev/null || printf '%s' "$pfad")
    success "Ablage: $LOKAL_ABLAGE_ANZEIGE"
    panel "Sicherung" "Originale und automatische Sicherung liegen auf derselben Platte.
Fällt sie aus, sind beide weg. Kopiere den Ablageordner regelmäßig auf ein
anderes Laufwerk oder richte im Assistenten eine externe Sicherung ein."
}

# Legt den im Dialog geprüften Ablageordner an (nach der Zusammenfassung).
# Mehrfacher Aufruf schadet nicht. Scheitert es, bricht der Lauf ab, bevor
# etwas im Installationsverzeichnis liegt.
lokal_ablage_anlegen() {
    local pfad="$LOKAL_ABLAGE_DIR"
    [[ -n "$pfad" ]] || error "Kein Ablageordner festgelegt."
    mkdir -p -- "$pfad" 2>/dev/null || error "Der Ablageordner $LOKAL_ABLAGE_ANZEIGE lässt sich nicht anlegen."
    hostconfig_ablage_kanonisch "$pfad" \
        || error "Der Ablageordner $LOKAL_ABLAGE_ANZEIGE enthält eine Verknüpfung. Abgebrochen, nichts installiert."
    # Als root angelegte Ordner gehören dem Besitzer der Installation –
    # ohne Verknüpfungen zu folgen, falls jemand zwischendurch eine einschiebt.
    if [[ -n "$LOKAL_ABLAGE_NEU" && -e "$LOKAL_ABLAGE_NEU" && $(id -u) -eq 0 && -n "${INSTALL_BESITZER:-}" ]]; then
        find -P "$LOKAL_ABLAGE_NEU" -xdev -exec chown -h "$INSTALL_BESITZER" -- {} + 2>/dev/null || true
    fi
    LOKAL_ABLAGE_NEU=""
}

# ── Eignung für „Komplett lokal“ ─────────────────────────────────────────────
# Angeboten wird „Komplett lokal“ nur, wenn die lokale KI hier laufen kann.
# Unter Windows reicht install.ps1 Werte herein, die WSL selbst nicht kennt –
# als Umgebungsvariablen (WSLENV), damit ältere install.sh sie ignorieren:
#   POSTBUCH_WINDOWS_RAM_MIB     Arbeitsspeicher des ganzen PCs
#   POSTBUCH_WSL_SPEICHER_FREI   1, wenn die .wslconfig keine memory-Grenze hat
#   POSTBUCH_WINDOWS_FREI_BYTES  freier Platz auf dem Laufwerk der WSL-Instanz
# Reicht der Speicher erst, wenn WSL mehr bekommt, endet der Installer nach
# Zustimmung mit Exit-Code 75 und einer Übergabedatei. install.ps1 setzt dann
# die Grenze, startet WSL neu und ruft ihn erneut auf. Das geschieht nur vor
# dem Kopieren der Erstinstallation; es bleibt also nichts halb liegen.
LOKAL_UEBERGABE_EXIT=75
LOKAL_UEBERGABE_DATEI=/root/.postbuch-installer-uebergabe
LOKAL_UEBERGABE_ERLAUBT=false
LOKAL_BETRIEBSART=""          # lokal|klassisch, sobald entschieden
LOKAL_VORGABE_LOKAL=false     # aus der Übergabedatei: Betriebsart 1 vorschlagen
LOKAL_VORGABE_CUDA=""         # ja|nein: NVIDIA-Frage schon beantwortet
LOKAL_VORGABE_LANGSAM=false   # langsame Stufe schon bestätigt
LOKAL_VORGABE_MODELL=""       # gemma|glimmer: Modellfrage schon beantwortet
LOKAL_QUELLE=""               # Verzeichnis mit den Modell-Manifesten
LOKAL_MODELL_WAHL=""          # gewähltes Modell für POSTBUCH_LOKALKI_WAHL
LOKAL_TOOLKIT_FEHLT=false     # Toolkit-Einrichtung in diesem Lauf gescheitert
LK_GPU_VRAM=""; LK_GPU_NAME=""; LK_GPU_BEREIT=false
LK_WEG=""; LK_GRUND=""; LK_WSL_GB=0; LK_BEDARF=0

# Mindest-Arbeitsspeicher der gewählten Stufe in GB (dezimal, wie im Manifest).
lk_ram_gb() { printf '%s' $(( (${LK_RAM:-0} * 1048576 + 500000000) / 1000000000 )); }

zahl_oder_leer() { [[ "$1" =~ ^[0-9]{1,15}$ ]] && printf '%s' "$1"; return 0; }

lokal_gpu_lesen() {
    local gpu
    LK_GPU_VRAM=""; LK_GPU_NAME=""; LK_GPU_BEREIT=false
    gpu=$(hostconfig_gpu_erkennen) || return 0
    LK_GPU_VRAM="${gpu%%|*}"; LK_GPU_NAME="${gpu#*|}"; LK_GPU_NAME="${LK_GPU_NAME%|*}"
    LK_GPU_BEREIT="${gpu##*|}"
}

# Kann die Grafikkarte in diesem Lauf noch nutzbar werden? Nicht nach einem
# Nein zu den NVIDIA-Bedingungen und nicht ohne Weg zum Container Toolkit.
lokal_gpu_moeglich() {
    [[ -n "$LK_GPU_VRAM" && "$LOKAL_VORGABE_CUDA" != nein ]] || return 1
    [[ "$LK_GPU_BEREIT" == true ]] && return 0
    ! $LOKAL_TOOLKIT_FEHLT && command -v apt-get >/dev/null 2>&1
}

# Ein Nein zu NVIDIA gilt nur für den einen Versuch: Wer danach wieder
# „Komplett lokal“ wählt, wird erneut gefragt. Nur aus betriebsart_dialog
# aufrufen; setzt dessen lokale Variable cuda_abgelehnt für den Menühinweis.
lokal_cuda_nein_vergessen() {
    [[ "$LOKAL_VORGABE_CUDA" == nein ]] || return 0
    cuda_abgelehnt=true; LOKAL_VORGABE_CUDA=""
}

# $1 nutzbarer Grafikspeicher in MiB oder leer. Setzt LK_WEG (ok|wsl-mehr|nein),
# LK_GRUND (Satz für den Nutzer, nur bei nein), LK_WSL_GB und LK_BEDARF (Bytes).
# Dieselben Grenzen wie hostconfig_lokalki_speicher_pruefen und install.ps1.
lokalki_bewerten() {
    local vram="$1" ram rc=0 frei frei_win d gesamt_win noetig
    LK_WEG=nein; LK_GRUND=""; LK_WSL_GB=0; LK_BEDARF=0
    if ! hostconfig_lokalki_stufe "$vram"; then
        LK_GRUND="Für diese Ausstattung gibt es keine passende Stufe des Modells."
        return 0
    fi
    while IFS='|' read -r _ _ _ d _; do (( LK_BEDARF += d )); done < <(hostconfig_lokalki_stufe_dateien)
    # Unter WSL zählt der Platz auf dem Windows-Laufwerk: Die virtuelle Platte
    # der Instanz meldet weit mehr, als sie wachsen kann.
    frei=$(freier_platz_bytes "$INSTALL_DIR/data/modelle")
    if ist_wsl; then
        frei_win=$(zahl_oder_leer "${POSTBUCH_WINDOWS_FREI_BYTES:-}")
        if [[ -n "$frei_win" ]] && { ! [[ "$frei" =~ ^[0-9]+$ ]] || (( frei_win < frei )); }; then
            frei="$frei_win"
        fi
    fi
    # Bei der Erstinstallation kommt die Grundinstallation dazu.
    local basis=0
    [[ -e "$INSTALL_DIR/docker-compose.yml" ]] || basis=$(( BASIS_DOCKER_BYTES + BASIS_DATEN_BYTES + BASIS_RESERVE_BYTES ))
    if [[ "$frei" =~ ^[0-9]+$ ]] && (( frei < LK_BEDARF + HOSTCONFIG_LOKALKI_RESERVE_BYTES + basis )); then
        LK_GRUND="Zu wenig freier Platz: Das Modell braucht rund $(( LK_BEDARF / 1024 ** 3 + 1 )) GB plus 5 GB Reserve$( (( basis > 0 )) && printf ', postbuch.net selbst rund %s GB' "$(gb_aufrunden "$basis")"), frei sind $(( frei / 1024 ** 3 )) GB."
        return 0
    fi
    ram=$(hostconfig_ram_mib) || ram=0
    hostconfig_lokalki_speicher_pruefen || rc=$?
    # 5 = zu wenig; 1 = nicht ermittelbar, dann nicht sperren.
    if (( rc != 5 )); then LK_WEG=ok; return 0; fi
    gesamt_win=$(zahl_oder_leer "${POSTBUCH_WINDOWS_RAM_MIB:-}")
    if $LOKAL_UEBERGABE_ERLAUBT && ist_wsl && [[ "${POSTBUCH_WSL_SPEICHER_FREI:-}" == 1 && -n "$gesamt_win" ]]; then
        # Wie install.ps1: Mindestbedarf der Stufe plus 512 MiB für den Kern.
        noetig=$(( (LK_RAM + 512 + 1023) / 1024 ))
        if (( gesamt_win - noetig * 1024 >= 8192 && noetig * 1024 > ram )); then
            LK_WEG=wsl-mehr; LK_WSL_GB=$noetig
            return 0
        fi
    fi
    LK_GRUND="Der Arbeitsspeicher beträgt rund $(( (ram + 512) / 1024 )) GB; die lokale KI braucht $( [[ "$LK_GPU" == ja ]] && echo "mit dieser Grafikkarte" || echo "ohne NVIDIA-Grafikkarte") mindestens $(lk_ram_gb) GB."
    if ist_wsl && [[ -n "$gesamt_win" ]]; then
        if [[ "${POSTBUCH_WSL_SPEICHER_FREI:-}" != 1 ]]; then
            LK_GRUND+=" In der .wslconfig ist der Speicher für WSL begrenzt; dieser Eintrag bleibt, wie er ist."
        elif $LOKAL_UEBERGABE_ERLAUBT; then
            LK_GRUND+=" Auch mit mehr Speicher für WSL reicht der PC nicht, denn Windows muss mindestens 8 GB behalten."
        fi
    fi
}

# Übergabedatei für install.ps1 (nur unter WSL): Speichergrenze und die schon
# gegebenen Antworten, damit der zweite Lauf nicht noch einmal fragt.
lokal_uebergabe_schreiben() {
    local tmp
    tmp=$(mktemp "$LOKAL_UEBERGABE_DATEI.XXXXXX") || return 1
    if ! printf 'wsl_speicher_gb=%s\nbetriebsart=lokal\ncuda=%s\nlangsam=ja\nmodell=%s\n' \
            "$LK_WSL_GB" "${LOKAL_VORGABE_CUDA:-nein}" "$LK_WAHL" > "$tmp"; then
        rm -f -- "$tmp"; return 1
    fi
    mv -f -- "$tmp" "$LOKAL_UEBERGABE_DATEI"
}

lokal_uebergabe_lesen() {
    local f="$LOKAL_UEBERGABE_DATEI" k v
    ist_wsl && [[ -f "$f" && ! -L "$f" ]] || return 0
    while IFS='=' read -r k v; do
        case "$k=$v" in
            betriebsart=lokal) LOKAL_VORGABE_LOKAL=true ;;
            cuda=ja|cuda=nein) LOKAL_VORGABE_CUDA="$v" ;;
            langsam=ja) LOKAL_VORGABE_LANGSAM=true ;;
            modell=gemma|modell=glimmer) LOKAL_VORGABE_MODELL="$v" ;;
        esac
    done < "$f"
    rm -f -- "$f"
}

# WSL mehr Arbeitsspeicher geben lassen. Bei Ja endet der Installer hier mit
# Exit-Code 75; install.ps1 übernimmt. 1 = abgelehnt, zurück zur Betriebsart.
lokal_wsl_speicher_anbieten() {
    local antwort jetzt gesamt
    jetzt=$(hostconfig_ram_mib) || jetzt=0
    gesamt=$(zahl_oder_leer "${POSTBUCH_WINDOWS_RAM_MIB:-}")
    panel "Mehr Arbeitsspeicher für WSL" "WSL darf bisher rund $(( (jetzt + 512) / 1024 )) von $(( ${gesamt:-0} / 1024 )) GB Arbeitsspeicher nutzen.
Das reicht nicht für die lokale KI (mindestens $(lk_ram_gb) GB).
Mit einer Grenze von $LK_WSL_GB GB ginge es; Windows behält dann mindestens $(( ${gesamt:-0} / 1024 - LK_WSL_GB )) GB.
Belegt wird der Speicher nur, solange WSL ihn braucht.

ACHTUNG: Die Grenze steht in der .wslconfig und gilt für ALLE WSL-Umgebungen
auf diesem PC (z. B. Ubuntu oder Docker Desktop), nicht nur für postbuch.net.
Beim Deinstallieren von postbuch.net wird der Eintrag wieder entfernt.

Bei Ja stellt der Windows-Installer die Grenze um, startet WSL neu und setzt
die Einrichtung danach von selbst fort."
    antwort=$(prompt "WSL bis zu $LK_WSL_GB GB Arbeitsspeicher geben? [j/n]" "n")
    if [[ ! "$antwort" =~ ^[jJ] ]]; then
        info "Unverändert. Ohne mehr Speicher lässt sich die lokale KI nicht einrichten."
        return 1
    fi
    lokal_uebergabe_schreiben || { warn "Die Übergabe an den Windows-Installer ließ sich nicht schreiben."; return 1; }
    info "Weiter geht es im Windows-Installer."
    exit "$LOKAL_UEBERGABE_EXIT"
}

# Modell der lokalen KI. Gefragt wird nur, wenn beide auf diesem Rechner laufen;
# sonst bleibt es bei dem, das geht. Setzt das Manifest (LK_*) und LK_WEG auf
# das gewählte Modell. $1 nutzbarer Grafikspeicher in MiB oder leer.
lokal_modell_waehlen() {
    local vram="$1" wahl weg_gemma gb_glimmer gb_gemma mehr=""
    hostconfig_lokalki_manifest "$LOKAL_QUELLE" gemma || return 1
    lokalki_bewerten "$vram"; weg_gemma="$LK_WEG"; gb_gemma=$(gb_aufrunden "$LK_BEDARF")
    # Ältere oder beschädigte Release-Bäume: ohne zweites Manifest gilt Gemma.
    if hostconfig_lokalki_manifest "$LOKAL_QUELLE" glimmer; then
        lokalki_bewerten "$vram"; gb_glimmer=$(gb_aufrunden "$LK_BEDARF")
        if [[ "$LK_WEG" != nein ]]; then
            [[ "$weg_gemma" == nein ]] && return 0
            if [[ "$LOKAL_VORGABE_MODELL" == glimmer ]]; then return 0; fi
            if [[ -z "$LOKAL_VORGABE_MODELL" ]]; then
                [[ "$LK_WEG" == wsl-mehr && "$weg_gemma" == ok ]] && mehr="
   Dafür braucht WSL mehr Arbeitsspeicher; der Installer fragt danach."
                panel "Welches Modell soll deine Dokumente lesen?" "1) Glimmer 1.5 (empfohlen): gute Leseleistung, aber langsam.
   etwa 5 bis 15 Minuten je Dokument, Download rund $gb_glimmer GB.$mehr
2) Gemma 4 12B: schnell, aber nur Basisleistung mit mehr Lesefehlern.
   etwa 1 bis 3 Minuten je Dokument, Download rund $gb_gemma GB.

Wechseln lässt sich später unter Einstellungen → KI → Lokale KI."
                while true; do
                    wahl=$(prompt "Modell [1/2]" "1")
                    [[ "$wahl" == 1 || "$wahl" == 2 ]] && break
                done
                [[ "$wahl" == 1 ]] && return 0
            fi
        fi
    fi
    hostconfig_lokalki_manifest "$LOKAL_QUELLE" gemma || return 1
    lokalki_bewerten "$vram"
}

# Die lokale KI in fester Reihenfolge: NVIDIA-Bedingungen und Toolkit, danach
# Speicher und Platz mit dem tatsächlich nutzbaren Grafikspeicher, dann das
# Tempo, zuletzt (falls nötig) mehr Speicher für WSL.
# 0 = LOKAL_KI=true; 1 = nicht möglich oder abgelehnt, zurück zur Betriebsart.
lokal_ki_dialog() {
    local vram="" antwort extrem=false
    if lokal_gpu_moeglich; then
        info "Grafikkarte: $LK_GPU_NAME ($(( LK_GPU_VRAM / 1024 )) GB)"
        if [[ "$LOKAL_CUDA_ZUSTIMMUNG" == "$HOSTCONFIG_CUDA_LIZENZ" || "$LOKAL_VORGABE_CUDA" == ja ]] \
           || cuda_zustimmung_einholen; then
            LOKAL_CUDA_ZUSTIMMUNG="$HOSTCONFIG_CUDA_LIZENZ"; LOKAL_VORGABE_CUDA=ja
            if [[ "$LK_GPU_BEREIT" != true ]]; then
                if nvidia_toolkit_installieren; then lokal_gpu_lesen; else LOKAL_TOOLKIT_FEHLT=true; fi
            fi
            if [[ "$LK_GPU_BEREIT" == true ]]; then
                vram="$LK_GPU_VRAM"
            else
                LOKAL_TOOLKIT_FEHLT=true
                warn "Das NVIDIA Container Toolkit fehlt; die Grafikkarte bleibt ungenutzt. Ich prüfe, ob es ohne sie reicht."
            fi
        else
            LOKAL_CUDA_ZUSTIMMUNG=""; LOKAL_VORGABE_CUDA=nein
            info "Ohne Zustimmung bleibt die Grafikkarte ungenutzt. Ich prüfe, ob es ohne sie reicht."
            info "Später nachholen: Installationsbefehl erneut ausführen und „NVIDIA-Grafikkarte einrichten“ wählen."
        fi
    elif [[ -z "$LK_GPU_VRAM" ]]; then
        info "Keine NVIDIA-Grafikkarte erkannt."
    fi

    # Reicht es nicht, erklärt die Betriebsart beim nächsten Durchlauf den Grund.
    # Nach einem Nein zu NVIDIA bietet sie den Weg mit Grafikkarte wieder an,
    # deshalb steht der Grund dann hier.
    lokal_modell_waehlen "$vram" || return 1
    if [[ "$LK_WEG" == nein ]]; then
        [[ "$LOKAL_VORGABE_CUDA" == nein ]] && info "Ohne die NVIDIA-Grafikkarte reicht es nicht. $LK_GRUND"
        return 1
    fi

    [[ -z "$vram" ]] || (( vram < HOSTCONFIG_LOKALKI_FLOTT_VRAM_MIB )) && extrem=true
    if ! $LOKAL_VORGABE_LANGSAM && { $extrem || [[ "$LK_SCHICHTEN" == auto ]]; }; then
        $extrem && printf "\n  ${C_RED:-}${C_BOLD}⚠ ACHTUNG: Ohne mindestens 8 GB nutzbaren Grafikspeicher läuft die lokale KI extrem langsam.${C_RESET}\n" >&2
        panel "$($extrem && echo "Lokale KI wird extrem langsam" || echo "Lokale KI wird langsamer")" "$( [[ "$LK_GPU" == nein ]] && echo "Ohne nutzbare NVIDIA-Grafikkarte rechnet das Modell nur auf dem Prozessor." || echo "Die Grafikkarte fasst das Modell nicht ganz; ein Teil läuft im Arbeitsspeicher.")
Ein Dokument dauert dann $( [[ "$LK_GPU" == nein ]] && echo "oft 10 Minuten und mehr" || { $extrem && echo "viele Minuten" || echo "deutlich länger"; }) statt weniger Sekunden.
Benötigt werden mindestens $(lk_ram_gb) GB Arbeitsspeicher.

Alternative: eine Cloud-KI per API-Schlüssel im Einrichtungsassistenten.
Das lässt sich später jederzeit in den Einstellungen umstellen."
        antwort=$(prompt "Trotzdem lokale KI einrichten? Zum Bestätigen 'ja' eingeben" "nein")
        [[ "${antwort,,}" == ja ]] || return 1
    fi

    if [[ "$LK_WEG" == wsl-mehr ]]; then
        lokal_wsl_speicher_anbieten || return 1
    fi
    LOKAL_KI=true; LOKAL_MODELL_WAHL="$LK_WAHL"
    success "Lokale KI: $LK_ANZEIGE, Stufe $LK_STUFE (Download rund $(( LK_BEDARF / 1024 ** 3 + 1 )) GB nach dem Start)"
}

# Eingangsfrage der Erstinstallation. „Komplett lokal“ gibt es nur, wenn die
# lokale KI hier laufen kann; sonst erklärt ein Hinweis den Grund, und die
# Einrichtung ist klassisch. Scheitert die lokale KI unterwegs (Nein zu NVIDIA,
# zu wenig Speicher ohne Grafikkarte, Tempo abgelehnt), geht es mit neu
# bewerteter Ausstattung zurück zu dieser Frage.
# $1 optional: Verzeichnis mit dem Release (vor dem Kopieren die Stage).
# Die Ablage fragt run_setup_dialog danach, nach dem Kopieren.
betriebsart_dialog() {
    [[ -n "$LOKAL_BETRIEBSART" ]] && return 0
    LOKAL_BETRIEBSART=klassisch
    local quelle="${1:-$INSTALL_DIR}" wahl standard mit_gpu ohne_gpu grund hinweis cuda_abgelehnt=false
    lokal_bibliothek "$quelle" || { warn "Bibliothek für die lokale Einrichtung fehlt – klassische Einrichtung."; return 0; }
    # Laufwerke unter /mnt sind Windows-Dateisysteme; PostgreSQL braucht ext4.
    if ist_wsl && [[ "$INSTALL_DIR" == /mnt/* ]]; then
        error "Unter WSL muss postbuch.net im Linux-Dateisystem liegen (z. B. ~/postbuch), nicht unter $INSTALL_DIR."
    fi
    LOKAL_QUELLE="$quelle"
    if ! hostconfig_lokalki_manifest "$quelle" gemma; then
        warn "Das Modellverzeichnis dieses Releases ist nicht lesbar – klassische Einrichtung."
        return 0
    fi
    lokal_uebergabe_lesen
    lokal_gpu_lesen
    while true; do
        LOKAL_KI=false; LOKAL_MODELL_WAHL=""
        # Ob „Komplett lokal“ geht, entscheidet das genügsamere Modell.
        hostconfig_lokalki_manifest "$quelle" gemma || return 0
        mit_gpu=nein; grund=""; hinweis=""
        if lokal_gpu_moeglich; then
            lokalki_bewerten "$LK_GPU_VRAM"; mit_gpu="$LK_WEG"; grund="$LK_GRUND"
        fi
        lokalki_bewerten ""; ohne_gpu="$LK_WEG"
        [[ -z "$grund" ]] && grund="$LK_GRUND"
        if [[ "$mit_gpu" == nein && "$ohne_gpu" == nein ]]; then
            [[ -n "$LK_GPU_VRAM" && "$LOKAL_VORGABE_CUDA" == nein ]] && grund="Ohne die NVIDIA-Grafikkarte reicht es nicht. $LK_GRUND"
            echo ""
            hr
            echo ""
            printf "  ${C_BOLD}${C_CYAN}SCHRITT: Betriebsart${C_RESET}\n"
            panel "Komplett lokal ist auf diesem Rechner nicht möglich" "$grund

postbuch.net wird deshalb klassisch eingerichtet: Ablage und KI wählst du nach
dem ersten Login im Einrichtungsassistenten. Eine Ablage in einem Ordner auf
diesem Rechner kannst du dort ebenfalls wählen."
            return 0
        fi
        if [[ "$ohne_gpu" == nein ]]; then
            hinweis="
   Hier nur mit der NVIDIA-Grafikkarte (dafür fragt der Installer nach der
   Zustimmung zu den NVIDIA-Bedingungen)."
        fi
        [[ "$mit_gpu" != ok && "$ohne_gpu" != ok ]] && hinweis+="
   Dafür braucht WSL mehr Arbeitsspeicher; der Installer fragt danach."
        $cuda_abgelehnt && [[ "$mit_gpu" != nein ]] && hinweis+="
   Die NVIDIA-Bedingungen hast du eben abgelehnt; bei 1 fragt der Installer
   noch einmal."
        standard=2
        { ist_wsl || $LOKAL_VORGABE_LOKAL; } && standard=1
        # Nach einem Nein zu NVIDIA, wenn es nur mit Grafikkarte geht: klassisch vorschlagen.
        $cuda_abgelehnt && [[ "$ohne_gpu" == nein ]] && standard=2
        # Fortsetzung nach dem WSL-Neustart: Die Betriebsart ist schon gewählt.
        # Klappt die lokale KI dann doch nicht, fragt die Schleife wieder.
        if $LOKAL_VORGABE_LOKAL && [[ -n "$LOKAL_VORGABE_CUDA" ]]; then
            echo ""
            info "Betriebsart: Komplett lokal (vor dem WSL-Neustart gewählt)."
            if lokal_ki_dialog; then
                LOKAL_BETRIEBSART=lokal
                return 0
            fi
            LOKAL_VORGABE_LOKAL=false; LOKAL_VORGABE_LANGSAM=false; LOKAL_VORGABE_MODELL=""
            lokal_cuda_nein_vergessen
            info "Zurück zur Betriebsart."
            continue
        fi
        echo ""
        hr
        echo ""
        printf "  ${C_BOLD}${C_CYAN}SCHRITT: Betriebsart${C_RESET}\n"
        panel "Komplett lokal oder mit Cloud-Diensten?" "1) Komplett lokal: Die Originale liegen in einem Ordner auf diesem Rechner,
   die KI läuft hier (Modell rund 9 bis 13 GB, am besten mit NVIDIA-Grafikkarte).
   Kein Cloud-Konto nötig.$hinweis
2) Klassisch: Ablage (OneDrive, Nextcloud, …) und KI (API-Schlüssel) wählst du
   nach dem ersten Login im Einrichtungsassistenten.

Beides lässt sich später in den Einstellungen ändern, ohne neu zu installieren."
        while true; do
            wahl=$(prompt "Betriebsart [1/2]" "$standard")
            [[ "$wahl" == 1 || "$wahl" == 2 ]] && break
        done
        [[ "$wahl" == 1 ]] || return 0
        if lokal_ki_dialog; then
            LOKAL_BETRIEBSART=lokal
            return 0
        fi
        LOKAL_VORGABE_LOKAL=false; LOKAL_VORGABE_LANGSAM=false; LOKAL_VORGABE_MODELL=""
        lokal_cuda_nein_vergessen
        info "Zurück zur Betriebsart."
    done
}

# Nach dem Stackstart: Einschalten der lokalen KI als Auftrag an den Host-Agenten.
# Er lädt das Modell (Prüfsummen fest im Release), schreibt die Startwerte und
# startet den Dienst; den Fortschritt zeigt die Karte „Lokale KI“ im Reiter KI.
# Die lokale KI richtet der Host-Agent ein. Scheitert seine Einrichtung, bleibt
# die KI dem Assistenten überlassen – sonst stünden alle Modellklassen auf
# einem Dienst, den niemand startet.
lokalki_agent_pflicht() {
    $LOKAL_KI || return 0
    agent_systemd_bereit && return 0
    LOKAL_KI=false
    sed -i '/^POSTBUCH_KI=/d' "$INSTALL_DIR/.env" 2>/dev/null || true
    warn "Der Host-Agent läuft nicht, deshalb wird die lokale KI jetzt nicht eingerichtet. Die KI richtest du im Assistenten ein; die lokale KI lässt sich nach einem erneuten Installer-Lauf („Update“) unter Einstellungen → Stack einschalten."
}

lokalki_auftrag_einreihen() {
    $LOKAL_KI || return 0
    if ! agent_systemd_bereit; then
        warn "Der Host-Agent läuft nicht, deshalb kann die lokale KI nicht eingerichtet werden. Später: Installer erneut ausführen („Update“), dann Einstellungen → Stack."
        return 0
    fi
    local dir="$INSTALL_DIR/data/update" tmp SUDO=""
    [[ $(id -u) -ne 0 ]] && SUDO="sudo"
    $SUDO mkdir -p "$dir" || return 0
    tmp=$($SUDO mktemp "$dir/anforderung.kv.XXXXXX") || return 0
    printf 'protokoll=2\ntyp=module\nnonce=%s\nangefordertAm=%s\nangefordertVon=installer\nwert=lokalki:an\n' \
        "$(openssl rand -hex 16)" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" | $SUDO tee "$tmp" >/dev/null
    $SUDO chmod 600 "$tmp" && $SUDO mv -f "$tmp" "$dir/anforderung.kv" || { $SUDO rm -f "$tmp"; return 0; }
    $SUDO systemctl start --no-block postbuch-update-agent.service 2>/dev/null || true
    success "Lokale KI angefordert: Das Modell wird jetzt im Hintergrund geladen."
    echo "  Fortschritt: Einstellungen → KI → Lokale KI. Bis das Modell bereit ist, warten neue"
    echo "  Dokumente in der Warteschlange."
}

# ── Geführter Setup-Dialog (Prompts + Dateien schreiben) ──────────────────────
# Fragt ausschließlich Werte ab, die vor dem ersten Containerstart auf dem
# Host feststehen müssen. Ablage, OneDrive, KI und Scanner richtet anschließend
# der Web-Assistent ein; die zugehörigen ENV-Variablen bleiben für --headless,
# Restore und Bestandsinstallationen als leere Kompatibilitätswerte erhalten.
# Der Instanzname erscheint in Login, Seitenleiste und Exporten und steht
# unquotiert in der .env. Verboten sind deshalb Steuerzeichen und alles, was
# Compose dort als Anführung, Variable oder Kommentar liest.
instanzname_pruefen() { # $1 Name
    local n="$1"
    if [[ -z "$n" ]]; then
        warn "Der Instanzname darf nicht leer sein."; return 1
    fi
    if (( ${#n} > 60 )); then
        warn "Der Instanzname darf höchstens 60 Zeichen lang sein."; return 1
    fi
    if [[ "$n" =~ [[:cntrl:]] || "$n" == *[\"\'\`\$\\#]* ]]; then
        warn "Im Instanznamen sind diese Zeichen nicht erlaubt: \" ' \` \$ \\ #"; return 1
    fi
}

instanzname_erfragen() { # $1 Vorschlag; setzt INSTANCE_NAME
    while true; do
        INSTANCE_NAME=$(prompt "Gewünschter Instanzname" "$1")
        INSTANCE_NAME=$(printf '%s' "$INSTANCE_NAME" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        instanzname_pruefen "$INSTANCE_NAME" && return 0
    done
}

# ── Platzbedarf der Grundinstallation ────────────────────────────────────────
# Gemessen bei einer frischen Erstinstallation (Images, Build-Zwischenstände,
# Quellcode und leere Datenbank), aufgerundet. Messung klassisch auf arm64
# (November 2026): rund 6 GB im Docker-Verzeichnis (Images app 1,5 GB,
# embedding 1 GB, pgvector 0,7 GB, web 0,15 GB, dazu der Build-Cache), keine
# Spitze über dem Endstand; Code 19 MB, leere Datenbank 73 MB. Images und Build liegen im
# Docker-Verzeichnis, Code und Daten im Installationsverzeichnis; auf
# derselben Platte zählt beides zusammen. Die Reserve deckt die ersten
# Dokumente, Protokolle und ein späteres Update.
BASIS_DOCKER_BYTES=$(( 8 * 1024 ** 3 ))
BASIS_DATEN_BYTES=$(( 1 * 1024 ** 3 ))
BASIS_RESERVE_BYTES=$(( 2 * 1024 ** 3 ))
SP_BEDARF=0; SP_FREI=""

gb_aufrunden() { echo $(( ($1 + 1024 ** 3 - 1) / 1024 ** 3 )); }

# Prüft vor der Zusammenfassung, ob Platz für die Installation (und bei
# „Komplett lokal“ für das Modell) da ist. Reicht er nicht, endet der Lauf,
# bevor etwas angelegt wurde. Nicht ermittelbar = nicht sperren.
basis_speicher_pruefen() {
    local docker_dir frei_docker frei_install dev_docker dev_install bedarf_install frei_win
    docker_dir=$(docker_runtime info --format '{{.DockerRootDir}}' 2>/dev/null) || docker_dir=""
    [[ "$docker_dir" == /* ]] || docker_dir=/var/lib/docker
    frei_docker=$(freier_platz_bytes "$docker_dir")
    frei_install=$(freier_platz_bytes "$INSTALL_DIR")
    bedarf_install=$(( BASIS_DATEN_BYTES + BASIS_RESERVE_BYTES ))
    $LOKAL_KI && bedarf_install=$(( bedarf_install + LK_BEDARF + HOSTCONFIG_LOKALKI_RESERVE_BYTES ))
    dev_docker=$(p="$docker_dir"; while [[ ! -e "$p" && "$p" != / ]]; do p=$(dirname -- "$p"); done; stat -c %d -- "$p" 2>/dev/null || true)
    dev_install=$(p="$INSTALL_DIR"; while [[ ! -e "$p" && "$p" != / ]]; do p=$(dirname -- "$p"); done; stat -c %d -- "$p" 2>/dev/null || true)
    if [[ -n "$dev_docker" && "$dev_docker" == "$dev_install" ]] || ist_wsl 2>/dev/null; then
        # Eine Platte (unter WSL ohnehin: die virtuelle Platte der Instanz).
        SP_BEDARF=$(( BASIS_DOCKER_BYTES + bedarf_install ))
        SP_FREI="$frei_install"
        if ist_wsl 2>/dev/null; then
            frei_win=$(zahl_oder_leer "${POSTBUCH_WINDOWS_FREI_BYTES:-}")
            if [[ -n "$frei_win" ]] && { ! [[ "$SP_FREI" =~ ^[0-9]+$ ]] || (( frei_win < SP_FREI )); }; then
                SP_FREI="$frei_win"
            fi
        fi
        if [[ "$SP_FREI" =~ ^[0-9]+$ ]] && (( SP_FREI < SP_BEDARF )); then
            platz_abbruch "Für postbuch.net$($LOKAL_KI && printf ' samt lokaler KI') werden rund $(gb_aufrunden "$SP_BEDARF") GB freier Platz gebraucht, frei sind $(( SP_FREI / 1024 ** 3 )) GB."
        fi
        return 0
    fi
    SP_BEDARF=$(( BASIS_DOCKER_BYTES + bedarf_install ))
    SP_FREI=""
    if [[ "$frei_docker" =~ ^[0-9]+$ ]] && (( frei_docker < BASIS_DOCKER_BYTES )); then
        platz_abbruch "Im Docker-Verzeichnis $docker_dir werden rund $(gb_aufrunden "$BASIS_DOCKER_BYTES") GB freier Platz gebraucht, frei sind $(( frei_docker / 1024 ** 3 )) GB."
    fi
    if [[ "$frei_install" =~ ^[0-9]+$ ]] && (( frei_install < bedarf_install )); then
        platz_abbruch "Für $INSTALL_DIR werden rund $(gb_aufrunden "$bedarf_install") GB freier Platz gebraucht, frei sind $(( frei_install / 1024 ** 3 )) GB."
    fi
    [[ "$frei_docker" =~ ^[0-9]+$ && "$frei_install" =~ ^[0-9]+$ ]] && SP_FREI=$(( frei_docker < frei_install ? frei_docker : frei_install ))
    return 0
}

platz_abbruch() {
    panel "Zu wenig freier Platz" "$1
Bitte Platz schaffen und den Installer erneut starten.
Es wurde nichts installiert."
    installation_verwerfen_vor_beginn
    exit 1
}

# Räumt Download und Stage weg, solange noch nichts installiert ist.
installation_verwerfen_vor_beginn() {
    [[ -n "${RELEASE_STAGE:-}" && -d "$RELEASE_STAGE" ]] && safe_rm_rf "$RELEASE_STAGE"
    [[ -n "${TARBALL:-}" && "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f -- "$TARBALL"
    return 0
}

# sudo wird vor der Zusammenfassung erfragt und bis zum Ende wach gehalten:
# Host-Agent und Docker brauchen es erst mitten in der Installation, und dort
# soll niemand mehr etwas eingeben müssen.
sudo_vorab() {
    [[ $(id -u) -ne 0 ]] || return 0
    command -v sudo >/dev/null 2>&1 || return 0
    if ! sudo -n true 2>/dev/null; then
        echo ""
        info "Für den Hintergrunddienst (Host-Agent) und Docker braucht der Installer einmalig"
        info "dein sudo-Passwort. Danach läuft die Installation ohne weitere Eingabe durch."
    fi
    sudo_keepalive_starten || true
}

# Zeigt alle Antworten und fragt ein letztes Mal. 0 = installieren.
zusammenfassung_bestaetigen() {
    local z="" ki="" adresse antwort restore
    # Unter Windows liegt das Programm nicht auf einem Windows-Laufwerk,
    # sondern in der eigenen WSL-Instanz; ein nackter Linux-Pfad verwirrt dort.
    if ist_wsl; then
        z+="Ort:            WSL-Instanz ${WSL_DISTRO_NAME:-postbuch.net}, darin $INSTALL_DIR"$'\n'
    else
        z+="Ort:            $INSTALL_DIR"$'\n'
    fi
    z+="Instanzname:    $INSTANCE_NAME"$'\n'
    if [[ "$LOKAL_BETRIEBSART" == lokal ]]; then
        z+="Betriebsart:    Komplett lokal"$'\n'
        z+="Ablage:         $LOKAL_ABLAGE_ANZEIGE$( [[ -n "$LOKAL_ABLAGE_NEU" ]] && printf ' (wird angelegt)')"$'\n'
        if $LOKAL_KI; then
            if [[ "$LK_GPU" == nein ]]; then
                ki="nur Prozessor"
            else
                ki="Grafikkarte $LK_GPU_NAME"
            fi
            z+="KI:             lokal, $LK_ANZEIGE ($ki), Download rund $(gb_aufrunden "$LK_BEDARF") GB nach dem Start"$'\n'
        fi
    else
        z+="Betriebsart:    klassisch (Ablage und KI richtet der Assistent ein)"$'\n'
    fi
    if [[ "$RESTORE_BACKUP" == true ]]; then
        if $RESTORE_BROWSER || ! $RESTORE_VORAB; then
            restore="ja, im Browser nach dem Start"
        elif [[ -n "$RESTORE_PFAD" ]]; then
            restore="ja, $RESTORE_PFAD"
        else
            restore="ja, Sicherung aus dem Ablageordner"
        fi
        z+="Sicherung:      $restore"$'\n'
    fi
    z+="Adminpasswort:  festgelegt (Benutzer admin)"$'\n'
    if [[ -n "$DUCKDNS_API_TOKEN" ]]; then
        adresse="$APP_BASE_URL"
        [[ "$WEB_BIND" == 127.0.0.1 ]] && adresse+=" (nur über HTTPS)" || adresse+=", im Heimnetz auch Port $WEB_PORT_WAHL"
    else
        adresse="http://localhost:$WEB_PORT_WAHL, im Heimnetz über die IP dieses Rechners (ohne HTTPS)"
    fi
    z+="Adresse:        $adresse"$'\n'
    if [[ "$SP_FREI" =~ ^[0-9]+$ ]]; then
        z+="Platz:          rund $(gb_aufrunden "$SP_BEDARF") GB nötig, $(( SP_FREI / 1024 ** 3 )) GB frei"$'\n'
    fi
    if [[ "$RESTORE_BACKUP" != true ]]; then
        z+=$'\n'"Die tägliche Update-Prüfung ist an. Der Assistent erklärt sie beim ersten"$'\n'
        z+="Aufruf und lässt sie dort mit einem Klick abschalten."$'\n'
    fi
    z+=$'\n'"Die Installation läuft danach ohne weitere Eingabe durch (je nach Rechner"$'\n'
    z+="5 bis 30 Minuten)."
    hr
    panel "Zusammenfassung" "$z"
    while true; do
        antwort=$(prompt "Jetzt installieren? [J/n]" "J")
        case "${antwort,,}" in
            j|ja|"") return 0 ;;
            n|nein) return 1 ;;
        esac
    done
}

# Voraussetzung: INSTALL_DIR und INSTANCE_NAME müssen gesetzt sein
# (INSTANCE_NAME="" → wird hier abgefragt).
run_setup_dialog() {
    setup_fragen
    setup_schreiben
}

# Alle Fragen, die vor dem ersten Containerstart feststehen müssen. Schreibt
# nichts ins Installationsverzeichnis und legt keinen Ordner an; das tut erst
# setup_schreiben. So kann die Erstinstallation alle Fragen vorn bündeln, eine
# Zusammenfassung zeigen und danach ohne Rückfrage durchlaufen.
setup_fragen() {
    # ── Instanzname (falls noch nicht gesetzt) ────────────────────────────────
    if [[ -z "${INSTANCE_NAME:-}" ]]; then
        hr
        echo ""
        echo "  Instanzname"
        echo ""
        echo "  Dieser Name wird in der Web-Oberflaeche angezeigt (z.B. in Login, Sidebar, Exporten)."
        instanzname_erfragen "${INSTANCE_DEFAULT:-Postbuch}"
    fi

    # ── Automatisch generierte Werte ──────────────────────────────────────────
    POSTGRES_PASSWORD=$(openssl rand -hex 16)
    SESSION_SECRET=$(openssl rand -hex 32)

    # Ablage, KI, OneDrive und Scanner werden nach dem ersten Login im
    # Web-Assistenten eingerichtet. Die leeren Werte bleiben ausschließlich als
    # Kompatibilität für Headless-/Restore- und Bestandsinstallationen bestehen.
    # Die Betriebsart gilt auch für eine Wiederherstellung: Sie legt fest,
    # welche Dienste dieser Rechner startet, das Backup nur die Daten.
    STORAGE_BACKEND=""
    POSTBUCH_KI=""
    if lokal_bibliothek && hostconfig_cuda_akzeptiert "$INSTALL_DIR"; then
        LOKAL_CUDA_ZUSTIMMUNG="$HOSTCONFIG_CUDA_LIZENZ"
    fi
    # Bei der Erstinstallation ist die Betriebsart schon vor dem Kopieren
    # entschieden; hier folgt dann nur noch die Ablage.
    betriebsart_dialog
    if [[ "$LOKAL_BETRIEBSART" == lokal ]]; then
        lokal_ablage_dialog
        LOKAL_ABLAGE=true
    fi
    $LOKAL_ABLAGE && STORAGE_BACKEND="lokal"
    $LOKAL_KI && POSTBUCH_KI="lokal"

    # ── Backup einspielen? ────────────────────────────────────────────────────
    # Eine weiterverwendete Ablage bringt ihre Datenbank als Sicherung mit.
    if [[ -n "$LOKAL_ABLAGE_SICHERUNG" ]] || $LOKAL_ABLAGE_HOCHLADEN; then
        RESTORE_BACKUP="true"
    else
        RESTORE_BACKUP=$(ask_restore_backup)
    fi
    [[ "$RESTORE_BACKUP" == "true" ]] && restore_vorab_erfragen

    # ── Admin-Passwort ────────────────────────────────────────────────────────
    APP_PASSWORD=""
    if [[ "$RESTORE_BACKUP" == "true" ]]; then
        echo ""
        echo "  ┌─ Admin-Passwort festlegen ────────────────────────────────────────┐"
        echo "  │ Lege dein Admin-Passwort fest. Du kannst dein altes Passwort      │"
        echo "  │ wiederverwenden oder ein neues wählen – beides funktioniert.      │"
        echo "  │ Dieser Wert gilt nach dem Restore zum Einloggen.                  │"
        echo "  └───────────────────────────────────────────────────────────────────┘"
        APP_PASSWORD=$(prompt_password "Admin-Passwort wählen")
    else
        echo ""
        echo "  ┌─ Admin-Passwort ─────────────────────────────────────────┐"
        echo "  │ Das ist dein Login-Passwort für die postbuch.net-Web-UI. │"
        echo "  └──────────────────────────────────────────────────────────┘"
        APP_PASSWORD=$(prompt_password "Admin-Passwort wählen")
    fi

    OPENAI_API_KEY=""
    MISTRAL_API_KEY=""
    ANTHROPIC_API_KEY=""
    LLM_EMPFEHLUNGEN_ABO=""
    LLM_EMPFEHLUNGEN_AUTO=""

    # ── DuckDNS + HTTPS ───────────────────────────────────────────────────────
    echo ""
    hr
    echo ""
    printf "  ${C_BOLD}${C_CYAN}SCHRITT: DuckDNS + automatisches HTTPS (fuer PWA und Push erforderlich)${C_RESET}\n"
    echo ""
    local _LAN_IP
    _LAN_IP="$(heimnetz_ip)"
    if [[ -z "$_LAN_IP" ]] && ! ist_wsl; then
        _LAN_IP="$(ip -4 addr show scope global 2>/dev/null | awk '/inet /{print $2}' | cut -d/ -f1 | head -n1 || true)"
    fi
    if [[ -z "$_LAN_IP" ]] && ist_wsl; then
        _LAN_IP="(unbekannt – das Netz von WSL ist nicht gespiegelt)"
        warn "Andere Geräte im Heimnetz erreichen postbuch.net erst, wenn das WSL-Netz gespiegelt ist (networkingMode=mirrored, setzt install.ps1)."
    fi
    local _HTTPS_GRUND="• Ohne HTTPS gehen dein Admin-Passwort und deine Sitzung unverschluesselt
  durchs Netz. Jeder, der im selben WLAN mitliest, kann sie uebernehmen.
• Push-Benachrichtigungen auf dem Handy brauchen HTTPS."
    panel "DuckDNS und HTTPS" "Warum sich dieser Schritt lohnt:
• postbuch.net ist danach unter einer gleichbleibenden Adresse mit HTTPS erreichbar,
  z. B. https://musterpostbuch.duckdns.org.
$_HTTPS_GRUND
• Eine dauerhaft installierte PWA auf anderen Geraeten und Push brauchen diese HTTPS-Adresse.

So gehst du vor:
1. Öffne https://www.duckdns.org in einem Browser und melde dich an (z. B. mit
   deinem Google- oder GitHub-Konto).
2. Trage oben auf der Seite unter 'sub domain' einen frei waehlbaren Namen ein und
   klicke auf 'add domain', z. B. musterpostbuch (daraus wird musterpostbuch.duckdns.org).
   Die Adresse, die DuckDNS dabei eintraegt, musst du nicht aendern.
3. Kopiere oben auf der Seite dein persoenliches DuckDNS-Token (langer Zeichencode).
4. Trage hier unten Token und Domain ein und bestaetige die IP-Adresse dieses
   Rechners im Heimnetz. Der Installer traegt sie selbst bei DuckDNS ein; postbuch.net
   erzeugt dann automatisch ein gueltiges TLS-Zertifikat fuer diese Domain.
5. Falls dein Router einen sogenannten DNS-Rebind-Schutz hat, muss die DuckDNS-Domain
   dort als Ausnahme eingetragen werden – sonst blockiert der Router den Zugriff, weil
   die oeffentliche Domain auf eine private Adresse zeigt.
   Fritz!Box: http://fritz.box → Netzwerk → Netzwerkeinstellungen → DNS-Rebind-Schutz.

Bekommt dieser Rechner spaeter eine neue IP-Adresse im Heimnetz, traegt postbuch.net
sie selbst bei DuckDNS nach. Wer eine feste IP vergeben hat, kann das in den
Einstellungen unter Allgemein → Erreichbarkeit abschalten."

    DUCKDNS_API_TOKEN=""
    DUCKDNS_DOMAIN=""
    local DUCKDNS_INPUT
    DUCKDNS_INPUT=$(prompt_secret "DuckDNS API-Token (optional, Enter zum Überspringen)")
    if [[ -n "$DUCKDNS_INPUT" ]]; then
        DUCKDNS_API_TOKEN="$DUCKDNS_INPUT"
        local _dns_wahl _dns_status
        while true; do
            DUCKDNS_DOMAIN=$(duckdns_domain_normalisieren "$(prompt "DuckDNS-Domain (z.B. musterpostbuch.duckdns.org)")")
            if [[ -z "$DUCKDNS_DOMAIN" ]]; then
                warn "Domain darf nicht leer sein wenn DuckDNS Token gesetzt."
                continue
            fi
            if ! domain_gueltig "$DUCKDNS_DOMAIN"; then
                warn "'$DUCKDNS_DOMAIN' ist kein gueltiger Domainname."
                continue
            fi
            info "Verwende Domain: $DUCKDNS_DOMAIN"
            if [[ "$DUCKDNS_DOMAIN" == *.duckdns.org ]] && ! duckdns_ip_abfragen_und_eintragen; then
                DUCKDNS_DOMAIN=""
                continue
            fi
            while true; do
                _dns_status=0
                duckdns_aufloesung_pruefen "$DUCKDNS_DOMAIN" || _dns_status=$?
                [[ $_dns_status -eq 1 ]] || break
                echo ""
                read -rp "  [w] erneut pruefen · [n] Domain neu eingeben · [f] trotzdem fortfahren – Auswahl [w]: " _dns_wahl </dev/tty || tty_weg
                case "${_dns_wahl,,}" in
                    n) DUCKDNS_DOMAIN=""; break ;;
                    f) _dns_status=3; break ;;
                    *) ;;
                esac
            done
            [[ -n "$DUCKDNS_DOMAIN" ]] && break
        done
        # Nur was nicht automatisch bestaetigt wurde, bleibt als Merkliste stehen.
        local _dns_merkliste=""
        if [[ $_dns_status -ne 0 ]]; then
            _dns_merkliste="• Bei DuckDNS steht bei $DUCKDNS_DOMAIN als IP-Adresse: $_LAN_IP
  (falls nicht: auf duckdns.org eintragen und 'update ip' klicken).
• Falls dein Router DNS-Rebind-Schutz hat, ist $DUCKDNS_DOMAIN dort als Ausnahme eingetragen.
"
        fi
        panel "DuckDNS-Pruefung" "${_dns_merkliste}• Caddy nutzt das DuckDNS-Token automatisch fuer die DNS-01-Challenge und holt das TLS-Zertifikat."
    fi

    if [[ -n "$DUCKDNS_API_TOKEN" ]]; then
        ports_festlegen true
        APP_BASE_URL="https://$DUCKDNS_DOMAIN$(port_suffix "$HTTPS_PORT_WAHL" 443)"
    else
        ports_festlegen false
        APP_BASE_URL="http://localhost:$WEB_PORT_WAHL"
    fi
    ONEDRIVE_REDIRECT_URI="$APP_BASE_URL/api/onedrive-auth/callback"

    # Ohne Caddy ist der Web-Port der einzige Zugang und bleibt offen. Mit Caddy
    # kann die Oberfläche auf die HTTPS-Adresse beschränkt werden.
    WEB_BIND=""
    if [[ -n "$DUCKDNS_API_TOKEN" ]]; then
        echo ""
        info "Die Weboberfläche ist im Heimnetz zusätzlich über http://<IP>:$WEB_PORT_WAHL erreichbar."
        local _web_wahl
        _web_wahl=$(prompt "Nur noch über https://$DUCKDNS_DOMAIN erreichbar machen? [j/N]" "N")
        [[ "${_web_wahl,,}" == j* ]] && WEB_BIND="127.0.0.1"
    fi

    ONEDRIVE_CLIENT_ID=""
    ONEDRIVE_CLIENT_SECRET=""
    ONEDRIVE_TENANT_ID="consumers"
    SCANNER_DEVICE_URL=""
}

# Schreibt, was setup_fragen festgelegt hat: Ablageordner, .env, Caddyfile,
# restart.sh. Keine Rückfragen.
setup_schreiben() {
    $LOKAL_ABLAGE && lokal_ablage_anlegen

    # ── .env schreiben ────────────────────────────────────────────────────────
    hr
    echo ""
    info "Schreibe Konfigurationsdatei..."

    local ENV_FILE="$INSTALL_DIR/.env"
    # Rechte VOR dem ersten Schreiben setzen. Vorher stand das chmod 600 erst am
    # Ende des Blocks — dazwischen lag die Datei mit allen Secrets unter der
    # umask-Vorgabe (meist 644) offen herum.
    : > "$ENV_FILE"
    chmod 600 "$ENV_FILE"
    cat > "$ENV_FILE" <<EOF
# ╔═══════════════════════════════════════════════════════════════════╗
# ║                    POSTBUCH UNIFIED CONFIG                       ║
# ║  Generiert von install.sh am $(date '+%Y-%m-%d %H:%M')                     ║
# ╚═══════════════════════════════════════════════════════════════════╝

# ── PostgreSQL ─────────────────────────────────────────────────────
POSTGRES_USER=postbuch
POSTGRES_PASSWORD=$POSTGRES_PASSWORD
POSTGRES_DB=postbuch

# ── App: Authentifizierung ─────────────────────────────────────────
SESSION_SECRET=$SESSION_SECRET
APP_PASSWORD='$APP_PASSWORD'
APP_ADMIN_USERNAME=admin
INSTANCE_NAME=$INSTANCE_NAME
# Neue Installationen nutzen den eingebauten Embedding-Dienst.
COMPOSE_PROFILES=embedding
POSTBUCH_CUDA_ZUSTIMMUNG=$LOKAL_CUDA_ZUSTIMMUNG
# Modell der lokalen KI (gemma oder glimmer); Wechsel unter Einstellungen → KI → Lokale KI.
POSTBUCH_LOKALKI_WAHL=$LOKAL_MODELL_WAHL

# ── LLM: Dokumentenanalyse ────────────────────────────────────────
# Leer = keine Cloud-KI. Weitere Provider (Ollama, LM Studio, OpenRouter,
# beliebige OpenAI-kompatible Dienste) werden im Web-UI angelegt, nicht hier.
OPENAI_API_KEY=$OPENAI_API_KEY
MISTRAL_API_KEY=$MISTRAL_API_KEY

# ── Kuratierte Modellempfehlungen (Online-Rueckweg, derzeit inaktiv) ────────
# Der aktuelle Release liest seine mitgelieferte Empfehlung lokal. Diese beiden
# Werte bleiben nur fuer eine spaetere Reaktivierung des Online-Feeds erhalten.
LLM_EMPFEHLUNGEN_ABO=$LLM_EMPFEHLUNGEN_ABO
LLM_EMPFEHLUNGEN_AUTO=$LLM_EMPFEHLUNGEN_AUTO

# ── App-Adresse ────────────────────────────────────────────────────
APP_BASE_URL=$APP_BASE_URL

# ── Zugang zur Bezugsquelle ────────────────────────────────────────
# "benutzer:passwort" für die konfigurierten Bezugsquelle. Ohne diese Zeile
# findet die App keine Updates mehr, und install.sh kann kein geschütztes
# Release laden. Aendert der Betreiber das Passwort, wird
# hier die neue Zeile eingetragen und der Stack neu gestartet.
POSTBUCH_FEED_AUTH=$(env_single_quote "$POSTBUCH_FEED_AUTH")

# ── Bezugsquelle ─────────────────────────────────────────────────
# Nicht geheim, aber bewusst instanzlokal. Ein Wechsel ist nach dem
# ersten Setup nur durch eine explizite .env-Aenderung möglich.
POSTBUCH_FEED_BASE_URL=$(env_single_quote "$POSTBUCH_FEED_BASE_URL")
EOF

    # Beim Restore kommt das Ablage-Backend aus dem eingespielten Dump. Die Zeile
    # wird dann gar nicht erst geschrieben — so ist die ganze Restore-Klasse aus
    # der Frage heraus, statt nur serverseitig abgefangen zu werden.
    if [[ -n "$STORAGE_BACKEND" ]]; then
        cat >> "$ENV_FILE" <<EOF

# ── Ablage ─────────────────────────────────────────────────────────
# Wirkt AUSSCHLIESSLICH bei der Erstinstallation gegen eine leere Datenbank
# (keine Dokumente, keine Ordnerstruktur). Auf einer benutzten Instanz wird die
# aktive Ablage nur ueber Einstellungen -> Ablage umgeschaltet; ein Aendern
# dieser Zeile bleibt dort wirkungslos.
STORAGE_BACKEND=$STORAGE_BACKEND
EOF
    fi

    if [[ "$STORAGE_BACKEND" == "lokal" ]]; then
        cat >> "$ENV_FILE" <<EOF
# Ordner der lokalen Ablage. Ändern nur über Einstellungen → Ablage → Ordner ändern
# (zieht die Dateien um); ein Ändern dieser Zeilen allein findet die Dateien nicht.
POSTBUCH_ABLAGE_DIR=$LOKAL_ABLAGE_DIR
POSTBUCH_ABLAGE_ANZEIGE=$LOKAL_ABLAGE_ANZEIGE
EOF
    fi

    if [[ -n "$POSTBUCH_KI" ]]; then
        cat >> "$ENV_FILE" <<EOF

# ── KI ─────────────────────────────────────────────────────────────
# Erstinstallation: alle Sprachmodell-Aufgaben auf die lokale KI. Wirkt nur
# gegen eine leere Datenbank; danach gelten die Einstellungen → KI.
POSTBUCH_KI=$POSTBUCH_KI
EOF
    fi

    # Unter Windows teilt sich postbuch.net den Arbeitsspeicher mit dem ganzen PC.
    # Eine Analyse nach der anderen hält den Bedarf der lokalen KI klein.
    if ist_wsl 2>/dev/null; then
        cat >> "$ENV_FILE" <<EOF

# ── Pipeline ───────────────────────────────────────────────────────
# Erstinstallation unter Windows: ein Dokument gleichzeitig. Wirkt nur gegen
# eine leere Datenbank; danach gilt Einstellungen → Allgemein → Verarbeitungs-Pipeline.
PIPELINE_MAX_PARALLEL=1
EOF
    fi

    if [[ "$STORAGE_BACKEND" == "nextcloud" ]]; then
        # Bewusst keine NEXTCLOUD_*-Zeilen: Server-Adresse und Zugangsdaten
        # gehoeren in die Weboberflaeche, wo sie geprueft werden (unverschluesselt
        # nur im Heimnetz und nur mit ausdruecklicher Bestaetigung) und wo der
        # Login-Flow ein App-Passwort erzeugt, statt eines im Klartext abzulegen.
        cat >> "$ENV_FILE" <<'EOF'

# ── Nextcloud ──────────────────────────────────────────────────────
# Server-Adresse und Anmeldung: Web-UI → Einstellungen → Ablage.
# Hier ist bewusst nichts einzutragen.
#
# OneDrive spaeter zusaetzlich nutzen? Dann hier ergaenzen und neu starten:
#   ONEDRIVE_CLIENT_ID=
#   ONEDRIVE_CLIENT_SECRET=
#   ONEDRIVE_TENANT_ID=consumers
EOF
    else
        cat >> "$ENV_FILE" <<EOF

# ── OneDrive / Azure ───────────────────────────────────────────────
ONEDRIVE_CLIENT_ID=$ONEDRIVE_CLIENT_ID
ONEDRIVE_CLIENT_SECRET=$ONEDRIVE_CLIENT_SECRET
ONEDRIVE_TENANT_ID=$ONEDRIVE_TENANT_ID
EOF
    fi

    if [[ -n "$DUCKDNS_API_TOKEN" ]]; then
        cat >> "$ENV_FILE" <<EOF

# ── Caddy: Reverse Proxy mit TLS (DuckDNS) ────────────────────────
DUCKDNS_API_TOKEN=$DUCKDNS_API_TOKEN
DUCKDNS_DOMAIN=$DUCKDNS_DOMAIN
EOF
    fi

    if [[ -n "$ANTHROPIC_API_KEY" ]]; then
        cat >> "$ENV_FILE" <<EOF

# ── Anthropic (optional, für Claude-Modelle) ───────────────────────
ANTHROPIC_API_KEY=$ANTHROPIC_API_KEY
EOF
    fi

    if [[ -n "$SCANNER_DEVICE_URL" ]]; then
        cat >> "$ENV_FILE" <<EOF

# ── Scanner ────────────────────────────────────────────────────────
SCANNER_DEVICE_URL=$SCANNER_DEVICE_URL
EOF
    fi

    cat >> "$ENV_FILE" <<EOF

# ── Ports ──────────────────────────────────────────────────────────
WEB_PORT=$WEB_PORT_WAHL
# Caddy (nur mit DuckDNS): HTTP leitet auf HTTPS weiter.
CADDY_HTTP_PORT=$HTTP_PORT_WAHL
CADDY_HTTPS_PORT=$HTTPS_PORT_WAHL
# Leer = alle Schnittstellen; 127.0.0.1 = nur über Caddy (HTTPS).
WEB_BIND=$WEB_BIND
POSTGRES_HOST_PORT=5433
# Scan-Webhook für andere Geräte im Netz: leer = freigegeben, 127.0.0.1 = gesperrt.
# App und Cleaner erreichen den Scanner unabhängig davon über das Docker-Netz.
SCANNER_BIND=127.0.0.1
EOF

    chmod 600 "$ENV_FILE"
    success ".env geschrieben."

    # ── Caddyfile generieren ──────────────────────────────────────────────────
    mkdir -p "$INSTALL_DIR/caddy"
    # Docker kann Caddyfile als Verzeichnis anlegen (bind-mount ohne vorhandene Datei) – bereinigen
    [[ -d "$INSTALL_DIR/caddy/Caddyfile" ]] && safe_rm_rf "$INSTALL_DIR/caddy/Caddyfile"
    if [[ -n "$DUCKDNS_API_TOKEN" ]]; then
        caddyfile_schreiben an
        success "Caddyfile mit DuckDNS-TLS geschrieben."
    else
        caddyfile_schreiben aus
        success "Caddyfile (ohne TLS) geschrieben."
    fi
    chmod 600 "$INSTALL_DIR/caddy/Caddyfile"

    # ── restart.sh anlegen ────────────────────────────────────────────────────
    write_restart_script
}

# ══════════════════════════════════════════════════════════════════════════════
# ARGUMENT-PARSING UND NICHT-INTERAKTIVE PFADE
# ══════════════════════════════════════════════════════════════════════════════
# Bis 2.1.x hatte dieses Skript ueberhaupt kein Argument-Parsing: es war rein
# interaktiv und las an 17 Stellen von /dev/tty. Fuer den Update-Agenten braucht
# es einen Pfad, der KEIN einziges Mal /dev/tty anfasst — sonst haengt ein
# systemd-Timer fuer immer an einer unsichtbaren Rueckfrage.

usage() {
    cat <<'USAGEEOF'
postbuch.net Installer

  install.sh                          Gefuehrte Installation / Update (interaktiv)
  install.sh --update                 Update (interaktiv, mit Rueckfragen)
  install.sh --update --yes --non-interactive
                                      Update ohne jede Rueckfrage (fuer den Agenten)
  install.sh --rollback               Auf ein vorhandenes Backup zurueckrollen

Nach jeder Installation liegt dieses Skript passend zum installierten Release
unter <Installationsverzeichnis>/install.sh. Deinstallation, Rollback,
Adminpasswort und Stack-Steuerung laufen von dort ohne Internetzugang.

Optionen:
  --update                  Update-Modus erzwingen
  --yes                     Alle Rueckfragen mit "ja" beantworten
  --non-interactive         Niemals von /dev/tty lesen (impliziert --yes)
  --dry-run                 Bis inkl. Backup laufen, dann ohne Aenderung beenden
  --rollback                Rollback-Dialog starten
  --postgres-umzug          Datenbank von PostgreSQL 16 auf 18 umziehen (mit Backup)
  --postgres-image          PostgreSQL-Image derselben Hauptversion tauschen (mit Backup)
  --erwarte-sha256=<hex>    Tarball muss diese sha256-Summe haben, sonst Abbruch
  --install-dir=<pfad>      Abweichendes Installationsverzeichnis. Ohne diese
                            Angabe wird die Installation gesucht: Skript-
                            verzeichnis, aktuelles Verzeichnis, Merkdatei
                            ~/.postbuch-installdir, zuletzt ~/postbuch
  --quelle=<https-url>      Andere Bezugsquelle für Release-Manifest und
                            -Archiv. Standard bei neuen Installationen:
                            https://github.com/ceramgcf/postbuch.net/releases
                            Bestehende Installationen behalten die Quelle
                            aus ihrer .env.
  --zielversion=<x.y.z>     Genau diese Version installieren (auch eine
                            Vorabversion); ohne Angabe die neueste stabile
  --web-port=<n>            Port der Weboberfläche (Standard 3420)
  --http-port=<n>           Port für HTTP mit DuckDNS (Standard 80, leitet
                            auf HTTPS weiter)
  --https-port=<n>          Port für HTTPS mit DuckDNS (Standard 443)
                            Ist ein Port belegt, fragt der Installer nach
                            einem anderen. Bei einer bestehenden Installation
                            stellen die Schalter die Ports um.
  --deinstallieren          Ohne Auswahlmenü direkt zur Deinstallation (mit
                            Rückfrage). Exit 2 = abgebrochen, 4 = keine
                            Installation gefunden
  -h, --help                Diese Hilfe

Notausgaenge (nur bewusst benutzen, der Update-Agent setzt sie nie):
  --ohne-signatur-fortfahren  Nur interaktiv mit lokalem Tarball und einer
                              unabhaengig bekannten --erwarte-sha256-Pruefsumme
  --erlaube-rueckschritt      Auch eine aeltere Version als die zuletzt
                              gesehene installieren
USAGEEOF
}

parse_args() {
    while [[ $# -gt 0 ]]; do
        case "$1" in
            --update)            OPT_UPDATE=true ;;
            --yes|-y)            OPT_YES=true ;;
            --non-interactive)   OPT_NON_INTERACTIVE=true; OPT_YES=true ;;
            --dry-run)           OPT_DRY_RUN=true ;;
            --rollback)          OPT_ROLLBACK=true ;;
            --postgres-umzug)    OPT_POSTGRES_UMZUG=true ;;
            --postgres-image)    OPT_POSTGRES_IMAGE=true ;;
            --erwarte-sha256=*)  OPT_SHA256="${1#*=}" ;;
            --install-dir=*)     OPT_INSTALL_DIR="${1#*=}" ;;
            --quelle=*)          OPT_FEED_BASE_URL="${1#*=}" ;;
            --zielversion=*)     OPT_ZIELVERSION="${1#*=}" ;;
            --deinstallieren)    OPT_DEINSTALLIEREN=true ;;
            --web-port=*)        OPT_WEB_PORT="${1#*=}" ;;
            --http-port=*)       OPT_HTTP_PORT="${1#*=}" ;;
            --https-port=*)      OPT_HTTPS_PORT="${1#*=}" ;;
            --ohne-signatur-fortfahren) OPT_OHNE_SIGNATUR=true ;;
            --erlaube-rueckschritt)     OPT_ERLAUBE_RUECKSCHRITT=true ;;
            -h|--help)           usage; exit 0 ;;
            *) echo "Unbekannte Option: $1" >&2; usage >&2; exit 2 ;;
        esac
        shift
    done

    if [[ -n "$OPT_ZIELVERSION" && ! "$OPT_ZIELVERSION" =~ ^[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}$ ]]; then
        echo "FEHLER: --zielversion muss die Form x.y.z haben." >&2
        exit 2
    fi
    local _p
    for _p in "$OPT_WEB_PORT" "$OPT_HTTP_PORT" "$OPT_HTTPS_PORT"; do
        if [[ -n "$_p" ]] && ! port_gueltig "$_p"; then
            echo "FEHLER: Ports muessen ganze Zahlen von 1 bis 65535 sein (erhalten: $_p)." >&2
            exit 2
        fi
    done
    if [[ -n "$OPT_SHA256" && ! "$OPT_SHA256" =~ ^[0-9a-f]{64}$ ]]; then
        echo "FEHLER: --erwarte-sha256 ist keine 64-stellige Hex-Pruefsumme." >&2
        exit 2
    fi
    if $OPT_OHNE_SIGNATUR; then
        if $OPT_NON_INTERACTIVE || [[ ! -f "$LOCAL_TARBALL" || -z "$OPT_SHA256" ]]; then
            echo "FEHLER: --ohne-signatur-fortfahren ist nur interaktiv mit lokalem" >&2
            echo "  postbuch-latest.tar.gz und --erwarte-sha256=<unabhaengig bekannter Hash> erlaubt." >&2
            exit 2
        fi
    fi
    # `parse_args` darf bei der normalen Aufrufvariante ohne
    # --install-dir nicht mit Status 1 enden: unter `set -e` würde der
    # Installer sonst noch vor Banner und Auswahlmenü geräuschlos abbrechen.
    if [[ -n "$OPT_INSTALL_DIR" ]]; then
        [[ "$OPT_INSTALL_DIR" == /* ]] || OPT_INSTALL_DIR="$PWD/$OPT_INSTALL_DIR"
        OPT_INSTALL_DIR="${OPT_INSTALL_DIR%/}"
        DEFAULT_INSTALL_DIR="$OPT_INSTALL_DIR"
        INSTALL_DIR_QUELLE="--install-dir"
    else
        installationsverzeichnis_ermitteln
    fi
}

# ── Installationsverzeichnis finden ─────────────────────────────────────────
# Pro Rechner ist genau eine postbuch.net-Instanz zulaessig. Sie muss aber
# nicht unter ~/postbuch liegen. Ohne --install-dir wird sie in dieser
# Reihenfolge gesucht:
#   1. Verzeichnis dieses Skripts (Aufruf von <Installation>/install.sh bzw.
#      <Installation>/deploy-pages/install.sh)
#   2. aktuelles Arbeitsverzeichnis (cd <Installation> && curl … | bash)
#   3. Merkdatei ~/.postbuch-installdir, geschrieben bei Installation/Update
#   4. Standard ~/postbuch
# Ein Git-Arbeitsstand ist nie eine Installation: Releases enthalten kein .git.
MERKDATEI_NAME=".postbuch-installdir"
INSTALL_DIR_QUELLE="Standard"

# Liegt im Installationsverzeichnis, solange eine Erstinstallation nicht
# fertig ist (vom Kopieren der Dateien bis zum gestarteten Stack).
UNVOLLSTAENDIG_MARKE=.installation-unvollstaendig

# Eine abgebrochene Erstinstallation hat nie eine Nutzerin oder einen Nutzer
# gesehen: Ihr Verzeichnis darf nach Rückfrage ganz weg. Eine gewählte Ablage
# liegt außerhalb und bleibt unberührt.
unvollstaendige_installation_verwerfen() {
    local wahl="" dc=(docker compose)
    echo ""
    warn "Unter $INSTALL_DIR liegt eine abgebrochene Erstinstallation."
    echo "  Sie wurde nie fertig eingerichtet. Ein Ordner für die Ablage bleibt, wo er ist."
    echo ""
    echo "    [1]  Verwerfen und neu installieren"
    echo "    [2]  Abbrechen"
    echo ""
    while ! [[ "$wahl" =~ ^[12]$ ]]; do
        read -rp "  Auswahl [1/2]: " wahl </dev/tty || tty_weg
    done
    [[ "$wahl" == 1 ]] || exit 0
    if [[ -z "$INSTALL_DIR" || "$INSTALL_DIR" == / || "$INSTALL_DIR" == "$LAUFZEIT_HOME" \
          || -e "$INSTALL_DIR/.git" || ! -f "$INSTALL_DIR/$UNVOLLSTAENDIG_MARKE" ]]; then
        error "$INSTALL_DIR wird nicht gelöscht."
    fi
    agent_sperre_nehmen
    if [[ -f "$INSTALL_DIR/docker-compose.yml" ]] && command -v docker >/dev/null 2>&1; then
        docker info >/dev/null 2>&1 || dc=(sudo docker compose)
        ( cd "$INSTALL_DIR" && "${dc[@]}" down --remove-orphans ) \
            || error "Die Container der abgebrochenen Installation ließen sich nicht stoppen."
    fi
    safe_rm_rf "$INSTALL_DIR" || error "$INSTALL_DIR ließ sich nicht löschen."
    # Brach der Lauf nach der Einrichtung des Host-Agenten ab, zeigt dieser auf
    # den eben gelöschten Ordner. Ein Agent einer anderen Installation bleibt.
    local agent_ziel
    agent_ziel=$(grep '^POSTBUCH_INSTALL_DIR=' "$AGENT_CONF" 2>/dev/null | tail -n1 | cut -d'=' -f2- || true)
    [[ -n "$agent_ziel" && "$agent_ziel" == "$INSTALL_DIR" ]] && remove_update_agent
    success "Abgebrochene Installation verworfen."
}

ist_installation() {   # $1 = Verzeichnis
    [[ -n "$1" && -f "$1/docker-compose.yml" && -f "$1/.env" \
       && -f "$1/VERSION" && ! -e "$1/.git" ]]
}

# Alle Merkdateien, die fuer diesen Lauf in Frage kommen. Unter sudo zaehlt
# zusaetzlich das Home des aufrufenden Nutzers, damit ein spaeterer Aufruf
# mit oder ohne sudo dieselbe Instanz findet.
merkdateien() {
    printf '%s\n' "$LAUFZEIT_HOME/$MERKDATEI_NAME"
    if [[ $(id -u) -eq 0 && -n "${SUDO_USER:-}" && "$SUDO_USER" != "root" ]]; then
        local h
        h=$(getent passwd "$SUDO_USER" 2>/dev/null | cut -d: -f6)
        [[ -n "$h" && "$h" != "$LAUFZEIT_HOME" ]] && printf '%s\n' "$h/$MERKDATEI_NAME"
    fi
    return 0
}

merkdatei_lesen() {   # gibt einen gueltigen Installationspfad aus oder nichts
    local f pfad
    while IFS= read -r f; do
        [[ -f "$f" ]] || continue
        pfad=$(head -n1 "$f" 2>/dev/null | tr -d '\r')
        if [[ "$pfad" == /* ]] && ist_installation "$pfad"; then
            printf '%s' "$pfad"
            return 0
        fi
    done < <(merkdateien)
    return 0
}

installationsverzeichnis_ermitteln() {
    local kandidat gefunden=""
    for kandidat in "$SCRIPT_DIR" "$(dirname "$SCRIPT_DIR")" "$PWD"; do
        # Die Elternstufe gilt nur fuer <Installation>/deploy-pages/install.sh.
        if [[ "$kandidat" == "$(dirname "$SCRIPT_DIR")" \
              && "$(basename "$SCRIPT_DIR")" != "deploy-pages" ]]; then
            continue
        fi
        if ist_installation "$kandidat"; then
            gefunden="$kandidat"
            # Bei `curl … | bash` gibt es kein Skript auf der Platte; dann
            # ist SCRIPT_DIR ohnehin das aktuelle Verzeichnis.
            if [[ "$kandidat" == "$PWD" && ( "$kandidat" != "$SCRIPT_DIR" || ! -f "$0" ) ]]; then
                INSTALL_DIR_QUELLE="aktuelles Verzeichnis"
            else
                INSTALL_DIR_QUELLE="Skriptverzeichnis"
            fi
            break
        fi
    done
    if [[ -z "$gefunden" ]]; then
        gefunden=$(merkdatei_lesen)
        [[ -n "$gefunden" ]] && INSTALL_DIR_QUELLE="Merkdatei ~/$MERKDATEI_NAME"
    fi
    if [[ -n "$gefunden" ]]; then
        DEFAULT_INSTALL_DIR="$gefunden"
    fi
    return 0
}

# Merkt sich die Installation fuer spaetere Aufrufe von ausserhalb. Fehler
# sind nicht fatal: --install-dir bleibt immer als Rueckweg.
merkdatei_schreiben() {   # $1 = Installationsverzeichnis
    local abs f besitzer
    abs=$(cd "$1" 2>/dev/null && pwd) || return 0
    while IFS= read -r f; do
        if printf '%s\n' "$abs" > "$f" 2>/dev/null; then
            chmod 644 "$f" 2>/dev/null || true
            if [[ $(id -u) -eq 0 ]]; then
                besitzer=$(stat -c '%u:%g' "$(dirname "$f")" 2>/dev/null) \
                    && chown "$besitzer" "$f" 2>/dev/null || true
            fi
        fi
    done < <(merkdateien)
    return 0
}

merkdatei_entfernen() {   # $1 = entferntes Installationsverzeichnis
    local f
    while IFS= read -r f; do
        [[ -f "$f" ]] || continue
        if [[ "$(head -n1 "$f" 2>/dev/null)" == "$1" ]]; then
            rm -f "$f" 2>/dev/null || sudo rm -f "$f" 2>/dev/null || true
        fi
    done < <(merkdateien)
    return 0
}

# ── sha256-Pruefung ──────────────────────────────────────────────────────────
# Wird VOR dem Entpacken ausgefuehrt und bricht ab, ohne $INSTALL_DIR anzufassen.
# Das ist der Unterschied zwischen "Update fehlgeschlagen" und "halber Quellbaum".
pruefe_sha256() {   # $1 = Datei, $2 = erwartete Summe
    local datei="$1" erwartet="$2" ist=""
    [[ -z "$erwartet" ]] && return 0
    if command -v sha256sum &>/dev/null; then
        ist=$(sha256sum "$datei" | awk '{print $1}')
    elif command -v shasum &>/dev/null; then
        ist=$(shasum -a 256 "$datei" | awk '{print $1}')
    else
        echo "WARNUNG: Weder sha256sum noch shasum vorhanden – Pruefsumme nicht verifizierbar." >&2
        return 1
    fi
    if [[ "$ist" != "$erwartet" ]]; then
        echo "FEHLER: Pruefsumme stimmt nicht." >&2
        echo "  erwartet: $erwartet" >&2
        echo "  gelesen:  $ist" >&2
        return 1
    fi
    echo "  Pruefsumme bestaetigt."
    return 0
}

# Erwartete Pruefsumme aus dem Release-Manifest holen — ohne JSON-Parser: alle
# Leerzeichen weg, dann das sha256-Feld INNERHALB von "tarball" greifen. Ein
# `jq` als neue Abhaengigkeit waere fuer dieses eine Feld nicht angemessen.
MANIFEST_ROH=""

# Manifest genau einmal holen und im Speicher halten. Version und Pruefsumme
# muessen aus DERSELBEN Abfrage stammen — zwei getrennte Abrufe koennten ein
# Release auseinanderreissen, wenn dazwischen veroeffentlicht wird.
manifest_holen() {
    [[ -n "$MANIFEST_ROH" ]] && return 0
    local roh v
    roh=$(feed_curl -fsS --max-time 20 "$MANIFEST_URL" 2>/dev/null | tr -d ' \t\n\r') || return 1
    [[ -n "$roh" ]] || return 1
    MANIFEST_ROH="$roh"
    # --zielversion: das Manifest muss genau diese Version nennen. Bei einer
    # flachen Quelle gibt es nur das neueste Manifest; ist dort inzwischen
    # etwas anderes veröffentlicht, wird nicht stillschweigend gewechselt.
    if [[ -n "$OPT_ZIELVERSION" ]]; then
        v=$(hole_manifest_version || true)
        if [[ "$v" != "$OPT_ZIELVERSION" ]]; then
            MANIFEST_ROH=""
            echo "FEHLER: Angefordert war Version $OPT_ZIELVERSION, das Manifest nennt ${v:-keine Version}." >&2
            return 1
        fi
    fi
}

# Version und Pruefsumme werden mit denselben Lesefunktionen geholt, aus denen
# signatur_kanonische_bytes() die signierten Bytes baut. Eine zweite Lesart des
# Manifests koennte einen anderen Wert liefern als den, den die Signatur deckt.
hole_erwartete_sha256() {
    manifest_holen || return 1
    local sha
    sha=$(manifest_unterfeld tarball sha256 || true)
    [[ "$sha" =~ ^[0-9a-f]{64}$ ]] || return 1
    printf '%s\n' "$sha"
}

hole_manifest_version() {
    manifest_holen || return 1
    local v
    v=$(manifest_feld version || true)
    [[ "$v" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ ]] || return 1
    printf '%s\n' "$v"
}

# Setzt RELEASE_URL auf den versionierten Dateinamen.
#
# Die Version wird streng als x.y.z geprueft, BEVOR sie in eine URL wandert —
# ein manipuliertes Manifest darf hier weder einen Pfad noch einen fremden Host
# einschleusen. Aus demselben Grund steht im Manifest bewusst KEIN URL-Feld
# (siehe VERBOTENE_FELDER in app/src/lib/update-manifest.js): der Feed sagt,
# WELCHE Version es gibt — von WO geladen wird, bestimmt allein $BASE_URL.
release_url_aktualisieren() {
    [[ -n "$RELEASE_URL" ]] && return 0
    local v
    v=$(hole_manifest_version || true)
    if [[ ! "$v" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]]; then
        echo "FEHLER: Konnte die Release-Version nicht aus $MANIFEST_URL lesen." >&2
        echo "  Ohne Version ist der Dateiname des Tarballs unbekannt." >&2
        echo "  Pruefe die Netzverbindung oder lege das Archiv lokal daneben." >&2
        return 1
    fi
    if $QUELLE_GITHUB; then
        RELEASE_URL="$BASE_URL/download/v$v/postbuch-$v.tar.gz"
    else
        RELEASE_URL="$BASE_URL/postbuch-$v.tar.gz"
    fi
    return 0
}

release_download() {   # $1=Zieldatei; flacher Standard mit Legacy-Fallback
    local ziel="$1" legacy_url
    release_url_aktualisieren || return 1
    if feed_curl -fsS -o "$ziel" "$RELEASE_URL"; then
        return 0
    fi
    $QUELLE_GITHUB && return 1
    legacy_url="$BASE_URL/releases/$(basename "$RELEASE_URL")"
    warn "Flaches Release-Asset nicht erreichbar; versuche den Legacy-Pfad."
    feed_curl -fsS -o "$ziel" "$legacy_url"
}

# ══════════════════════════════════════════════════════════════════════════════
# RELEASE-SIGNATUR (Ed25519)
# ══════════════════════════════════════════════════════════════════════════════
#
# Warum ueberhaupt: sha256 und Manifest kommen aus derselben Quelle. Wer dort
# schreiben kann, tauscht beides im selben Zug — die Pruefsumme passt dann
# anstandslos zum manipulierten Tarball. Die Signatur trennt "darf
# veroeffentlichen" von "darf ein Release autorisieren"; der private Schluessel
# liegt offline, nicht auf dem Publisher-Server.
#
# Die unten eingebetteten Schluessel sind der Vertrauensanker. Sobald mindestens
# ein Schluessel vorhanden ist, sind fehlende, unpruefbare und falsche
# Signaturen vom ersten Kontakt an ein harter Abbruch. Die lokale Vertrauensdatei
# protokolliert nur die hoechste akzeptierte Version (Anti-Downgrade); sie
# schaltet die Signaturpflicht nicht erst ein.

# Oeffentliche Release-Schluessel: "<id>:<base64>" je Zeile, Ed25519, 32 Byte roh.
#
# Der Block zwischen den Markern ist eine woertliche Kopie von
# AKZEPTIERTE_SCHLUESSEL in app/src/lib/release-signatur.js. Das ist Absicht:
# dieses Skript muss self-contained bleiben. Eine nachladbare Schluesseldatei
# waere genau die Luecke, die die Signatur schliessen soll — wer den Tarball
# liefert, duerfte dann auch den Schluessel liefern. Gegen Auseinanderlaufen
# der beiden Schluesselkopien:
#   node scripts/postbuch-signatur.mjs schluessel-pruefen
#
# Leere Liste = nur TLS + SHA-256; produktive Releases duerfen so nicht gebaut
# werden.
RELEASE_SCHLUESSEL=$(cat <<'SCHLUESSELEOF'
# BEGIN-RELEASE-SCHLUESSEL
k1:2T0Jp573KEVZQ+lFetYJELFIjphKYvD8tZ7wOqjknqI=
k2:rP7nktrzQf0gLLCAzwmzg1d9kN9GthpYaNcBi73sBP8=
# END-RELEASE-SCHLUESSEL
SCHLUESSELEOF
)

SIGNATUR_KONTEXT="postbuch-manifest-v1"
VERTRAUEN_DATEINAME=".postbuch-vertrauen"

# Testvektor 2 aus RFC 8032 (Ed25519). Er dient NICHT der Sicherheit, sondern
# der Faehigkeitspruefung: statt `openssl version` zu zerlegen, laesst sich
# jeder Kandidat einmal an einem bekannten Ergebnis messen. Er muss die gueltige
# Signatur annehmen UND die verfaelschte ablehnen — ein Werkzeug, das immer 0
# liefert, faellt damit auf.
TESTVEKTOR_MSG_HEX="72"
TESTVEKTOR_PUB="PUAXw+hDiVqStwqnTRt+vJyYLM8uxJaMwM1V8Sr0Zgw="
TESTVEKTOR_SIG="kqAJqfDUyrhyDoILX2QlQKKye1QWUD+Ps3YiI+vbadoIWsHkPhWZbkWPNhPQ8R2MOHsurrQwKu6wDSkWErsMAA=="
TESTVEKTOR_SIG_KAPUTT="k6AJqfDUyrhyDoILX2QlQKKye1QWUD+Ps3YiI+vbadoIWsHkPhWZbkWPNhPQ8R2MOHsurrQwKu6wDSkWErsMAA=="

SIG_VERIFIER=""              # "openssl" | "docker" | "" (keiner gefunden)
SIG_VERIFIER_GEPRUEFT=false
SIG_ERGEBNIS="ungeprueft"    # gueltig|ungueltig|fehlt|unbekannter-schluessel|
                             # kein-verifier|kein-manifest|unkonfiguriert
# Ergebnis einer gültigen Prüfung für den Erstinstallationspfad. Dort wird das
# Zielverzeichnis bewusst erst NACH dem Gate angelegt; die lokalen Variablen
# aus pruefe_release_signatur() wären dann nicht mehr erreichbar.
SIG_PIN_SCHLUESSEL=""
SIG_PIN_HOECHSTE_VERSION=""

# ── Manifest-Felder lesen ────────────────────────────────────────────────────
# $MANIFEST_ROH ist das Manifest ohne jedes Leerzeichen (siehe manifest_holen).
# Jeder gelesene Wert wird gegen eine Regex geprueft, bevor er irgendwo landet —
# er kommt von aussen, auch wenn er gleich signaturgeprueft wird.

manifest_feld() {   # $1 = Feldname -> Rohwert ohne Anfuehrungszeichen
    printf '%s' "$MANIFEST_ROH" \
        | grep -o "\"$1\":\(\"[^\"]*\"\|[0-9]\{1,15\}\|true\|false\|null\)" \
        | head -n1 | cut -d: -f2- | tr -d '"'
}

manifest_unterfeld() {   # $1 = Objektname, $2 = Feldname
    printf '%s' "$MANIFEST_ROH" \
        | grep -o "\"$1\":{[^}]*}" | head -n1 \
        | grep -o "\"$2\":\(\"[^\"]*\"\|[0-9]\{1,15\}\|null\)" \
        | head -n1 | cut -d: -f2- | tr -d '"'
}

# ── Die signierten Bytes ─────────────────────────────────────────────────────
# Signiert wird NICHT die Datei und NICHT ein kanonisiertes JSON, sondern diese
# kompakte Bytefolge. Grund: dieses Skript muesste sonst in reinem bash
# kanonisieren (RFC 8785) — schon die Zahlen-Serialisierung liefe gegenueber
# Node auseinander. TUF, minisign und Sparkle umgehen JSON-Kanonisierung aus
# demselben Grund.
#
# Muss zeichengleich zu kanonischeBytes() in app/src/lib/release-signatur.js
# sein. Wer hier etwas aendert, aendert es dort mit.
#
# `changelog` ist bewusst NICHT abgedeckt: reiner Anzeigetext, in bash nicht
# verlaesslich zu loesen, steuert nichts. Er laeuft ohnehin durch textFeld()
# (kein Markup, keine URLs).
signatur_kanonische_bytes() {   # $1 = Zieldatei
    local schema version datum sicher mindest tsha tgroesse isha

    schema=$(manifest_feld schemaVersion)
    version=$(manifest_feld version)
    datum=$(manifest_feld veroeffentlichtAm)
    sicher=$(manifest_feld sicherheitsrelevant)
    mindest=$(manifest_feld mindestVersion)
    tsha=$(manifest_unterfeld tarball sha256)
    tgroesse=$(manifest_unterfeld tarball groesse)
    isha=$(manifest_unterfeld installer sha256)

    [[ "$schema"   =~ ^[0-9]{1,3}$ ]]                     || return 1
    [[ "$version"  =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ ]]    || return 1
    [[ "$datum"    =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]]     || return 1
    [[ "$tsha"     =~ ^[0-9a-f]{64}$ ]]                   || return 1
    [[ "$tgroesse" =~ ^[0-9]{1,12}$ ]]                    || return 1

    case "$sicher" in
        true)  sicher="ja" ;;
        false|null|"") sicher="nein" ;;
        *) return 1 ;;
    esac
    if [[ -z "$mindest" || "$mindest" == "null" ]]; then
        mindest="-"
    elif [[ ! "$mindest" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ ]]; then
        return 1
    fi
    if [[ -z "$isha" || "$isha" == "null" ]]; then
        isha="-"
    elif [[ ! "$isha" =~ ^[0-9a-f]{64}$ ]]; then
        return 1
    fi

    printf '%s\n%s\n%s\n%s\n%s\n%s\n%s\n%s\n%s\n' \
        "$SIGNATUR_KONTEXT" "$schema" "$version" "$datum" "$sicher" \
        "$mindest" "$tsha" "$tgroesse" "$isha" > "$1"
}

# ── Verifier 1: openssl ──────────────────────────────────────────────────────
# `openssl pkeyutl -verify -rawin` ist der einzige CLI-Weg zu Ed25519 und
# existiert erst ab OpenSSL 3.0. Debian 11 und Ubuntu 20.04 liefern 1.1.1 und
# koennen es nicht — deshalb die Kaskade und der Selbsttest, statt hier eine
# Versionsnummer zu zerlegen.
verifier_openssl() {   # $1 = Datendatei, $2 = Signatur (Base64), $3 = Pubkey (Base64)
    command -v openssl >/dev/null 2>&1 || return 2
    local tmp rc
    tmp=$(mktemp -d) || return 2
    if ! printf '%s' "$2" | base64 -d > "$tmp/sig" 2>/dev/null; then
        rm -rf "$tmp"; return 2
    fi
    # 32 Rohbytes in ein SPKI-PEM verpacken. Der DER-Kopf fuer Ed25519 (RFC 8410)
    # ist konstant und 12 Byte lang — glatt durch 3 teilbar, seine Base64-Form
    # "MCowBQYDK2VwAyEA" endet also exakt auf einer Blockgrenze. Der Rohschluessel
    # laesst sich deshalb direkt anhaengen, ohne Bytes zu rechnen.
    {
        printf -- '-----BEGIN PUBLIC KEY-----\n'
        printf 'MCowBQYDK2VwAyEA%s\n' "$3"
        printf -- '-----END PUBLIC KEY-----\n'
    } > "$tmp/pub.pem"
    openssl pkeyutl -verify -rawin -pubin -inkey "$tmp/pub.pem" \
        -sigfile "$tmp/sig" -in "$1" >/dev/null 2>&1
    rc=$?
    rm -rf "$tmp"
    return $rc
}

# ── Verifier 2: Node in einem lokal vorhandenen Container ────────────────────
# Node bringt sein eigenes OpenSSL 3.x mit und kann Ed25519 seit v12 — die
# 1.1.1-Huerde des Hosts ist damit umgangen. Docker ist ohnehin harte
# Voraussetzung fuer Postbuch.
#
# Bewusst KEIN Pull: bei einer Erstinstallation gibt es noch kein Image, und
# dann soll dieser Weg sauber ausfallen statt aus dem Netz nachzuladen. Ohne
# Anker ist das folgenlos (nur eine Warnung); mit Anker bricht der Lauf ab.
verifier_docker() {   # $1 = Datendatei, $2 = Signatur (Base64), $3 = Pubkey (Base64)
    local dk="" bild="" kandidat basis
    if command -v docker >/dev/null 2>&1 && docker info >/dev/null 2>&1; then
        dk="docker"
    elif command -v sudo >/dev/null 2>&1 && sudo -n docker info >/dev/null 2>&1; then
        dk="sudo docker"
    else
        return 2
    fi

    # Der Image-Name folgt dem Compose-Projekt, also dem Verzeichnisnamen.
    basis=$(basename "${INSTALL_DIR:-$DEFAULT_INSTALL_DIR}" 2>/dev/null || echo postbuch)
    for kandidat in "${basis}-app:latest" "postbuch-app:latest" \
                    "postbuch-unified-app:latest" "node:24-alpine" "node:24" \
                    "node:22-alpine" "node:22"; do
        if $dk image inspect "$kandidat" >/dev/null 2>&1; then bild="$kandidat"; break; fi
    done
    [[ -n "$bild" ]] || return 2

    # --entrypoint node ist Pflicht: das App-Image startet sonst seinen eigenen
    # Entrypoint (DB abwarten, Schema anwenden, App hochfahren).
    # --network none, weil dieser Schritt nichts aus dem Netz braucht.
    # Skript ueber stdin statt `node -e`, Daten ueber die Umgebung — so gibt es
    # keine Quoting-Grenze zwischen Manifest und Shell. Signatur, Pubkey und
    # Manifest sind oeffentliche Daten; dass sie kurz in `ps` sichtbar sind,
    # ist folgenlos.
    MANIFEST_B64=$(base64 -w0 < "$1" 2>/dev/null || base64 < "$1" | tr -d '\n') \
    SIG_B64="$2" PUB_B64="$3" \
    $dk run --rm -i --network none \
        -e MANIFEST_B64 -e SIG_B64 -e PUB_B64 \
        --entrypoint node "$bild" - <<'NODEEOF'
const c = require('crypto');
try {
  const roh = Buffer.from(process.env.PUB_B64, 'base64');
  if (roh.length !== 32) process.exit(3);
  const pub = c.createPublicKey({
    key: { kty: 'OKP', crv: 'Ed25519', x: roh.toString('base64url') },
    format: 'jwk',
  });
  const sig = Buffer.from(process.env.SIG_B64, 'base64');
  const msg = Buffer.from(process.env.MANIFEST_B64, 'base64');
  // Bei Ed25519 ist der Algorithmus-Parameter zwingend null: EdDSA hasht selbst.
  process.exit(c.verify(null, msg, pub, sig) ? 0 : 1);
} catch (e) { process.exit(3); }
NODEEOF
}

# ── Kaskade + Selbsttest ─────────────────────────────────────────────────────
# Ein Kandidat gilt nur dann als brauchbar, wenn er den bekannten Testvektor
# annimmt UND die um ein Bit verfaelschte Signatur ablehnt.
verifier_ermitteln() {
    $SIG_VERIFIER_GEPRUEFT && { [[ -n "$SIG_VERIFIER" ]]; return; }
    SIG_VERIFIER_GEPRUEFT=true

    local probe kandidat
    probe=$(mktemp) || return 1
    printf '%s' "$TESTVEKTOR_MSG_HEX" | { command -v xxd >/dev/null 2>&1 \
        && xxd -r -p > "$probe" || printf 'r' > "$probe"; }

    for kandidat in openssl docker; do
        if "verifier_$kandidat" "$probe" "$TESTVEKTOR_SIG" "$TESTVEKTOR_PUB" \
           && ! "verifier_$kandidat" "$probe" "$TESTVEKTOR_SIG_KAPUTT" "$TESTVEKTOR_PUB"; then
            SIG_VERIFIER="$kandidat"
            break
        fi
    done
    rm -f "$probe"
    [[ -n "$SIG_VERIFIER" ]]
}

# ── Versionsanker ────────────────────────────────────────────────────────────
# Liegt als Punktdatei direkt im Installationsverzeichnis. Bewusst NICHT unter
# data/update/: das ist schreibbar in den app-Container gemountet, ein
# kompromittierter Container koennte sonst den Anti-Downgrade-Stand
# manipulieren. Die Signaturpflicht selbst folgt immer aus den eingebetteten
# Schluesseln und laesst sich durch Loeschen dieser Datei nicht abschalten.
# Das Installationsverzeichnis selbst ist in
# keinen Container gemountet, und `tar -xzf --strip-components=1` fasst nur an,
# was im Archiv steht — die Datei ueberlebt jedes Update.
V_SCHLUESSEL=""; V_SEIT=""; V_HOECHSTE=""

vertrauen_datei() {
    printf '%s/%s' "${INSTALL_DIR:-$DEFAULT_INSTALL_DIR}" "$VERTRAUEN_DATEINAME"
}

vertrauen_lesen() {
    V_SCHLUESSEL=""; V_SEIT=""; V_HOECHSTE=""
    local d k v; d=$(vertrauen_datei)
    [[ -f "$d" ]] || return 1
    while IFS='=' read -r k v; do
        case "$k" in
            schluessel)      [[ "$v" =~ ^[a-z0-9-]{1,16}$ ]]                  && V_SCHLUESSEL="$v" ;;
            seit)            [[ "$v" =~ ^[0-9TZ:-]{1,32}$ ]]                  && V_SEIT="$v" ;;
            hoechsteVersion) [[ "$v" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ ]]      && V_HOECHSTE="$v" ;;
        esac
    done < "$d"
    [[ -n "$V_SCHLUESSEL" ]]
}

vertrauen_schreiben() {   # $1 = keyId, $2 = hoechste gesehene Version
    local d tmp; d=$(vertrauen_datei)
    tmp="$d.tmp.$$"
    {
        echo "# postbuch.net-Versionsanker — nicht von Hand loeschen."
        echo "# Speichert die hoechste gueltig signierte Version fuer Anti-Downgrade."
        echo "# Die eingebetteten Schluessel verlangen unabhaengig von dieser Datei"
        echo "# vom ersten Kontakt an eine gueltige Signatur."
        echo "version=1"
        echo "schluessel=$1"
        echo "seit=${V_SEIT:-$(date -u '+%Y-%m-%dT%H:%M:%SZ')}"
        echo "hoechsteVersion=$2"
    } > "$tmp" 2>/dev/null || { rm -f "$tmp" 2>/dev/null; return 1; }
    chmod 644 "$tmp" 2>/dev/null || true
    mv -f "$tmp" "$d" 2>/dev/null || { rm -f "$tmp" 2>/dev/null; return 1; }
    if [[ $(id -u) -eq 0 ]]; then
        chown "$(installations_besitzer_bestimmen "$INSTALL_DIR")" "$d" || return 1
    fi
}

# ── Die eigentliche Pruefung ─────────────────────────────────────────────────
# Rueckgabe 0 = weitermachen, 1 = abbrechen (der Aufrufer hat dann noch NICHTS
# am Installationsverzeichnis geaendert).
pruefe_release_signatur() {
    local geimpft=false
    vertrauen_lesen && geimpft=true

    # Eine Fassung ohne eingebetteten Release-Schluessel kann nicht pruefen.
    # Produktive Releases werden vom Release-Gate in diesem Zustand abgelehnt.
    # Bewusst mit bash-Bordmitteln statt `grep -qv '\s'`: \s ist eine
    # GNU-Erweiterung und faellt auf BSD/macOS still auf die Nase — hier hiesse
    # "still" allerdings: die Pruefung waere ploetzlich aktiv oder plotzlich
    # nicht, je nach grep.
    local _zeile _hat_schluessel=false
    while IFS= read -r _zeile; do
        [[ "$_zeile" =~ ^[[:space:]]*(#.*)?$ ]] || { _hat_schluessel=true; break; }
    done <<< "$RELEASE_SCHLUESSEL"
    if ! $_hat_schluessel; then
        SIG_ERGEBNIS="unkonfiguriert"
        return 0
    fi

    if ! manifest_holen; then
        SIG_ERGEBNIS="kein-manifest"
        signatur_abbruch_oder_warnung "$geimpft" \
            "Das Release-Manifest ist nicht erreichbar oder passt nicht zur Anforderung." || return 1
        return 0
    fi

    local sig keyid
    sig=$(manifest_feld signatur)
    keyid=$(manifest_feld signaturKeyId)
    [[ "$keyid" =~ ^[a-z0-9-]{1,16}$ ]] || keyid=""

    # "fehlt" wird ab hier genauso behandelt wie "falsch". Sonst genuegte es,
    # das Feld zu entfernen.
    if [[ -z "$sig" || "$sig" == "null" || ! "$sig" =~ ^[A-Za-z0-9+/=]{1,512}$ ]]; then
        SIG_ERGEBNIS="fehlt"
        signatur_abbruch_oder_warnung "$geimpft" "Das Release-Manifest traegt keine Signatur." || return 1
        return 0
    fi

    if ! verifier_ermitteln; then
        SIG_ERGEBNIS="kein-verifier"
        if ! $OPT_OHNE_SIGNATUR; then
            echo "FEHLER: Auf diesem System laesst sich keine Ed25519-Signatur pruefen." >&2
            echo "  Weder 'openssl pkeyutl -rawin' (braucht OpenSSL 3.0) noch ein lokal" >&2
            echo "  vorhandenes Node-Image stehen zur Verfuegung." >&2
            echo "  Diese Installer-Version kennt fest eingebettete Release-Schluessel und" >&2
            echo "  verlangt deshalb eine Signatur. Abbruch — es wurde nichts veraendert." >&2
            echo "" >&2
            echo "  Wenn du sicher bist, dass das an einer fehlenden Pruefmoeglichkeit liegt" >&2
            echo "  und nicht an einem manipulierten Release: --ohne-signatur-fortfahren" >&2
            return 1
        fi
        echo "  WARNUNG: Keine Ed25519-Pruefmoeglichkeit auf diesem System – wegen"
        echo "           --ohne-signatur-fortfahren wird mit lokalem, gepinntem Archiv fortgefahren."
        return 0
    fi

    local bytes; bytes=$(mktemp) || return 1
    if ! signatur_kanonische_bytes "$bytes"; then
        rm -f "$bytes"
        SIG_ERGEBNIS="ungueltig"
        signatur_abbruch_oder_warnung "$geimpft" \
            "Das Release-Manifest ist unvollstaendig — die signierten Felder fehlen." || return 1
        return 0
    fi

    # Gegen alle bekannten Schluessel pruefen. `signaturKeyId` ist nur ein
    # Hinweis: es kommt aus derselben Quelle wie die Signatur und darf deshalb
    # nicht darueber entscheiden, OB geprueft wird.
    local zeile id pub treffer=""
    while IFS= read -r zeile; do
        [[ "$zeile" =~ ^[[:space:]]*(#.*)?$ ]] && continue
        id="${zeile%%:*}"; pub="${zeile#*:}"
        [[ "$id" =~ ^[a-z0-9-]{1,16}$ ]] || continue
        [[ "$pub" =~ ^[A-Za-z0-9+/=]{43,44}$ ]] || continue
        if "verifier_$SIG_VERIFIER" "$bytes" "$sig" "$pub"; then treffer="$id"; break; fi
    done <<< "$RELEASE_SCHLUESSEL"
    rm -f "$bytes"

    if [[ -z "$treffer" ]]; then
        SIG_ERGEBNIS="ungueltig"
        signatur_abbruch_oder_warnung "$geimpft" \
            "Die Signatur des Release-Manifests ist ungueltig." || return 1
        return 0
    fi

    SIG_ERGEBNIS="gueltig"
    echo "  Signatur bestaetigt (Schluessel $treffer, geprueft per $SIG_VERIFIER)."

    # ── Rueckschritt-Schutz ──────────────────────────────────────────────────
    # Ein altes Release bleibt fuer immer gueltig signiert. Wer den Kanal
    # kontrolliert, koennte also eine aeltere Fassung mit bekannter Luecke
    # erneut ausspielen — die Signatur allein merkt das nicht. Deshalb wird die
    # hoechste je gesehene signierte Version mitgefuehrt.
    local mversion aelter
    mversion=$(manifest_feld version)
    if [[ -n "$V_HOECHSTE" && "$mversion" != "$V_HOECHSTE" ]]; then
        aelter=$(printf '%s\n%s' "$mversion" "$V_HOECHSTE" | sort -V | head -n1)
        if [[ "$aelter" == "$mversion" ]]; then
            if ! $OPT_ERLAUBE_RUECKSCHRITT; then
                echo "FEHLER: Das Manifest nennt Version $mversion, hier war schon $V_HOECHSTE" >&2
                echo "  signiert verfuegbar. Ein Rueckschritt wird nicht ausgefuehrt." >&2
                echo "  Absichtlich zurueck? --erlaube-rueckschritt" >&2
                return 1
            fi
            echo "  WARNUNG: Rueckschritt auf $mversion ausdruecklich erlaubt."
        fi
    fi

    # ── Versionsanker ────────────────────────────────────────────────────────
    # Nur eine tatsaechlich verifizierte Signatur aktualisiert den Anker.
    local hoechste="$mversion"
    if [[ -n "$V_HOECHSTE" ]]; then
        hoechste=$(printf '%s\n%s' "$mversion" "$V_HOECHSTE" | sort -V | tail -n1)
    fi
    SIG_PIN_SCHLUESSEL="$treffer"
    SIG_PIN_HOECHSTE_VERSION="$hoechste"
    if [[ -d "${INSTALL_DIR:-}" ]] || [[ -d "$DEFAULT_INSTALL_DIR" ]]; then
        if vertrauen_schreiben "$treffer" "$hoechste"; then
            $geimpft || echo "  Versionsanker fuer Anti-Downgrade gesetzt."
        else
            echo "  WARNUNG: Vertrauensanker konnte nicht geschrieben werden ($(vertrauen_datei))."
        fi
    fi
    return 0
}

# Gemeinsamer Ausgang fuer "Signatur nicht in Ordnung": eingebettete
# Release-Schluessel sind bereits der Vertrauensanker. TOFU gibt es nicht.
signatur_abbruch_oder_warnung() {   # $1 = geimpft (true/false), $2 = Meldung
    if ! $OPT_OHNE_SIGNATUR; then
        echo "FEHLER: $2" >&2
        echo "  Dieser Installer kennt fest eingebettete Release-Schluessel und verlangt" >&2
        echo "  deshalb von Anfang an eine gueltige Signatur." >&2
        echo "  Abbruch — es wurde nichts veraendert." >&2
        return 1
    fi
    echo "  WARNUNG: $2 Wegen --ohne-signatur-fortfahren wird mit lokalem, gepinntem Archiv fortgefahren."
    return 0
}

# ── Das Tor vor jedem Entpacken ──────────────────────────────────────────────
# Setzt ERWARTETE_SHA und prueft vorher die Signatur. Rueckgabe 1 = abbrechen.
#
# Wichtig: das Manifest wird AUCH dann geholt, wenn --erwarte-sha256 uebergeben
# wurde. Der Agent bekommt seine Pruefsumme von der App; wuerde dieses Skript
# sich darauf verlassen, bliebe genau der Weg ungeprueft, den fast jeder Admin
# benutzt (Klick im GUI). Stimmen beide Angaben nicht ueberein, ist das ein
# Abbruchgrund und keine Kleinigkeit.
manifest_gate() {
    ERWARTETE_SHA=""
    pruefe_release_signatur || return 1

    # Der lokale Stand ist auch ohne vorhandene Vertrauensdatei eine
    # Anti-Downgrade-Grenze. Ein altes, weiterhin korrekt signiertes Manifest
    # darf eine neuere Installation nicht zurücksetzen.
    local mversion installiert lower install_basis
    mversion=$(manifest_feld version)
    install_basis="${INSTALL_DIR:-$DEFAULT_INSTALL_DIR}"
    installiert=""
    [[ -f "$install_basis/VERSION" ]] && installiert=$(tr -d '[:space:]' < "$install_basis/VERSION")
    if [[ "$mversion" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ \
          && "$installiert" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ \
          && "$mversion" != "$installiert" ]]; then
        lower=$(printf '%s\n%s\n' "$mversion" "$installiert" | sort -V | head -n1)
        if [[ "$lower" == "$mversion" && "$OPT_ERLAUBE_RUECKSCHRITT" != "true" ]]; then
            echo "FEHLER: Das signierte Manifest nennt Version $mversion, installiert ist $installiert." >&2
            echo "  Ein Rueckschritt wird nicht ausgefuehrt." >&2
            return 1
        fi
    fi

    local aus_manifest=""
    aus_manifest=$(hole_erwartete_sha256 || true)

    if [[ -n "$OPT_SHA256" ]]; then
        if [[ -n "$aus_manifest" && "$aus_manifest" != "$OPT_SHA256" ]]; then
            echo "FEHLER: Die angeforderte Pruefsumme passt nicht zum aktuellen Manifest." >&2
            echo "  angefordert: $OPT_SHA256" >&2
            echo "  im Manifest: $aus_manifest" >&2
            echo "  Entweder wurde zwischenzeitlich veroeffentlicht — dann im GUI erneut auf" >&2
            echo "  Updates pruefen — oder eine der beiden Angaben stimmt nicht. Abbruch." >&2
            return 1
        fi
        ERWARTETE_SHA="$OPT_SHA256"
    else
        ERWARTETE_SHA="$aus_manifest"
    fi
    return 0
}

# Der Prueflauf der interaktiven Pfade. Setzt voraus, dass manifest_gate schon
# gelaufen ist. Bricht bei Abweichung ab, ohne $INSTALL_DIR angefasst zu haben.
tarball_pruefen_oder_abbrechen() {   # $1 = Tarball
    if [[ -z "$ERWARTETE_SHA" ]]; then
        error "Keine vertrauenswürdige Prüfsumme verfügbar. Abbruch – es wurde nichts verändert."
    fi
    info "Prüfe Prüfsumme des Downloads..."
    if ! pruefe_sha256 "$1" "$ERWARTETE_SHA"; then
        [[ "$1" != "$LOCAL_TARBALL" ]] && rm -f "$1"
        error "Der Download passt nicht zum Release-Manifest. Abbruch – es wurde nichts verändert."
    fi
}

# Entpackt ein bereits kryptographisch geprüftes Release zuerst in ein isoliertes
# Stage-Verzeichnis. GNU tar wird keine Gelegenheit gegeben, Pfade außerhalb des
# Stages oder Sonderdateien anzulegen.
release_stage_erstellen() {   # $1 = Tarball, setzt RELEASE_STAGE
    local archiv="$1" liste typen prefix manifest_version interne_version
    RELEASE_STAGE=""
    liste=$(mktemp) || return 1
    typen=$(mktemp) || { rm -f "$liste"; return 1; }
    if ! tar -tzf "$archiv" > "$liste" || ! tar -tvzf "$archiv" > "$typen"; then
        rm -f "$liste" "$typen"
        echo "FEHLER: Release-Archiv ist nicht lesbar." >&2
        return 1
    fi
    if ! awk '
      BEGIN { ok=1; prefix="" }
      {
        p=$0
        if (p=="" || p ~ /^\// || p ~ /(^|\/)\.\.?(\/|$)/ || p ~ /\\/) ok=0
        split(p, a, "/")
        if (prefix=="") prefix=a[1]
        if (a[1] != prefix || prefix != "postbuch-unified") ok=0
      }
      END { exit ok ? 0 : 1 }
    ' "$liste"; then
        rm -f "$liste" "$typen"
        echo "FEHLER: Release-Archiv enthält unerlaubte Pfade oder ein falsches Präfix." >&2
        return 1
    fi
    if ! awk '{ t=substr($0,1,1); if (t!="-" && t!="d") exit 1 }' "$typen"; then
        rm -f "$liste" "$typen"
        echo "FEHLER: Release-Archiv enthält Links oder Sonderdateien." >&2
        return 1
    fi
    rm -f "$liste" "$typen"

    RELEASE_STAGE=$(mktemp -d "${INSTALL_DIR}.stage.XXXXXX") || return 1
    # Release-Code muss auch für den nicht-root nginx-Worker lesbar sein.
    # Secrets (.env, Caddyfile) werden erst später mit explizitem Modus 0600
    # ergänzt. Die umask darf deshalb nicht aus dem aufrufenden Prozess erben.
    if ! ( umask 022
        tar -xzf "$archiv" -C "$RELEASE_STAGE" --strip-components=1 \
            --no-same-owner --no-same-permissions
    ); then
        safe_rm_rf "$RELEASE_STAGE"
        RELEASE_STAGE=""
        echo "FEHLER: Release konnte nicht ins Stage-Verzeichnis entpackt werden." >&2
        return 1
    fi
    interne_version=""
    [[ -f "$RELEASE_STAGE/VERSION" ]] && interne_version=$(tr -d '[:space:]' < "$RELEASE_STAGE/VERSION")
    manifest_version=$(manifest_feld version)
    if [[ ! "$interne_version" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ \
          || ( -n "$manifest_version" && "$interne_version" != "$manifest_version" ) ]]; then
        safe_rm_rf "$RELEASE_STAGE"
        RELEASE_STAGE=""
        echo "FEHLER: VERSION im Release passt nicht zum signierten Manifest." >&2
        return 1
    fi
}

installations_besitzer_bestimmen() { # $1=Ziel → uid:gid
    local ziel="$1" eltern
    if [[ -e "$ziel" ]]; then
        stat -c '%u:%g' "$ziel"
        return
    fi
    # Eine Erstinstallation über sudo gehört weiterhin dem aufrufenden Nutzer,
    # nicht root. Fehlt die sudo-Herkunft, ist der Besitzer des Ziel-Elternpfads
    # die sicherste lokale Vorgabe (z. B. /home/pi für /home/pi/postbuch).
    if [[ $(id -u) -eq 0 && "${SUDO_UID:-}" =~ ^[0-9]+$ \
          && "${SUDO_GID:-}" =~ ^[0-9]+$ ]]; then
        printf '%s:%s' "$SUDO_UID" "$SUDO_GID"
        return
    fi
    eltern=$(dirname "$ziel")
    if [[ -d "$eltern" ]]; then
        stat -c '%u:%g' "$eltern"
    else
        printf '%s:%s' "$(id -u)" "$(id -g)"
    fi
}

# Übernimmt ausschließlich die im kryptografisch geprüften Stage enthaltenen
# Pfade. data/ und backups liegen nie im Stage und bleiben damit garantiert
# unangetastet. Das ist nötig, wenn der systemd-Agent als root aktualisiert:
# rsync -a/cp -a würden sonst root-Eigentum des Stages übernehmen.
release_stage_besitzer_wiederherstellen() { # $1=Stage $2=Ziel $3=uid:gid $4=Modus
    local stage="$1" ziel="$2" besitzer="$3" zielmodus="$4" quelle relativ zielpfad
    if [[ $(id -u) -eq 0 ]]; then
        while IFS= read -r -d '' quelle; do
            if [[ "$quelle" == "$stage" ]]; then
                zielpfad="$ziel"
            else
                relativ="${quelle#"$stage"/}"
                zielpfad="$ziel/$relativ"
            fi
            case "${relativ:-}" in
                data|data/*|backups|backups/*) continue ;;
            esac
            [[ -e "$zielpfad" || -L "$zielpfad" ]] || continue
            chown -h "$besitzer" "$zielpfad" || return 1
        done < <(find "$stage" -xdev -print0)
    fi
    chmod "$zielmodus" "$ziel" || return 1
}

release_persistente_besitzer_wiederherstellen() { # $1=Ziel $2=uid:gid
    local ziel="$1" besitzer="$2" relativ
    [[ $(id -u) -eq 0 ]] || return 0
    # Diese Dateien werden nicht aus dem Stage übernommen. Der root-Agent kann
    # sie trotzdem ersetzen; data/ und backups bleiben ausdrücklich außen vor.
    for relativ in .env .postbuch-vertrauen .postbuch-update-agent.log restart.sh caddy/Caddyfile docker-compose.override.yml; do
        [[ -e "$ziel/$relativ" || -L "$ziel/$relativ" ]] || continue
        chown -h "$besitzer" "$ziel/$relativ" || return 1
    done
}

release_stage_promoten() {   # $1 = Stage, $2 = Installationsverzeichnis
    local stage="$1" ziel="$2" env_tmp caddy_tmp="" besitzer zielmodus
    # data/ gehört nie zum Release; im Stage liegt höchstens die Build-Kopie
    # der lokalki.env (lokalki_env_bereitstellen).
    safe_rm_rf "$stage/data" || return 1
    besitzer=$(installations_besitzer_bestimmen "$ziel") || return 1
    zielmodus=$(stat -c '%a' "$ziel") || return 1
    env_tmp=$(mktemp) || return 1
    cp "$ziel/.env" "$env_tmp" || { rm -f "$env_tmp"; return 1; }
    chmod 600 "$env_tmp"
    if [[ -f "$ziel/caddy/Caddyfile" ]]; then
        caddy_tmp=$(mktemp) || { rm -f "$env_tmp"; return 1; }
        cp "$ziel/caddy/Caddyfile" "$caddy_tmp" || { rm -f "$env_tmp" "$caddy_tmp"; return 1; }
        chmod 600 "$caddy_tmp"
    fi

    # Eine docker-compose.override.yml gehört dem Betreiber, wie .env und
    # Caddyfile. Sie wirkt auf jeden Compose-Aufruf, auch auf die des Updates.
    if command -v rsync >/dev/null 2>&1; then
        if ! rsync -a --delete \
          --exclude='/.env' --exclude='/data/' --exclude='/backups/' \
          --exclude='/.postbuch-vertrauen' --exclude='/.postbuch-update-agent.log' \
          --exclude='/caddy/Caddyfile' --exclude='/docker-compose.override.yml' \
          "$stage/" "$ziel/"; then
            rm -f "$env_tmp" "$caddy_tmp"
            return 1
        fi
    else
        # Erst alle vom Release verwalteten Wurzeln entfernen, dann exakt den
        # Stage-Inhalt kopieren. Nur dokumentierte Laufzeitpfade bleiben stehen.
        local pfad basis
        for pfad in "$ziel"/* "$ziel"/.[!.]*; do
            [[ -e "$pfad" ]] || continue
            basis=$(basename "$pfad")
            case "$basis" in .env|data|backups|.postbuch-vertrauen|.postbuch-update-agent.log|docker-compose.override.yml) continue ;; esac
            safe_rm_rf "$pfad" || { rm -f "$env_tmp" "$caddy_tmp"; return 1; }
        done
        cp -a "$stage/." "$ziel/" || { rm -f "$env_tmp" "$caddy_tmp"; return 1; }
    fi
    cp "$env_tmp" "$ziel/.env" && chmod 600 "$ziel/.env" \
        || { rm -f "$env_tmp" "$caddy_tmp"; return 1; }
    if [[ -n "$caddy_tmp" ]]; then
        mkdir -p "$ziel/caddy"
        cp "$caddy_tmp" "$ziel/caddy/Caddyfile" && chmod 600 "$ziel/caddy/Caddyfile" \
            || { rm -f "$env_tmp" "$caddy_tmp"; return 1; }
    fi
    if ! release_stage_besitzer_wiederherstellen "$stage" "$ziel" "$besitzer" "$zielmodus"; then
        rm -f "$env_tmp" "$caddy_tmp"
        return 1
    fi
    release_persistente_besitzer_wiederherstellen "$ziel" "$besitzer" \
        || { rm -f "$env_tmp" "$caddy_tmp"; return 1; }
    rm -f "$env_tmp" "$caddy_tmp"
    return 0
}

# ── Safe-Mode ohne Rueckfrage ────────────────────────────────────────────────
# Gleiche Erkennung wie detect_and_offer_safe_mode(), aber ohne /dev/tty: im
# nicht-interaktiven Lauf wird Safe-Mode bei wenig RAM einfach aktiviert. Ein
# langsamer Build ist besser als ein OOM-Abbruch mitten im Update.
safe_mode_headless() {
    local mem_kb mem_mb cap
    mem_kb=$(grep -m1 '^MemTotal:' /proc/meminfo 2>/dev/null | awk '{print $2}' || echo 0)
    mem_mb=$(( mem_kb / 1024 ))
    [[ "$mem_mb" -le 0 || "$mem_mb" -ge 2048 ]] && return 0
    cap=$(( mem_mb * 70 / 100 ))
    [[ "$cap" -lt 512  ]] && cap=512
    [[ "$cap" -gt 1536 ]] && cap=1536
    SAFE_MODE=true
    WEB_BUILD_NODE_OPTIONS="--max-old-space-size=${cap}"
    echo "  Wenig RAM (${mem_mb} MB) – Safe-Mode aktiv (serieller Build, Heap ${cap} MB)."
}

# ── Docker-Voraussetzungen ohne Rueckfrage ───────────────────────────────────
docker_headless_pruefen() {
    command -v docker &>/dev/null || { echo "FEHLER: Docker ist nicht installiert." >&2; return 1; }
    docker compose version &>/dev/null 2>&1 || { echo "FEHLER: docker compose fehlt." >&2; return 1; }
    if docker info &>/dev/null 2>&1; then
        DOCKER_COMPOSE="docker compose"
    elif sudo -n docker info &>/dev/null 2>&1; then
        DOCKER_COMPOSE="sudo docker compose"
    else
        echo "FEHLER: Kein Zugriff auf den Docker-Daemon (weder direkt noch per sudo -n)." >&2
        return 1
    fi
    return 0
}

# ══════════════════════════════════════════════════════════════════════════════
# UPDATE-AGENT EINRICHTEN
# ══════════════════════════════════════════════════════════════════════════════
# Der Agent ist das, was ein Update im GUI ueberhaupt erst ausloesbar macht. Er
# laeuft auf dem HOST, nicht im Container: die App bleibt unprivilegiert und
# darf ein Update nur anfordern.
#
# Der Agent läuft ausschließlich als root-systemd-Timer. Der frühere cron-
# Fallback mischte nutzereigene Ausführung mit root-eigenen Dateien unter
# /usr/local/lib und konnte sich nach einem Update nicht zuverlässig erneuern.
#
# WICHTIG: Wird NUR bei interaktiven Laeufen angeboten. Im nicht-interaktiven
# Pfad wird ein Agent nie neu aktiviert — ein Update darf sich nicht selbst
# neue Rechte verschaffen.
AGENT_LIB="/usr/local/lib/postbuch"
AGENT_CONF="/etc/postbuch-update-agent.conf"

# ── Sperre gegen den Host-Agenten ────────────────────────────────────────────
# Installer und Agent dürfen nie gleichzeitig am Stack arbeiten (Befund
# 2026-11-20: Ein Update von Hand hob VERSION, eine Sekunde später tauschte der
# Agent das PostgreSQL-Image, beide ersetzten dieselben Container). Jeder Agent
# seit 2.10 nimmt bei jedem Takt `flock -n` auf $AGENT_LIB/state/agent.lock und
# endet sofort, wenn die Sperre belegt ist. Der Installer hält dieselbe Sperre
# für seine ganze Laufzeit.
#
# Gehalten wird sie von einem Hilfsprozess (`flock … sh`), der wartet, solange
# dieser Installer lebt (kill -0 auf $$). `exec` behält die Prozessnummer, die
# Übergabe an den neuen Installer behält die Sperre also ohne Zutun; der neue
# erkennt das an POSTBUCH_SPERRE_PID == $$. Endet der Installer (auch per kill),
# ist die Sperre spätestens nach einer Sekunde frei.
# Bewusst keine Pipe oder fd: sudo mit use_pty reicht EOF nicht verlässlich
# durch, und jedes Kind (docker compose, Hintergrundschleifen) erbte den fd.
# Das Statusverzeichnis gehört root (700): ohne root über sudo.
#
# Schnittstelle, die nie inkompatibel geändert werden darf: Pfad der Sperrdatei
# und `flock` darauf (siehe AUSLIEFERUNG-RELEASE.md, „Feste Schnittstellen“).
vom_agenten_gestartet() {
    # Der Agent hält die Sperre schon, ein zweites flock würde auf ihn warten.
    # Alte Agenten setzen keine Variable; deshalb zusätzlich die Elternkette.
    [[ "${POSTBUCH_AGENT_SPERRE:-}" == 1 ]] && return 0
    local pid="$PPID" n=0 befehl
    while [[ "$pid" =~ ^[0-9]+$ && "$pid" -gt 1 && "$n" -lt 25 ]]; do
        befehl=$(tr '\0' ' ' < "/proc/$pid/cmdline" 2>/dev/null) || break
        [[ "$befehl" == *postbuch-update-agent* ]] && return 0
        pid=$(awk '/^PPid:/ {print $2; exit}' "/proc/$pid/status" 2>/dev/null)
        n=$((n + 1))
    done
    return 1
}

agent_sperre_nehmen() {
    local sperre="$AGENT_LIB/state/agent.lock" okdir sudo_cmd="" helfer_pid warte=0 max=1800
    [[ "${AGENT_SPERRE_AKTIV:-false}" == true ]] && return 0
    if [[ "${POSTBUCH_SPERRE_PID:-}" == "$$" ]]; then
        AGENT_SPERRE_AKTIV=true          # nach der Übergabe: Sperre läuft weiter
        return 0
    fi
    vom_agenten_gestartet && return 0
    # Ohne Agent (Erstinstallation, kein Update-Dienst) gibt es nichts zu sperren.
    [[ -d "$AGENT_LIB/state" ]] || return 0
    command -v flock &>/dev/null || return 0
    if [[ $(id -u) -ne 0 ]]; then
        command -v sudo &>/dev/null || { warn "Ohne sudo kann der Update-Dienst nicht angehalten werden."; return 0; }
        if ! sudo -n true 2>/dev/null; then
            if $OPT_NON_INTERACTIVE; then
                warn "Ohne sudo kann der Update-Dienst nicht angehalten werden."
                return 0
            fi
            info "Der Update-Dienst wird für diesen Lauf angehalten (sudo):"
            sudo -v || { warn "Ohne sudo kann der Update-Dienst nicht angehalten werden."; return 0; }
        fi
        sudo_cmd="sudo -n"
    fi
    # Eigenes Verzeichnis statt Datei in /tmp: fs.protected_regular verbietet
    # root das Schreiben in fremde Dateien in /tmp.
    okdir=$(mktemp -d) || return 0
    # shellcheck disable=SC2016
    $sudo_cmd flock -w "$max" "$sperre" sh -c \
        'echo ok > "$1/ok"; while kill -0 "$2" 2>/dev/null; do sleep 1; done' \
        sh "$okdir" "$$" </dev/null >/dev/null 2>&1 &
    helfer_pid=$!
    while [[ ! -e "$okdir/ok" ]]; do
        if ! kill -0 "$helfer_pid" 2>/dev/null; then
            rm -rf "$okdir"
            if (( warte + 5 < max )); then
                warn "Der Update-Dienst konnte nicht angehalten werden. Es geht trotzdem weiter."
                return 0
            fi
            echo "FEHLER: Der Update-Dienst arbeitet seit $((max / 60)) Minuten (etwa ein Update oder ein Download aus der Oberfläche). Bitte später erneut starten." >&2
            exit 1
        fi
        (( warte % 30 == 1 )) && info "Der Update-Dienst arbeitet gerade (etwa ein Update aus der Oberfläche). Warte, bis er fertig ist ..."
        sleep 1
        warte=$((warte + 1))
    done
    rm -rf "$okdir" 2>/dev/null || $sudo_cmd rm -rf "$okdir" 2>/dev/null || true
    AGENT_SPERRE_AKTIV=true
    export POSTBUCH_SPERRE_PID=$$
}

agent_systemd_bereit() {
    command -v systemctl &>/dev/null \
        && systemctl is-enabled --quiet postbuch-update-agent.timer 2>/dev/null \
        && systemctl is-active --quiet postbuch-update-agent.timer 2>/dev/null
}

install_update_agent() {
    local modus="${1:-normal}"
    local quelle="$INSTALL_DIR/scripts/postbuch-update-agent.sh"
    local hostconfig_quelle="$INSTALL_DIR/scripts/postbuch-hostconfig.sh"

    if [[ ! -f "$quelle" || ! -f "$hostconfig_quelle" ]]; then
        warn "Update-Agent nicht im Quellbaum gefunden ($quelle) – uebersprungen."
        return 1
    fi
    if ! command -v sudo &>/dev/null && [[ $(id -u) -ne 0 ]]; then
        warn "Ohne root/sudo kann der Update-Agent nicht eingerichtet werden."
        return 1
    fi
    if ! command -v systemctl &>/dev/null || [[ ! -d /etc/systemd/system ]]; then
        warn "Der Update-Agent benötigt systemd; Updates bleiben auf diesem System Handarbeit."
        return 1
    fi

    local SUDO="" agent_besitzer
    [[ $(id -u) -ne 0 ]] && SUDO="sudo"
    agent_besitzer=$(installations_besitzer_bestimmen "$INSTALL_DIR") || return 1

    $SUDO mkdir -p "$AGENT_LIB/state" || return 1
    $SUDO cp -f "$quelle" "$AGENT_LIB/postbuch-update-agent.sh" || return 1
    $SUDO cp -f "$hostconfig_quelle" "$AGENT_LIB/postbuch-hostconfig.sh" || return 1
    if ! $SUDO cp -f "$INSTALL_DIR/deploy-pages/install.sh" "$AGENT_LIB/install.sh" 2>/dev/null; then
        $SUDO cp -f "$0" "$AGENT_LIB/install.sh" || return 1
    fi
    $SUDO chmod 755 "$AGENT_LIB/postbuch-update-agent.sh" "$AGENT_LIB/postbuch-hostconfig.sh" "$AGENT_LIB/install.sh" || return 1
    $SUDO chown root:root "$AGENT_LIB/state" 2>/dev/null || true
    $SUDO chmod 700 "$AGENT_LIB/state" || return 1

    $SUDO tee "$AGENT_CONF" >/dev/null <<CONFEOF || return 1
POSTBUCH_INSTALL_DIR=$INSTALL_DIR
AGENT_MODE=$modus
CONFEOF
    $SUDO chmod 644 "$AGENT_CONF" || return 1

    # Übergabeverzeichnis anlegen und dem tatsächlichen Installationsbesitzer
    # geben. Das ist auch bei einem via sudo gestarteten Installer nicht root.
    mkdir -p "$INSTALL_DIR/data/update" 2>/dev/null \
        || $SUDO mkdir -p "$INSTALL_DIR/data/update"
    $SUDO chown -R "$agent_besitzer" "$INSTALL_DIR/data/update" 2>/dev/null || true
    chmod 755 "$INSTALL_DIR/data/update" 2>/dev/null || true

    $SUDO tee /etc/systemd/system/postbuch-update-agent.service >/dev/null <<'UNITEOF' || return 1
[Unit]
Description=postbuch.net Update-Agent (holt Update-Anforderungen der App ab)
After=docker.service
Wants=docker.service

[Service]
Type=oneshot
ExecStart=/usr/local/lib/postbuch/postbuch-update-agent.sh
# Kein Zeitlimit: Downloads dauern über langsame Leitungen Stunden. Abbrüche bei
# Stillstand regelt der Agent selbst.
TimeoutStartSec=infinity
UNITEOF
    $SUDO tee /etc/systemd/system/postbuch-update-agent.timer >/dev/null <<'TIMEREOF' || return 1
[Unit]
Description=postbuch.net Update-Agent minuetlich ausfuehren

[Timer]
OnBootSec=2min
OnUnitActiveSec=1min
AccuracySec=10s

[Install]
WantedBy=timers.target
TIMEREOF
    $SUDO systemctl daemon-reload || return 1
    $SUDO systemctl enable --now postbuch-update-agent.timer >/dev/null 2>&1 || return 1
    $SUDO systemctl is-enabled --quiet postbuch-update-agent.timer || return 1
    $SUDO systemctl is-active --quiet postbuch-update-agent.timer || return 1
    # Einen alten Nutzer-cron nach erfolgreicher systemd-Migration entfernen.
    # Die systemd-Instanz ist ab jetzt die einzige Agent-Quelle.
    if command -v crontab &>/dev/null; then
        local bestehende_cron
        bestehende_cron=$(crontab -l 2>/dev/null || true)
        if [[ "$bestehende_cron" == *postbuch-update-agent.sh* ]]; then
            { printf '%s\n' "$bestehende_cron" \
                | grep -v 'postbuch-update-agent.sh' || true; } \
                | crontab - || return 1
        fi
    fi
    success "Update-Agent als systemd-Timer eingerichtet (Modus: $modus)."
    return 0
}

aktualisiere_vorhandenen_update_agent() {
    # Ein bereits eingerichteter Agent ist Teil der Installation und muss nach
    # JEDEM erfolgreichen Update aus dem neuen Quellbaum aktualisiert werden.
    # Sonst kann gerade ein Fehler im Agenten den Weg zum eigenen Fix versperren.
    [[ -f "$AGENT_CONF" ]] || return 0

    local quelle="$INSTALL_DIR/scripts/postbuch-update-agent.sh"
    local hostconfig_quelle="$INSTALL_DIR/scripts/postbuch-hostconfig.sh"
    if [[ ! -f "$quelle" || ! -f "$hostconfig_quelle" || ! -f "$INSTALL_DIR/deploy-pages/install.sh" ]]; then
        warn "Update-Agent konnte nicht aktualisiert werden: Dateien fehlen im neuen Quellbaum."
        return 1
    fi

    local SUDO=""
    # Der Agent-Refresh ist absichtlich immer promptfrei. Benötigte Privilegien
    # werden beim Einrichten des Dienstes früh und sichtbar abgefragt; nach dem
    # langen Build darf niemals überraschend ein Passwortdialog erscheinen.
    [[ $(id -u) -ne 0 ]] && SUDO="sudo -n"

    if ! $SUDO cp -f "$quelle" "$AGENT_LIB/postbuch-update-agent.sh" \
        || ! $SUDO cp -f "$hostconfig_quelle" "$AGENT_LIB/postbuch-hostconfig.sh" \
        || ! $SUDO cp -f "$INSTALL_DIR/deploy-pages/install.sh" "$AGENT_LIB/install.sh" \
        || ! $SUDO chmod 755 "$AGENT_LIB/postbuch-update-agent.sh" "$AGENT_LIB/postbuch-hostconfig.sh" "$AGENT_LIB/install.sh"; then
        warn "Update-Agent wurde NICHT aktualisiert. Bitte die sudo-Meldung beheben; GUI-Updates bleiben bis dahin unsicher."
        return 1
    fi

    success "Vorhandener Update-Agent wurde aktualisiert."
}

SUDO_KEEPALIVE_PID=""

# Fragt EINMALIG früh und sichtbar nach dem Sudo-Passwort (statt es dem
# späteren "sudo -n" in aktualisiere_vorhandenen_update_agent zu überlassen)
# und hält den Sudo-Timestamp per Hintergrundschleife für die Laufzeit des
# Skripts wach. Ohne das würde ein evtl. sehr langer Build (schwache
# Hardware oder langsame Leitung) den Timestamp
# ablaufen lassen, bevor der Refresh danach drankommt — auf Systemen ohne
# passwortlosen Sudo scheitert der Refresh dann bei jedem Update lautlos.
sudo_keepalive_starten() {
    [[ $(id -u) -ne 0 ]] || return 0
    command -v sudo &>/dev/null || return 0
    # Erst ohne Passwort versuchen: „sudo -v“ fragt auch bei NOPASSWD, sobald
    # daneben eine Regel mit Passwort steht (so ab Werk auf Raspberry Pi OS).
    sudo -n true 2>/dev/null || sudo -v || {
        warn "Sudo-Authentifizierung fehlgeschlagen – der Update-Agent kann nach dem Build evtl. nicht aktualisiert werden."
        return 1
    }
    (
        while kill -0 "$$" 2>/dev/null; do
            sudo -n true 2>/dev/null
            sleep 50
        done
    ) &
    SUDO_KEEPALIVE_PID=$!
    # installer_log_starten() haengt bereits "installer_log_abschluss" als
    # EXIT-Trap ein (Protokollabschluss). Den hier NICHT ueberschreiben,
    # sondern verketten -- sonst faellt das Installationsprotokoll weg.
    trap 'kill "$SUDO_KEEPALIVE_PID" 2>/dev/null; installer_log_abschluss' EXIT
}

# Richtet den Host-Agenten ein bzw. rüstet ihn still nach – ohne Rückfrage:
# Über ihn steuert die Oberfläche Ports, Ablage, Dienste, DuckDNS und Updates.
# AUSSCHLIESSLICH im interaktiven Lauf: Im nicht-interaktiven Pfad wird ein
# Agent nie neu aktiviert, ein Update darf sich nicht selbst neue Rechte
# verschaffen. Ob die App nach neuen Versionen sucht, ist davon unabhängig
# (täglicher Feed-Job, in der Oberfläche umschaltbar).
agent_einrichten() {
    $OPT_NON_INTERACTIVE && return 0
    # Der gefuehrte Installer liest seine Antworten bewusst aus /dev/tty.
    # Daher nicht nur stdin pruefen, sondern den tatsaechlich verwendeten
    # Eingabekanal oeffnen. Pipe-Ausfuehrung ist kein unterstuetzter
    # Installationsweg.
    if ! { : </dev/tty; } 2>/dev/null; then
        return 0
    fi

    if [[ -f "$AGENT_CONF" ]] && agent_systemd_bereit; then
        # Der Agent bedient genau ein Installationsverzeichnis. Zeigt er auf
        # ein anderes (frühere Installation an anderem Ort), blieben Aufträge
        # dieser Instanz – etwa das Laden der lokalen KI – für immer liegen.
        local agent_ziel
        agent_ziel=$(grep '^POSTBUCH_INSTALL_DIR=' "$AGENT_CONF" 2>/dev/null | tail -n1 | cut -d'=' -f2- || true)
        if [[ -z "$agent_ziel" || "$agent_ziel" == "$INSTALL_DIR" ]]; then
            info "Host-Agent ist bereits eingerichtet."
            return 0
        fi
        warn "Der Host-Agent gehört noch zu einer anderen Installation ($agent_ziel) und wird auf diese umgestellt."
    elif [[ -f "$AGENT_CONF" ]]; then
        warn "Vorhandener Host-Agent ist nicht als aktiver systemd-Timer eingerichtet und wird jetzt repariert."
    fi

    info "Richte den Host-Agenten ein. Über ihn steuert die Oberfläche Ports, Ablage,"
    info "Dienste, HTTPS und Updates; dafür braucht er einmalig sudo-Rechte."
    install_update_agent normal \
        || warn "Host-Agent konnte nicht eingerichtet werden. Einstellungen, die den Rechner betreffen, und Updates aus der Oberfläche gehen erst nach einem erneuten Installer-Lauf."
}

# Prueft das App-interne Backup-Feature (_settings.backup.enabled, DB/Ablage-
# Cron in der Web-Oberflaeche) — NICHT den Vor-Update-Schnappschuss weiter
# unten, der ohnehin bei jedem Update automatisch laeuft. Rein informativ:
# aktiviert wird ausschliesslich in der Web-Oberflaeche, dieser Installer
# schreibt der laufenden App nie eigenmaechtig in die Einstellungen.
backup_feature_status_pruefen() {
    local DB_USER DB_PW DB_NAME wert
    DB_USER=$(grep '^POSTGRES_USER='     "$INSTALL_DIR/.env" | cut -d'=' -f2- || echo "postbuch")
    DB_PW=$(grep  '^POSTGRES_PASSWORD=' "$INSTALL_DIR/.env" | cut -d'=' -f2-)
    DB_NAME=$(grep '^POSTGRES_DB='      "$INSTALL_DIR/.env" | cut -d'=' -f2- || echo "postbuch")

    if ! docker_runtime inspect postbuch-postgres \
            --format '{{.State.Running}}' 2>/dev/null | grep -q "true"; then
        return 0
    fi

    wert=$(docker_runtime exec postbuch-postgres \
        env PGPASSWORD="$DB_PW" \
        psql -U "$DB_USER" -d "$DB_NAME" -tAc \
            "SELECT value->>'enabled' FROM postbuch._settings WHERE key='backup';" \
        2>/dev/null | tr -d '[:space:]')

    [[ "$wert" == "true" ]] && return 0

    panel "Backup ist nicht aktiv" "Auf dieser Instanz laeuft aktuell kein automatisches Backup
(Datenbank-Sicherung + Ablage). Ohne aktives Backup gehen Dokumente
und Daten bei einem Ausfall unwiederbringlich verloren."

    # Ohne TTY (z.B. versehentlich per Pipe/CI) nur der Hinweis oben, kein
    # Aktivierungsangebot — dieselbe Absicherung wie in agent_einrichten().
    $OPT_NON_INTERACTIVE && return 0
    if ! { : </dev/tty; } 2>/dev/null; then
        return 0
    fi

    echo ""
    local ans=""
    while [[ "$ans" != "j" && "$ans" != "J" && "$ans" != "n" && "$ans" != "N" ]]; do
        read -rp "  Backup jetzt aktivieren (taeglich 04:00 Uhr, Ablage wie bisher konfiguriert)? [J/n]: " ans </dev/tty || tty_weg
        [[ -z "$ans" ]] && ans="j"
    done
    if [[ "$ans" == "n" || "$ans" == "N" ]]; then
        info "Backup bleibt aus. Aktivierbar jederzeit in der Web-Oberflaeche unter Einstellungen -> Backup."
        return 0
    fi

    # Bestehenden Cron nie mit einem Default ueberschreiben — nur das
    # enabled-Bit setzen. Fehlt der Datensatz ganz, greift der Default aus
    # der INSERT-Zeile.
    if docker_runtime exec postbuch-postgres \
        env PGPASSWORD="$DB_PW" \
        psql -U "$DB_USER" -d "$DB_NAME" -v ON_ERROR_STOP=1 -q -c \
            "INSERT INTO postbuch._settings (key, value, updated_at)
             VALUES ('backup', '{\"enabled\": true, \"cron\": \"0 4 * * *\"}'::jsonb, NOW())
             ON CONFLICT (key) DO UPDATE
                 SET value = jsonb_set(postbuch._settings.value, '{enabled}', 'true'::jsonb),
                     updated_at = NOW();" \
        >/dev/null 2>&1; then
        success "Backup aktiviert. Wirksam, sobald die App als Teil dieses Updates neu startet."
    else
        warn "Backup konnte nicht automatisch aktiviert werden. Bitte manuell in der Web-Oberflaeche unter Einstellungen -> Backup einschalten."
    fi
}

remove_update_agent() {
    local SUDO=""
    [[ $(id -u) -ne 0 ]] && SUDO="sudo"
    if command -v systemctl &>/dev/null; then
        $SUDO systemctl disable --now postbuch-update-agent.timer >/dev/null 2>&1 || true
        $SUDO rm -f /etc/systemd/system/postbuch-update-agent.{service,timer}
        $SUDO systemctl daemon-reload >/dev/null 2>&1 || true
    fi
    if command -v crontab &>/dev/null; then
        crontab -l 2>/dev/null | grep -v 'postbuch-update-agent.sh' | crontab - 2>/dev/null || true
    fi
    $SUDO rm -rf "$AGENT_LIB" "$AGENT_CONF" 2>/dev/null || true
}

# ══════════════════════════════════════════════════════════════════════════════
# NICHT-INTERAKTIVES UPDATE (der Pfad des Agenten)
# ══════════════════════════════════════════════════════════════════════════════
# Kein einziger /dev/tty-Zugriff. Reihenfolge ist bewusst:
#   download → verify → backup → [dry-run: Ende] → extract → build → up
# Die Pruefsumme wird VOR dem Backup geprueft, damit ein kaputter Download nicht
# einmal ein Backup ausloest; das Backup wiederum liegt VOR dem Entpacken, damit
# es immer einen Rueckweg gibt.
# ── Übergabe an den Installer der neuen Version ──────────────────────────────
# Sobald das Archiv heruntergeladen und gegen das signierte Manifest geprüft
# ist, übernimmt der Installer aus genau diesem Archiv. Bauen, Umschalten und
# Agent-Refresh gehören zur neuen Compose-Datei; der alte Installer kennt deren
# Voraussetzungen nicht (etwa neue Pflichtdateien).
#
# Mechanik ohne eigene Schnittstelle: Neuer Installer und geprüftes Archiv
# liegen in einem privaten Ordner nebeneinander. Dort findet der neue Lauf das
# Archiv als LOCAL_TARBALL, lädt nichts nach und prüft Manifest, Signatur
# (gegen denselben lokalen Vertrauensanker) und Prüfsumme selbst noch einmal.
# Er bekommt dieselben Argumente plus --update, Installationsverzeichnis,
# Prüfsumme und Version; stdout, das Protokoll und der Exitcode für den
# Host-Agenten bleiben dank exec dieselben.
#
# Kehrt zurück (und der bisherige Installer macht weiter), wenn nicht
# übergeben wird: bereits übernommen, Rückschritt, Version unklar, identischer
# Installer, Lauf ohne Signatur oder ein nicht lesbarer neuer Installer.
an_neuen_installer_uebergeben() {   # $1 = geprüftes Archiv
    local archiv="$1" ziel aktuell lower ordner neu
    [[ "${POSTBUCH_UEBERGABE:-}" == 1 ]] && return 0
    $OPT_OHNE_SIGNATUR && return 0
    [[ -n "$ERWARTETE_SHA" ]] || return 0
    ziel=$(manifest_feld version)
    aktuell=""
    [[ -f "$INSTALL_DIR/VERSION" ]] && aktuell=$(tr -d '[:space:]' < "$INSTALL_DIR/VERSION")
    [[ "$ziel" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ && "$aktuell" =~ ^[0-9]{1,3}(\.[0-9]{1,3}){2}$ ]] || return 0
    # Ein Rückschritt bleibt beim laufenden Installer: Ein älterer Installer
    # kennt womöglich nicht alle Argumente dieses Laufs.
    lower=$(printf '%s\n%s\n' "$ziel" "$aktuell" | sort -V | head -n1)
    [[ "$lower" == "$aktuell" ]] || return 0

    ordner=$(mktemp -d "${TMPDIR:-/tmp}/postbuch-uebergabe.XXXXXX") || return 0
    chmod 700 "$ordner"
    neu="$ordner/install.sh"
    if ! tar -xzOf "$archiv" postbuch-unified/deploy-pages/install.sh > "$neu" 2>/dev/null \
          || [[ ! -s "$neu" ]] || ! bash -n "$neu" 2>/dev/null; then
        rm -rf -- "$ordner"
        echo "  Hinweis: Der Installer im Archiv ist nicht lesbar – das Update läuft mit diesem Installer weiter."
        return 0
    fi
    if [[ -f "$0" ]] && cmp -s "$neu" "$0"; then
        rm -rf -- "$ordner"
        return 0
    fi
    # Ein selbst abgelegtes lokales Archiv bleibt, wo es ist; ein Download
    # wandert in den Ordner und wird mit ihm aufgeräumt.
    if [[ "$archiv" == "$LOCAL_TARBALL" ]]; then
        cp -f "$archiv" "$ordner/postbuch-latest.tar.gz" || { rm -rf -- "$ordner"; return 0; }
    else
        mv -f "$archiv" "$ordner/postbuch-latest.tar.gz" || { rm -rf -- "$ordner"; return 0; }
    fi
    : > "$ordner/.postbuch-uebergabe"

    local args=("${INSTALLER_ARGS[@]}" --update "--install-dir=$INSTALL_DIR"
                "--erwarte-sha256=$ERWARTETE_SHA" "--zielversion=$ziel")
    echo "  Übergabe an den Installer von Version $ziel ..."
    export POSTBUCH_UEBERGABE=1 POSTBUCH_UEBERGABE_LOG="$INSTALL_LOG_FILE"
    export POSTBUCH_FEED_BASE_URL POSTBUCH_FEED_AUTH
    exec "${BASH:-bash}" "$neu" "${args[@]}"
    # exec kehrt nur bei einem Fehler zurück; dann fehlt das Archiv am alten Ort.
    echo "FEHLER: Der neue Installer konnte nicht gestartet werden. Es wurde nichts verändert." >&2
    exit 1
}

headless_update() {
    INSTALL_DIR="${OPT_INSTALL_DIR:-$DEFAULT_INSTALL_DIR}"

    if [[ ! -f "$INSTALL_DIR/docker-compose.yml" ]]; then
        echo "FEHLER: Keine Installation unter $INSTALL_DIR gefunden." >&2
        return 1
    fi
    docker_headless_pruefen || return 1
    safe_mode_headless

    # Der Host-Agent hat keinen Terminalzugriff. Die Quelle muss daher schon
    # vor dem ersten Netz- oder Backup-Schritt in der lokalen .env stehen.
    bezugsquelle_sicherstellen "$INSTALL_DIR/.env" || return 1
    # Zugangsdaten der Bezugsquelle aus der .env. Dieser Pfad gehoert dem
    # Update-Agenten: es gibt hier keine Konsole, also auch keine Rueckfrage —
    # fehlt die Zeile, bricht der Lauf mit einer eindeutigen Meldung ab, statt
    # spaeter an einem nackten HTTP 401 zu scheitern.
    if ! $QUELLE_GITHUB; then
        feed_auth_aus_env "$INSTALL_DIR/.env" || true
        feed_auth_uebernehmen
    fi
    if ! feed_auth_probe; then
        if $QUELLE_GITHUB; then
            echo "FEHLER: Das Release-Manifest ist nicht erreichbar: $MANIFEST_URL" >&2
        elif [[ -z "$FEED_AUTH_B64" ]]; then
            echo "FEHLER: Die Bezugsquelle antwortet nicht ohne Anmeldung." >&2
            echo "  POSTBUCH_FEED_AUTH in $INSTALL_DIR/.env eintragen (Form: benutzer:passwort)" >&2
            echo "  oder die Bezugsquelle und POSTBUCH_FEED_BASE_URL pruefen." >&2
        else
            echo "FEHLER: Die hinterlegten Zugangsdaten wurden abgelehnt oder die Bezugsquelle ist nicht erreichbar." >&2
        fi
        return 1
    fi

    echo "postbuch.net-Update (nicht-interaktiv)"
    echo "  Verzeichnis: $INSTALL_DIR"
    $OPT_DRY_RUN && echo "  PROBELAUF: es wird nichts ersetzt."

    # ── Manifest + Signatur, VOR dem Download ─────────────────────────────
    # Ein manipuliertes Release soll gar nicht erst auf die Platte kommen, und
    # ein Abbruch hier kostet niemanden einen Download.
    phase verify
    manifest_gate || return 1

    # ── download ──────────────────────────────────────────────────────────
    phase download
    local TARBALL
    if [[ -f "$LOCAL_TARBALL" ]]; then
        TARBALL="$LOCAL_TARBALL"
        echo "  Lokales Archiv gefunden – Download uebersprungen."
    else
        release_url_aktualisieren || return 1
        TARBALL="$(mktemp /tmp/postbuch-latest.XXXXXX.tar.gz)"
        echo "  Lade $RELEASE_URL ..."
        if ! release_download "$TARBALL"; then
            echo "FEHLER: Download fehlgeschlagen." >&2
            rm -f "$TARBALL"
            return 1
        fi
    fi

    # ── verify ────────────────────────────────────────────────────────────
    # $ERWARTETE_SHA kommt aus manifest_gate: entweder aus dem (signatur-
    # geprueften) Manifest oder aus --erwarte-sha256, wobei beide Angaben dort
    # bereits gegeneinander gehalten wurden.
    phase verify
    if [[ -z "$ERWARTETE_SHA" ]]; then
        echo "FEHLER: Keine vertrauenswuerdige Tarball-Pruefsumme verfuegbar." >&2
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        return 1
    elif ! pruefe_sha256 "$TARBALL" "$ERWARTETE_SHA"; then
        # Abbruch OHNE $INSTALL_DIR anzufassen. Genau dafuer steht verify hier.
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        return 1
    fi

    an_neuen_installer_uebergeben "$TARBALL"

    local NEW_VERSION="(unbekannt)" CURRENT_VERSION="(unbekannt)"
    [[ -f "$INSTALL_DIR/VERSION" ]] && CURRENT_VERSION=$(tr -d '[:space:]' < "$INSTALL_DIR/VERSION")
    phase extract
    if ! release_stage_erstellen "$TARBALL"; then
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        return 1
    fi
    NEW_VERSION=$(tr -d '[:space:]' < "$RELEASE_STAGE/VERSION")
    echo "  Installiert: $CURRENT_VERSION  →  Neu: $NEW_VERSION"

    # ── backup ────────────────────────────────────────────────────────────
    phase backup
    echo "  Erstelle Sicherung (Quellcode + Datenbank)..."
    backup_altbestand_besitz_sicherstellen || return 1
    postgres_altbestand_sicherstellen
    local BACKUP_RESULT
    BACKUP_RESULT=$(backup_current_installation) || true
    if [[ -n "$BACKUP_RESULT" && -d "$BACKUP_RESULT" \
          && -s "$BACKUP_RESULT/db.sql.gz" ]]; then
        echo "  Backup: $BACKUP_RESULT"
        POSTGRES_UMZUG_BACKUP="$BACKUP_RESULT"
    else
        echo "FEHLER: Vollständiges Backup einschließlich Datenbank konnte nicht erstellt werden – Abbruch." >&2
        safe_rm_rf "$RELEASE_STAGE"
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        return 1
    fi

    if $OPT_DRY_RUN; then
        phase fertig
        echo "  Probelauf beendet. Das Installationsverzeichnis wurde NICHT veraendert."
        safe_rm_rf "$RELEASE_STAGE"
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        return 0
    fi

    # Stage erhält nur für den Build eine geschützte Kopie der Laufzeitdateien.
    cp "$INSTALL_DIR/.env" "$RELEASE_STAGE/.env" && chmod 600 "$RELEASE_STAGE/.env"
    if [[ -f "$INSTALL_DIR/caddy/Caddyfile" ]]; then
        mkdir -p "$RELEASE_STAGE/caddy"
        cp "$INSTALL_DIR/caddy/Caddyfile" "$RELEASE_STAGE/caddy/Caddyfile"
        chmod 600 "$RELEASE_STAGE/caddy/Caddyfile"
    fi

    local UPD_DUCK
    UPD_DUCK=$(grep '^DUCKDNS_API_TOKEN=' "$INSTALL_DIR/.env" | cut -d'=' -f2- || true)

    # ── build im Stage; alter Quellbaum und laufender Stack bleiben intakt ─
    phase build
    cd "$RELEASE_STAGE"
    lokalki_env_bereitstellen "$RELEASE_STAGE"
    export COMPOSE_PROJECT_NAME="$(basename "$INSTALL_DIR")"
    update_build_services_bestimmen "$INSTALL_DIR" "$RELEASE_STAGE"
    echo "  Baue Container – das kann auf schwacher Hardware lange dauern..."
    if [[ -n "$UPD_DUCK" ]]; then
        update_images_merken caddy "${UPDATE_BUILD_SERVICES[@]}"
        if ! compose_build caddy "${UPDATE_BUILD_SERVICES[@]}"; then
            update_images_zuruecklegen
            safe_rm_rf "$RELEASE_STAGE"
            [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
            error "Build fehlgeschlagen. Alter Quellbaum und laufender Stack bleiben unveraendert."
            return 1
        fi
    else
        update_images_merken "${UPDATE_BUILD_SERVICES[@]}"
        if ! compose_build "${UPDATE_BUILD_SERVICES[@]}"; then
            update_images_zuruecklegen
            safe_rm_rf "$RELEASE_STAGE"
            [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
            error "Build fehlgeschlagen. Alter Quellbaum und laufender Stack bleiben unveraendert."
            return 1
        fi
    fi

    # Erst nach erfolgreichem Build den verwalteten Quellbaum exakt ersetzen.
    phase extract
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    if ! release_stage_promoten "$RELEASE_STAGE" "$INSTALL_DIR"; then
        warn "Promotion fehlgeschlagen – stelle den Quellcode aus der Sicherung wieder her."
        source_aus_backup_wiederherstellen "$BACKUP_RESULT" || true
        safe_rm_rf "$RELEASE_STAGE"
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        return 1
    fi
    # Persistiere exakt die für diesen erfolgreich verifizierten Download
    # verwendete instanzlokale Quelle. Ältere Agent-Installationen konnten sie
    # nur im Installer-Prozess kennen; dann sah die neue App nach dem Recreate
    # weder ihre Updatequelle noch weitere Releases. Kein Produktdefault.
    upsert_env_value "$INSTALL_DIR/.env" "POSTBUCH_FEED_BASE_URL" \
        "$(env_single_quote "${POSTBUCH_FEED_BASE_URL:-}")"
    if ! $QUELLE_GITHUB && [[ -n "${POSTBUCH_FEED_AUTH:-}" ]]; then
        upsert_env_value "$INSTALL_DIR/.env" "POSTBUCH_FEED_AUTH" \
            "$(env_single_quote "$POSTBUCH_FEED_AUTH")"
    fi
    release_persistente_besitzer_wiederherstellen "$INSTALL_DIR" \
        "$(installations_besitzer_bestimmen "$INSTALL_DIR")" || return 1
    safe_rm_rf "$RELEASE_STAGE"
    [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
    write_restart_script
    write_lokale_installerkopie

    # Ab hier beginnt der Containerwechsel. Kein automatischer Rollback mehr:
    # Ein neuer App-Container kann bereits eine additive Schema-Migration
    # ausgefuehrt haben; ein DB-Restore koennte frische Nutzdaten verlieren.
    phase up
    if [[ -n "$UPD_DUCK" ]]; then
        compose_recreate caddy || return 1
    else
        compose_recreate || return 1
    fi
    update_images_vergessen

    # `compose_recreate` meldet nur, dass Container gestartet wurden – nicht,
    # dass die Schema-Migration im Entrypoint durchgelaufen ist. Erst dieser
    # Check erkennt einen Migrations-/Startfehler zuverlässig.
    echo "  Warte, bis die App wieder antwortet..."
    if ! warte_auf_app_gesund; then
        echo "FEHLER: Die App antwortet nach dem Update nicht auf /api/health." >&2
        echo "  Vermutlich ist die Schema-Migration oder der App-Start fehlgeschlagen." >&2
        echo "  Bitte 'docker compose logs app' pruefen. Es erfolgt kein automatischer" >&2
        echo "  Rollback – auf dem Server interaktiv: './deploy-pages/install.sh --rollback'" >&2
        echo "  (fragt vor einem DB-Restore gesondert nach)." >&2
        return 1
    fi
    postgres_umzug_aufraeumen

    # Erst nach dem erfolgreichen Containerwechsel den persistenten Agenten
    # aktualisieren. Bei Build-Abbruch bleibt er passend zum Fallback-Quellbaum.
    if ! aktualisiere_vorhandenen_update_agent; then
        echo "FEHLER: Anwendung aktualisiert, aber der Host-Agent nicht. Bitte den Installer erneut ausführen („Update“)." >&2
        return 1
    fi

    phase fertig
    echo "  Update auf $NEW_VERSION abgeschlossen."
    return 0
}

# ── Argumente auswerten, nicht-interaktive Pfade zuerst ──────────────────────
# Für an_neuen_installer_uebergeben: dieselben Argumente weiterreichen.
INSTALLER_ARGS=("$@")
parse_args "$@"
installer_log_starten

if $OPT_ROLLBACK; then
    INSTALL_DIR="${OPT_INSTALL_DIR:-$DEFAULT_INSTALL_DIR}"
    if $OPT_NON_INTERACTIVE; then
        # do_rollback fragt zweimal ueber /dev/tty nach. Ein automatischer
        # Rollback ohne Rueckfrage waere ein Datenverlust-Automat — es gibt ihn
        # bewusst nicht.
        echo "FEHLER: --rollback ist nur interaktiv moeglich." >&2
        exit 2
    fi
    agent_sperre_nehmen
    do_rollback
    exit 0
fi

if $OPT_POSTGRES_UMZUG; then
    agent_sperre_nehmen
    postgres_umzug_modus
    exit $?
fi

if $OPT_POSTGRES_IMAGE; then
    agent_sperre_nehmen
    postgres_image_modus
    exit $?
fi

if $OPT_UPDATE && $OPT_NON_INTERACTIVE; then
    agent_sperre_nehmen
    headless_update
    exit $?
fi

# ── Banner ─────────────────────────────────────────────────────────────────────
clear 2>/dev/null || true   # ohne TERM (z. B. ssh ohne pty) kein Abbruch
hr
echo ""
printf "  ${C_BOLD}${C_CYAN}POSTBUCH.NET${C_RESET}\n"
printf "  ${C_DIM}  Gefuehrte Installation fuer deine lokale postbuch.net-Instanz${C_RESET}\n"
hr

# ── SCHRITT 1: Bestehende Installation erkennen + Modus wählen ────────────────
INSTALL_DIR="$DEFAULT_INSTALL_DIR"
MODE="install"

if $OPT_DEINSTALLIEREN; then
    if [[ ! -f "$INSTALL_DIR/docker-compose.yml" ]]; then
        echo ""
        echo "  Keine Installation gefunden – nichts zu deinstallieren."
        echo ""
        exit 4
    fi
    MODE="uninstall"
    agent_sperre_nehmen
elif [[ -f "$INSTALL_DIR/$UNVOLLSTAENDIG_MARKE" ]]; then
    unvollstaendige_installation_verwerfen
elif [[ -f "$INSTALL_DIR/docker-compose.yml" ]]; then
    echo ""
    echo "  Bestehende Installation gefunden: $INSTALL_DIR"
    echo "  (ermittelt über: $INSTALL_DIR_QUELLE)"
    echo ""
    echo "  Was möchtest du tun?"
    echo ""
    echo "    [1]  Update              – neue Version installieren, Konfiguration behalten"
    echo "    [2]  Clean-Neuinstallation – Datenbank löschen und frisch starten"
    echo "    [3]  Deinstallation      – Stack stoppen, alle Daten und Builds entfernen"
    echo "    [4]  Adminpasswort ändern – nur das Admin-Passwort aktualisieren"
    echo "    [5]  Stack steuern       – Start / Restart / Stop, Autostart beim Boot"

    HAS_BACKUPS=false
    VALID_ACTIONS="12357"
    if ls "$INSTALL_DIR/backups"/backup_* &>/dev/null 2>&1; then
        HAS_BACKUPS=true
        echo "    [6]  Update rückgängig machen – auf ein gesichertes Backup zurückrollen"
        VALID_ACTIONS="1234567"
    else
        VALID_ACTIONS="123457"
    fi
    echo "    [7]  Ports ändern        – Weboberfläche, HTTP und HTTPS"
    if grep -q '^HOSTCONFIG_CUDA_LIZENZ=' "$INSTALL_DIR/scripts/postbuch-hostconfig.sh" 2>/dev/null; then
        echo "    [8]  NVIDIA-Grafikkarte einrichten"
        VALID_ACTIONS+=8
    fi

    echo ""
    ACTION=""
    # Port-Schalter gegen eine bestehende Installation stellen direkt um.
    [[ -n "$OPT_WEB_PORT$OPT_HTTP_PORT$OPT_HTTPS_PORT" ]] && ACTION=7
    # --update (etwa nach einer Übergabe) wählt das Update ohne Menü.
    [[ -z "$ACTION" ]] && $OPT_UPDATE && ACTION=1
    while ! [[ "$ACTION" =~ ^[$VALID_ACTIONS]$ ]]; do
        read -rp "  Auswahl [$VALID_ACTIONS]: " ACTION </dev/tty || tty_weg
    done
    # Alles außer dem Adminpasswort fasst Stack, Dateien oder Ports an.
    [[ "$ACTION" == "4" ]] || agent_sperre_nehmen
    if [[ "$ACTION" == "8" ]]; then
        cuda_nachruesten
        exit 0
    elif [[ "$ACTION" == "7" ]]; then
        ports_umstellen
        exit 0
    elif [[ "$ACTION" == "6" ]]; then
        do_rollback
        exit 0
    elif [[ "$ACTION" == "5" ]]; then
        stack_steuerung_menu
        exit 0
    elif [[ "$ACTION" == "4" ]]; then
        change_admin_password
        exit 0
    elif [[ "$ACTION" == "3" ]]; then
        MODE="uninstall"
    elif [[ "$ACTION" == "2" ]]; then
        MODE="reinstall"
    else
        MODE="update"
    fi
    # Jeder Aufruf gegen eine bestehende Installation aktualisiert die
    # Merkdatei. So finden auch Instanzen ausserhalb von ~/postbuch, die vor
    # Einfuehrung der Merkdatei installiert wurden, ab jetzt von ueberall her.
    [[ "$MODE" != "uninstall" ]] && merkdatei_schreiben "$INSTALL_DIR"
else
    # Pro Rechner ist genau eine Instanz zulaessig. Zeigt --install-dir auf ein
    # leeres Ziel, waehrend anderswo schon eine Installation existiert, wird
    # keine zweite angelegt.
    VORHANDEN=$(merkdatei_lesen)
    if [[ -z "$VORHANDEN" ]] && ist_installation "$LAUFZEIT_HOME/postbuch"; then
        VORHANDEN="$LAUFZEIT_HOME/postbuch"
    fi
    if [[ -n "$VORHANDEN" && "$VORHANDEN" != "$INSTALL_DIR" ]]; then
        error "Auf diesem Rechner ist postbuch.net bereits unter $VORHANDEN installiert. Mehrere Instanzen pro Rechner sind nicht zulässig. Zum Verwalten: $VORHANDEN/install.sh"
    fi
fi

# ── SCHRITT 1b: Instanzname erfassen (nur Erstinstallation) ─────────────────
INSTANCE_NAME=""
if [[ "$MODE" == "install" ]]; then
    INSTANCE_DEFAULT="Postbuch"
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        EXISTING_INSTANCE=$(grep '^INSTANCE_NAME=' "$INSTALL_DIR/.env" | head -n1 | cut -d'=' -f2- || true)
        if [[ -n "$EXISTING_INSTANCE" ]]; then
            INSTANCE_DEFAULT="$EXISTING_INSTANCE"
        fi
    fi

    # Gefragt wird im Fragenblock der Erstinstallation (setup_fragen), nach
    # der Betriebsart: Eine Übergabe an install.ps1 (mehr WSL-Speicher) fragt
    # dann im zweiten Lauf nicht noch einmal.
    instanzname_pruefen "$INSTANCE_DEFAULT" 2>/dev/null || INSTANCE_DEFAULT="Postbuch"
elif [[ "$MODE" == "update" ]]; then
    # Beim Update den bestehenden Namen unverändert beibehalten.
    INSTANCE_NAME=$(grep '^INSTANCE_NAME=' "$INSTALL_DIR/.env" | head -n1 | cut -d'=' -f2- || true)
fi
# MODE=="reinstall": INSTANCE_NAME bleibt leer; wird in run_setup_dialog gesetzt (env=fresh)
# oder aus der beibehaltenen .env übernommen (env=keep).

# ── SCHRITT 2: Zugang und Erreichbarkeit der Bezugsquelle ────────────────────
# Standard sind die öffentlichen GitHub Releases, ohne Anmeldung. Eine flache
# Quelle kann dagegen hinter HTTP Basic Auth liegen; dann muessen die
# Zugangsdaten VOR allem anderen stehen — schon das Release-Manifest ist ohne
# sie nicht lesbar, und damit weder der Versionsvergleich noch die
# Signaturpruefung.
#
# Die Integritaet des Downloads sichert davon unabhaengig weiterhin die
# sha256-Pruefsumme aus dem signierten Release-Manifest. Basic Auth regelt nur,
# WER laden darf, nicht WAS geladen wird.
if [[ "$MODE" != "uninstall" ]]; then
    hr
    echo ""
    if ! bezugsquelle_sicherstellen "$INSTALL_DIR/.env"; then
        error "Ohne gueltige Bezugsquelle kann kein Release geladen werden."
    fi
    # Bestehende Installationen ziehen die bisher fehlende Variable beim ersten
    # interaktiven Lauf einmalig nach. Danach kennt auch der Headless-Agent sie.
    if [[ -f "$INSTALL_DIR/.env" ]]; then
        upsert_env_value "$INSTALL_DIR/.env" "POSTBUCH_FEED_BASE_URL" \
            "$(env_single_quote "$POSTBUCH_FEED_BASE_URL")"
    fi
    echo "  Prüfe Zugang zu $BASE_URL ..."
    if feed_auth_sicherstellen "$INSTALL_DIR/.env"; then
        # Auf einer bestehenden Installation die .env gleich nachziehen: so
        # fragt der naechste Lauf — und der Update-Agent, der nie eine Konsole
        # hat — nicht erneut.
        if [[ -f "$INSTALL_DIR/.env" ]] && ! $QUELLE_GITHUB; then
            upsert_env_value "$INSTALL_DIR/.env" "POSTBUCH_FEED_AUTH" \
                "$(env_single_quote "$POSTBUCH_FEED_AUTH")"
        fi
    elif [[ -f "$LOCAL_TARBALL" ]]; then
        warn "Kein Zugang zur Bezugsquelle — es wird ausschliesslich das lokale Archiv verwendet."
    elif $QUELLE_GITHUB; then
        error "Die Bezugsquelle ist nicht erreichbar; ohne Manifest kann kein Release geladen werden."
    else
        error "Ohne gueltige Zugangsdaten kann kein Release geladen werden."
    fi

    if [[ ! -f "$LOCAL_TARBALL" ]]; then
        echo "  Prüfe Erreichbarkeit ..."
        release_url_aktualisieren || true
        HTTP_STATUS=$(feed_curl "$RELEASE_URL" -s -o /dev/null -w "%{http_code}" --head 2>/dev/null || echo "000")
        if [[ "$HTTP_STATUS" == "200" ]]; then
            info "Bezugsquelle erreichbar."
        else
            warn "Bezugsquelle antwortet mit HTTP $HTTP_STATUS – der Download wird trotzdem versucht."
        fi
    fi
fi

# ── SCHRITT 3: Voraussetzungen prüfen + ggf. installieren ─────────────────────
hr
echo ""
echo "  Prüfe Voraussetzungen..."
echo ""

# curl
if ! command -v curl &>/dev/null; then
    error "curl ist nicht installiert. Bitte installieren und erneut ausführen."
fi

# Docker
if ! command -v docker &>/dev/null; then
    if [[ "$MODE" == "uninstall" ]]; then
        error "Docker ist nicht installiert – nichts zu deinstallieren."
    fi
    info "Docker nicht gefunden – wird aus dem signierten Paket-Repository des Systems installiert..."
    echo ""
    if command -v apt-get &>/dev/null; then
        sudo apt-get update
        # Das Compose-Paket heißt je nach Distribution anders (Debian 13:
        # docker-compose). Zuerst nur vorhandene probieren – sonst stehen bei jeder
        # Erstinstallation Fehlerzeilen „Unable to locate package“ in der Ausgabe.
        # Ohne Pipe: Unter pipefail ließe ein früh endendes grep -q apt-cache an
        # SIGPIPE scheitern, und kein Paket gälte als vorhanden.
        compose_pakete=()
        for p in docker-compose-plugin docker-compose-v2 docker-compose; do
            policy=$(LC_ALL=C apt-cache policy "$p" 2>/dev/null) || policy=""
            [[ "$policy" =~ Candidate:\ [^\(] ]] && compose_pakete+=("$p")
        done
        # Erkennung ohne Ergebnis: alle Namen der Reihe nach wie früher.
        (( ${#compose_pakete[@]} )) || compose_pakete=(docker-compose-plugin docker-compose-v2 docker-compose)
        docker_ok=false
        for p in "${compose_pakete[@]}"; do
            if sudo apt-get install -y docker.io "$p"; then docker_ok=true; break; fi
        done
        $docker_ok || error "Docker konnte nicht aus dem System-Repository installiert werden."
    elif command -v dnf &>/dev/null; then
        sudo dnf install -y docker docker-compose-plugin \
            || error "Docker konnte nicht aus dem System-Repository installiert werden."
    else
        error "Keine unterstützte Paketverwaltung gefunden. Docker bitte nach der offiziellen Anleitung installieren."
    fi
    sudo systemctl enable --now docker 2>/dev/null || true
fi

# docker compose (Plugin oder standalone)
if ! docker compose version &>/dev/null 2>&1; then
    info "docker compose Plugin nicht gefunden – versuche Installation..."
    if command -v apt-get &>/dev/null; then
        sudo apt-get install -y docker-compose-plugin 2>/dev/null \
            || sudo apt-get install -y docker-compose-v2 2>/dev/null \
            || sudo apt-get install -y docker-compose 2>/dev/null \
            || true
    fi
    if ! docker compose version &>/dev/null 2>&1; then
        error "docker compose konnte nicht installiert werden.\nBitte manuell installieren: https://docs.docker.com/compose/install/"
    fi
fi

# Docker-Daemon erreichbar?
DOCKER_COMPOSE="docker compose"
if ! docker info &>/dev/null 2>&1; then
    if ! sudo docker info &>/dev/null 2>&1; then
        error "Kein Zugriff auf den Docker-Daemon (auch nicht mit sudo).\nBitte stelle sicher, dass Docker läuft."
    fi
    DOCKER_COMPOSE="sudo docker compose"
    if getent group docker &>/dev/null; then
        sudo usermod -aG docker "$USER" 2>/dev/null || true
    fi
fi

success "Alle Voraussetzungen erfüllt."

# ── Safe-Mode bei wenig RAM anbieten (alle Build-Pfade, nicht bei Uninstall) ──
if [[ "$MODE" != "uninstall" ]]; then
    detect_and_offer_safe_mode
fi

# ══════════════════════════════════════════════════════════════════════════════
# DEINSTALLATION
# ══════════════════════════════════════════════════════════════════════════════

# Ordner der lokalen Dateiablage (absolut), falls er existiert und nicht leer
# ist; sonst nichts. Werte in .env stehen ohne Anführungszeichen (wie beim
# Host-Agenten).
deinstall_ablage_ermitteln() {   # $1 = Installationsverzeichnis (absolut)
    local roh
    roh=$(grep -m1 '^POSTBUCH_ABLAGE_DIR=' "$1/.env" 2>/dev/null | cut -d= -f2-)
    [[ -z "$roh" ]] && roh=./data/ablage
    [[ "$roh" == ./* ]] && roh="$1/${roh#./}"
    roh=$(realpath -m -- "$roh" 2>/dev/null) || return 0
    [[ -d "$roh" && ! -L "$roh" && -n "$(ls -A -- "$roh" 2>/dev/null)" ]] && printf '%s' "$roh"
    return 0
}

# Ziel für eine Ablage, die im Installationsverzeichnis liegt: daneben,
# nie über einen vorhandenen Ordner.
deinstall_ablage_ziel() {   # $1 = Installationsverzeichnis (absolut)
    local basis ziel
    basis="$(dirname -- "$1")/postbuch.net-Ablage"
    ziel="$basis"
    [[ -e "$ziel" ]] && ziel="$basis-$(date +%Y-%m-%d-%H%M%S)"
    printf '%s' "$ziel"
}

# Pflichtsicherung der Datenbank vor dem Löschen, in die Dateiablage
# (_backup/user). Scheitert sie, geht es nur nach ausdrücklicher Bestätigung
# weiter. Rückgabe 1 = abgebrochen.
deinstall_sicherung() {
    local name antwort
    info "Lege eine Sicherung der Datenbank in der Dateiablage an..."
    # Der Stack kann gestoppt sein; die Sicherung braucht Datenbank und App.
    $DOCKER_COMPOSE up -d --no-deps postgres app web >/dev/null 2>&1 || true
    warte_auf_app_gesund 120 || true
    local rc=0
    name=$($DOCKER_COMPOSE exec -T app node src/cli/sicherung.js </dev/null 2>"$LAUFZEIT_HOME/.postbuch-sicherung.err") || rc=$?
    if (( rc == 0 )); then
        rm -f "$LAUFZEIT_HOME/.postbuch-sicherung.err"
        success "Sicherung angelegt: _backup/user/$name"
        return 0
    fi
    if (( rc == 3 )); then
        # Ablage nie eingerichtet, kein Dokument: Es gibt nichts zu sichern.
        rm -f "$LAUFZEIT_HOME/.postbuch-sicherung.err"
        info "Keine Sicherung nötig: Es gibt noch keine Dokumente."
        return 0
    fi
    warn "Die Sicherung ist fehlgeschlagen:"
    sed 's/^/    /' "$LAUFZEIT_HOME/.postbuch-sicherung.err" 2>/dev/null | tail -n 5
    rm -f "$LAUFZEIT_HOME/.postbuch-sicherung.err"
    echo ""
    echo "  Ohne Sicherung gehen Datenbank, Einstellungen und Zuordnungen verloren."
    read -rp "  Trotzdem ohne Sicherung löschen? Dann 'OHNE SICHERUNG' eingeben: " antwort </dev/tty || tty_weg
    [[ "$antwort" == "OHNE SICHERUNG" ]]
}

if [[ "$MODE" == "uninstall" ]]; then
    hr
    echo ""
    echo "  DEINSTALLATION"
    echo ""
    INSTALL_DIR_ABS=$(cd "$INSTALL_DIR" && pwd)
    # Ein Ordner auf diesem Rechner als Dateiablage enthält die Originale. Er
    # bleibt immer erhalten, auch wenn er im Installationsverzeichnis liegt.
    ABLAGE_BEHALTEN=$(deinstall_ablage_ermitteln "$INSTALL_DIR_ABS")
    echo "  Folgendes wird unwiderruflich gelöscht:"
    echo "    • Alle laufenden Container (postgres, app, web, scanner, cleaner, caddy)"
    echo "    • Alle Docker-Images der Builds"
    echo "    • Alle Volumes (inkl. Datenbank)"
    echo "    • Das gesamte Verzeichnis: $INSTALL_DIR"
    if [[ -n "$ABLAGE_BEHALTEN" ]]; then
        echo ""
        echo "  Erhalten bleibt der Ablageordner mit allen Originalen:"
        echo "    $ABLAGE_BEHALTEN"
        [[ "$ABLAGE_BEHALTEN" == "$INSTALL_DIR_ABS"/* ]] && \
            echo "    (wird vorher nach $(deinstall_ablage_ziel "$INSTALL_DIR_ABS") verschoben)"
    fi
    # Der Schlüssel steht in der .env, solange der Zugang eingerichtet ist, auch
    # ausgeschaltet. Bei Cloudflare aufräumen kann nur die laufende App.
    if grep -Eq "^CF_TUNNEL_TOKEN=['\"]?[^'\"[:space:]]" "$INSTALL_DIR/.env" 2>/dev/null; then
        echo ""
        warn "Der Zugang von außen (Cloudflare) ist noch eingerichtet."
        echo "    Tunnel, DNS-Eintrag und Zugriffsregel bleiben sonst bei Cloudflare stehen."
        echo "    Brich hier mit Enter ab und klicke zuerst in postbuch.net auf „Entfernen“:"
        echo "    Einstellungen → Personen & Zugänge → Zugang von außen."
    fi
    echo ""
    warn "Diese Aktion kann nicht rückgängig gemacht werden!"
    echo ""
    read -rp "  Zur Bestätigung 'LOESCHEN' eingeben: " CONFIRM </dev/tty || tty_weg
    if [[ "$CONFIRM" != "LOESCHEN" ]]; then
        echo ""
        echo "  Abgebrochen."
        echo ""
        $OPT_DEINSTALLIEREN && exit 2
        exit 0
    fi
    echo ""
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    deinstall_sicherung || { echo ""; echo "  Abgebrochen."; echo ""; $OPT_DEINSTALLIEREN && exit 2; exit 0; }
    info "Stoppe und entferne Docker-Stack..."
    # Ohne --profile sieht `down` nur die Dienste der in COMPOSE_PROFILES
    # eingeschalteten Profile. Ein abgeschaltetes Modul (z. B. Scanner) hätte
    # sonst gestoppte Container und Images hinterlassen; --remove-orphans
    # erfasst sie nicht, weil sie in der Compose-Datei stehen.
    DEINSTALL_PROFILE_ARGS=()
    while IFS= read -r p; do
        [[ "$p" =~ ^[A-Za-z0-9_-]+$ ]] && DEINSTALL_PROFILE_ARGS+=(--profile "$p")
    done < <($DOCKER_COMPOSE config --profiles 2>/dev/null || true)
    $DOCKER_COMPOSE ${DEINSTALL_PROFILE_ARGS[@]+"${DEINSTALL_PROFILE_ARGS[@]}"} \
        down --rmi all --volumes --remove-orphans 2>/dev/null || true
    cd "$LAUFZEIT_HOME"
    if [[ "$ABLAGE_BEHALTEN" == "$INSTALL_DIR_ABS"/* ]]; then
        ABLAGE_ZIEL=$(deinstall_ablage_ziel "$INSTALL_DIR_ABS")
        mv -T -- "$ABLAGE_BEHALTEN" "$ABLAGE_ZIEL" \
            || error "Der Ablageordner ließ sich nicht nach $ABLAGE_ZIEL verschieben. Es wurde nichts gelöscht; der Stack ist gestoppt."
        ABLAGE_BEHALTEN="$ABLAGE_ZIEL"
        success "Ablage verschoben: $ABLAGE_ZIEL"
    fi
    info "Entferne Update-Dienst (falls eingerichtet)..."
    remove_update_agent
    wsl_loopback_dienst_entfernen
    info "Entferne Installationsverzeichnis..."

    # Versuch: normales Entfernen
    if rm -rf "$INSTALL_DIR" 2>/dev/null; then
        success "Installationsverzeichnis entfernt."
    else
        warn "Keine ausreichenden Rechte, um $INSTALL_DIR direkt zu entfernen."
        if [[ $(id -u) -eq 0 ]]; then
            error "Konnte $INSTALL_DIR nicht löschen (auch als root). Bitte manuell prüfen und entfernen: rm -rf \"$INSTALL_DIR\""
        fi
        if command -v sudo &>/dev/null; then
            warn "Versuche Entfernung mit sudo..."
            if sudo rm -rf "$INSTALL_DIR"; then
                success "Installationsverzeichnis mit sudo entfernt."
            else
                error "Konnte $INSTALL_DIR nicht entfernen, auch nicht mit sudo. Bitte manuell löschen: sudo rm -rf \"$INSTALL_DIR\""
            fi
        else
            error "Kein Schreibzugriff auf $INSTALL_DIR und 'sudo' ist nicht installiert. Lösche manuell: rm -rf \"$INSTALL_DIR\""
        fi
    fi
    merkdatei_entfernen "$INSTALL_DIR_ABS"
    hr
    echo ""
    if ist_wsl; then
        # Den Windows-Teil (Instanz, Aufgabe, Freigabe, Verknüpfung) entfernt
        # install.ps1 danach, auch wenn hier über das Menü deinstalliert wurde.
        echo "  ✓ postbuch.net wurde aus der WSL-Instanz entfernt. Den Windows-Teil räumt"
        echo "    der Windows-Installer gleich danach auf."
    else
        echo "  ✓ postbuch.net wurde vollständig entfernt."
    fi
    # install.ps1 liest den Ort, bevor es die WSL-Instanz entfernt.
    { $OPT_DEINSTALLIEREN || ist_wsl; } && [[ -n "$ABLAGE_BEHALTEN" ]] \
        && printf '%s\n' "$ABLAGE_BEHALTEN" > "$LAUFZEIT_HOME/.postbuch-ablage-behalten"
    if [[ -n "$ABLAGE_BEHALTEN" ]]; then
        ablage_anzeige="$ABLAGE_BEHALTEN"
        ist_wsl && [[ "$ablage_anzeige" == /mnt/[a-z]/* ]] \
            && ablage_anzeige=$(wslpath -w "$ablage_anzeige" 2>/dev/null || printf '%s' "$ablage_anzeige")
        echo ""
        echo "  Die Originale liegen weiterhin in $ablage_anzeige,"
        echo "  die letzte Sicherung der Datenbank im Unterordner _backup/user."
    fi
    echo ""
    hr
    echo ""
    exit 0
fi

# ══════════════════════════════════════════════════════════════════════════════
# UPDATE
# ══════════════════════════════════════════════════════════════════════════════
if [[ "$MODE" == "update" ]]; then
    # Ganz am Anfang und unbedingt: der Hinweis gilt jedem interaktiven
    # Update-Lauf, auch wenn Download/Signatur scheitern, die Version bereits
    # installiert ist oder der Nutzer die Neuinstallation gleich verneint.
    backup_feature_status_pruefen

    hr
    echo ""
    info "Lade neue Version herunter..."

    # Manifest + Signatur zuerst. Ein Release, dem nicht zu trauen ist, soll
    # gar nicht erst auf der Platte landen.
    manifest_gate || exit 1

    if [[ -f "$LOCAL_TARBALL" ]]; then
        TARBALL="$LOCAL_TARBALL"
        info "Lokales Archiv gefunden – Download übersprungen."
    else
        release_url_aktualisieren || return 1
        TARBALL="/tmp/postbuch-latest.tar.gz"
        release_download "$TARBALL"
    fi

    # ── Pruefsumme gegen das Release-Manifest ──────────────────────────────────
    # VOR jeder Aenderung am Installationsverzeichnis. Schlaegt sie fehl, bricht
    # der Lauf ab, ohne dass irgendetwas angefasst wurde.
    tarball_pruefen_oder_abbrechen "$TARBALL"
    an_neuen_installer_uebergeben "$TARBALL"

    # ── Versionsvergleich ──────────────────────────────────────────────────────
    CURRENT_VERSION="(unbekannt)"
    if [[ -f "$INSTALL_DIR/VERSION" ]]; then
        CURRENT_VERSION=$(cat "$INSTALL_DIR/VERSION" | tr -d '[:space:]')
    fi

    release_stage_erstellen "$TARBALL" || exit 1
    NEW_VERSION=$(tr -d '[:space:]' < "$RELEASE_STAGE/VERSION")

    hr
    echo ""
    printf "  ${C_BOLD}Update-Vorschau${C_RESET}\n"
    echo ""

    if [[ "$CURRENT_VERSION" == "(unbekannt)" || "$NEW_VERSION" == "(unbekannt)" ]]; then
        printf "  Installiert:  ${C_DIM}%s${C_RESET}\n" "$CURRENT_VERSION"
        printf "  Neu:          ${C_DIM}%s${C_RESET}\n" "$NEW_VERSION"
        echo ""
        warn "Versionsinfo nicht vollständig lesbar – bitte Tarball prüfen."
    else
        LOWER=$(printf '%s\n%s' "$CURRENT_VERSION" "$NEW_VERSION" | sort -V | head -n1)
        if [[ "$CURRENT_VERSION" == "$NEW_VERSION" ]]; then
            printf "  Installiert:  ${C_AMBER}%s${C_RESET}\n" "$CURRENT_VERSION"
            printf "  Neu:          ${C_AMBER}%s${C_RESET}\n" "$NEW_VERSION"
            echo ""
            # Gleiche Version = Reparatur (docs/betrieb-troubleshooting.md, „Update reparieren“).
            info "Gleiche Version: $NEW_VERSION wird noch einmal eingespielt (Reparatur). Quellbaum, Container und Update-Dienst werden neu eingerichtet; .env, Datenbank und Dokumente bleiben."
        elif [[ "$LOWER" == "$NEW_VERSION" ]]; then
            printf "  Installiert:  ${C_GREEN}%s${C_RESET}\n" "$CURRENT_VERSION"
            printf "  Neu:          ${C_RED}%s${C_RESET}  ${C_DIM}(Downgrade!)${C_RESET}\n" "$NEW_VERSION"
            echo ""
            warn "Downgrade! Du gehst von ${C_BOLD}$CURRENT_VERSION${C_RESET} auf ${C_BOLD}$NEW_VERSION${C_RESET} zurück."
        else
            printf "  Installiert:  ${C_DIM}%s${C_RESET}\n" "$CURRENT_VERSION"
            printf "  Neu:          ${C_GREEN}${C_BOLD}%s${C_RESET}\n" "$NEW_VERSION"
        fi
    fi

    echo ""
    UPDATE_CONFIRM=""
    while [[ "$UPDATE_CONFIRM" != "j" && "$UPDATE_CONFIRM" != "J" && "$UPDATE_CONFIRM" != "n" && "$UPDATE_CONFIRM" != "N" ]]; do
        read -rp "  Fortfahren mit Update? [j/n]: " UPDATE_CONFIRM </dev/tty || tty_weg
    done
    if [[ "$UPDATE_CONFIRM" == "n" || "$UPDATE_CONFIRM" == "N" ]]; then
        echo ""
        echo "  Abgebrochen."
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        echo ""
        exit 0
    fi

    # Neue Host-Rechte ausschließlich früh und sichtbar einrichten. So kann
    # nach einem langen Build kein überraschender sudo-Prompt mehr erscheinen.
    agent_einrichten

    # Ist ein Update-Agent eingerichtet, braucht dessen Refresh nach dem Build
    # promptfreien Sudo (sudo -n). Jetzt, vor dem Build, einmalig auf Vorrat
    # authentifizieren und den Timestamp waehrend des Builds wach halten.
    [[ -f "$AGENT_CONF" ]] && sudo_keepalive_starten

    # ── Vor-Update-Backup ─────────────────────────────────────────────────────
    hr
    echo ""
    info "Erstelle Sicherung der aktuell laufenden Installation..."
    backup_altbestand_besitz_sicherstellen || {
        warn "Update abgebrochen, bis die angezeigte Eigentümer-Reparatur ausgeführt wurde."
        return 1
    }
    postgres_altbestand_sicherstellen
    BACKUP_RESULT=$(backup_current_installation) || true
    if [[ -n "$BACKUP_RESULT" && -d "$BACKUP_RESULT" ]]; then
        success "Backup erstellt: $BACKUP_RESULT"
        POSTGRES_UMZUG_BACKUP="$BACKUP_RESULT"
    else
        warn "Backup konnte nicht vollständig erstellt werden."
        echo ""
        CONTINUE_WITHOUT_BACKUP=""
        while [[ "$CONTINUE_WITHOUT_BACKUP" != "j" && \
                 "$CONTINUE_WITHOUT_BACKUP" != "J" && \
                 "$CONTINUE_WITHOUT_BACKUP" != "n" && \
                 "$CONTINUE_WITHOUT_BACKUP" != "N" ]]; do
            read -rp "  Trotzdem fortfahren? [j/n]: " CONTINUE_WITHOUT_BACKUP </dev/tty || tty_weg
        done
        if [[ "$CONTINUE_WITHOUT_BACKUP" == "n" || \
              "$CONTINUE_WITHOUT_BACKUP" == "N" ]]; then
            echo ""
            echo "  Abgebrochen."
            [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
            echo ""
            exit 0
        fi
    fi

    # Wie beim Agentenupdate zuerst vollständig aus dem isolierten Stage bauen.
    # Ein Paketquellen-/Compilerfehler lässt so Quellbaum und laufende Container
    # der alten Version unangetastet.
    UPDATE_DUCKDNS_TOKEN=$(grep '^DUCKDNS_API_TOKEN=' "$INSTALL_DIR/.env" | cut -d'=' -f2- || true)
    cp "$INSTALL_DIR/.env" "$RELEASE_STAGE/.env" || error "Konnte Konfiguration nicht in den Build-Stage kopieren."
    chmod 600 "$RELEASE_STAGE/.env"
    cd "$RELEASE_STAGE"
    lokalki_env_bereitstellen "$RELEASE_STAGE"
    export COMPOSE_PROJECT_NAME="$(basename "$INSTALL_DIR")"
    update_build_services_bestimmen "$INSTALL_DIR" "$RELEASE_STAGE"
    if [[ -n "$UPDATE_DUCKDNS_TOKEN" ]]; then
        update_images_merken caddy "${UPDATE_BUILD_SERVICES[@]}"
        if ! compose_build caddy "${UPDATE_BUILD_SERVICES[@]}"; then
            update_images_zuruecklegen
            safe_rm_rf "$RELEASE_STAGE"
            [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
            error "Build fehlgeschlagen. Alter Quellbaum und laufender Stack bleiben unverändert."
        fi
    else
        update_images_merken "${UPDATE_BUILD_SERVICES[@]}"
        if ! compose_build "${UPDATE_BUILD_SERVICES[@]}"; then
            update_images_zuruecklegen
            safe_rm_rf "$RELEASE_STAGE"
            [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
            error "Build fehlgeschlagen. Alter Quellbaum und laufender Stack bleiben unverändert."
        fi
    fi
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"

    if ! release_stage_promoten "$RELEASE_STAGE" "$INSTALL_DIR"; then
        warn "Promotion fehlgeschlagen – stelle den Quellcode aus der Sicherung wieder her."
        source_aus_backup_wiederherstellen "$BACKUP_RESULT" || true
        safe_rm_rf "$RELEASE_STAGE"
        [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
        error "Gestagte Promotion des Updates fehlgeschlagen."
    fi
    safe_rm_rf "$RELEASE_STAGE"
    [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
    success "Update validiert und gestagt eingespielt; Laufzeitdaten wurden erhalten."

    # ── Caddyfile regenerieren (aus wiederhergestellter .env) ─────────────────
    mkdir -p "$INSTALL_DIR/caddy"
    if [[ -n "$UPDATE_DUCKDNS_TOKEN" ]]; then
        caddyfile_schreiben an
        success "Caddyfile mit DuckDNS-TLS geschrieben."
    else
        caddyfile_schreiben aus
        success "Caddyfile (ohne TLS) geschrieben."
    fi
    chmod 600 "$INSTALL_DIR/caddy/Caddyfile"
    release_persistente_besitzer_wiederherstellen "$INSTALL_DIR" \
        "$(installations_besitzer_bestimmen "$INSTALL_DIR")" \
        || error "Besitzrechte der Konfiguration konnten nicht gesetzt werden."

    # restart.sh und lokale Installer-Kopie aktualisieren
    write_restart_script
    write_lokale_installerkopie

    hr
    echo ""
    info "Starte aktualisierten Stack..."
    echo ""
    cd "$INSTALL_DIR"
    lokalki_env_bereitstellen "$INSTALL_DIR"
    recreate_ok=true
    if [[ -n "$UPDATE_DUCKDNS_TOKEN" ]]; then
        compose_recreate caddy || recreate_ok=false
    else
        compose_recreate || recreate_ok=false
    fi
    $recreate_ok && update_images_vergessen
    $recreate_ok || error "Der Stack konnte nicht gestartet werden. Details stehen oberhalb."

    info "Warte, bis die App wieder antwortet..."
    if ! warte_auf_app_gesund; then
        echo "  Pruefe: docker compose logs app" >&2
        echo "  Bei Bedarf im Installationsordner: ./deploy-pages/install.sh --rollback (fragt vor einem DB-Restore gesondert nach)" >&2
        error "Die App antwortet nach dem Update nicht auf /api/health – vermutlich ist die Schema-Migration oder der App-Start fehlgeschlagen."
    fi
    postgres_umzug_aufraeumen

    # Ein vorhandener Agent wird mit jeder erfolgreichen interaktiven
    # Aktualisierung mitgezogen. Der Dialog darunter richtet nur neue Agenten
    # ein; er darf einen bestehenden nicht mehr als unveränderlich behandeln.
    aktualisiere_vorhandenen_update_agent \
        || warn "Anwendung aktualisiert, Host-Agent aber nicht. Bitte den Installer erneut ausführen („Update“)."

    LAN_IP=$(heimnetz_ip)
    hr
    echo ""
    echo "  ✓ postbuch.net wurde erfolgreich aktualisiert!"
    echo ""
    echo "  Zugriff von diesem Gerät:   http://localhost:$(web_port)"
    if [[ -n "$LAN_IP" ]] && ! web_nur_lokal; then
        echo "  Zugriff im Heimnetz:        http://$LAN_IP:$(web_port)"
    fi
    CONFIGURED_URL=$(grep '^APP_BASE_URL=' "$INSTALL_DIR/.env" | cut -d'=' -f2- || true)
    if [[ "$CONFIGURED_URL" == https://* ]]; then
        echo "  Deine Domain:               $CONFIGURED_URL"
    fi
    echo ""
    echo "  Verwaltung:  $INSTALL_DIR/install.sh"
    echo "  Update, Rollback, Deinstallation, Adminpasswort, Stack-Steuerung."
    echo "  Alles ausser dem Update laeuft ohne Internetzugang."
    echo ""
    hr
    echo ""
    exit 0
fi

# ══════════════════════════════════════════════════════════════════════════════
# CLEAN-NEUINSTALLATION
# ══════════════════════════════════════════════════════════════════════════════
if [[ "$MODE" == "reinstall" ]]; then
    hr
    echo ""
    echo "  CLEAN-NEUINSTALLATION"
    echo ""
    echo "  Folgendes wird unwiderruflich gelöscht:"
    echo "    • Datenbank (data/postgres) – alle postbuch.net-Einträge und Einstellungen"
    echo "    • Scan-Puffer (data/scan_buffer) – offene Scan-Aufträge"
    echo "    • Alle laufenden Docker-Container des Stacks"
    echo ""
    warn "Diese Aktion kann nicht rückgängig gemacht werden!"
    echo ""
    read -rp "  Zur Bestätigung 'NEUSTART' eingeben: " CONFIRM </dev/tty || tty_weg
    if [[ "$CONFIRM" != "NEUSTART" ]]; then
        echo ""
        echo "  Abgebrochen."
        echo ""
        exit 0
    fi

    # ── Aktuellen Quellcode laden + entpacken ─────────────────────────────────
    # Ohne diesen Schritt würde Docker aus dem alten Code auf der Platte bauen.
    hr
    echo ""
    info "Lade aktuellen postbuch.net-Stand herunter..."
    manifest_gate || exit 1
    if [[ -f "$LOCAL_TARBALL" ]]; then
        TARBALL="$LOCAL_TARBALL"
        info "Lokales Archiv gefunden – Download übersprungen."
    else
        release_url_aktualisieren || return 1
        TARBALL="/tmp/postbuch-latest.tar.gz"
        release_download "$TARBALL"
    fi

    # ── Pruefsumme gegen das Release-Manifest ──────────────────────────────────
    # VOR jeder Aenderung am Installationsverzeichnis. Schlaegt sie fehl, bricht
    # der Lauf ab, ohne dass irgendetwas angefasst wurde.
    tarball_pruefen_oder_abbrechen "$TARBALL"
    info "Validiere und stage aktuellen Quellcode (.env und data/ bleiben erhalten)..."
    release_stage_erstellen "$TARBALL" || exit 1
    release_stage_promoten "$RELEASE_STAGE" "$INSTALL_DIR" \
        || error "Gestagte Promotion des Quellcodes fehlgeschlagen."
    write_lokale_installerkopie
    safe_rm_rf "$RELEASE_STAGE"
    [[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"
    success "Quellcode aktualisiert."

    hr
    echo ""
    echo "  Was soll mit der bestehenden Konfiguration (.env) passieren?"
    echo ""
    echo "    [1]  Behalten          – API-Keys und Zugangsdaten aus .env übernehmen"
    echo "    [2]  Neu konfigurieren – .env verwerfen und alle Werte neu eingeben"
    echo ""
    ENV_CHOICE=""
    while [[ "$ENV_CHOICE" != "1" && "$ENV_CHOICE" != "2" ]]; do
        read -rp "  Auswahl [1/2]: " ENV_CHOICE </dev/tty || tty_weg
    done

    RESTORE_BACKUP="false"

    if [[ "$ENV_CHOICE" == "1" ]]; then
        # ── .env behalten ──────────────────────────────────────────────────────
        RESTORE_BACKUP=$(ask_restore_backup)

        # Gequotet schreiben wie im Erstinstallations-Pfad, sonst haette dieselbe
        # .env zwei verschiedene Konventionen fuer denselben Schluessel.
        if [[ "$RESTORE_BACKUP" == "true" ]]; then
            info "Das bestehende Admin-Passwort bleibt aktiv und autorisiert den Setup-Restore."
        else
            echo ""
            info "Admin-Passwort: Enter zum Behalten des bestehenden."
            NEW_PW=$(prompt_secret "Neues Admin-Passwort (optional)")
            while [[ -n "$NEW_PW" && "$NEW_PW" == *"'"* ]]; do
                warn "Das Passwort darf kein einfaches Anfuehrungszeichen ( ' ) enthalten – Docker kann es in der Konfigurationsdatei nicht zuverlaessig lesen."
                NEW_PW=$(prompt_secret "Neues Admin-Passwort (optional)")
            done
            if [[ -n "$NEW_PW" ]]; then
                upsert_env_value "$INSTALL_DIR/.env" "APP_PASSWORD" "$(env_single_quote "$NEW_PW")"
                success "Admin-Passwort aktualisiert."
            fi
        fi

        info "Stoppe Docker-Stack..."
        cd "$INSTALL_DIR"
        lokalki_env_bereitstellen "$INSTALL_DIR"
        $DOCKER_COMPOSE down

        info "Lösche Datenbank und Scan-Puffer..."
        safe_rm_rf "$INSTALL_DIR/data/postgres"  || error "Konnte data/postgres nicht löschen. Bitte manuell: sudo rm -rf \"$INSTALL_DIR/data/postgres\""
        for pg_alt in "$INSTALL_DIR"/data/postgres.pg*-*; do
            [[ -e "$pg_alt" ]] || continue
            safe_rm_rf "$pg_alt" || error "Konnte $pg_alt nicht löschen. Bitte manuell: sudo rm -rf \"$pg_alt\""
        done
        safe_rm_rf "$INSTALL_DIR/data/scan_buffer" || error "Konnte data/scan_buffer nicht löschen. Bitte manuell: sudo rm -rf \"$INSTALL_DIR/data/scan_buffer\""

        if [[ "$RESTORE_BACKUP" == "true" ]]; then
            mkdir -p "$INSTALL_DIR/data/scan_buffer"
            restore_markierung_schreiben
            success "Setup-Restore-Modus aktiviert."
        else
            mkdir -p "$INSTALL_DIR/data/scan_buffer"
            touch "$INSTALL_DIR/data/scan_buffer/.einrichtung_pending"
            success "Web-Einrichtungsassistent vorgemerkt."
        fi

        REINSTALL_DUCKDNS=$(grep '^DUCKDNS_API_TOKEN=' "$INSTALL_DIR/.env" | cut -d'=' -f2- || true)
        info "Starte Stack neu..."
        if [[ -n "$REINSTALL_DUCKDNS" ]]; then
            compose_up_build_all caddy
        else
            compose_up_build_all
        fi

    else
        # ── .env verwerfen + neu konfigurieren ────────────────────────────────
        # Gelöscht wird erst, wenn die neue Konfiguration vollständig vorliegt:
        # Wer im Dialog abbricht, behält Datenbank und bisherige .env. Gestoppt
        # wird vorher, damit die Portprüfung die eigenen Ports nicht als belegt
        # meldet.
        info "Stoppe Docker-Stack..."
        cd "$INSTALL_DIR"
        lokalki_env_bereitstellen "$INSTALL_DIR"
        $DOCKER_COMPOSE down

        hr
        echo ""
        echo "  SETUP – Neue Konfiguration"
        echo ""
        info "Alle Werte werden neu eingegeben."
        info "Gelöscht wird erst nach der letzten Frage. Brichst du vorher ab, bleibt die bisherige Installation erhalten; starten mit: cd \"$INSTALL_DIR\" && $DOCKER_COMPOSE up -d"

        INSTANCE_NAME=""
        run_setup_dialog

        info "Lösche Datenbank und Scan-Puffer..."
        safe_rm_rf "$INSTALL_DIR/data/postgres"  || error "Konnte data/postgres nicht löschen. Bitte manuell: sudo rm -rf \"$INSTALL_DIR/data/postgres\""
        for pg_alt in "$INSTALL_DIR"/data/postgres.pg*-*; do
            [[ -e "$pg_alt" ]] || continue
            safe_rm_rf "$pg_alt" || error "Konnte $pg_alt nicht löschen. Bitte manuell: sudo rm -rf \"$pg_alt\""
        done
        safe_rm_rf "$INSTALL_DIR/data/scan_buffer" || error "Konnte data/scan_buffer nicht löschen. Bitte manuell: sudo rm -rf \"$INSTALL_DIR/data/scan_buffer\""
        # Die neu geschriebene .env gehört wie bei der Erstinstallation dem
        # Besitzer der Installation, nicht root.
        release_persistente_besitzer_wiederherstellen "$INSTALL_DIR" \
            "$(installations_besitzer_bestimmen "$INSTALL_DIR")" \
            || error "Besitzrechte der Konfiguration konnten nicht gesetzt werden."

        if [[ "$RESTORE_BACKUP" == "true" ]]; then
            mkdir -p "$INSTALL_DIR/data/scan_buffer"
            restore_markierung_schreiben
            success "Setup-Restore-Modus aktiviert."
        else
            mkdir -p "$INSTALL_DIR/data/scan_buffer"
            touch "$INSTALL_DIR/data/scan_buffer/.einrichtung_pending"
            success "Web-Einrichtungsassistent vorgemerkt."
        fi

        agent_einrichten
        lokalki_agent_pflicht
        info "Starte Stack..."
        if [[ -n "${DUCKDNS_API_TOKEN:-}" ]]; then
            compose_up_build_all caddy
        else
            compose_up_build_all
        fi
        lokalki_auftrag_einreihen
    fi

    https_zugang_absichern
    LAN_IP=$(heimnetz_ip)
    hr
    echo ""
    echo "  ✓ Clean-Neuinstallation abgeschlossen!"
    echo ""
    # Die konfigurierte Domain kommt aus der .env, damit beide Zweige oben
    # abgedeckt sind: die behaltene .env genauso wie die neu geschriebene.
    CONFIGURED_URL=$(grep '^APP_BASE_URL=' "$INSTALL_DIR/.env" | cut -d'=' -f2- || true)
    if [[ "$CONFIGURED_URL" == https://* ]]; then
        echo "  Deine Domain:               $CONFIGURED_URL"
    fi
    echo "  Zugriff von diesem Gerät:   http://localhost:$(web_port)"
    if [[ -n "$LAN_IP" ]] && ! web_nur_lokal; then
        echo "  Zugriff im Heimnetz:        http://$LAN_IP:$(web_port)"
    fi

    echo ""
    echo "  Verwaltung:  $INSTALL_DIR/install.sh"
    echo "  Update, Rollback, Deinstallation, Adminpasswort, Stack-Steuerung."
    echo "  Alles ausser dem Update laeuft ohne Internetzugang."

    if [[ "$RESTORE_BACKUP" == "true" ]]; then
        wait_and_show_restore_url "$LAN_IP" "$CONFIGURED_URL"
    fi

    hr
    echo ""
    exit 0
fi

# ══════════════════════════════════════════════════════════════════════════════
# ERSTINSTALLATION
# ══════════════════════════════════════════════════════════════════════════════
hr
echo ""
# Mit --install-dir steht das Ziel fest (install.ps1 gibt es unter Windows vor:
# in der eigenen WSL-Instanz ist der Ort für niemanden von Belang).
if [[ -n "$OPT_INSTALL_DIR" ]]; then
    INSTALL_DIR="$OPT_INSTALL_DIR"
else
    INSTALL_DIR=$(prompt "Installationsverzeichnis" "$DEFAULT_INSTALL_DIR")
fi
if [[ "$INSTALL_DIR" != /* ]]; then
    INSTALL_DIR="$PWD/$INSTALL_DIR"
fi
# Ein anderes Ziel als vorgeschlagen kann eine abgebrochene Erstinstallation
# enthalten; über sie wird nicht einfach drüberkopiert.
if [[ -f "$INSTALL_DIR/$UNVOLLSTAENDIG_MARKE" ]]; then
    unvollstaendige_installation_verwerfen
elif [[ -f "$INSTALL_DIR/docker-compose.yml" ]]; then
    error "In $INSTALL_DIR liegt bereits eine Installation. Zum Verwalten: $INSTALL_DIR/install.sh"
fi

echo ""
info "Lade postbuch.net herunter..."

# Die eingebetteten Schluessel sind bereits der Vertrauensanker; der lokale Pin
# protokolliert danach nur die hoechste akzeptierte Version.
manifest_gate || exit 1

if [[ -f "$LOCAL_TARBALL" ]]; then
    TARBALL="$LOCAL_TARBALL"
    info "Lokales Archiv gefunden – Download übersprungen."
else
    release_url_aktualisieren || exit 1
    TARBALL="/tmp/postbuch-latest.tar.gz"
    release_download "$TARBALL"
fi

# Pruefsumme gegen das Release-Manifest, bevor entpackt wird.
tarball_pruefen_oder_abbrechen "$TARBALL"
release_stage_erstellen "$TARBALL" || exit 1

# ── Fragen ───────────────────────────────────────────────────────────────────
# Alle Fragen kommen hier, vor jeder Änderung am Rechner: Betriebsart (samt
# lokaler KI), Instanzname, Ablage, Sicherung, Adminpasswort, DuckDNS, Ports
# und sudo. Danach eine Zusammenfassung; erst mit „Jetzt installieren“ wird
# etwas angelegt, und ab dort läuft die Installation ohne Rückfrage durch.
# Endet der Lauf vorher – abgebrochen oder für mehr WSL-Speicher an
# install.ps1 übergeben –, bleibt nichts halb liegen.
INSTALL_BESITZER=$(installations_besitzer_bestimmen "$INSTALL_DIR") || exit 1
LOKAL_UEBERGABE_ERLAUBT=true
betriebsart_dialog "$RELEASE_STAGE"
LOKAL_UEBERGABE_ERLAUBT=false

hr
echo ""
echo "  SETUP – Konfiguration"
echo ""
info "Einige Werte werden automatisch generiert, andere musst du eingeben."

RESTORE_BACKUP="false"
RESTORE_VORAB_ERLAUBT=true
setup_fragen
sudo_vorab
basis_speicher_pruefen
if ! zusammenfassung_bestaetigen; then
    installation_verwerfen_vor_beginn
    echo ""
    info "Abgebrochen. Es wurde nichts installiert."
    echo ""
    exit 0
fi

# ── Installation (ab hier keine Rückfrage mehr) ──────────────────────────────
hr
echo ""
info "Installiere postbuch.net ..."
$LOKAL_ABLAGE && lokal_ablage_anlegen
mkdir -p "$INSTALL_DIR"
INSTALL_MODUS=$(stat -c '%a' "$INSTALL_DIR") || exit 1
# Bis der Stack läuft, gilt die Installation als unvollständig. Ein erneuter
# Lauf bietet dann an, sie zu verwerfen, statt sie als fertig zu behandeln.
: > "$INSTALL_DIR/$UNVOLLSTAENDIG_MARKE" || exit 1

# `manifest_gate` laeuft absichtlich vor `mkdir -p`: bei einem ungueltigen
# Manifest soll eine Erstinstallation noch kein Verzeichnis hinterlassen. Fuer
# ein gueltig signiertes Manifest war der Vertrauensanker bis hierher deshalb
# noch nicht schreibbar. Jetzt wird er nachgeholt, noch bevor irgendwelche
# Release-Dateien entpackt werden.
if [[ "$SIG_ERGEBNIS" == "gueltig" ]] && ! vertrauen_lesen; then
    if vertrauen_schreiben "$SIG_PIN_SCHLUESSEL" "$SIG_PIN_HOECHSTE_VERSION"; then
        echo "  Vertrauensanker gesetzt: ab jetzt werden nur noch gueltig signierte Releases installiert."
    else
        echo "  WARNUNG: Vertrauensanker konnte nicht geschrieben werden ($(vertrauen_datei))."
    fi
fi

cp -a "$RELEASE_STAGE/." "$INSTALL_DIR/" \
    || error "Gestagte Erstinstallation konnte nicht promotet werden."
release_stage_besitzer_wiederherstellen "$RELEASE_STAGE" "$INSTALL_DIR" \
    "$INSTALL_BESITZER" "$INSTALL_MODUS" \
    || error "Besitzrechte der Erstinstallation konnten nicht gesetzt werden."
write_lokale_installerkopie
safe_rm_rf "$RELEASE_STAGE"
[[ "$TARBALL" != "$LOCAL_TARBALL" ]] && rm -f "$TARBALL"

setup_schreiben
release_persistente_besitzer_wiederherstellen "$INSTALL_DIR" "$INSTALL_BESITZER" \
    || error "Besitzrechte der Konfiguration konnten nicht gesetzt werden."

# ── Flag-Datei für Setup-Restore (vor Stack-Start) ───────────────────────────
if [[ "$RESTORE_BACKUP" == "true" ]]; then
    mkdir -p "$INSTALL_DIR/data/scan_buffer"
    restore_markierung_schreiben
    success "Setup-Restore-Modus aktiviert."
else
    mkdir -p "$INSTALL_DIR/data/scan_buffer"
    touch "$INSTALL_DIR/data/scan_buffer/.einrichtung_pending"
    success "Web-Einrichtungsassistent für den ersten Admin-Login vorgemerkt."
fi

# ── Stack starten ─────────────────────────────────────────────────────────────
hr
echo ""
info "Starte postbuch.net..."
echo ""

# Der Systemdienst wird vor dem teuren Build eingerichtet. Dadurch kommt eine
# nötige sudo-Abfrage früh und mit Erklärung – niemals überraschend am Ende.
agent_einrichten
lokalki_agent_pflicht

cd "$INSTALL_DIR"
lokalki_env_bereitstellen "$INSTALL_DIR"
if [[ -n "${DUCKDNS_API_TOKEN:-}" ]]; then
    compose_up_build_all caddy
else
    compose_up_build_all
fi
lokalki_auftrag_einreihen
rm -f -- "$INSTALL_DIR/$UNVOLLSTAENDIG_MARKE"

# ── Erfolg + nächste Schritte ─────────────────────────────────────────────────
LAN_IP=$(heimnetz_ip)

hr
echo ""
echo "  ✓ postbuch.net wurde erfolgreich installiert!"
merkdatei_schreiben "$INSTALL_DIR"
echo ""
echo "  Verwaltung:  $INSTALL_DIR/install.sh"
echo "  Update, Rollback, Deinstallation, Adminpasswort, Stack-Steuerung."
echo "  Alles ausser dem Update laeuft ohne Internetzugang."

https_zugang_absichern
CONFIGURED_URL=$(grep '^APP_BASE_URL=' "$INSTALL_DIR/.env" | cut -d'=' -f2- || true)

# Die Zugriffsadressen stehen bewusst als letzter Block direkt über den
# nächsten Schritten, damit sie ohne Hochscrollen im Terminal sichtbar sind.
zeige_zugriffsadressen() {
    echo ""
    if [[ "$CONFIGURED_URL" == https://* ]]; then
        echo "  Deine Domain:               $CONFIGURED_URL"
    fi
    echo "  Zugriff von diesem Gerät:   http://localhost:$(web_port)"
    if [[ -n "$LAN_IP" ]] && ! web_nur_lokal; then
        echo "  Zugriff im Heimnetz:        http://$LAN_IP:$(web_port)"
    fi
    if [[ -n "${DUCKDNS_API_TOKEN:-}" ]]; then
        echo ""
        echo "  ⚠ Falls $CONFIGURED_URL im Heimnetz nicht erreichbar ist, obwohl die"
        echo "    IP-Adresse oben funktioniert: Das ist meist DNS-Rebind-Schutz im Router."
        echo "    Domain dort als Ausnahme eintragen (Fritz!Box: http://fritz.box →"
        echo "    Netzwerk → Netzwerkeinstellungen → DNS-Rebind-Schutz). Push-Benachrichtigungen"
        echo "    brauchen zwingend die Domain mit https:// – ueber die reine IP funktionieren sie nicht."
    fi
}

if [[ "$RESTORE_BACKUP" == "true" ]]; then
    zeige_zugriffsadressen
    echo ""
    wait_and_show_restore_url "$LAN_IP" "$CONFIGURED_URL"
else
    echo ""
    echo "  Benutzername / Passwort: admin / [dein oben vergebenes Admin-Passwort]"
    echo ""
    echo "  Alles Weitere richtet der Assistent beim ersten Aufruf ein:"
    if $LOKAL_ABLAGE; then
        echo "  Ablage: $LOKAL_ABLAGE_ANZEIGE"
        $LOKAL_KI && echo "  KI: lokal (das Modell lädt im Hintergrund, Fortschritt unter Einstellungen → KI)"
        echo "  Im Assistenten folgen Scanner, Push und Backup$($LOKAL_KI || printf ', außerdem die KI')."
    else
        echo "  Ablage, OneDrive/Nextcloud, KI und Embedding, Scanner, Push und Backup."
    fi
    echo ""
    echo "  Login:  admin / [dein Admin-Passwort]"
    zeige_zugriffsadressen
    echo ""
    echo "  Nächste Schritte:"
    echo "  1. Web-UI öffnen und als admin anmelden."
    echo "  2. Der Einrichtungsassistent führt ohne Medienbruch durch alle Fachschritte."
    echo "  3. Bei Problemen oder nach .env-Änderungen:"
    echo "     $INSTALL_DIR/restart.sh"
fi

hr
echo ""
