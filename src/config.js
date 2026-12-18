import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function fail(message) {
  throw new Error(`configuração inválida: ${message}`);
}

function parseInteger(value, name, { min, max, fallback }) {
  if (value === undefined || value === '') return fallback;
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    fail(`${name} deve ser um inteiro entre ${min} e ${max}`);
  }
  return parsed;
}

function parseBoolean(value, fallback) {
  if (value === undefined || value === '') return fallback;
  if (['1', 'true', 'yes', 'on'].includes(value.toLowerCase())) return true;
  if (['0', 'false', 'no', 'off'].includes(value.toLowerCase())) return false;
  return fallback;
}

const rawNodeEnv = process.env.NODE_ENV;
if (rawNodeEnv && !['production', 'development', 'test'].includes(rawNodeEnv)) {
  fail(`NODE_ENV inválido: "${rawNodeEnv}". Use production, development ou test.`);
}
const nodeEnv = rawNodeEnv === 'production' ? 'production' : 'development';
const isProduction = nodeEnv === 'production';

let publicOrigin;
try {
  publicOrigin = new URL(process.env.PUBLIC_ORIGIN ?? 'http://localhost:3000');
} catch {
  fail('PUBLIC_ORIGIN precisa ser uma URL válida, ex.: https://fantasmasiot.com.br');
}
if (!['http:', 'https:'].includes(publicOrigin.protocol)) {
  fail('PUBLIC_ORIGIN precisa usar http ou https');
}
if (publicOrigin.pathname !== '/' || publicOrigin.search || publicOrigin.hash) {
  fail('PUBLIC_ORIGIN deve conter apenas esquema, domínio e porta');
}
publicOrigin = publicOrigin.origin;

if (isProduction && !publicOrigin.startsWith('https://')) {
  fail('em produção PUBLIC_ORIGIN precisa ser https');
}

let sessionSecret = process.env.SESSION_SECRET ?? '';
if (sessionSecret.length > 0 && sessionSecret.length < 32) {
  fail('SESSION_SECRET precisa ter ao menos 32 caracteres');
}
if (!sessionSecret) {
  if (isProduction) {
    fail('SESSION_SECRET é obrigatório em produção');
  }
  sessionSecret = crypto.randomBytes(48).toString('base64url');
  console.warn('[config] SESSION_SECRET ausente: usando segredo efêmero de desenvolvimento.');
}

const cookieSecure = parseBoolean(
  process.env.COOKIE_SECURE,
  isProduction || publicOrigin.startsWith('https://'),
);

const dataDir = path.resolve(rootDir, process.env.DATA_DIR ?? 'data');

export const config = Object.freeze({
  rootDir,
  dataDir,
  dbPath: path.join(dataDir, 'fantasmas-iot.db'),
  nodeEnv,
  isProduction,
  isTest: process.env.NODE_ENV === 'test',
  newsAutoFetch: process.env.NEWS_AUTOFETCH !== '0',
  publicOrigin,
  port: parseInteger(process.env.PORT, 'PORT', { min: 1, max: 65535, fallback: 3000 }),
  trustProxy: parseInteger(process.env.TRUST_PROXY, 'TRUST_PROXY', { min: 0, max: 10, fallback: 0 }),
  sessionSecret,
  cookieSecure,
  session: Object.freeze({
    cookieName: 'fiot_sid',
    csrfCookieName: 'fiot_csrf',
    absoluteTtlMs: 12 * 60 * 60 * 1000,
    idleTtlMs: 2 * 60 * 60 * 1000,
    touchIntervalMs: 5 * 60 * 1000,
  }),
  admin: Object.freeze({
    name: process.env.ADMIN_NAME ?? 'Administrador',
    email: (process.env.ADMIN_EMAIL ?? '').trim().toLowerCase(),
    password: process.env.ADMIN_PASSWORD ?? '',
  }),
  contact: Object.freeze({
    maxPerHour: 5,
  }),
});
