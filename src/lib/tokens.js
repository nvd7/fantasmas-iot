import crypto from 'node:crypto';
import { config } from '../config.js';

export function randomToken(bytes = 32) {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256(value) {
  return crypto.createHash('sha256').update(String(value)).digest('hex');
}

export function hmac(value, secret) {
  return crypto.createHmac('sha256', secret).update(String(value)).digest('base64url');
}

export function safeEqualStrings(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  const left = Buffer.from(a);
  const right = Buffer.from(b);
  if (left.length !== right.length) return false;
  return crypto.timingSafeEqual(left, right);
}

export function clientIp(req) {
  return req.ip ?? req.socket?.remoteAddress ?? 'desconhecido';
}

// HMAC com segredo do servidor: SHA-256 puro sobre IPv4 é enumerável
// (2^32) e tornaria o hash reversível por força bruta. O segredo impede
// o ataque offline mesmo com o banco em mãos.
export function anonymizedIp(req) {
  return crypto
    .createHmac('sha256', config.sessionSecret)
    .update(`ip:${clientIp(req)}`)
    .digest('hex');
}
