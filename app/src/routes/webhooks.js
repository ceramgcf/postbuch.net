/**
 * routes/webhooks.js — Interne Webhooks (Scanner-Pipeline)
 *
 * POST /api/webhooks/scan-complete
 *   Content-Type: application/pdf
 *   X-Filename: scan_001.pdf
 *   X-Webhook-Token: <webhook_token aus _settings>
 *
 * Wird vom Cleaner-Container aufgerufen, nachdem ein Scan durch OCR gelaufen ist.
 * Startet die Dokumentverarbeitungs-Pipeline mit dem PDF-Buffer.
 *
 * Authentifizierung: Diese Routen liegen VOR dem globalen requireAuth-Gate, sind
 * also nicht session-geschützt. Sie werden zusätzlich in web/nginx.conf geblockt,
 * verlassen sich darauf aber nicht: der Proxy einer Fremdinstanz kann anders
 * konfiguriert sein. Deshalb prüft requireWebhookToken einen gemeinsamen Token,
 * den der Cleaner über /api/internal/config bezieht (nur im Docker-Netz erreichbar).
 */

import { Router } from 'express';
import express from 'express';
import { timingSafeEqual } from 'crypto';
import db from '../db.js';
import { reiheDauerhaftEin } from '../jobs/pipeline-queue.js';
import { replacePdf } from '../service/document-replace.js';
import { ersetzungFuer, istUnbekannteErsetzung, schliesseErsetzungAb, schonErsetzt } from '../service/replace-registry.js';
import { consumePendingHinweisByFile, markHinweisJob, consumeHinweisJob } from '../service/hinweis-registry.js';
import * as tracker from '../jobs/tracker.js';
import { scanAngemeldet } from '../jobs/scan-vorgang.js';
import { appLog } from '../app-log.js';
import { blattAngemeldet, blattEingegangen, blattLeer } from '../service/stapel.js';

const router = Router();

// Dateiname → Job der ersten Anmeldung. Wiederholt der Cleaner eine Datei,
// läuft derselbe Job weiter, statt dass je Versuch ein neuer entsteht.
const angemeldet = new Map();

/**
 * Tauscht die Datei des Dokuments gegen den Scan aus. Antwortet erst mit dem
 * Ergebnis: Der Cleaner löscht seine Eingabedatei bei 2xx, legt sie bei 422
 * beiseite und wiederholt bei allem anderen.
 *
 * @returns {Promise<{ status: number, body: object }>}
 */
async function tauscheScanAus(filename, postid, jobId, pdfBuffer) {
  try {
    const result = await replacePdf(postid, pdfBuffer);
    schliesseErsetzungAb(filename, jobId);
    angemeldet.delete(filename);
    tracker.complete(jobId, { mode: 'replace', ...result });
    return { status: 200, body: { jobId, message: 'PDF ausgetauscht', mode: 'replace' } };
  } catch (err) {
    // Die Datei wird gerade geändert, etwa durch den vorigen Versuch derselben
    // Datei nach dem Zeitlimit des Cleaners: später noch einmal.
    if (err.statusCode === 409) return { status: 503, body: { error: err.message } };
    console.error(`[webhooks] Scan-Replace fehlgeschlagen für ${postid}: ${err.message}`);
    appLog('ERROR', 'webhooks', `Scan-Replace fehlgeschlagen: ${postid}: ${err.message}`,
      { entity: 'postbuch', entityId: postid });
    if (err.statusCode === 404 || err.statusCode === 422) {
      // Dokument gelöscht oder kein Ablageziel: eine Wiederholung ändert nichts.
      tracker.fail(jobId, err.message);
      return { status: 422, body: { error: err.message } };
    }
    tracker.setStep(jobId, 1, `Austausch gescheitert, wird wiederholt: ${String(err.message).slice(0, 200)}`);
    return { status: 503, body: { error: 'Austausch gescheitert, bitte wiederholen' } };
  }
}

function offenerJob(dateiname) {
  const jobId = angemeldet.get(dateiname);
  if (!jobId) return null;
  if (tracker.isActive(jobId)) return jobId;
  angemeldet.delete(dateiname);
  return null;
}

function merkeAnmeldung(dateiname, jobId) {
  // Beendete Jobs brauchen keinen Eintrag mehr.
  for (const [name, id] of angemeldet) if (!tracker.isActive(id)) angemeldet.delete(name);
  angemeldet.set(dateiname, jobId);
}

function kopfzeile(wert, ersatz) {
  const text = typeof wert === 'string' ? wert.trim() : '';
  return text || ersatz;
}

/**
 * Vergleicht zwei Strings zeitkonstant (kein Längen-Leak, kein Early-Exit).
 */
function safeEqual(a, b) {
  const bufA = Buffer.from(String(a), 'utf8');
  const bufB = Buffer.from(String(b), 'utf8');
  if (bufA.length !== bufB.length) return false;
  return timingSafeEqual(bufA, bufB);
}

/**
 * Prüft den X-Webhook-Token-Header gegen _settings.webhook_token.
 *
 * Der Token wird bei jedem App-Start von seed-settings.js erzeugt, falls er fehlt.
 * Fehlt er trotzdem, wird abgewiesen (503), nie ungeprüft durchgelassen. Der
 * Cleaner behält die Eingabedatei bei Nicht-2xx und versucht es erneut.
 */
async function requireWebhookToken(req, res, next) {
  let expected = null;
  try {
    const row = await db.query("SELECT value FROM postbuch._settings WHERE key = 'webhook_token'");
    expected = row.rows[0]?.value ?? null;
  } catch (err) {
    console.error('[webhooks] webhook_token konnte nicht geladen werden:', err.message);
    return res.status(500).json({ error: 'Interner Serverfehler' });
  }

  if (!expected) {
    appLog('ERROR', 'webhooks', `Kein webhook_token in _settings – Aufruf abgewiesen: ${req.method} ${req.originalUrl}`);
    return res.status(503).json({ error: 'Webhook-Token nicht eingerichtet' });
  }

  const provided = req.headers['x-webhook-token'];
  if (typeof provided !== 'string' || !safeEqual(provided, expected)) {
    appLog('WARN', 'webhooks', `Webhook ohne gültigen Token abgewiesen: ${req.method} ${req.originalUrl}`);
    return res.status(401).json({ error: 'Nicht autorisiert' });
  }
  next();
}

router.use(requireWebhookToken);

// POST /api/webhooks/scan-registered — Cleaner meldet Scan-Eingang VOR OCR
// Erstellt den Job sofort, damit er im Monitoring erscheint. Wenn der Benutzer
// im Import-Screen einen Ersetzen-Scan ausgelöst hat, trägt der Dateiname dessen
// Kennung und der Job wird als Replace-Auftrag angelegt.
//
// Ein Blatt eines Dokumentenstapels bekommt eine Blattkennung statt eines Verarbeitungsauftrags (service/stapel.js).
router.post('/scan-registered', async (req, res) => {
  try {
    const filename = req.headers['x-filename'] || `scan_${Date.now()}.pdf`;
    const kennung = await blattAngemeldet(filename);
    if (kennung) return res.json({ jobId: kennung });
    const erledigterJob = schonErsetzt(filename);
    if (erledigterJob) return res.json({ jobId: erledigterJob });
    const replaceForPostId = ersetzungFuer(filename);

    let jobId = offenerJob(filename);
    if (jobId) return res.json({ jobId });

    if (replaceForPostId) {
      // Replace-Job: 2 Schritte (0 = Scan & OCR, 1 = OneDrive-Tausch)
      jobId = tracker.create('doc-replace', `Ersetzen ${replaceForPostId}: ${filename}`, 2);
      tracker.setStep(jobId, 0, 'Scan & OCR');
      appLog('INFO', 'webhooks',
        `Scan registriert (Replace): ${filename} → ${replaceForPostId} (jobId: ${jobId})`,
        { entity: 'postbuch', entityId: replaceForPostId }
      );
    } else {
      if (istUnbekannteErsetzung(filename)) {
        appLog('WARN', 'webhooks', `Ersetzen-Scan ohne offenen Auftrag, läuft als neues Dokument: ${filename}`);
      }
      // 11 Schritte: 0 = Scan & OCR (Cleaner), 1-10 = Pipeline
      jobId = tracker.create('doc-process', filename, 11);
      tracker.setStep(jobId, 0, 'Scan & OCR');
      markHinweisJob(jobId, consumePendingHinweisByFile(filename));
      appLog('INFO', 'webhooks', `Scan registriert: ${filename} (jobId: ${jobId})`);
      scanAngemeldet(filename, jobId);
    }
    merkeAnmeldung(filename, jobId);
    res.json({ jobId });
  } catch (err) {
    console.error('POST /api/webhooks/scan-registered error:', err);
    res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

// POST /api/webhooks/scan-complete — Scan verarbeiten
router.post('/scan-complete',
  express.raw({ type: 'application/pdf', limit: '50mb' }),
  async (req, res) => {
    try {
      const pdfBuffer = req.body;
      if (!Buffer.isBuffer(pdfBuffer) || pdfBuffer.length === 0) {
        return res.status(400).json({ error: 'Leerer PDF-Body' });
      }

      const filename = req.headers['x-filename'] || `scan_${Date.now()}.pdf`;

      // Wenn Cleaner einen vorregistrierten Job mitschickt, diesen weiterführen (stepOffset=1).
      // Andernfalls neuen 10-Schritt-Job erstellen (Rückwärtskompatibilität).
      const xJobId = (req.headers['x-job-id'] || '').trim();

      // ─── Sonderpfad: Blatt eines Dokumentenstapels ───
      // Wird gesammelt statt eingereiht. null → Datei läuft als normaler Scan.
      const blatt = await blattEingegangen(filename, xJobId, pdfBuffer);
      if (blatt) {
        appLog('INFO', 'webhooks', `Dokumentenstapel-Blatt ${blatt.seq} empfangen (${(pdfBuffer.length / 1024).toFixed(1)} KB)`,
          { entity: 'stapel', entityId: blatt.stapelId });
        return res.json({ jobId: xJobId || null, stapel: blatt.stapelId, message: 'Blatt übernommen' });
      }

      // ─── Sonderpfad: Replace-Auftrag ───
      // Der Dateiname trägt die Kennung des Auftrags. Statt der vollen Pipeline
      // wird nur die Datei in der Ablage ausgetauscht.
      const erledigterJob = schonErsetzt(filename);
      if (erledigterJob) return res.json({ jobId: erledigterJob, message: 'PDF bereits ausgetauscht', mode: 'replace' });
      const replaceForPostId = ersetzungFuer(filename);
      if (replaceForPostId) {
        let replaceJobId = xJobId;
        if (!replaceJobId || !tracker.isActive(replaceJobId)) {
          // Job nicht mehr im Speicher (z. B. App-Neustart zwischen den Webhooks)
          // → neuen 1-Schritt-Job anlegen, damit der Verlauf konsistent bleibt.
          replaceJobId = tracker.create('doc-replace', `Ersetzen ${replaceForPostId}: ${filename}`, 1);
          merkeAnmeldung(filename, replaceJobId);
        }
        tracker.setStep(replaceJobId, 1, 'Datei in der Ablage austauschen');
        appLog('INFO', 'webhooks',
          `Scan empfangen (Replace): ${filename} → ${replaceForPostId} (${(pdfBuffer.length / 1024).toFixed(1)} KB)`,
          { entity: 'postbuch', entityId: replaceForPostId }
        );

        const { status, body } = await tauscheScanAus(filename, replaceForPostId, replaceJobId, pdfBuffer);
        return res.status(status).json(body);
      }

      // ─── Normalpfad: KI-Pipeline ───
      let jobId;
      let stepOffset;

      if (xJobId) {
        const activeJobs = tracker.listActive();
        if (activeJobs.find(j => j.id === xJobId)) {
          jobId = xJobId;
          stepOffset = 1; // Schritt 0 war OCR, Pipeline startet bei 1
        } else {
          // Job nicht mehr im Speicher (z.B. nach Neustart) → neu anlegen
          jobId = tracker.create('doc-process', filename, 10);
          stepOffset = 0;
        }
      } else {
        jobId = tracker.create('doc-process', filename, 10);
        stepOffset = 0;
      }

      appLog('INFO', 'webhooks', `Scan empfangen: ${filename} (${(pdfBuffer.length / 1024).toFixed(1)} KB, stepOffset=${stepOffset})`);
      // Ohne vorherige Anmeldung übernimmt der Auftrag erst hier den Scan-Job.
      scanAngemeldet(filename, jobId);

      // Benutzer-Hinweis: aus dem jobId-Mapping (via scan-registered gesetzt) oder
      // per Dateiname (Fallback wenn scan-registered nicht lief).
      const userHinweis = consumeHinweisJob(xJobId) || consumeHinweisJob(jobId) || consumePendingHinweisByFile(filename);

      // Pipeline im Hintergrund starten (geht durch die Queue).
      // fromScanner: true → Dunkelverarbeitung verwirft die (Tesseract-)OCR-Textebene
      // vor der KI-Analyse. Nur der echte Scan-Pfad setzt dieses Flag.
      // reiheDauerhaftEin sichert das PDF (fsync) und den Auftrag, bevor der
      // Cleaner seine Antwort bekommt. Phase 0 löscht den Puffer nach dem Upload.
      try {
        await reiheDauerhaftEin({ pdfBuffer, filename, fromScanner: true, ...(userHinweis ? { userHinweis } : {}) }, jobId, stepOffset, {
          onError: (err) => {
            console.error(`[webhooks] Scan-Verarbeitung fehlgeschlagen für ${filename}: ${err.message}`);
            appLog('ERROR', 'webhooks', `Scan-Verarbeitung fehlgeschlagen: ${filename}: ${err.message}`);
          },
        });
      } catch (err) {
        // Der Cleaner wiederholt die Datei; Job und Hinweis bleiben dafür erhalten.
        merkeAnmeldung(filename, jobId);
        markHinweisJob(jobId, userHinweis);
        throw err;
      }
      angemeldet.delete(filename);

      res.json({ jobId, message: 'Verarbeitung gestartet' });
    } catch (err) {
      console.error('POST /api/webhooks/scan-complete error:', err);
      appLog('ERROR', 'webhooks', `Scan-Webhook-Fehler: ${err.message}`);
      res.status(500).json({ error: 'Interner Serverfehler' });
    }
  }
);

// POST /api/webhooks/scan-aborted — Cleaner meldet, dass ein Scan verworfen wurde
// (z.B. alle Seiten leer) oder nicht verarbeitet werden kann (X-Fehler: 1, die
// Datei liegt dann im Fehlerordner). Markiert den Job als fehlgeschlagen.
router.post('/scan-aborted', async (req, res) => {
  try {
    const xJobId = (req.headers['x-job-id'] || '').trim();
    const reason = kopfzeile(req.headers['x-reason'], 'Scan verworfen');
    const filename = kopfzeile(req.headers['x-filename'], null);
    if (filename) angemeldet.delete(filename);
    if (req.headers['x-fehler'] === '1') {
      // Auch für ein Stapelblatt: nicht als leer vermerken, es fehlt wirklich.
      // Den Stapel schließt seine Ruhezeit ab.
      const meldung = `${reason}. Die Originaldatei ${filename || ''} liegt auf dem Server unter data/scans_pending/fehler.`;
      if (xJobId) tracker.fail(xJobId, meldung);
      appLog('ERROR', 'webhooks', `Scan nicht verarbeitbar: ${filename || 'unbekannt'}: ${meldung}`);
      return res.json({ ok: true });
    }
    if (!xJobId) {
      return res.status(400).json({ error: 'X-Job-Id fehlt' });
    }
    // Leeres Blatt eines Dokumentenstapels: nur das Blatt als leer vermerken.
    if (await blattLeer(xJobId)) return res.json({ ok: true });
    tracker.fail(xJobId, reason);
    appLog('WARN', 'webhooks', `Scan abgebrochen: jobId=${xJobId}, Grund: ${reason}`);
    res.json({ ok: true });
  } catch (err) {
    console.error('POST /api/webhooks/scan-aborted error:', err);
    res.status(500).json({ error: 'Interner Serverfehler' });
  }
});

export default router;
