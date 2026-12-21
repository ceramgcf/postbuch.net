// Bezeichnungen der Aufrufkategorien aus dem Token-Log (llm_call_log.kategorie),
// gemeinsam für das Token-Log und die KI-Aufschlüsselung am Dokument.
export const KI_KATEGORIE_LABEL = {
  preanalysis:                 'Voranalyse',
  analysis:                    'Klassifizierung',
  positionen:                  'Einzelpositionen',
  positionen_nachlese:         'Einzelpositionen – Nachlese',
  repair:                      'Reparatur',
  erstattungsbescheid:         'Bescheid-Auswertung',
  duplikat:                    'Duplikatprüfung',
  stapel:                      'Dokumentenstapel-Trennung',
  kuerzung:                    'Kürzungszerlegung',
  kuerzung_nachlese:           'Kürzungszerlegung – Nachlese',
  embedding:                   'Embedding',
  search:                      'Such-Embedding',
  messung:                     'Embedding-Messung',
  akte_vorschlag:              'Akte-Vorschlag',
  'kostentraeger-profilierung': 'Kostenträger-Profil',
  chat:                        'Assistent',
  chat_title:                  'Assistent-Titel',
  other:                       'Sonstiges',
};

/** Kategorien reiner Vektor-Aufrufe (kein Sprachmodell liest das Dokument). */
export const NUR_VEKTOR_KATEGORIEN = new Set(['embedding', 'search', 'messung']);

export const kiKategorieLabel = (k) => KI_KATEGORIE_LABEL[k] || k;

/** Kosten in Cent; null = kein Preis hinterlegt. */
export const kostenText = (usd) => (usd == null ? '–' : `${(Number(usd) * 100).toFixed(2)} ¢`);
