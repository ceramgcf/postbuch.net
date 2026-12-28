"""
scan_service.py — Scanner-Webhook-Service

Alle Endpunkte als GET mit Query-Parametern.

Jeder Aufruf braucht den Scanner-Token der App: Header `X-Scanner-Token` oder
Query-Parameter `token`. Ohne geladenen Token antwortet der Dienst mit 503,
mit falschem oder fehlendem Token mit 401. Der Token kommt per Polling aus
/api/internal/config; die Import-Seite der App zeigt die URL samt Token.
Es kann nur eine Flachbett-Session gleichzeitig existieren (kein Session-ID nötig).

Endpunkte:
  GET /scan/adf/simplex                 — ADF Simplex (alle Seiten bis ADF leer, EIN Dokument)
  GET /scan/adf/duplex                  — ADF Duplex  (alle Seiten bis ADF leer, EIN Dokument)
  GET /scan/adf/batch/simplex           — ADF-Stapel: jedes Blatt (1 Seite) ein eigenes Dokument
  GET /scan/adf/batch/duplex            — ADF-Stapel: jedes Blatt (Vorder-/Rückseite) ein eigenes Dokument
  GET /scan/adf/stapel/simplex          – Briefstapel: je Blatt eine Datei, die App trennt in Dokumente
  GET /scan/adf/stapel/duplex           – Briefstapel mit Vorder- und Rückseite
                                          (?stapel=<uuid> optional; ohne vergibt der Scanner die Kennung)
  GET /scan/flatbed/single              — Einseitiger Flachbettscan
  GET /scan/flatbed/session/start       — Mehrseitigen Scan starten + erste Seite scannen
  GET /scan/flatbed/session/scan        — Kombiniert: Start wenn keine Session, sonst Seite hinzufügen
  GET /scan/flatbed/session/add         — Weitere Seite zur laufenden Session hinzufügen
  GET /scan/flatbed/session/finish      — Session abschließen → PDF speichern
  GET /scan/flatbed/session/abort       — Session abbrechen (kein PDF)

  GET /scan                             — Legacy-Endpunkt (Rückwärtskompatibilität)

Query-Parameter (alle Scan-Endpunkte):
  dpi   (Standard: 300)
  mode  (Standard: gray)  — gray | color | bw

  `bw` (1-Bit-Schwarzweiß) setzt voraus, dass das Gerät `BlackAndWhite1` meldet.
  Welche Werte ein Gerät wirklich kann, ermittelt die App über
  `POST /api/settings/scanner/capabilities` — hier wird nicht noch einmal geprüft.

Zusätzlich für /scan/flatbed/single:
  size  (Standard: a4)    — a3 | a4 | a5 | a6

Sitzungs-Idle-Timeout: 60 Sekunden nach letzter Aktivität → automatisches Finish.
Das PDF landet erst im Ausgabeordner, wenn die Session abgeschlossen ist.
"""

import datetime
import glob
import hmac
import http.client
import os
import re
import ssl
import shutil
import subprocess
import tempfile
import threading
import time
import urllib.parse
import urllib.request
import uuid

from flask import Flask, request, jsonify

app = Flask(__name__)

OUTDIR = "/scans"
TEST_OUTDIR = "/test-scans"
APP_URL = os.environ.get("APP_URL", "")

SESSION_IDLE_SECONDS = 60  # Sekunden Inaktivität bis Auto-Finish
PDF_VERSUCHE = 3  # danach werden die Einzelseiten der Session gesichert

# SANE_DEBUG_AIRSCAN=20 gibt HTTP-Request/Response zum Scanner aus — tief genug,
# um zu unterscheiden ob der Fehler vom Scanner kommt oder von sane-airscan selbst.
# Wert über Umgebungsvariable überschreibbar (0 = deaktiviert).
_SANE_DEBUG_LEVEL = os.environ.get("SANE_DEBUG_LEVEL", "20")

def _scan_env():
    env = os.environ.copy()
    if _SANE_DEBUG_LEVEL:
        env["SANE_DEBUG_AIRSCAN"] = _SANE_DEBUG_LEVEL
    return env

# ---------------------------------------------------------------------------
# Live-Konfiguration (wird via Polling aus der App aktualisiert)
# ---------------------------------------------------------------------------

_cfg_lock = threading.Lock()

# Anzeigename in den SANE-Konfigurationsdateien (rein kosmetisch — scanimage
# wird trotzdem über die voll qualifizierte SANE-Device-ID angesprochen,
# weil die Backend-Aliase nicht zuverlässig funktionieren).
SANE_DEVICE_LABEL = "postbuch-scanner"

_cfg = {
    "device_url":   os.environ.get("SCANNER_DEVICE_URL", ""),
    "default_dpi":  os.environ.get("SCANNER_DEFAULT_DPI", "300"),
    "default_mode": os.environ.get("SCANNER_DEFAULT_MODE", "gray"),
    # Voll qualifizierte SANE-Device-ID, die scanimage --device akzeptiert.
    # Wird in _apply_scanner_config() aus device_url abgeleitet.
    "sane_device":  None,
    # Scanner-Token aus der App; None = noch nicht geladen → jeder Aufruf 503.
    "token":        None,
}


def _sane_device_from_url(device_url):
    """Erzeugt aus einer eSCL-URL die SANE-Device-ID, wie sie `scanimage -L`
    auflistet (z. B. `escl:http://192.168.0.5:80`). Aliasnamen aus
    airscan.conf / escl.conf werden vom SANE-Backend nicht zuverlässig
    aufgelöst, daher sprechen wir das Gerät direkt über seine URL an."""
    parsed = urllib.parse.urlparse(device_url)
    host   = parsed.hostname or "0.0.0.0"
    scheme = parsed.scheme if parsed.scheme in ("http", "https") else "http"
    port   = parsed.port or (443 if scheme == "https" else 80)
    return f"escl:{scheme}://{host}:{port}"


def _get_cfg(key):
    with _cfg_lock:
        return _cfg[key]


def _apply_scanner_config(scanner):
    """Schreibt airscan.conf + escl.conf neu und aktualisiert _cfg."""
    device_url = scanner.get("device_url", _cfg["device_url"])

    try:
        parsed = urllib.parse.urlparse(device_url)
        host   = parsed.hostname or "0.0.0.0"
        scheme = parsed.scheme if parsed.scheme in ("http", "https") else "http"
        port   = parsed.port or (443 if scheme == "https" else 80)
        base   = f"{scheme}://{host}:{port}"

        with open("/etc/sane.d/airscan.conf", "w") as f:
            f.write(f"[devices]\n{SANE_DEVICE_LABEL} = {device_url}, eSCL\n")
        with open("/etc/sane.d/escl.conf", "w") as f:
            f.write(f"device {base} {SANE_DEVICE_LABEL}\n")
    except Exception as exc:
        print(f"[config] airscan.conf schreiben fehlgeschlagen: {exc}")
        return

    sane_device = _sane_device_from_url(device_url)
    with _cfg_lock:
        _cfg["device_url"]   = device_url
        _cfg["sane_device"]  = sane_device
        _cfg["default_dpi"]  = str(scanner.get("default_dpi",  _cfg["default_dpi"]))
        _cfg["default_mode"] = str(scanner.get("default_mode", _cfg["default_mode"]))
    print(f"[config] device={sane_device} (label={SANE_DEVICE_LABEL}) url={device_url}")


def _fetch_config():
    if not APP_URL:
        return
    try:
        with urllib.request.urlopen(f"{APP_URL}/api/internal/config", timeout=5) as r:
            import json
            data = json.loads(r.read())
        scanner = data.get("scanner", {})
        token = scanner.get("token")
        with _cfg_lock:
            _cfg["token"] = token if isinstance(token, str) and token else None
        _apply_scanner_config(scanner)
        return True
    except Exception as exc:
        print(f"[config] fetch fehlgeschlagen: {exc}")
        return False


def _config_poll_loop():
    while True:
        time.sleep(30)
        _fetch_config()


def _initial_fetch_with_retry():
    """Beim Start: bis zu 5 Versuche mit 5s Abstand, dann aufgeben."""
    for attempt in range(5):
        if _fetch_config():
            return
        if attempt < 4:
            time.sleep(5)
    print("[config] App nach 5 Versuchen nicht erreichbar — nutze Fallback-Werte")


# Initiale sane_device-ID aus dem Default-URL ableiten, damit das Gerät auch
# dann ansprechbar ist, wenn die App-Konfiguration noch nicht abgerufen wurde.
with _cfg_lock:
    if not _cfg["sane_device"]:
        _cfg["sane_device"] = _sane_device_from_url(_cfg["device_url"])

threading.Thread(target=_initial_fetch_with_retry, daemon=True).start()
threading.Thread(target=_config_poll_loop, daemon=True).start()

PAPER_SIZES = {
    "a3": ("297", "420"),
    "a4": ("210", "297"),
    "a5": ("148", "210"),
    "a6": ("105", "148"),
}

# ---------------------------------------------------------------------------
# Token-Prüfung (gilt für jeden Pfad)
# ---------------------------------------------------------------------------

@app.before_request
def _token_pruefen():
    erwartet = _get_cfg("token")
    if not erwartet:
        return jsonify({"status": "error", "msg": "Scanner-Token noch nicht geladen"}), 503
    geliefert = request.headers.get("X-Scanner-Token") or request.args.get("token") or ""
    if not hmac.compare_digest(geliefert.encode("utf-8"), erwartet.encode("utf-8")):
        return jsonify({"status": "error", "msg": "Nicht autorisiert"}), 401
    return None


@app.after_request
def _nicht_cachen(response):
    response.headers["Cache-Control"] = "no-store"
    return response


# Singleton Flachbett-Session (nur eine gleichzeitig)
_session: dict = {}       # leer = keine aktive Session
_session_lock = threading.Lock()


# ---------------------------------------------------------------------------
# Hilfsfunktionen
# ---------------------------------------------------------------------------

def _dpi_aus_anfrage() -> str:
    """Auflösung aus dem Query-Parameter `dpi`, nur als ganze Zahl in einem
    plausiblen Bereich. Alles andere fällt auf den konfigurierten Standard
    zurück, damit kein freier Text in die scanimage-/img2pdf-Argumente gelangt."""
    for kandidat in (request.args.get("dpi"), _get_cfg("default_dpi"), "300"):
        wert = str(kandidat or "").strip()
        if wert.isdigit() and 50 <= int(wert) <= 2400:
            return str(int(wert))
    return "300"


def _sane_mode(mode: str) -> str:
    m = mode.lower()
    if m == "color":
        return "Color"
    # 1-Bit-Schwarzweiß. Wird nur angeboten, wenn das Gerät `BlackAndWhite1`
    # meldet — die Fähigkeitsermittlung in der App filtert das vorher.
    if m == "bw":
        return "Lineart"
    return "Gray"


def _seiten_format(mode: str) -> tuple:
    """Bildformat und Dateiendung für einen Farbmodus.

    JPEG kann keine 1 Bit tiefen Bilder — scanimage bricht bei Lineart mit
    --format=jpeg ab. Für Schwarzweiß deshalb PNM, das img2pdf als Bilevel
    (CCITT-G4) ins PDF übernimmt.
    """
    return ("pnm", "pnm") if mode.lower() == "bw" else ("jpeg", "jpg")


def _seiten_pfad(tmpdir: str, basisname: str, mode: str) -> str:
    """Pfad einer Einzelseite mit der zum Farbmodus passenden Endung."""
    _, ext = _seiten_format(mode)
    return os.path.join(tmpdir, f"{basisname}.{ext}")


# Kennung eines Ersetzen-Scans. Die App vergibt sie und erkennt den Scan an ihr
# im Dateinamen wieder (app/src/service/replace-registry.js).
_ERSETZEN_RE = re.compile(r"^[0-9a-f]{16}$")

_namen_lock = threading.Lock()
_letzte_namen: list = []


def _ersetzen_kennung() -> str:
    wert = (request.args.get("ersetzen") or "").strip().lower()
    return wert if _ERSETZEN_RE.match(wert) else ""


def _new_outfile(prefix: str, ersetzen: str = "") -> str:
    """Eindeutiger Zielpfad. Fällt ein zweiter Scan in dieselbe Sekunde,
    bekommt er eine laufende Nummer."""
    ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")
    stamm = f"{prefix}_{ts}" + (f"_ers-{ersetzen}" if ersetzen else "")
    with _namen_lock:
        name, nr = f"{stamm}.pdf", 2
        while name in _letzte_namen or os.path.exists(os.path.join(OUTDIR, name)):
            name, nr = f"{stamm}_{nr}.pdf", nr + 1
        _letzte_namen.append(name)
        del _letzte_namen[:-50]
    return os.path.join(OUTDIR, name)


def _new_batch_outfile(prefix: str, ts: str, seq: int) -> str:
    """Wie _new_outfile, aber mit einem für den ganzen Batch-Lauf fixen
    Zeitstempel plus laufender Nummer — verhindert Kollisionen, wenn mehrere
    Blätter innerhalb derselben Sekunde fertig werden."""
    return os.path.join(OUTDIR, f"{prefix}_{ts}_{seq:03d}.pdf")


def _build_pdf(pages: list, outfile: str, dpi: str = ""):
    # PNM trägt keine Auflösungsangabe. Ohne Vorgabe rechnet img2pdf mit 96 dpi
    # und die Seite bekommt eine falsche Größe. `--imgsize <n>dpi` ist die
    # Schreibweise von img2pdf 0.6 — ein `--dpi` gibt es dort nicht.
    # JPEG trägt die Dichte selbst; dort würde eine Vorgabe die Angabe des
    # Geräts überschreiben, deshalb nur für PNM.
    extra = ["--imgsize", f"{dpi}dpi"] if dpi and pages and pages[0].endswith(".pnm") else []
    # Erst unter einem Namen schreiben, den der Cleaner nicht aufgreift, dann
    # umbenennen: so sieht er nie eine halb geschriebene Datei.
    teil = os.path.join(os.path.dirname(outfile), f".{os.path.basename(outfile)}.part")
    try:
        subprocess.run(["img2pdf"] + extra + pages + ["-o", teil], check=True)
        os.replace(teil, outfile)
    finally:
        if os.path.exists(teil):
            os.remove(teil)


def _cleanup(path: str):
    if os.path.isdir(path):
        shutil.rmtree(path, ignore_errors=True)


def _check_adf() -> tuple:
    """Gibt (ok: bool, fehlermeldung: str) zurück. Bei Fehler optimistisch True."""
    try:
        parsed = urllib.parse.urlparse(_get_cfg("device_url"))
        host   = parsed.hostname or "192.168.1.100"
        scheme = parsed.scheme if parsed.scheme in ("http", "https") else "http"
        port   = parsed.port or (443 if scheme == "https" else 80)
        if scheme == "https":
            # Netzwerk-Scanner besitzen praktisch nie eine öffentlich
            # vertrauenswürdige PKI-Kette. TLS verschlüsselt den Transport;
            # self-signed, abgelaufene und namensfalsche Zertifikate blockieren
            # die Scanner-Verbindung deshalb bewusst nicht.
            context = ssl.create_default_context()
            context.check_hostname = False
            context.verify_mode = ssl.CERT_NONE
            conn = http.client.HTTPSConnection(
                host, port, timeout=5, context=context
            )
        else:
            conn = http.client.HTTPConnection(host, port, timeout=5)
        conn.request("GET", "/eSCL/ScannerStatus")
        resp = conn.getresponse()
        body = resp.read().decode("utf-8", errors="ignore")
        conn.close()
        if "ScannerAdfLoaded" not in body:
            return False, "ADF leer laut Gerät (ScannerStatus)"
        return True, ""
    except Exception as exc:
        print(f"[WARN] ADF-Statusabfrage fehlgeschlagen: {exc}")
        return True, ""  # optimistisch weitermachen


# Der Einzug gilt als hängengeblieben, wenn so lange keine neue Seite kommt.
# Ein langer Stapel darf dagegen beliebig viele Seiten nacheinander liefern.
ADF_STILLSTAND_SEKUNDEN = 180


def _scanimage_adf(cmd: list, tmpdir: str, ext: str) -> tuple:
    """Führt den Einzugslauf aus. Gibt (returncode, stderr) zurück;
    returncode None = wegen Stillstands beendet."""
    with tempfile.TemporaryFile(mode="w+", errors="replace") as protokoll:
        proc = subprocess.Popen(cmd, stdout=subprocess.DEVNULL, stderr=protokoll, env=_scan_env())
        anzahl, zuletzt, code = 0, time.monotonic(), None
        while True:
            try:
                code = proc.wait(timeout=2)
                break
            except subprocess.TimeoutExpired:
                pass
            jetzt = len(glob.glob(f"{tmpdir}/page*.{ext}"))
            if jetzt != anzahl:
                anzahl, zuletzt = jetzt, time.monotonic()
            elif time.monotonic() - zuletzt > ADF_STILLSTAND_SEKUNDEN:
                proc.kill()
                proc.wait()
                break
        protokoll.seek(0)
        return code, protokoll.read()


def _run_adf(tmpdir: str, dpi: str, mode: str, duplex: bool, keep_partial: bool = False) -> tuple:
    """ADF-Batch-Scan. Gibt (seiten: list, stderr: str) zurück.

    `keep_partial=True` liefert auch bei einem Scanner-Fehler (z. B. Papierstau)
    die bis dahin bereits auf Platte geschriebenen Seiten zurück, statt sie zu
    verwerfen. Nur der neue ADF-Batch-Modus nutzt das (dort sollen bereits
    gescannte Blätter trotzdem als Dokumente übernommen werden); die
    bestehenden Endpunkte /scan/adf/simplex und /scan/adf/duplex verhalten
    sich unverändert (alles oder nichts).
    """
    adf_source = "ADF Duplex" if duplex else "ADF"
    fmt, ext = _seiten_format(mode)
    cmd = [
        "scanimage",
        f"--device={_get_cfg('sane_device')}",
        f"--format={fmt}",
        f"--resolution={dpi}",
        f"--mode={_sane_mode(mode)}",
        f"--source={adf_source}",
        "-x", "210",
        "-y", "297",
        f"--batch={tmpdir}/page%04d.{ext}",
        "--batch-count=-1",
    ]
    code, stderr = _scanimage_adf(cmd, tmpdir, ext)
    # Returncode 7 = ADF leer → normales Ende
    if code not in (0, 7):
        print(f"[SCAN FAIL] ADF cmd: {' '.join(cmd)}")
        print(f"[SCAN FAIL] stderr:\n{stderr}")
        if code is None:
            stderr = f"Der Einzug hat {ADF_STILLSTAND_SEKUNDEN} Sekunden lang keine Seite geliefert.\n{stderr}"
        if keep_partial:
            pages = sorted(p for p in glob.glob(f"{tmpdir}/page*.{ext}") if os.path.getsize(p) > 0)
            return pages, stderr or f"scanimage endete mit Code {code}"
        return [], stderr
    pages = sorted(glob.glob(f"{tmpdir}/page*.{ext}"))
    return pages, ""


def _split_in_blaetter(pages: list, seiten_pro_blatt: int) -> list:
    """Teilt eine geordnete Seitenliste in aufeinanderfolgende Blatt-Gruppen.

    seiten_pro_blatt=1 (Simplex): jede Seite ihr eigenes Blatt.
    seiten_pro_blatt=2 (Duplex): Seite 1+2 = Blatt 1, Seite 3+4 = Blatt 2, usw.
    Bricht der ADF mitten in einem Duplex-Blatt ab, hat die letzte Gruppe nur
    eine Seite (Vorderseite ohne Rückseite) — wird trotzdem als Dokument gebaut.
    """
    return [pages[i:i + seiten_pro_blatt] for i in range(0, len(pages), seiten_pro_blatt)]


def _scan_flatbed_page(outjpg: str, dpi: str, mode: str, width_mm: str, height_mm: str) -> tuple:
    """Einzelner Flachbettscan. Gibt (ok: bool, stderr: str) zurück."""
    fmt, _ = _seiten_format(mode)
    cmd = [
        "scanimage",
        f"--device={_get_cfg('sane_device')}",
        f"--format={fmt}",
        f"--resolution={dpi}",
        f"--mode={_sane_mode(mode)}",
        "--source=Flatbed",
        "-x", width_mm,
        "-y", height_mm,
        f"--output-file={outjpg}",
    ]
    try:
        result = subprocess.run(cmd, capture_output=True, text=True, timeout=90, env=_scan_env())
    except subprocess.TimeoutExpired:
        print(f"[SCAN FAIL] flatbed timeout: {' '.join(cmd)}")
        return False, "Der Scanner hat 90 Sekunden lang nicht geantwortet."
    if result.returncode != 0:
        print(f"[SCAN FAIL] flatbed cmd: {' '.join(cmd)}")
        print(f"[SCAN FAIL] stderr:\n{result.stderr}")
    return result.returncode == 0, result.stderr


# ---------------------------------------------------------------------------
# Session-Idle-Timeout
# ---------------------------------------------------------------------------

def _arm_timer() -> threading.Timer:
    def _on_timeout():
        with _session_lock:
            if not _session:
                return
            _finalize_session(reason="idle-timeout")

    t = threading.Timer(SESSION_IDLE_SECONDS, _on_timeout)
    t.daemon = True
    t.start()
    return t


def _cancel_timer():
    t = _session.get("timer")
    if t:
        t.cancel()


def _finalize_session(reason: str = "manual"):
    """PDF zusammenbauen und Session leeren. Muss mit _session_lock aufgerufen werden."""
    pages  = _session.get("pages", [])
    tmpdir = _session.get("tmpdir", "")
    dpi    = _session.get("dpi", "300")
    if pages:
        try:
            outfile = _new_outfile("flatbed_multi", _session.get("ersetzen", ""))
            _build_pdf(pages, outfile, dpi)
            print(f"[SESSION] {reason} → {outfile} ({len(pages)} Seiten)")
        except Exception as exc:
            print(f"[SESSION] PDF-Fehler: {exc}")
            _session["pdf_fehler"] = _session.get("pdf_fehler", 0) + 1
            if _session["pdf_fehler"] < PDF_VERSUCHE:
                _session["timer"] = _arm_timer()
                return
            _sichere_seiten(pages)
    else:
        print(f"[SESSION] {reason} – keine Seiten, kein PDF")
    _cleanup(tmpdir)
    _session.clear()


def _sichere_seiten(pages: list):
    """Legt die Einzelseiten ab, wenn sich daraus kein PDF bauen lässt."""
    ziel = os.path.join(OUTDIR, "fehler", "flatbed_multi_" + datetime.datetime.now().strftime("%Y%m%d_%H%M%S"))
    try:
        os.makedirs(ziel, exist_ok=True)
        for seite in pages:
            shutil.copy2(seite, ziel)
        print(f"[SESSION] Einzelseiten gesichert: {ziel}")
    except OSError as exc:
        print(f"[SESSION] Einzelseiten nicht sicherbar: {exc}")


# ---------------------------------------------------------------------------
# ADF-Endpunkte
# ---------------------------------------------------------------------------

@app.route("/scan/adf/simplex")
def scan_adf_simplex():
    dpi  = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))

    ok, msg = _check_adf()
    if not ok:
        return jsonify({"status": "error", "msg": msg}), 400

    tmpdir = tempfile.mkdtemp(prefix="scan_adf_")
    try:
        pages, err = _run_adf(tmpdir, dpi, mode, duplex=False)
        if not pages:
            return jsonify({"status": "error", "msg": "Keine Seiten gescannt", "stderr": err}), 500
        outfile = _new_outfile("adf_simplex", _ersetzen_kennung())
        _build_pdf(pages, outfile, dpi)
        return jsonify({"status": "ok", "file": os.path.basename(outfile), "pages": len(pages)})
    finally:
        _cleanup(tmpdir)


@app.route("/scan/adf/duplex")
def scan_adf_duplex():
    dpi  = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))

    ok, msg = _check_adf()
    if not ok:
        return jsonify({"status": "error", "msg": msg}), 400

    tmpdir = tempfile.mkdtemp(prefix="scan_adf_")
    try:
        pages, err = _run_adf(tmpdir, dpi, mode, duplex=True)
        if not pages:
            return jsonify({"status": "error", "msg": "Keine Seiten gescannt", "stderr": err}), 500
        outfile = _new_outfile("adf_duplex", _ersetzen_kennung())
        _build_pdf(pages, outfile, dpi)
        return jsonify({"status": "ok", "file": os.path.basename(outfile), "pages": len(pages)})
    finally:
        _cleanup(tmpdir)


def _scan_adf_batch(duplex: bool):
    """ADF-Stapel-Scan: mehrere Blätter auf einmal einlegen, jedes Blatt (bei
    Duplex: Vorder- + Rückseite) wird zu einer eigenen PDF-Datei. Die
    Leerseiten-Erkennung des Cleaners übernimmt das automatische Entfernen
    einer leeren Duplex-Rückseite — dafür tragen die Duplex-Dateien bewusst
    das Präfix `adf_duplex_`, exakt wie die bestehenden Duplex-Scans."""
    dpi  = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))

    ok, msg = _check_adf()
    if not ok:
        return jsonify({"status": "error", "msg": msg}), 400

    tmpdir = tempfile.mkdtemp(prefix="scan_adf_batch_")
    try:
        pages, err = _run_adf(tmpdir, dpi, mode, duplex=duplex, keep_partial=True)
        if not pages:
            return jsonify({"status": "error", "msg": "Keine Seiten gescannt", "stderr": err}), 500

        seiten_pro_blatt = 2 if duplex else 1
        blaetter = _split_in_blaetter(pages, seiten_pro_blatt)
        prefix = "adf_duplex_batch" if duplex else "adf_simplex_batch"
        ts = datetime.datetime.now().strftime("%Y%m%d_%H%M%S")

        files = []
        for seq, blatt in enumerate(blaetter, start=1):
            outfile = _new_batch_outfile(prefix, ts, seq)
            _build_pdf(blatt, outfile, dpi)
            files.append(os.path.basename(outfile))

        resp = {"status": "ok", "files": files, "sheets": len(files), "pages": len(pages)}
        if err:
            resp["status"] = "partial"
            resp["msg"] = (
                f"ADF-Fehler nach {len(pages)} Seite(n) — "
                f"{len(files)} Dokument(e) trotzdem übernommen."
            )
            resp["stderr"] = err
        return jsonify(resp)
    finally:
        _cleanup(tmpdir)


# Briefstapel: gleicher Einzugslauf wie der ADF-Stapel, aber die Dateinamen
# tragen die Stapelkennung sowie Blattnummer und Blattzahl. Das Präfix
# adf_<modus>_batch_ bleibt, weil der Cleaner daran Leerseiten-Entfernung und
# gemeinsamen Duplex-Zuschnitt festmacht. Die App erkennt die Blätter nur an
# diesem Namen und sammelt sie zu einem Stapel (app/src/service/stapel.js).
_STAPEL_ID_RE = re.compile(r"^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$")
_STAPEL_MAX_BLAETTER = 200


def _scan_adf_stapel(duplex: bool):
    stapel_id = (request.args.get("stapel") or "").strip().lower()
    if stapel_id and not _STAPEL_ID_RE.match(stapel_id):
        return jsonify({"status": "error", "msg": "Ungültige Stapelkennung"}), 400
    if not stapel_id:
        stapel_id = str(uuid.uuid4())

    dpi  = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))

    ok, msg = _check_adf()
    if not ok:
        return jsonify({"status": "error", "msg": msg}), 400

    tmpdir = tempfile.mkdtemp(prefix="scan_adf_stapel_")
    try:
        pages, err = _run_adf(tmpdir, dpi, mode, duplex=duplex, keep_partial=True)
        if not pages:
            return jsonify({"status": "error", "msg": "Keine Seiten gescannt", "stderr": err}), 500

        blaetter = _split_in_blaetter(pages, 2 if duplex else 1)
        if len(blaetter) > _STAPEL_MAX_BLAETTER:
            return jsonify({
                "status": "error",
                "msg": f"Ein Briefstapel darf höchstens {_STAPEL_MAX_BLAETTER} Blätter haben.",
            }), 400
        prefix = "adf_duplex_batch" if duplex else "adf_simplex_batch"
        n = len(blaetter)

        files = []
        for seq, blatt in enumerate(blaetter, start=1):
            name = f"{prefix}_stapel-{stapel_id}_{seq:03d}v{n:03d}.pdf"
            _build_pdf(blatt, os.path.join(OUTDIR, name), dpi)
            files.append(name)

        resp = {"status": "ok", "stapel": stapel_id, "files": files, "sheets": n, "pages": len(pages)}
        if err:
            resp["status"] = "partial"
            resp["msg"] = (
                f"Einzug nach {len(pages)} Seite(n) unterbrochen – "
                f"{n} Blatt/Blätter werden trotzdem als Briefstapel übernommen."
            )
            resp["stderr"] = err
        return jsonify(resp)
    finally:
        _cleanup(tmpdir)


@app.route("/scan/adf/stapel/simplex")
def scan_adf_stapel_simplex():
    return _scan_adf_stapel(duplex=False)


@app.route("/scan/adf/stapel/duplex")
def scan_adf_stapel_duplex():
    return _scan_adf_stapel(duplex=True)


@app.route("/scan/adf/batch/simplex")
def scan_adf_batch_simplex():
    return _scan_adf_batch(duplex=False)


@app.route("/scan/adf/batch/duplex")
def scan_adf_batch_duplex():
    return _scan_adf_batch(duplex=True)


# ---------------------------------------------------------------------------
# Flachbett: Einzelscan
# ---------------------------------------------------------------------------

@app.route("/scan/flatbed/single")
def scan_flatbed_single():
    dpi  = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))
    size = request.args.get("size", "a4").lower()

    if size not in PAPER_SIZES:
        return jsonify({"status": "error", "msg": f"Unbekannte Größe '{size}'. Erlaubt: a3, a4, a5, a6"}), 400

    w, h = PAPER_SIZES[size]
    tmpdir = tempfile.mkdtemp(prefix="scan_fb_")
    try:
        seite = _seiten_pfad(tmpdir, "page", mode)
        ok, err = _scan_flatbed_page(seite, dpi, mode, w, h)
        if not ok:
            return jsonify({"status": "error", "stderr": err}), 500
        outfile = _new_outfile(f"flatbed_{size}", _ersetzen_kennung())
        _build_pdf([seite], outfile, dpi)
        return jsonify({"status": "ok", "file": os.path.basename(outfile)})
    finally:
        _cleanup(tmpdir)


@app.route("/scan/test/single")
def scan_test_single():
    """Einseitiger Kalibrierungsscan ohne Übergabe an Cleaner oder Pipeline."""
    dpi = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))
    size = request.args.get("size", "a4").lower()
    try:
        slot = int(request.args.get("slot", "0"))
    except ValueError:
        slot = 0
    if slot not in (1, 2, 3):
        return jsonify({"status": "error", "msg": "slot muss 1, 2 oder 3 sein"}), 400
    if size not in PAPER_SIZES:
        return jsonify({"status": "error", "msg": f"Unbekannte Größe '{size}'. Erlaubt: a3, a4, a5, a6"}), 400

    w, h = PAPER_SIZES[size]
    tmpdir = tempfile.mkdtemp(prefix="scan_test_")
    os.makedirs(TEST_OUTDIR, exist_ok=True)
    try:
        seite = _seiten_pfad(tmpdir, "page", mode)
        ok, err = _scan_flatbed_page(seite, dpi, mode, w, h)
        if not ok:
            return jsonify({"status": "error", "msg": "Test-Scan fehlgeschlagen", "stderr": err}), 500
        tmp_pdf = os.path.join(TEST_OUTDIR, f".slot-{slot}.{os.getpid()}.tmp.pdf")
        ziel = os.path.join(TEST_OUTDIR, f"slot-{slot}.pdf")
        _build_pdf([seite], tmp_pdf, dpi)
        os.replace(tmp_pdf, ziel)
        return jsonify({"status": "ok", "slot": slot})
    finally:
        _cleanup(tmpdir)


# ---------------------------------------------------------------------------
# Flachbett: Mehrseitige Session (Singleton)
# ---------------------------------------------------------------------------

@app.route("/scan/flatbed/session/start")
def session_start():
    """Startet eine neue Session und scannt die erste Seite.
    Eine laufende Session wird dabei automatisch abgebrochen."""
    dpi  = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))
    size = request.args.get("size", "a4").lower()
    if size not in PAPER_SIZES:
        return jsonify({"status": "error", "msg": f"Unbekannte Größe '{size}'. Erlaubt: a3, a4, a5, a6"}), 400
    w, h = PAPER_SIZES[size]

    tmpdir = tempfile.mkdtemp(prefix="scan_sess_")
    seite = _seiten_pfad(tmpdir, "page_0001", mode)
    ok, err = _scan_flatbed_page(seite, dpi, mode, w, h)
    if not ok:
        _cleanup(tmpdir)
        return jsonify({"status": "error", "msg": "Scan der ersten Seite fehlgeschlagen", "stderr": err}), 500

    with _session_lock:
        # Alte Session sauber beenden (kein PDF, nur aufräumen)
        if _session:
            _cancel_timer()
            _cleanup(_session.get("tmpdir", ""))
            _session.clear()
        _session["tmpdir"] = tmpdir
        _session["pages"]  = [seite]
        _session["dpi"]    = dpi
        _session["mode"]   = mode
        _session["size"]   = size
        _session["ersetzen"] = _ersetzen_kennung()
        _session["timer"]  = _arm_timer()

    return jsonify({"status": "ok", "pages": 1})


@app.route("/scan/flatbed/session/add")
def session_add():
    """Scannt eine weitere Seite und fügt sie zur laufenden Session hinzu."""
    with _session_lock:
        if not _session:
            return jsonify({"status": "error", "msg": "Keine aktive Session"}), 404
        _cancel_timer()
        _session["timer"] = None
        dpi      = _session["dpi"]
        mode     = _session["mode"]
        size     = _session.get("size", "a4")
        tmpdir   = _session["tmpdir"]
        page_num = len(_session["pages"]) + 1

    w, h = PAPER_SIZES[size]
    seite = _seiten_pfad(tmpdir, f"page_{page_num:04d}", mode)
    ok, err = _scan_flatbed_page(seite, dpi, mode, w, h)

    with _session_lock:
        if not _session:
            return jsonify({"status": "error", "msg": "Session wurde während des Scans geschlossen"}), 409
        if ok:
            _session["pages"].append(seite)
        _session["timer"] = _arm_timer()

    if not ok:
        return jsonify({"status": "error", "msg": "Scan fehlgeschlagen", "stderr": err}), 500

    return jsonify({"status": "ok", "pages": page_num})


@app.route("/scan/flatbed/session/finish")
def session_finish():
    """Schließt die Session ab und speichert das PDF."""
    with _session_lock:
        if not _session:
            return jsonify({"status": "error", "msg": "Keine aktive Session"}), 404
        _cancel_timer()
        pages  = list(_session["pages"])
        tmpdir = _session["tmpdir"]
        dpi    = _session.get("dpi", "300")
        if not pages:
            _session.clear()
            _cleanup(tmpdir)
            return jsonify({"status": "error", "msg": "Session enthält keine Seiten"}), 400

        outfile = _new_outfile("flatbed_multi", _ersetzen_kennung() or _session.get("ersetzen", ""))
        try:
            _build_pdf(pages, outfile, dpi)
        except Exception as exc:
            # Seiten und Session bleiben; der Timer versucht es sonst selbst noch einmal.
            print(f"[SCAN FAIL] PDF-Erstellung (Flachbett-Session): {exc}")
            _session["timer"] = _arm_timer()
            return jsonify({
                "status": "error",
                "error": "Das PDF konnte nicht erstellt werden. Die eingelesenen Seiten sind noch da, bitte erneut abschließen.",
            }), 500
        _session.clear()

    _cleanup(tmpdir)
    return jsonify({"status": "ok", "file": os.path.basename(outfile), "pages": len(pages)})


@app.route("/scan/flatbed/session/abort")
def session_abort():
    """Bricht die Session ab. Kein PDF wird gespeichert."""
    with _session_lock:
        if not _session:
            return jsonify({"status": "error", "msg": "Keine aktive Session"}), 404
        _cancel_timer()
        tmpdir = _session["tmpdir"]
        _session.clear()

    _cleanup(tmpdir)
    return jsonify({"status": "ok", "msg": "Session abgebrochen, keine Datei gespeichert"})


# ---------------------------------------------------------------------------
# Flachbett: Kombinierter Scan-Endpunkt (Start ODER Seite hinzufügen)
# ---------------------------------------------------------------------------

@app.route("/scan/flatbed/session/scan")
def session_scan():
    """Kombinierter Endpunkt:
    - Keine aktive Session → neue Session starten + erste Seite scannen.
    - Aktive Session  → weitere Seite hinzufügen.
    dpi/mode werden nur beim ersten Aufruf übernommen; danach gelten die Session-Parameter.
    Abschließen weiterhin mit /finish (manuell) oder automatisch nach Idle-Timeout."""
    dpi  = _dpi_aus_anfrage()
    mode = request.args.get("mode", _get_cfg("default_mode"))
    size = request.args.get("size", "a4").lower()

    with _session_lock:
        is_new = not bool(_session)
        if is_new:
            if size not in PAPER_SIZES:
                return jsonify({"status": "error", "msg": f"Unbekannte Größe '{size}'. Erlaubt: a3, a4, a5, a6"}), 400
            # Keine laufende Session – tmpdir schon jetzt reservieren
            tmpdir   = tempfile.mkdtemp(prefix="scan_sess_")
            page_num = 1
        else:
            # Laufende Session – Timer stoppen, Scanner-Parameter übernehmen
            _cancel_timer()
            _session["timer"] = None
            dpi      = _session["dpi"]
            mode     = _session["mode"]
            size     = _session.get("size", "a4")
            tmpdir   = _session["tmpdir"]
            page_num = len(_session["pages"]) + 1

    # Scan läuft außerhalb des Locks (kann bis zu 90 s dauern)
    w, h = PAPER_SIZES[size]
    seite = _seiten_pfad(tmpdir, f"page_{page_num:04d}", mode)
    ok, err = _scan_flatbed_page(seite, dpi, mode, w, h)

    if is_new:
        if not ok:
            _cleanup(tmpdir)
            return jsonify({"status": "error", "msg": "Scan der ersten Seite fehlgeschlagen", "stderr": err}), 500

        with _session_lock:
            # Falls zwischen den beiden Lock-Abschnitten eine andere Session gestartet wurde,
            # diese sauber beenden und unsere neue Session durchsetzen.
            if _session:
                _cancel_timer()
                _cleanup(_session.get("tmpdir", ""))
                _session.clear()
            _session["tmpdir"] = tmpdir
            _session["pages"]  = [seite]
            _session["dpi"]    = dpi
            _session["mode"]   = mode
            _session["size"]   = size
            _session["ersetzen"] = _ersetzen_kennung()
            _session["timer"]  = _arm_timer()

        return jsonify({"status": "ok", "action": "started", "pages": 1})

    else:
        # Add-Pfad: Session könnte in der Zwischenzeit durch Timeout geschlossen worden sein
        with _session_lock:
            if not _session:
                return jsonify({"status": "error", "msg": "Session wurde während des Scans geschlossen"}), 409
            if ok:
                _session["pages"].append(seite)
            _session["timer"] = _arm_timer()

        if not ok:
            return jsonify({"status": "error", "msg": "Scan fehlgeschlagen", "stderr": err}), 500

        return jsonify({"status": "ok", "action": "added", "pages": page_num})


# ---------------------------------------------------------------------------
# Legacy-Endpunkt (Rückwärtskompatibilität)
# ---------------------------------------------------------------------------

@app.route("/scan")
def scan_legacy():
    mode   = request.args.get("mode", "gray")
    source = request.args.get("source", "flatbed")
    duplex = request.args.get("duplex", "false")

    outfile = _new_outfile("scan")
    tmpdir  = tempfile.mkdtemp(prefix="scan_legacy_")
    try:
        if source == "flatbed":
            seite = _seiten_pfad(tmpdir, "page", mode)
            ok, err = _scan_flatbed_page(seite, "300", mode, "210", "297")
            if not ok:
                return jsonify({"status": "error", "stderr": err}), 500
            _build_pdf([seite], outfile, "300")
        else:
            _check_adf()
            pages, err = _run_adf(tmpdir, "300", mode, duplex=(duplex == "true"))
            if not pages:
                return jsonify({"status": "error", "msg": "Keine Seiten gescannt", "stderr": err}), 500
            _build_pdf(pages, outfile, "300")
    finally:
        _cleanup(tmpdir)

    return jsonify({"status": "ok", "file": os.path.basename(outfile)})


if __name__ == "__main__":
    # waitress statt Flask-Entwicklungsserver: ein Prozess (die Flachbett-Session
    # ist ein In-Prozess-Singleton mit Lock), mehrere Threads. waitress schreibt
    # kein Zugriffsprotokoll, der Query-Token landet also nicht im Log.
    from waitress import serve
    serve(app, host="0.0.0.0", port=8080, threads=4)
