/**
 * lib/settings-pruefung.js – Wertebereiche einfacher Einstellungen
 *
 * PUT /api/settings/:key speichert ohne diese Prüfung jeden Wert. Ein falscher
 * Typ fiele erst beim Lesen auf, also in der Pipeline oder im cleaner.
 */

// 30 Tage, wie das Eingabefeld in den Einstellungen
const FRIST_MAX_MIN = 720 * 60;

const zahl = (min, max, ganz = true) => (value) => {
  const n = typeof value === 'string' && value.trim() !== '' ? Number(value) : value;
  if (typeof n !== 'number' || !Number.isFinite(n) || n < min || n > max || (ganz && !Number.isInteger(n))) {
    throw new Error(`Erlaubt sind ${ganz ? 'ganze Zahlen' : 'Zahlen'} von ${min} bis ${max}.`);
  }
  return n;
};

const janein = (value) => {
  if (typeof value !== 'boolean') throw new Error('Erlaubt sind nur true und false.');
  return value;
};

/** Messwerte der Leerseiten- und Randerkennung; auch der Kalibrier-Assistent nutzt sie. */
export const CLEANER_PARAMETER = {
  blankMeanMin: { setting: 'cleaner_blank_mean_min', fallback: 240, min: 0, max: 255, integer: true },
  blankStddevMax: { setting: 'cleaner_blank_stddev_max', fallback: 12, min: 0, max: 255 },
  blankContentThreshold: { setting: 'cleaner_blank_content_threshold', fallback: 200, min: 0, max: 255, integer: true },
  blankMaskMaxContentPx: { setting: 'cleaner_blank_mask_max_content_px', fallback: 200, min: 0, max: 1000000, integer: true },
  contentThreshold: { setting: 'cleaner_content_threshold', fallback: 200, min: 0, max: 255, integer: true },
  contentDenoiseMinPx: { setting: 'cleaner_content_denoise_min_px', fallback: 10, min: 0, max: 20, integer: true },
  detectDpi: { setting: 'cleaner_detect_dpi', fallback: 75, min: 50, max: 300, integer: true },
};

const grenzen = ({ min, max, integer = false }) => zahl(min, max, integer);

const REGELN = {
  pipeline_max_parallel: zahl(1, 10),
  duplicate_decision_timeout_min: zahl(1, FRIST_MAX_MIN),
  nav_visibility: (value) => {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      throw new Error('Erwartet wird ein Objekt mit "salden" und "logs".');
    }
    const ergebnis = {};
    for (const feld of ['salden', 'logs']) {
      if (value[feld] !== undefined) ergebnis[feld] = janein(value[feld]);
    }
    return ergebnis;
  },
  ...Object.fromEntries(Object.values(CLEANER_PARAMETER).map((p) => [p.setting, grenzen(p)])),
  cleaner_blank_mean_min_single: grenzen(CLEANER_PARAMETER.blankMeanMin),
  cleaner_blank_stddev_max_single: grenzen(CLEANER_PARAMETER.blankStddevMax),
  cleaner_ocr_enabled: janein,
  cleaner_crop_enabled: janein,
  cleaner_ocr_jobs: zahl(1, 16),
  cleaner_ocr_langs: (value) => {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!/^[A-Za-z_]+(\+[A-Za-z_]+)*$/.test(text)) {
      throw new Error('Erwartet werden Sprachkürzel wie "deu" oder "deu+eng".');
    }
    return text;
  },
};

/** Liefert den geprüften Wert; Schlüssel ohne Regel bleiben unverändert. */
export function pruefeEinstellung(key, value) {
  const regel = Object.hasOwn(REGELN, key) ? REGELN[key] : null;
  if (!regel) return value;
  try {
    return regel(value);
  } catch (err) {
    throw new Error(`${key}: ${err.message}`);
  }
}
