import { all, get, run, transaction } from '../db.js';
import { email, text } from '../lib/validate.js';
import { HttpError } from '../lib/errors.js';

export const DEFAULT_SETTINGS = Object.freeze({
  'site.phone_display': '(41) 99748-3290',
  'site.phone_e164': '+5541997483290',
  'site.whatsapp': '5541997483290',
  'site.email': 'fantasmas.iot.br@gmail.com',
  'site.hours': 'Segunda a sexta, das 9h às 18h',
  'site.service_area': 'Curitiba e região · atendimento remoto em todo o Brasil',
  'site.hero_title': 'Sua TI em dia, sua empresa na internet.',
  'site.hero_subtitle':
    'Manutenção de computadores e notebooks, montagem, upgrades e criação de sites profissionais. Diagnóstico honesto, peças com procedência e entrega no prazo.',
  'site.contact_note': 'Respondemos em horário comercial. Para urgência, chame no WhatsApp.',
});

export const SETTINGS_VALIDATORS = Object.freeze({
  'site.phone_display': text({ min: 8, max: 24 }),
  'site.phone_e164': text({ min: 8, max: 16 }),
  'site.whatsapp': text({ min: 10, max: 15 }),
  'site.email': email(),
  'site.hours': text({ min: 3, max: 120 }),
  'site.service_area': text({ min: 3, max: 160 }),
  'site.hero_title': text({ min: 5, max: 120 }),
  'site.hero_subtitle': text({ min: 10, max: 400 }),
  'site.contact_note': text({ min: 3, max: 240 }),
});

export function getSettings() {
  const rows = all('SELECT key, value FROM settings');
  const stored = Object.fromEntries(rows.map((row) => [row.key, row.value]));
  return { ...DEFAULT_SETTINGS, ...stored };
}

export function updateSettings(payload) {
  const keys = Object.keys(payload);
  if (keys.length === 0) {
    throw new HttpError(400, 'Nenhuma configuração enviada.', 'validation_error');
  }

  const unknown = keys.filter((key) => !(key in SETTINGS_VALIDATORS));
  if (unknown.length > 0) {
    throw new HttpError(400, 'Configuração desconhecida.', 'validation_error', {
      settings: `Chaves inválidas: ${unknown.join(', ')}`,
    });
  }

  const fields = {};
  const cleaned = {};
  for (const key of keys) {
    try {
      cleaned[key] = SETTINGS_VALIDATORS[key](payload[key]);
    } catch (error) {
      if (error?.fields) {
        Object.assign(fields, error.fields);
      } else if (error?.message) {
        fields[key] = error.message;
      } else {
        throw error;
      }
    }
  }
  if (Object.keys(fields).length > 0) {
    throw new HttpError(400, 'Confira os campos destacados.', 'validation_error', fields);
  }

  const timestamp = Date.now();
  transaction(() => {
    for (const [key, value] of Object.entries(cleaned)) {
      run(
        `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
        key,
        value,
        timestamp,
      );
    }
  });

  return getSettings();
}

export function getPublicSettings() {
  const settings = getSettings();
  return {
    phoneDisplay: settings['site.phone_display'],
    phoneE164: settings['site.phone_e164'],
    whatsapp: settings['site.whatsapp'],
    email: settings['site.email'],
    hours: settings['site.hours'],
    serviceArea: settings['site.service_area'],
    heroTitle: settings['site.hero_title'],
    heroSubtitle: settings['site.hero_subtitle'],
    contactNote: settings['site.contact_note'],
  };
}

export function databaseHealth() {
  try {
    const row = get('SELECT 1 AS ok');
    return row?.ok === 1;
  } catch {
    return false;
  }
}
