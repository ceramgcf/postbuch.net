/**
 * service/document-replace.js — Direkter PDF-Austausch ohne KI-Pipeline.
 *
 * Tauscht das in der Ablage liegende PDF eines bestehenden Postbuch-Eintrags
 * gegen ein neues aus und schreibt nur die Ablage-Felder + sha256 + link um.
 * Alle anderen Metadaten (Betreff, Adressat, Detail-Tabellen, Aktenzuordnung,
 * Notizen, Wiedervorlagen) bleiben unverändert.
 *
 * Vollständig undo- und redo-fähig: Die jeweils alte Datei wandert mit ihrer
 * unveränderten Item-ID in den Papierkorb-Ordner. Über `restorePdf()`
 * lassen sich beide Richtungen symmetrisch wieder vertauschen.
 */

import { createHash, randomInt } from 'node:crypto';
import db from '../db.js';
import { getAdapter, getActiveAdapterFor, legacyOnedriveWerte } from '../lib/storage/index.js';
import { appLog } from '../app-log.js';
import { uiLog } from '../log.js';
import { loadDynamicSettings, getActiveBackendName } from '../config.js';
import { ensureAblageOrdner, behandeltePersonSql } from './storage-setup.js';
import { istBestaetigterDateiFehlt } from './storage-missing.js';
import { mitDateiSperre } from './datei-sperre.js';

function sha256Hex(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

function randomSuffix() {
  // 6-stellige zufällige alphanumerische Zeichenkette (Großbuchstaben + Zahlen)
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';
  let result = '';
  for (let i = 0; i < 6; i++) {
    result += chars[randomInt(chars.length)];
  }
  return result;
}

// Dateinamen sind auf 255 Zeichen begrenzt; Vorsichtsabstand einhalten
export function trashName(label, postid, filename) {
  const base = (filename || `${postid}.pdf`).replace(/\.pdf$/i, '');
  const prefix = `[${label} ${postid}] `;
  const suffix = randomSuffix();
  // maxBaseLen berücksichtigt: prefix + randomSuffix (6 Zeichen) + space + .pdf
  const maxBaseLen = 240 - prefix.length - suffix.length - 1 - 4; // 1 = space
  const trimmed = base.length > maxBaseLen ? base.slice(0, maxBaseLen) : base;
  return `${prefix}${trimmed} ${suffix}.pdf`;
}

function fehler(statusCode, text) {
  const err = new Error(text);
  err.statusCode = statusCode;
  return err;
}

/**
 * Holt eine Datei aus dem Papierkorb an ihren Platz zurück, nachdem ein Tausch
 * gescheitert ist. Bekommt sie dabei eine andere ID oder einen anderen Namen,
 * wird die Zeile nachgeführt, sofern sie noch auf diese Datei zeigt.
 */
async function holeZurueck(storage, { postid, dbId, dateiId, parentId, filename }) {
  try {
    const moved = await storage.move(dateiId, parentId, filename);
    const id = moved?.id || dateiId;
    const name = moved?.name || filename;
    if (id !== dbId || name !== filename) {
      const legacy = legacyOnedriveWerte(storage.name, { id, name });
      await db.query(
        `UPDATE postbuch.postbuch
            SET storage_id = $2, storage_filename = $3, link = COALESCE($4, link),
                onedrive_id = $5, onedrive_filename = $6
          WHERE postid = $1 AND storage_id = $7`,
        [postid, id, name, moved?.webUrl || null, legacy.id, legacy.name, dbId]);
    }
    return true;
  } catch (err) {
    appLog('ERROR', 'document-replace',
      `Datei von ${postid} liegt nach einem gescheiterten Austausch noch im Papierkorb der Ablage: ${err.message}`,
      { entity: 'postbuch', entityId: postid });
    return false;
  }
}

/** Volltext- und Bildtext-Cache des Büroassistenten gehören zum bisherigen Inhalt. */
async function verwirfTextCaches(postid) {
  await db.query(`DELETE FROM postbuch.document_text_cache WHERE postid = $1`, [postid]).catch(() => {});
  await db.query(`DELETE FROM postbuch.document_vision_cache WHERE postid = $1`, [postid]).catch(() => {});
}

/**
 * Ersetzt das PDF eines bestehenden Postbuch-Eintrags.
 *
 * @param {string} postid          Bestehender Postbuch-Eintrag
 * @param {Buffer} newPdfBuffer    Neuer PDF-Inhalt
 * @returns {Promise<{
 *   postid: string,
 *   parentId: string,
 *   filename: string,
 *   old: { onedriveId: string, sha256: string|null, onedriveModified: string|null, link: string|null },
 *   new: { onedriveId: string, sha256: string,      onedriveModified: string|null, link: string|null }
 * }>} bilateraler State für Undo/Redo
 */
export function replacePdf(postid, newPdfBuffer) {
  return mitDateiSperre(postid, () => tauschePdf(postid, newPdfBuffer));
}

async function tauschePdf(postid, newPdfBuffer) {
  const r = await db.query(
    `SELECT p.storage_id, p.storage_backend, p.storage_filename, p.sha256, p.storage_modified, p.link,
            p.lebensbereich, p.dokumentart, p.familienmitglied, p.briefdatum, p.richtung::text AS richtung,
            ${behandeltePersonSql('p')} AS behandelte_person
       FROM postbuch.postbuch p
      WHERE p.postid = $1`,
    [postid]
  );
  if (r.rows.length === 0) {
    const err = new Error('Dokument nicht gefunden');
    err.statusCode = 404;
    throw err;
  }
  const row = r.rows[0];

  // Die Datei bleibt in ihrem eigenen Backend, auch wenn inzwischen umgeschaltet wurde.
  // storage_backend ist NOT NULL und bleibt auch nach markiereDateiFehlend() stehen.
  const storage = getAdapter(row.storage_backend);

  // War die Datei schon vorher als fehlend bekannt (storage_id bereits genullt,
  // z. B. durch markiereDateiFehlend() nach einem bestätigten 404), oder stellt
  // sich das erst jetzt beim Metadaten-Abruf heraus? Beide Fälle laufen auf den
  // gleichen Reimport-Pfad hinaus: es gibt keine alte Datei mehr zu verschieben,
  // nur einen Zielordner über Lebensbereich/Dokumentart neu aufzulösen.
  let meta = null;
  let fehltBereits = !row.storage_id;
  if (row.storage_id) {
    try {
      meta = await storage.getMeta(row.storage_id);
    } catch (err) {
      if (!istBestaetigterDateiFehlt(err)) throw err;
      fehltBereits = true;
    }
  }

  if (fehltBereits && (!row.lebensbereich || !row.dokumentart)) {
    const err = new Error(
      'Die Datei ist in der Ablage nicht mehr vorhanden und es ist kein Ablageziel bekannt ' +
      '(Lebensbereich/Dokumentart fehlt) — Reimport nicht möglich.'
    );
    err.statusCode = 422;
    throw err;
  }

  // Fehlt die Datei bereits, gibt es kein Backend mehr zu respektieren — sie
  // landet neu im AKTUELL AKTIVEN Backend statt im alten, das nach einem
  // abgeschlossenen Ablage-Umzug gar nicht mehr verbunden sein muss (genau das
  // löste den "Nextcloud ist nicht verbunden"-Fehler beim Reimport aus).
  const settings = fehltBereits ? await loadDynamicSettings() : null;
  const uploadBackend = fehltBereits ? getActiveBackendName(settings) : row.storage_backend;
  const uploadStorage = fehltBereits ? getActiveAdapterFor(settings) : storage;

  const filename = meta?.name || row.storage_filename || `${postid}.pdf`;
  let parentId;
  if (fehltBereits) {
    parentId = await ensureAblageOrdner(settings, row, uploadBackend, { force: true });
  } else {
    parentId = meta.parentId;
  }
  if (!parentId) {
    throw new Error('Ablage: Parent-Ordner-ID nicht ermittelbar');
  }

  let oldOnedriveId = fehltBereits ? null : row.storage_id;
  const oldSha256 = row.sha256 || null;
  const oldOnedriveModified = row.storage_modified
    ? new Date(row.storage_modified).toISOString()
    : null;
  const oldLink = fehltBereits ? null : (row.link || null);

  const newSha256 = sha256Hex(newPdfBuffer);

  // Alte Datei → Papierkorb (Original-File-ID bleibt erhalten, nur Parent + Name
  // ändern sich). Fehlt sie bereits bestätigt, gibt es nichts zu verschieben.
  if (!fehltBereits) {
    const imPapierkorb = await storage.moveToTrash(oldOnedriveId, trashName('Ersetzt', postid, filename));
    oldOnedriveId = imPapierkorb?.id || oldOnedriveId;
  }
  const alteZurueck = () => (fehltBereits ? true : holeZurueck(storage, {
    postid, dbId: row.storage_id, dateiId: oldOnedriveId, parentId, filename,
  }));

  // Neue Datei mit identischem Namen in den Original-Parent hochladen
  let newFile;
  try {
    newFile = await uploadStorage.uploadNew(newPdfBuffer, filename, parentId);
  } catch (uploadErr) {
    // Alte Datei zurückholen, damit Ablage und Datenbank zusammenpassen.
    await alteZurueck();
    throw uploadErr;
  }

  const neuerName = newFile.name || filename;

  // Änderungszeitpunkt des neuen Items abrufen (für DR-Fingerprint-Sync)
  let newOnedriveModified = null;
  try {
    const newMeta = await uploadStorage.getMeta(newFile.id);
    newOnedriveModified = newMeta.lastModified
      ? new Date(newMeta.lastModified).toISOString()
      : null;
  } catch (e) {
    appLog('WARN', 'document-replace',
      `Konnte den Änderungszeitpunkt nicht abrufen: ${e.message}`,
      { entity: 'postbuch', entityId: postid }
    );
  }

  // Legacy-Spalten nur bei OneDrive füllen (siehe legacyOnedriveWerte).
  const legacyOd = legacyOnedriveWerte(uploadStorage.name, {
    id: newFile.id,
    name: neuerName,
    modified: newOnedriveModified,
  });

  try {
    // Nur, wenn die Zeile noch auf die Datei zeigt, von der dieser Tausch ausging.
    const u = await db.query(
      `UPDATE postbuch.postbuch
          SET storage_id = $1, onedrive_id = $6,
              sha256 = $2,
              storage_modified = $3::timestamptz, onedrive_modified = $7::timestamptz,
              link = $4, storage_backend = $8,
              storage_filename = $9, onedrive_filename = $10
        WHERE postid = $5 AND storage_id IS NOT DISTINCT FROM $11`,
      [newFile.id, newSha256, newOnedriveModified, newFile.webUrl || null, postid,
       legacyOd.id, legacyOd.modified, uploadBackend, neuerName, legacyOd.name, row.storage_id]
    );
    if (u.rowCount === 0) throw fehler(409, 'Das Dokument wurde inzwischen geändert – die Datei wurde nicht ausgetauscht.');
  } catch (dbErr) {
    // Erst die neue Datei weg, dann ist der Name für die alte wieder frei.
    await uploadStorage.moveToTrash(newFile.id, trashName('Verworfen', postid, neuerName)).catch((e) =>
      appLog('ERROR', 'document-replace',
        `Neue Datei nach gescheitertem Austausch nicht aufgeräumt (${postid}): ${e.message}`,
        { entity: 'postbuch', entityId: postid }));
    await alteZurueck();
    throw dbErr;
  }

  // PDF-Cache aktualisieren — wir haben den neuen Buffer ohnehin in der Hand
  await db.query(
    `INSERT INTO postbuch.post_files (postid, file)
     VALUES ($1, $2)
     ON CONFLICT (postid) DO UPDATE SET file = EXCLUDED.file, stored_at = NOW()`,
    [postid, newPdfBuffer]
  ).catch(e => {
    appLog('WARN', 'document-replace',
      `PDF-Cache-Update fehlgeschlagen für ${postid}: ${e.message}`,
      { entity: 'postbuch', entityId: postid }
    );
  });

  // Volltext/Vision-Cache des Büroassistenten verwerfen — er bezieht sich auf
  // den Inhalt des jetzt ausgetauschten PDFs und würde sonst stillschweigend
  // Text/Antworten der ALTEN Datei ausliefern (kein eigener TTL, siehe
  // text-extractor.js).
  await verwirfTextCaches(postid);

  appLog('INFO', 'document-replace',
    `PDF ersetzt: ${postid} · ${filename} · ${(newPdfBuffer.length / 1024).toFixed(1)} KB`,
    { entity: 'postbuch', entityId: postid }
  );
  uiLog('REPLACE_PDF', 'postbuch', postid,
    `${filename} · ${(newPdfBuffer.length / 1024).toFixed(1)} KB · sha256 ${newSha256.slice(0, 12)}…`
  );

  return {
    postid,
    parentId,
    filename: neuerName,
    old: {
      onedriveId: oldOnedriveId,
      sha256: oldSha256,
      onedriveModified: oldOnedriveModified,
      link: oldLink,
    },
    new: {
      onedriveId: newFile.id,
      sha256: newSha256,
      onedriveModified: newOnedriveModified,
      link: newFile.webUrl || null,
    },
  };
}

/**
 * Tauscht zwei Dateien der Ablage für einen Postbuch-Eintrag.
 * Nutzbar für Undo (active=neu, restore=alt) wie auch Redo (active=alt, restore=neu).
 *
 * @param {string} postid
 * @param {object} params
 * @param {string} params.activeOnedriveId          aktuell in der DB stehende Ablage-ID (Concurrency-Schutz)
 * @param {string} params.restoreOnedriveId         Ablage-ID, die nach dem Tausch in der DB steht
 * @param {string} params.parentId                  Original-Parent-Ordner-ID
 * @param {string} params.filename                  Original-Dateiname (mit .pdf)
 * @param {string|null} [params.restoreSha256]
 * @param {string|null} [params.restoreOnedriveModified]
 */
export function restorePdf(postid, params) {
  return mitDateiSperre(postid, () => stellePdfWiederHer(postid, params));
}

async function stellePdfWiederHer(postid, params) {
  const {
    activeOnedriveId,
    restoreOnedriveId,
    parentId,
    filename,
    restoreSha256 = null,
    restoreOnedriveModified = null,
  } = params;

  if (!activeOnedriveId || !restoreOnedriveId || !parentId || !filename) {
    const err = new Error('Restore-Parameter unvollständig');
    err.statusCode = 400;
    throw err;
  }

  // Concurrency-Check: aktueller DB-Stand muss zur erwarteten activeId passen
  const r = await db.query(
    `SELECT storage_id, storage_backend FROM postbuch.postbuch WHERE postid = $1`,
    [postid]
  );
  if (r.rows.length === 0) {
    const err = new Error('Dokument nicht gefunden');
    err.statusCode = 404;
    throw err;
  }
  if (r.rows[0].storage_id !== activeOnedriveId) {
    const err = new Error('Dokument-Zustand hat sich seitdem verändert — Restore nicht möglich');
    err.statusCode = 409;
    throw err;
  }

  const storage = getAdapter(r.rows[0].storage_backend);

  // Erst prüfen, ob es die frühere Fassung noch gibt (Papierkorb geleert?),
  // bevor die aktuelle Datei angefasst wird.
  try {
    const meta = await storage.getMeta(restoreOnedriveId);
    if (!meta || meta.isFolder) throw fehler(410, 'Die frühere Fassung ist in der Ablage nicht mehr vorhanden.');
  } catch (err) {
    if (istBestaetigterDateiFehlt(err)) {
      throw fehler(410, 'Die frühere Fassung ist in der Ablage nicht mehr vorhanden, vermutlich wurde der Papierkorb geleert.');
    }
    throw err;
  }

  // Aktive Datei → Papierkorb (markiert als "Verworfen")
  const verworfen = await storage.moveToTrash(activeOnedriveId, trashName('Verworfen', postid, filename));
  const aktiveZurueck = () => holeZurueck(storage, {
    postid, dbId: activeOnedriveId, dateiId: verworfen?.id || activeOnedriveId, parentId, filename,
  });

  // Wiederherzustellende Datei zurück in den Original-Parent (gleichzeitig umbenennen)
  let moved;
  try {
    moved = await storage.move(restoreOnedriveId, parentId, filename);
  } catch (err) {
    await aktiveZurueck();
    throw err;
  }
  const neueId = moved?.id || restoreOnedriveId;
  const neuerName = moved?.name || filename;

  // Legacy-Spalten nur bei OneDrive füllen (siehe legacyOnedriveWerte).
  const legacyOdRestore = legacyOnedriveWerte(storage.name, {
    id: neueId,
    name: neuerName,
    modified: restoreOnedriveModified,
  });

  try {
    const u = await db.query(
      `UPDATE postbuch.postbuch
          SET storage_id = $1, onedrive_id = $6,
              sha256 = $2,
              storage_modified = $3::timestamptz, onedrive_modified = $7::timestamptz,
              link = $4,
              storage_filename = $8, onedrive_filename = $9
        WHERE postid = $5 AND storage_id = $10`,
      [
        neueId,
        restoreSha256,
        restoreOnedriveModified,
        moved?.webUrl || null,
        postid,
        legacyOdRestore.id,
        legacyOdRestore.modified,
        neuerName,
        legacyOdRestore.name,
        activeOnedriveId,
      ]
    );
    if (u.rowCount === 0) throw fehler(409, 'Dokument-Zustand hat sich seitdem verändert – Restore nicht möglich');
  } catch (dbErr) {
    await storage.moveToTrash(neueId, trashName('Ersetzt', postid, filename)).catch((e) =>
      appLog('ERROR', 'document-replace',
        `Frühere Fassung nach gescheitertem Rückgängig nicht aufgeräumt (${postid}): ${e.message}`,
        { entity: 'postbuch', entityId: postid }));
    await aktiveZurueck();
    throw dbErr;
  }

  // PDF-Cache invalidieren — wird beim nächsten Anzeigen frisch aus der Ablage geladen
  await db.query(
    `DELETE FROM postbuch.post_files WHERE postid = $1`,
    [postid]
  ).catch(() => {});

  // Derselbe Grund wie in replacePdf: der Inhalt hat sich geändert (zurück auf
  // die vorherige Version), ein stehengebliebener Volltext/Vision-Cache wäre
  // für den Büroassistenten falsch.
  await verwirfTextCaches(postid);

  appLog('INFO', 'document-replace',
    `PDF-Restore: ${postid} → Ablage-ID ${neueId.slice(0, 16)}…`,
    { entity: 'postbuch', entityId: postid }
  );
  uiLog('REPLACE_PDF_RESTORE', 'postbuch', postid,
    `${activeOnedriveId.slice(0, 12)}… → ${neueId.slice(0, 12)}…`
  );
  // Ein Backend darf beim Verschieben neue IDs vergeben; der Gegenschritt braucht sie.
  return { aktivId: neueId, verworfenId: verworfen?.id || activeOnedriveId };
}
