/**
 * routes/zugang-extern.js – Zugang von außen (Cloudflare Tunnel + Access)
 *
 * Nur admin (requireAdmin in index.js). Kommt eine schreibende Anfrage selbst
 * über den Tunnel, verlangt stepUpWennExtern zusätzlich das Adminpasswort.
 * Der API-Token wird nur angenommen, nie wieder ausgegeben; der
 * Tunnel-Startschlüssel berührt den Browser nie.
 */

import { Router } from 'express';
import { stepUpWennExtern } from '../middleware/step-up.js';
import {
  leseZustand, zustandFuerAnzeige, setzeAdminEmail, freigegebeneEmails,
} from '../service/zugang-extern.js';
import {
  einrichten, verbindungPruefen, ausschalten, einschalten, entfernen, abgleichen,
  tokenHinterlegt, hostStatus, leseApiToken, httpStatusFuer,
} from '../service/zugang-extern-einrichtung.js';
import { EingabeFehler } from '../service/zugang-extern.js';
import { erzeugeClient } from '../lib/cloudflare.js';

const router = Router();
router.use(stepUpWennExtern);

function antwortFehler(res, err, ort) {
  if (err instanceof EingabeFehler) return res.status(400).json({ error: err.message });
  const status = httpStatusFuer(err);
  if (status !== 500) return res.status(status).json({ error: err.message });
  console.error(`[zugang-extern] ${ort}:`, err);
  return res.status(500).json({ error: 'Interner Fehler.' });
}

async function statusAntwort(req) {
  const { zustand, adminEmail } = await leseZustand({ frisch: true });
  const emails = await freigegebeneEmails();
  return {
    ...zustandFuerAnzeige(zustand, { adminEmail, tokenHinterlegt: await tokenHinterlegt() }),
    // Der Host-Dienst arbeitet noch an einem anderen Auftrag; der Tunnel startet danach.
    startWartet: zustand.schritt === 'warten' && zustand.startOffen === true,
    restoreHinweis: zustand.restoreHinweis === true,
    abgleichFehler: zustand.abgleichFehler || null,
    freigegebeneAnzahl: emails.length,
    host: await hostStatus(),
    ueberTunnel: req.kanalExtern === true,
  };
}

router.get('/', async (req, res) => {
  try {
    res.json(await statusAntwort(req));
  } catch (err) { antwortFehler(res, err, 'Status'); }
});

// Token prüfen und die Domains auflisten, die er sehen darf. Speichert nichts.
router.post('/token-pruefen', async (req, res) => {
  try {
    const roh = String(req.body?.token ?? '').trim();
    const token = roh || await leseApiToken();
    if (!token) return res.status(400).json({ error: 'Bitte einen API-Token eingeben.' });
    if (roh && !/^[A-Za-z0-9_-]{30,200}$/.test(roh)) {
      return res.status(400).json({ error: 'Das sieht nicht wie ein Cloudflare-API-Token aus.' });
    }
    const cf = erzeugeClient(token);
    const t = await cf.tokenPruefen();
    if (t?.status !== 'active') return res.status(400).json({ error: 'Der API-Token ist nicht aktiv.' });
    // Nur Domains anbieten, deren DNS der Token tatsächlich bearbeiten darf.
    const alle = await cf.zonenListen();
    // Höchstens drei Abfragen gleichzeitig, sonst bremst Cloudflare (429).
    const erlaubt = [];
    for (let i = 0; i < alle.length; i += 3) {
      erlaubt.push(...await Promise.all(alle.slice(i, i + 3).map((z) => cf.dnsZugriff(z.id))));
    }
    const zonen = alle.filter((_, i) => erlaubt[i]).map((z) => ({ name: z.name, aktiv: z.status === 'active' }));
    if (!zonen.length) {
      return res.status(400).json({ error: 'Der API-Token darf bei keiner Domain die DNS-Einträge bearbeiten. Bitte in der Zone policy die eigene Domain mit „Zone: Read“ und „DNS: Edit“ freigeben.' });
    }
    res.json({ ok: true, zonen });
  } catch (err) { antwortFehler(res, err, 'Token prüfen'); }
});

router.post('/einrichten', async (req, res) => {
  try {
    const b = req.body || {};
    await einrichten({
      token: b.token ? String(b.token) : undefined,
      zone: b.zone,
      subdomain: b.subdomain,
      adminEmail: b.adminEmail === undefined ? undefined : String(b.adminEmail || ''),
      angefordertVon: req.session?.username || 'admin',
    });
    res.json(await statusAntwort(req));
  } catch (err) { antwortFehler(res, err, 'Einrichten'); }
});

router.post('/verbindung-pruefen', async (req, res) => {
  try {
    await verbindungPruefen();
    res.json(await statusAntwort(req));
  } catch (err) { antwortFehler(res, err, 'Verbindung prüfen'); }
});

router.post('/aus', async (req, res) => {
  try {
    const r = await ausschalten({ angefordertVon: req.session?.username || 'admin' });
    res.json({ ...(await statusAntwort(req)), hostAuftrag: r.hostAuftrag });
  } catch (err) { antwortFehler(res, err, 'Ausschalten'); }
});

router.post('/an', async (req, res) => {
  try {
    await einschalten({ angefordertVon: req.session?.username || 'admin' });
    res.json(await statusAntwort(req));
  } catch (err) { antwortFehler(res, err, 'Einschalten'); }
});

router.post('/entfernen', async (req, res) => {
  try {
    const r = await entfernen({
      angefordertVon: req.session?.username || 'admin',
      tokenVergessen: req.body?.tokenVergessen === true,
    });
    res.json({ ...(await statusAntwort(req)), probleme: r.probleme });
  } catch (err) { antwortFehler(res, err, 'Entfernen'); }
});

router.put('/admin-email', async (req, res) => {
  try {
    await setzeAdminEmail(String(req.body?.email ?? '').trim() || null);
    await abgleichen();
    res.json(await statusAntwort(req));
  } catch (err) { antwortFehler(res, err, 'Admin-E-Mail'); }
});

router.post('/abgleich', async (req, res) => {
  try {
    const r = await abgleichen();
    if (!r.ok && r.grund !== 'nicht-eingerichtet') return res.status(502).json({ error: r.grund });
    res.json(await statusAntwort(req));
  } catch (err) { antwortFehler(res, err, 'Abgleich'); }
});

export default router;
