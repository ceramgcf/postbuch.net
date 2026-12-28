import test from 'node:test';
import assert from 'node:assert/strict';
import { dateiAusLink, hauptskript } from '../src/lib/ios-app.js';

const H = 'https://postbuch.example';

test('Downloads und eigene API-Dateien im neuen Fenster gehen an das Teilen-Menü', () => {
  assert.deepEqual(dateiAusLink({ href: `${H}/api/files/P000123/pdf`, download: '', target: '' }, H), { url: `${H}/api/files/P000123/pdf`, name: undefined });
  assert.deepEqual(dateiAusLink({ href: `blob:${H}/1`, download: 'liste.xlsx', target: '' }, H), { url: `blob:${H}/1`, name: 'liste.xlsx' });
  assert.ok(dateiAusLink({ href: `${H}/api/abrechnung/1/pdf`, download: null, target: '_blank' }, H));
});

test('Seitenlinks und fremde Adressen bleiben unberührt', () => {
  assert.equal(dateiAusLink({ href: `${H}/postbuch`, download: null, target: '' }, H), null);
  assert.equal(dateiAusLink({ href: `${H}/hilfe`, download: null, target: '_blank' }, H), null);
  assert.equal(dateiAusLink({ href: 'https://example.org/api/x', download: null, target: '_blank' }, H), null);
});

test('Hauptskript aus der index.html, sonst null', () => {
  assert.equal(hauptskript('<script type="module" crossorigin src="/assets/index-a1-B2.js"></script>'), '/assets/index-a1-B2.js');
  assert.equal(hauptskript('<html>Anmeldung</html>'), null);
});
