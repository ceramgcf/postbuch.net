"""Tests des Scan-Dienstes ohne Gerät: scanimage und img2pdf sind ersetzt.

Aufruf im Image: python3 -m unittest test_scan_service
"""

import os
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

import scan_service as dienst

KENNUNG = "0123456789abcdef"


class ScanDienstTest(unittest.TestCase):
    def setUp(self):
        self.ordner = tempfile.TemporaryDirectory()
        dienst.OUTDIR = self.ordner.name
        dienst._cfg["token"] = "t"
        dienst._session.clear()
        self.client = dienst.app.test_client()

    def tearDown(self):
        dienst._cancel_timer()
        dienst._session.clear()
        self.ordner.cleanup()

    def hole(self, pfad):
        return self.client.get(pfad, headers={"X-Scanner-Token": "t"})

    @staticmethod
    def seite_ok(pfad, *_):
        with open(pfad, "wb") as f:
            f.write(b"bild")
        return True, ""

    @staticmethod
    def pdf_ok(cmd, **_):
        with open(cmd[-1], "wb") as f:
            f.write(b"%PDF")

    def test_namen_in_derselben_sekunde_sind_verschieden(self):
        namen = {dienst._new_outfile("adf_duplex", KENNUNG) for _ in range(5)}
        self.assertEqual(len(namen), 5)
        for name in namen:
            self.assertRegex(os.path.basename(name), r"^adf_duplex_.*_ers-[0-9a-f]{16}(_\d+)?\.pdf$")

    def test_flachbett_zeitlimit_wird_gemeldet(self):
        with mock.patch.object(dienst.subprocess, "run", side_effect=subprocess.TimeoutExpired("scanimage", 90)):
            ok, meldung = dienst._scan_flatbed_page("/tmp/x.jpg", "300", "gray", "210", "297")
        self.assertFalse(ok)
        self.assertIn("90 Sekunden", meldung)

    def test_session_behaelt_kennung_und_seiten_bei_pdf_fehler(self):
        with mock.patch.object(dienst, "_scan_flatbed_page", side_effect=self.seite_ok):
            self.hole(f"/scan/flatbed/session/scan?ersetzen={KENNUNG}")
            self.hole("/scan/flatbed/session/scan")
        with mock.patch.object(dienst.subprocess, "run", side_effect=OSError("voll")):
            self.assertEqual(self.hole("/scan/flatbed/session/finish").status_code, 500)
        self.assertEqual(len(dienst._session["pages"]), 2)
        with mock.patch.object(dienst.subprocess, "run", side_effect=self.pdf_ok):
            antwort = self.hole("/scan/flatbed/session/finish")
        self.assertEqual(antwort.status_code, 200)
        self.assertIn(f"_ers-{KENNUNG}", antwort.get_json()["file"])
        self.assertEqual(os.listdir(self.ordner.name), [antwort.get_json()["file"]])

    def test_dauerhafter_pdf_fehler_sichert_die_einzelseiten(self):
        with mock.patch.object(dienst, "_scan_flatbed_page", side_effect=self.seite_ok):
            self.hole("/scan/flatbed/session/scan")
        with mock.patch.object(dienst.subprocess, "run", side_effect=OSError("voll")):
            for _ in range(dienst.PDF_VERSUCHE):
                dienst._cancel_timer()
                dienst._finalize_session("test")
        self.assertFalse(dienst._session)
        gesichert = os.path.join(self.ordner.name, "fehler")
        self.assertEqual(len(os.listdir(os.path.join(gesichert, os.listdir(gesichert)[0]))), 1)

    def test_haengender_einzug_behaelt_fertige_seiten(self):
        code = (
            "import sys,time;open(sys.argv[1]+'/page0001.jpg','wb').write(b'x');time.sleep(60)"
        )
        with tempfile.TemporaryDirectory() as tmp, \
                mock.patch.object(dienst, "ADF_STILLSTAND_SEKUNDEN", 1):
            rc, _ = dienst._scanimage_adf([sys.executable, "-c", code, tmp], tmp, "jpg")
            self.assertIsNone(rc)
            with mock.patch.object(dienst, "_scanimage_adf", return_value=(None, "")):
                seiten, fehler = dienst._run_adf(tmp, "300", "gray", False, keep_partial=True)
        self.assertEqual(len(seiten), 1)
        self.assertIn("keine Seite geliefert", fehler)


if __name__ == "__main__":
    unittest.main()
